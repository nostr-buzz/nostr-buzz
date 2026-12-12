import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openJournal } from './journal.mjs';
import { createHostedSigner, createHostedWallet, hostedIdentity, openSparkHoldStore, serveHostedConnection } from '../dist-wallet-host/index.mjs';

const fail = () => process.exit(1);
if (!process.send) fail();
process.on('disconnect', fail);
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
process.umask(0o077);

let revision = 0;
let opening;
let walletIdentity;
let receipts;
let lease;
let parentPid;
let announcement;
const sessions = new Map();
const historyCalls = new Map();
let nextCall = 0;

function send(message) {
  if (!process.connected) fail();
  process.send({ ...message, revision }, error => { if (error) fail(); });
}
setInterval(() => send({ type: 'heartbeat' }), 10_000).unref();
// A last resort: with every connection off its relay this long, start again from a new process.
// A stuck subscription still sends heartbeats, so nothing else would notice it. One connection
// that cannot get ready must not restart the wallet's healthy ones, which may be paying.
const offlineLimit = 30 * 60_000;
setInterval(() => {
  const all = Array.from(sessions.values());
  if (all.length && all.every(session => !session.ready && Date.now() - session.since > offlineLimit)) fail();
}, 60_000).unref();

function callHistory(session, event, action, payload, signal) {
  if (sessions.get(session.spec.id) !== session || session.controller.signal.aborted || signal?.aborted ||
      historyCalls.size >= 32 || process.ppid !== parentPid) return Promise.resolve([]);
  const call = ++nextCall;
  const lifetime = AbortSignal.any([session.controller.signal, AbortSignal.timeout(2500), ...(signal ? [signal] : [])]);
  return new Promise(resolve => {
    const done = hits => {
      historyCalls.delete(call);
      lifetime.removeEventListener('abort', abort);
      resolve(hits);
    };
    const abort = () => done([]);
    historyCalls.set(call, done);
    lifetime.addEventListener('abort', abort, { once: true });
    send({ type: 'history', id: session.spec.id, call, event, action, ...payload });
  });
}

async function open(message) {
  parentPid = message.parentPid;
  if (process.ppid !== parentPid) fail();
  if (hostedIdentity(message.credential) !== message.wallet) throw new Error('Identity mismatch.');
  // A restarted HTTP process must not run a second SDK while an orphan is exiting.
  lease = new DatabaseSync('lease.sqlite');
  lease.exec(`PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN EXCLUSIVE;
    CREATE TABLE IF NOT EXISTS announcements (id TEXT PRIMARY KEY, access TEXT NOT NULL, stamp INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_grants (id TEXT PRIMARY KEY, enrolled INTEGER NOT NULL, scan_from INTEGER NOT NULL, last_full INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_payments (
      grant_id TEXT NOT NULL REFERENCES notification_grants ON DELETE CASCADE, payment TEXT NOT NULL, staged INTEGER NOT NULL,
      PRIMARY KEY(grant_id,payment));
    CREATE TABLE IF NOT EXISTS notification_outbox (
      grant_id TEXT NOT NULL REFERENCES notification_grants ON DELETE CASCADE, id TEXT PRIMARY KEY, signed TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS notification_queue ON notification_outbox(grant_id);
    COMMIT`);
  // Replacements in the same second must be newer than the last advertised permissions, even after restart.
  announcement = lease.prepare(`INSERT INTO announcements VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET
    stamp=max(excluded.stamp, announcements.stamp + (announcements.access != excluded.access)),
    access=excluded.access RETURNING stamp`);
  receipts = new DatabaseSync(join(message.dataDir, 'receipts.sqlite'));
  receipts.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
  const wallet = await createHostedWallet(message.credential);
  if (await wallet.identityPubkey() !== message.wallet) throw new Error('Live identity mismatch.');
  walletIdentity = message.wallet;
  send({ type: 'walletReady' });
  return wallet;
}

function notificationsFor(id) {
  const cursor = lease.prepare('SELECT enrolled, scan_from AS "from", last_full AS lastFull FROM notification_grants WHERE id=?');
  const advance = lease.prepare('UPDATE notification_grants SET scan_from=?,last_full=? WHERE id=?');
  const seen = lease.prepare('SELECT staged FROM notification_payments WHERE grant_id=? AND payment=?');
  const pending = lease.prepare('INSERT OR IGNORE INTO notification_payments VALUES(?,?,0)');
  const staged = lease.prepare(`INSERT INTO notification_payments VALUES(?,?,1) ON CONFLICT(grant_id,payment)
    DO UPDATE SET staged=1 WHERE staged=0`);
  const queue = lease.prepare('INSERT INTO notification_outbox VALUES(?,?,?)');
  const read = lease.prepare('SELECT signed FROM notification_outbox WHERE grant_id=? ORDER BY rowid LIMIT 32');
  const ack = lease.prepare('DELETE FROM notification_outbox WHERE grant_id=? AND id=?');
  return {
    cursor: () => cursor.get(id),
    advance: (from, lastFull) => advance.run(from, lastFull, id),
    state(payment) {
      const row = seen.get(id, payment);
      return row && (row.staged ? 'staged' : 'pending');
    },
    pending: payment => pending.run(id, payment),
    stage(payment, events) {
      lease.exec('BEGIN IMMEDIATE');
      try {
        if (staged.run(id, payment).changes) {
          for (const event of events) queue.run(id, event.id, JSON.stringify(event));
        }
        lease.exec('COMMIT');
      } catch (error) {
        lease.exec('ROLLBACK');
        throw error;
      }
    },
    outbox: () => read.all(id).map(row => JSON.parse(row.signed)),
    ack: eventId => ack.run(id, eventId),
  };
}

