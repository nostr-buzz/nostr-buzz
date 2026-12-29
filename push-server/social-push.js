// Closed-app notifications for public NIP-25 reactions and NIP-02 contact-list additions.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { verifyEvent } from 'nostr-tools/pure';

const WINDOW = 300;
const HEX = /^[0-9a-f]{64}$/;
const validKey = key => typeof key === 'string' && HEX.test(key);
const seconds = () => Math.floor(Date.now() / 1000);
const MAX_AUTHORS = 256;
const MAX_HEADS = 8192;
const MAX_MATCHES = 256;
const MAX_PROBES = 16;
const FOLLOWER_CAP = 512;
const EDGE_BUDGET = 131_072;
const REACTION_GRACE_MS = 1500;
const REACTION_RETRY_MS = [2000, 10_000, 30_000];
const MAX_PENDING = 4096;
const MAX_PENDING_REACTIONS = 2048;
/** Enough of a note for a notification (mentions are long until the phone turns them into names). */
const NOTE_TEXT_CHARS = 400;
/** A push payload is capped near 4 KB; the rest of the notice needs well under 1 KB. */
const NOTE_TEXT_BYTES = 2000;

function signed(event) {
  return event && validKey(event.pubkey) && validKey(event.id) && typeof event.sig === 'string' && event.sig.length === 128 &&
    Number.isSafeInteger(event.created_at) && event.created_at >= 0 && event.created_at <= seconds() + 60 &&
    Array.isArray(event.tags) && event.tags.length <= 12_000 && verifyEvent(event);
}

/**
 * The start of a public note, so a reply or mention notification can show what was said.
 * Nothing for a note behind a content warning (NIP-36). Kept well inside a push payload.
 */
export function noteText(event) {
  if (typeof event.content !== 'string' || event.tags.some(tag => tag?.[0] === 'content-warning')) return undefined;
  const text = [...event.content.trim()].slice(0, NOTE_TEXT_CHARS).join('');
  return text && Buffer.byteLength(JSON.stringify(text)) <= NOTE_TEXT_BYTES ? text : undefined;
}

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

// An endpoint may survive a device-token change or account switch. Only the latest
// registration for that endpoint can authorize social delivery.
export function socialRegistration(subs, token, owner, endpoint, urls) {
  for (const other of subs.values()) {
    if (other.token !== token && other.endpoint === endpoint && other.socialRelays?.length) {
      delete other.socialRelays;
      delete other.socialSince;
    }
  }
  if (!urls.length) return {};
  const prior = subs.get(token);
  const continuing = prior?.owner === owner && prior.endpoint === endpoint;
  const start = seconds();
  return { socialRelays: urls, socialSince: Object.fromEntries(urls.map(url =>
    [url, continuing && prior.socialRelays?.includes(url) ? prior.socialSince?.[url] ?? start : start])) };
}