async function serve(session) {
  const { signingKey, ...grant } = session.spec;
  const wallet = await opening;
  const { signal } = session.controller;
  if (signal.aborted) return;
  const signer = createHostedSigner(signingKey);
  if (await signer.getPublicKey() !== grant.id) throw new Error('Invalid grant signer.');
  if (signal.aborted) return;
  const access = JSON.stringify([grant.paymentMode, grant.allowHistory, grant.allowHolds === true, grant.allowHistory ? 'nwc02-v1' : '']);
  grant.infoUpdatedAt = announcement.get(grant.id, access, Math.floor(Date.now() / 1000)).stamp;
  const mark = ready => {
    if (signal.aborted || session.ready === ready) return;
    session.ready = ready;
    session.since = Date.now();
    send({ type: ready ? 'ready' : 'offline', id: grant.id });
  };
  await serveHostedConnection({
    wallet, grant, signer, signal, store: openJournal(receipts, grant.id),
    notificationStore: grant.allowHistory === true ? notificationsFor(grant.id) : undefined,
    historyLookup: grant.allowHistory === true ? (event, refs, signal) => callHistory(session, event, 'lookup', { refs }, signal) : undefined,
    saveOutgoing: grant.paymentMode === 'automatic' ? (event, note, index, signal) =>
      callHistory(session, event, 'outgoing', { note, index }, signal).then(() => {}) : undefined,
    holdStore: grant.allowHolds === true ? openSparkHoldStore(lease, walletIdentity, grant.id) : undefined,
    isActive: () => !signal.aborted && sessions.get(grant.id) === session && process.connected && process.ppid === parentPid,
    onReady: () => mark(true), onOffline: () => mark(false), onStalled: fail,
  });
  if (!signal.aborted) throw new Error('Hosted subscription stopped.');
}

function sameGrant(a, b) {
  return a.client === b.client && a.signingKey === b.signingKey && a.paymentMode === b.paymentMode &&
    a.allowHistory === b.allowHistory && (a.allowHolds === true) === (b.allowHolds === true) && a.name === b.name;
}

// Synchronous removal is the acceptance boundary. Do not await SDK startup, a
// relay ACK, or an already submitted payment before aborting an obsolete grant.
process.on('message', message => {
  if (message?.type === 'historyResult') {
    if (message.revision === revision) historyCalls.get(message.call)?.(message.hits);
    return;
  }
  if (!Number.isSafeInteger(message.revision) || message.revision <= revision) fail();
  for (const finish of historyCalls.values()) finish([]);
  revision = message.revision;
  const desired = new Map(message.grants.map(g => [g.id, g]));
  for (const [id, session] of sessions) {
    const next = desired.get(id);
    if (next && sameGrant(session.spec, next)) continue;
    session.controller.abort();
    sessions.delete(id);
  }
  if (!opening) {
    const timer = setTimeout(fail, 60_000);
    opening = open(message).finally(() => clearTimeout(timer));
    opening.catch(fail);
  }
  // This lease DB is per wallet. Retain the enrollment boundary and unacknowledged events on restart,
  // and synchronously purge queued disclosures on revocation or loss of history permission.
  const authorized = message.grants.filter(grant => grant.allowHistory === true).map(grant => grant.id);
  lease.prepare('DELETE FROM notification_grants WHERE id NOT IN (SELECT value FROM json_each(?))').run(JSON.stringify(authorized));
  const enroll = lease.prepare('INSERT OR IGNORE INTO notification_grants VALUES(?,?,0,0)');
  for (const id of authorized) enroll.run(id, Math.floor(Date.now() / 1000));
  for (const [id, spec] of desired) {
    if (sessions.has(id)) continue;
    const session = { spec, controller: new AbortController(), ready: false, since: Date.now() };
    sessions.set(id, session);
    void serve(session).catch(() => { if (!session.controller.signal.aborted) fail(); });
  }
  send({ type: 'applied', walletReady: walletIdentity !== undefined,
    ready: Array.from(sessions).filter(([, session]) => session.ready).map(([id]) => id) });
});