export function openSocialPush(filename, subs, deliver, log, hasRead) {
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE IF NOT EXISTS social_handoffs (key BLOB PRIMARY KEY, expires INTEGER NOT NULL) WITHOUT ROWID;' +
    'CREATE INDEX IF NOT EXISTS social_expiry ON social_handoffs(expires);' +
    'CREATE TABLE IF NOT EXISTS social_followers (owner TEXT, actor TEXT, at INTEGER NOT NULL, PRIMARY KEY(owner,actor)) WITHOUT ROWID');
  const claim = db.prepare('INSERT OR IGNORE INTO social_handoffs VALUES (?,?)');
  const claimed = db.prepare('SELECT 1 FROM social_handoffs WHERE key=?');
  const release = db.prepare('DELETE FROM social_handoffs WHERE key=?');
  const expire = db.prepare('DELETE FROM social_handoffs WHERE expires<=?');
  // Positive evidence survives an outage of the only relay that held it. Absence
  // always requires a fresh scan. Retain only public edges for opted-in recipients.
  const loadEdges = db.prepare('SELECT actor,at FROM social_followers WHERE owner=?');
  const writeEdge = db.prepare('INSERT OR REPLACE INTO social_followers VALUES (?,?,?)');
  const forgetOwner = db.prepare('DELETE FROM social_followers WHERE owner=?');
  const storedOwners = db.prepare('SELECT DISTINCT owner FROM social_followers').all();
  let transaction = false;
  function persist(owner, actor, at) {
    if (!transaction) { db.exec('BEGIN'); transaction = true; }
    if (!actor) forgetOwner.run(owner);
    writeEdge.run(owner, actor, at);
  }
  function flush() {
    if (transaction) { db.exec('COMMIT'); transaction = false; }
  }
  setInterval(() => expire.run(seconds()), 60_000).unref();

  let devices = new Map();
  let epoch = 0;
  const firstWatched = new Map();
  const baselines = new Map();
  let edges = 0;
  const heads = new Map();
  const pending = new Map();
  const readyFollows = new Set();
  const readyReactions = new Set();
  let pendingReactions = 0;
  let runningReactions = 0;
  let running = 0;
  let nextReadErrorLog = 0;

  function reactionRead(notice) {
    try {
      return hasRead(notice.owner, notice.id);
    } catch {
      // A missing read result cannot establish that a fresh reaction was seen.
      if (Date.now() >= nextReadErrorLog) {
        nextReadErrorLog = Date.now() + 60_000;
        log('Reaction read lookup unavailable');
      }
      return false;
    }
  }

  function eligible(sub, notice, relay) {
    return sub?.owner === notice.owner && sub.socialRelays?.includes(relay) &&
      sub.socialSince?.[relay] <= notice.at && notice.at + WINDOW > seconds();
  }

  async function send({ token, endpoint, notice, sources, key }) {
    const sub = subs.get(token);
    if (sub?.endpoint !== endpoint || !sources.some(relay => eligible(sub, notice, relay))) return;
    if (notice.type === 'like' && reactionRead(notice)) return;
    // Reserve durably before Web Push. A process failure after provider acceptance
    // must not duplicate the alert. Only an observed failure releases its claim.
    flush();
    const ttl = Math.min(WINDOW, notice.at + WINDOW - seconds());
    if (ttl <= 0 || !claim.run(key, notice.at + WINDOW + 60).changes) return;
    try {
      if (await deliver(sub, JSON.stringify(notice), ttl)) return;
    } catch {
      log('Social push transport unavailable');
    }
    release.run(key);
    return false;
  }

  function deferReaction(job, ms) {
    setTimeout(() => { readyReactions.add(job); drain(); }, ms).unref();
  }

  async function run(job) {
    const reaction = job.notice.type === 'like';
    running++;
    if (reaction) runningReactions++;
    let retryMs;
    try {
      if (await send(job) === false && reaction) retryMs = REACTION_RETRY_MS[job.failures++];
    } catch (error) {
      log('Social push handoff failed', error.message);
    } finally {
      running--;
      if (reaction) runningReactions--;
      if (retryMs && Date.now() + retryMs < (job.notice.at + WINDOW) * 1000) {
        deferReaction(job, retryMs);
      } else {
        pending.delete(job.id);
        if (reaction) pendingReactions--;
      }
      drain();
    }
  }

  function drain() {
    while (running < 16) {
      const ready = readyFollows.size ? readyFollows : readyReactions;
      if (!ready.size || (ready === readyReactions && runningReactions >= 12)) return;
      const job = ready.values().next().value;
      ready.delete(job);
      void run(job);
    }
  }

  function notify(relay, notice) {
    const reaction = notice.type === 'like';
    if (reaction && reactionRead(notice)) return;
    for (const token of devices.get(notice.owner) ?? []) {
      const sub = subs.get(token);
      if (!eligible(sub, notice, relay)) continue;
      const key = createHash('sha256').update(JSON.stringify([sub.endpoint, notice.owner, notice.id])).digest();
      const id = key.toString('hex');
      const existing = pending.get(id);
      if (existing) {
        // Preserve the first deadline and only retain sources this registration still watches.
        existing.token = token;
        existing.sources = sub.socialRelays.filter(url => url === relay || existing.sources.includes(url));
        continue;
      }
      if (pending.size >= MAX_PENDING || (reaction && pendingReactions >= MAX_PENDING_REACTIONS)) break;
      // Repeat copies of an accepted event must not fill the viewing-delay queue
      // ahead of endpoints that missed the first copy under load.
      if (reaction) {
        try {
          if (claimed.get(key)) continue;
        } catch { /* The atomic reservation at handoff remains authoritative. */ }
      }
      const job = { token, endpoint: sub.endpoint, notice, sources: [relay], id, key, failures: 0 };
      pending.set(id, job);
      if (reaction) {
        pendingReactions++;
        deferReaction(job, REACTION_GRACE_MS);
      } else {
        readyFollows.add(job);
      }
    }
    drain();
  }

  const state = { heads, firstWatched, baselines, notify, flush,
    rememberFollower(owner, actor, at, id) {
      const base = baselines.get(owner);
      if (!base || base.full) return;
      const current = heads.get(actor);
      if (current?.id !== id && current?.unseen) current.unseen.delete(owner);
      const previous = base.followers.get(actor);
      if (previous !== undefined) {
        if (at > previous) { base.followers.set(actor, at); persist(owner, actor, at); }
        return;
      }
      if (base.followers.size >= FOLLOWER_CAP || edges >= EDGE_BUDGET) {
        base.full = true;
        edges -= base.followers.size;
        base.followers.clear();
        persist(owner, '', 0);
      } else {
        base.followers.set(actor, at);
        persist(owner, actor, at);
        edges++;
      }
    },
    completeBefore(owner, head, relay) {
      const base = baselines.get(owner);
      const ready = base?.sources.get(relay);
      return !!ready && !base.full && ready <= head.received && head.at >= Math.floor(ready / 1000);
    },
    snapshot(event) {
      const members = new Set();
      for (const [name, key] of event.tags) {
        if (name === 'p' && key !== event.pubkey && devices.has(key)) members.add(key);
        if (members.size > MAX_MATCHES) return; // Never treat a truncated list as negative evidence.
      }
      return { actor: event.pubkey, id: event.id, at: event.created_at, epoch, members, added: new Set(),
        received: Date.now(), unseen: new Set(), heardOn: new Set() };
    },
  };
  return {
    setDevices(next) {
      epoch++;
      for (const { owner } of storedOwners.splice(0)) if (!next.has(owner)) forgetOwner.run(owner);
      for (const [owner, base] of baselines) if (!next.has(owner)) {
        edges -= base.followers.size;
        baselines.delete(owner);
        firstWatched.delete(owner);
        forgetOwner.run(owner);
      }
      for (const [owner, tokens] of next) {
        let base = baselines.get(owner);
        if (!base) {
          firstWatched.set(owner, epoch);
          const followers = new Map(loadEdges.all(owner).map(row => [row.actor, row.at]));
          const full = followers.delete('');
          edges += followers.size;
          baselines.set(owner, base = { followers, sources: new Map(), full });
        }
        const sources = new Map();
        for (const token of tokens) for (const url of subs.get(token).socialRelays) sources.set(url, base.sources.get(url) ?? 0);
        base.sources = sources;
      }
      devices = next;
    },
    channel: url => new SocialChannel(url, state),
  };
}

class SocialChannel {
  constructor(url, state) {
    this.url = url;
    this.state = state;
    this.owners = new Set();
    this.requests = new Map();
    this.observed = new Map();
    this.sequence = 0;
    this.probes = 0;
  }

  request(filters, event, end, closed) {
    const id = 'social' + ++this.sequence;
    this.requests.set(id, { event, end, closed, live: false });
    this.ws.send(JSON.stringify(['REQ', id, ...filters]));
    return id;
  }

  cancel(id) {
    const request = this.requests.get(id);
    if (!request) return;
    clearTimeout(request.timer);
    this.requests.delete(id);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(['CLOSE', id]));
  }

  disconnect() {
    clearTimeout(this.trackTimer);
    clearTimeout(this.retryTimer);
    this.trackTimer = undefined;
    this.retryTimer = undefined;
    for (const id of this.requests.keys()) this.cancel(id);
    this.ws = undefined;
    this.observed.clear();
    this.probes = 0;
    this.tracking = undefined;
    this.baselineQueue = [];
    this.baselineRunning = 0;
    this.gaps = new Set();
    this.invalidate(this.owners);
  }

  invalidate(owners) {
    for (const owner of owners) {
      const sources = this.state.baselines.get(owner)?.sources;
      if (sources?.has(this.url)) sources.set(this.url, 0);
    }
  }

  acceptLargeFrame(data) {
    const id = /^\s*\[\s*"EVENT"\s*,\s*"(social\d+)"/.exec(data.slice(0, 100))?.[1];
    if (data.length > 1024 * 1024) {
      this.requests.get(id)?.gap?.();
      return false;
    }
    return this.requests.has(id);
  }

  open(ws) {
    this.disconnect();
    if (!this.owners.size || ws?.readyState !== WebSocket.OPEN) return;
    this.ws = ws;
    this.started = seconds();
    const owners = [...this.owners];
    for (let i = 0; i < owners.length; i += 256) {
      const recipients = owners.slice(i, i + 256);
      const main = this.request([
        { kinds: [7], '#p': recipients, since: this.started, limit: 0 },
        // Notes that mention or answer an owner, public messages to them (NIP-A4), and reposts of an owner's notes.
        { kinds: [1, 6, 24], '#p': recipients, since: this.started, limit: 0 },
        { kinds: [3], '#p': recipients, limit: 64 },
      ], (event, live) => {
        if (event?.kind === 7 && live) this.reaction(event);
        if ((event?.kind === 1 || event?.kind === 24) && live) this.mention(event);
        if (event?.kind === 6 && live) this.repost(event);
        if (event?.kind === 3) this.contacts(event, live);
      }, () => {
        this.baselineQueue.push(...recipients);
        this.fillBaselines();
      }, reason => {
        this.invalidate(recipients);
        for (const owner of recipients) this.gaps.add(owner);
        if (/auth-required|invalid|restricted|blocked|unsupported/i.test(reason)) return;
        if (!this.retryTimer) this.retryTimer = setTimeout(() => this.open(ws), 5000).unref();
      });
      this.requests.get(main).gap = () => {
        this.invalidate(recipients);
        for (const owner of recipients) this.gaps.add(owner);
        this.observed.clear();
      };
    }
  }

  // Install the live p-filter first, then enumerate each owner's existing followers
  // to EOSE. Scan backwards to catch relays that silently return short pages.
  // Saturation, refusal, missing pages, timeouts and invalid records prove no absence.
  fillBaselines() {
    while (this.baselineRunning < 2 && this.baselineQueue.length) {
      const owner = this.baselineQueue.pop();
      if (this.gaps.has(owner) || this.state.baselines.get(owner)?.full) continue;
      this.baselineRunning++;
      let total = 0;
      let pages = 0;
      const read = until => {
        let oldest = Infinity;
        let count = 0;
        let invalid = false;
        const finish = complete => {
          this.cancel(id);
          const base = this.state.baselines.get(owner);
          if (complete && !this.gaps.has(owner) && base?.sources.has(this.url)) base.sources.set(this.url, Date.now());
          this.baselineRunning--;
          this.fillBaselines();
        };
        const id = this.request([{ kinds: [3], '#p': [owner], limit: FOLLOWER_CAP + 1, ...(until !== undefined && { until }) }],
          event => {
            count++;
            if (++total > FOLLOWER_CAP || event?.kind !== 3 || !signed(event) ||
                !event.tags.some(tag => tag[0] === 'p' && tag[1] === owner) || (until !== undefined && event.created_at > until)) {
              invalid = true;
              return;
            }
            oldest = Math.min(oldest, event.created_at);
            this.state.rememberFollower(owner, event.pubkey, event.created_at, event.id);
            this.contacts(event, false);
          }, () => {
            if (invalid || total >= FOLLOWER_CAP || ++pages > 8) return finish(false);
            if (!count || oldest === 0) return finish(true);
            this.cancel(id);
            read(oldest - 1);
          }, () => finish(false));
        this.requests.get(id).gap = () => { invalid = true; };
        this.requests.get(id).timer = setTimeout(() => finish(false), 5000).unref();
      };
      read();
    }
  }

  setOwners(owners, ws) {
    if (owners.size === this.owners.size && [...owners].every(key => this.owners.has(key))) return;
    this.owners = owners;
    this.open(ws);
  }

  message([type, id, value]) {
    const stream = this.requests.get(id);
    if (!stream) return;
    if (type === 'EVENT') {
      // Bound signature work even when a relay disregards a filter or its limit.
      const now = seconds();
      if (this.budgetAt !== now) { this.budgetAt = now; this.remaining = 256; }
      if (this.remaining-- > 0) {
        try { stream.event(value, stream.live); } finally { this.state.flush(); }
      }
      else { stream.gap?.(); this.observed.clear(); }
    }
    else if (type === 'EOSE' && !stream.live) {
      stream.live = true;
      stream.end?.();
    } else if (type === 'CLOSED') {
      this.cancel(id);
      stream.closed?.(String(value ?? ''));
    }
  }

  // Lookups are one-shot, bounded, and use only the already approved relay socket.
  lookup(filter, accept, done) {
    if (this.probes >= MAX_PROBES) return;
    this.probes++;
    let result;
    const finish = () => {
      this.cancel(id);
      this.probes--;
      if (result) done(result);
    };
    const id = this.request([{ ...filter, limit: 1 }], event => {
      if (accept(event) && signed(event) && (!result || event.created_at > result.created_at ||
          (event.created_at === result.created_at && event.id < result.id))) result = event;
    }, finish, () => { this.probes--; });
    this.requests.get(id).timer = setTimeout(() => { this.cancel(id); this.probes--; }, 4000).unref();
  }

  /**
   * A note that tags an owner: a mention, or a reply when it also points at another note.
   * Tagging someone is all a mention is, so there is nothing further to verify. One note
   * may tag several owners; each hears about it once.
   */
  mention(event) {
    if (event.created_at < Math.max(this.started, seconds() - WINDOW) || !Array.isArray(event.tags)) return;
    const owners = new Set();
    for (const tag of event.tags) {
      if (tag?.[0] === 'p' && this.owners.has(tag[1]) && tag[1] !== event.pubkey) owners.add(tag[1]);
      if (owners.size >= 8) break;
    }
    if (!owners.size || !signed(event)) return;
    const type = event.tags.some(tag => tag?.[0] === 'e' && validKey(tag[1])) ? 'reply' : 'mention';
    const text = noteText(event);
    for (const owner of owners) {
      this.state.notify(this.url, { t: 's', type, owner, actor: event.pubkey, id: event.id, at: event.created_at, ...(text && { text }) });
    }
  }

  repost(event) {
    if (event.created_at < Math.max(this.started, seconds() - WINDOW) || !Array.isArray(event.tags)) return;
    const owner = event.tags.findLast(tag => tag?.[0] === 'p')?.[1];
    const target = event.tags.findLast(tag => tag?.[0] === 'e')?.[1];
    if (!this.owners.has(owner) || event.pubkey === owner || !validKey(target) || !signed(event)) return;
    // As with reactions: check that the reposted note really is the owner's.
    this.lookup({ ids: [target], authors: [owner] }, post => post?.id === target && post.pubkey === owner, () => {
      this.state.notify(this.url, { t: 's', type: 'repost', owner, actor: event.pubkey, id: event.id, at: event.created_at, target });
    });
  }

  reaction(event) {
    if (event.created_at < Math.max(this.started, seconds() - WINDOW) || typeof event.content !== 'string' ||
        event.content.trim() === '-' || !Array.isArray(event.tags)) return;
    const owner = event.tags.findLast(tag => tag?.[0] === 'p')?.[1];
    const target = event.tags.findLast(tag => tag?.[0] === 'e')?.[1];
    if (!this.owners.has(owner) || event.pubkey === owner || !validKey(target) || !signed(event)) return;
    // A reactor can sign arbitrary p tags. Verify the referenced event's actual author.
    this.lookup({ ids: [target], authors: [owner] }, post => post?.id === target && post.pubkey === owner, () => {
      this.state.notify(this.url, { t: 's', type: 'like', owner, actor: event.pubkey, id: event.id, at: event.created_at, target });
    });
  }

  track(actor, head) {
    const newActor = !this.observed.has(actor);
    remember(this.observed, actor, head.id, MAX_AUTHORS);
    if (!newActor || this.trackTimer) return;
    this.trackTimer = setTimeout(() => {
      this.trackTimer = undefined;
      this.cancel(this.tracking);
      const authors = [...this.observed.keys()];
      // A p-filter alone misses removals. Follow a bounded set of observed authors
      // without that filter, including a silent reconciliation on resubscription.
      this.tracking = this.request([{ kinds: [3], authors, limit: authors.length }], (event, live) => {
        if (event?.kind === 3 && this.observed.has(event.pubkey)) this.contacts(event, live);
      });
    }, 250).unref();
  }

  contacts(event, live) {
    if (!signed(event)) return;
    const { heads, firstWatched } = this.state;
    const actor = event.pubkey;
    const previous = heads.get(actor);
    const fresh = live && event.created_at >= Math.max(this.started, seconds() - WINDOW);
    if (previous?.id === event.id) {
      this.track(actor, previous);
      if (fresh && previous.members) this.follows(previous);
      return;
    }
    if (previous && (event.created_at < previous.at || (event.created_at === previous.at && event.id > previous.id))) {
      for (const [name, key] of event.tags) if (name === 'p') this.state.rememberFollower(key, actor, event.created_at, event.id);
      return;
    }
    const next = this.state.snapshot(event);
    if (!next) {
      // A bounded marker supersedes the old revision without storing the entire graph.
      remember(heads, actor, { id: event.id, at: event.created_at, added: new Set() }, MAX_HEADS);
      for (const [name, key] of event.tags) if (name === 'p') this.state.rememberFollower(key, actor, event.created_at, event.id);
      return;
    }
    remember(heads, actor, next, MAX_HEADS);
    const continuous = previous?.members && this.observed.get(actor) === previous.id;
    this.track(actor, next);
    const unresolved = new Map();
    for (const owner of next.members) {
      const knownAt = this.state.baselines.get(owner)?.followers.get(actor) ?? -1;
      if (fresh && previous?.at !== next.at && !previous?.members?.has(owner)) {
        if (knownAt < 0 && (!previous || previous.members)) next.unseen.add(owner);
        if (continuous && previous.at > knownAt && firstWatched.get(owner) <= previous.epoch) next.added.add(owner);
        else if (this.owners.has(owner) && !(next.unseen.has(owner) && this.state.completeBefore(owner, next, this.url))) unresolved.set(owner, knownAt);
      }
      this.state.rememberFollower(owner, actor, next.at, next.id);
    }
    if (fresh) this.follows(next);
    if (unresolved.size) {
      // A replaceable list often has no available predecessor. An empty response
      // establishes no addition. Keep the new snapshot as a silent baseline.
      this.lookup({ kinds: [3], authors: [actor], until: next.at - 1 },
        prior => prior?.kind === 3 && prior.pubkey === actor && prior.created_at < next.at && (!previous || prior.created_at >= previous.at),
        prior => {
          if (heads.get(actor) !== next) return;
          const before = this.state.snapshot(prior);
          if (!before) return;
          const count = next.added.size;
          for (const [owner, knownAt] of unresolved) if (before.at > knownAt && !before.members.has(owner)) next.added.add(owner);
          this.follows(next, count !== next.added.size);
        });
    }
  }

  follows(head, newEvidence = false) {
    // A first copy can arrive on an incomplete relay, then on a fully primed one.
    // Apply evidence to this version and fan out only to devices that selected a source.
    if (head.heardOn.size < 64) head.heardOn.add(this.url);
    const before = head.added.size;
    for (const owner of head.unseen) {
      if (this.state.completeBefore(owner, head, this.url)) head.added.add(owner);
    }
    for (const owner of head.added) {
      const notice = { t: 's', type: 'follow', owner, actor: head.actor, id: head.id, at: head.at };
      if (newEvidence || before !== head.added.size) {
        for (const url of head.heardOn) this.state.notify(url, notice);
      } else this.state.notify(this.url, notice);
    }
  }
}
