import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { AccessToken, RoomServiceClient, TrackSource, TwirpError } from 'livekit-server-sdk';
import { validateEvent, verifyEvent } from 'nostr-tools/pure';

interface Config {
  db: DatabaseSync;
  local: boolean;
  brokerOrigin: string;
  sfuUrl: string;
  apiUrl: string;
  apiKey: string;
  apiSecret: string;
  reserveEvent: (id: string, now: number) => boolean;
}

interface Meeting {
  slug: string;
  title: string;
  owner: string;
  room: string;
  salt: Uint8Array | null;
  hash: Uint8Array | null;
  ending: number;
  waitingRoom: number;
  entryLocked: number;
  startsAt: number | null;
  reminderMinutes: number | null;
  /** An audio room: the host speaks, others listen until the host lets them speak. */
  audio: number;
}

interface Admission {
  ticket: string;
  name: string;
  state: 'pending' | 'approved' | 'denied' | 'used';
}

class MeetingError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

function slugOf(value: unknown) {
  if (typeof value !== 'string') throw new MeetingError(400, 'invalid_slug');
  const slug = value.normalize('NFC').toLowerCase().normalize('NFC');
  if ([...slug].length > 60 || !/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(slug)) {
    throw new MeetingError(400, 'invalid_slug');
  }
  return slug;
}

function label(value: unknown, field: 'name' | 'title', max: number) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cs}]/u.test(value)) throw new MeetingError(400, 'invalid_' + field);
  const trimmed = value.trim();
  if (!trimmed || [...trimmed].length > max) throw new MeetingError(400, 'invalid_' + field);
  return trimmed;
}

function optionalPassword(value: unknown) {
  if (value === undefined) return;
  if (typeof value !== 'string' || !value || /\p{Cs}/u.test(value) || Buffer.byteLength(value) > 256) {
    throw new MeetingError(400, 'invalid_password');
  }
  return value;
}

function publicMeeting({ slug, title, owner, hash, waitingRoom, entryLocked, startsAt, reminderMinutes, audio }: Meeting) {
  return { slug, title, owner, locked: hash !== null, waitingRoom: !!waitingRoom, entryLocked: !!entryLocked, audio: !!audio,
    ...(startsAt === null ? {} : { schedule: { startsAt, reminderMinutes } }) };
}

/** Participant metadata in an audio room. `pubkey` is the account that signed the join, when one did. */
function audioRole(host: boolean, speaker: boolean, pubkey?: string) {
  return JSON.stringify({ host, speaker, ...(pubkey ? { pubkey } : {}) });
}

/** The broker's own metadata on a participant, or undefined when it is not ours. */
function participantRole(metadata: string | undefined) {
  try {
    const value: unknown = JSON.parse(metadata ?? '');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const role = value as Record<string, unknown>;
    if (typeof role.host !== 'boolean') return;
    const pubkey = typeof role.pubkey === 'string' && /^[0-9a-f]{64}$/.test(role.pubkey) ? role.pubkey : undefined;
    return { host: role.host, speaker: role.speaker === true, pubkey };
  } catch {
    return;
  }
}

function scheduleOf(value: unknown) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MeetingError(400, 'invalid_schedule');
  const fields = value as Record<string, unknown>;
  knownFields(fields, ['startsAt', 'reminderMinutes', 'requestId']);
  const { startsAt, reminderMinutes } = fields;
  if (typeof fields.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(fields.requestId)) {
    throw new MeetingError(400, 'invalid_schedule');
  }
  // UTC seconds, within the four-digit year range used by calendar clients.
  if (typeof startsAt !== 'number' || !Number.isSafeInteger(startsAt) ||
      startsAt <= 0 || startsAt > 253402300799) throw new MeetingError(400, 'invalid_schedule');
  if (reminderMinutes !== null && (typeof reminderMinutes !== 'number' || ![5, 15, 30, 60, 1440].includes(reminderMinutes))) {
    throw new MeetingError(400, 'invalid_reminder');
  }
  return { startsAt, reminderMinutes };
}

function opaqueId(value: unknown, field: 'ticket' | 'identity') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value)) throw new MeetingError(400, 'invalid_' + field);
  return value;
}

function knownFields(body: Record<string, unknown>, fields: readonly string[]) {
  if (Object.keys(body).some(k => !fields.includes(k))) throw new MeetingError(400, 'unknown_field');
}

async function readBody(req: IncomingMessage) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new MeetingError(415, 'expected_json');
  }
  const max = 4096;
  if (Number(req.headers['content-length']) > max) throw new MeetingError(413, 'body_too_large');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > max) throw new MeetingError(413, 'body_too_large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    throw new MeetingError(400, 'invalid_json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new MeetingError(400, 'invalid_json');
  return { raw, body: body as Record<string, unknown> };
}

function authenticate(header: string, url: string, raw: Buffer, reserve: Config['reserveEvent']) {
  const invalid = new MeetingError(401, 'invalid_authorization');
  const encoded = header.length <= 6144 && /^Nostr ([A-Za-z0-9+/]+={0,2})$/i.exec(header)?.[1];
  if (!encoded) throw invalid;
  let event: unknown;
  try {
    event = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    throw invalid;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!validateEvent(event) || event.kind !== 27235 || event.content !== '' ||
      !Number.isSafeInteger(event.created_at) || Math.abs(event.created_at - now) > 60 ||
      !('id' in event) || typeof event.id !== 'string' || !/^[0-9a-f]{64}$/.test(event.id) ||
      !('sig' in event) || typeof event.sig !== 'string' || !/^[0-9a-f]{128}$/.test(event.sig)) throw invalid;
  const tag = (key: string) => {
    const matches = event.tags.filter(([name]) => name === key);
    return matches.length === 1 && matches[0].length === 2 ? matches[0][1] : undefined;
  };
  if (tag('u') !== url || tag('method') !== 'POST' ||
      tag('payload') !== createHash('sha256').update(raw).digest('hex') ||
      !verifyEvent({ ...event, id: event.id, sig: event.sig })) throw invalid;
  if (!reserve(event.id, now)) throw new MeetingError(409, 'replayed_authorization');
  return event.pubkey;
}

function reply(res: ServerResponse, status: number, data?: object) {
  if (!data) return res.writeHead(status).end();
  return res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

export function createMeetingsHandler(config: Config) {
  const { db } = config;
  function transaction<T>(write: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  db.exec('PRAGMA foreign_keys = ON');
  transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meetings (
        slug TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL, room TEXT NOT NULL UNIQUE,
        salt BLOB, hash BLOB, ending INTEGER NOT NULL DEFAULT 0,
        CHECK ((salt IS NULL) = (hash IS NULL))
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS meetings_owner ON meetings(owner);
      CREATE INDEX IF NOT EXISTS meetings_ending ON meetings(ending, room);
      CREATE TABLE IF NOT EXISTS meeting_admissions (
        ticket TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES meetings(room) ON DELETE CASCADE,
        guest TEXT NOT NULL, name TEXT NOT NULL, expires INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending','approved','denied','used')), UNIQUE(room, guest)
      );
      CREATE INDEX IF NOT EXISTS meeting_admission_expiry ON meeting_admissions(expires);
      CREATE TABLE IF NOT EXISTS meeting_grant_receipts (
        ticket TEXT PRIMARY KEY REFERENCES meeting_admissions(ticket) ON DELETE CASCADE,
        identity TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, sealed BLOB NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS meeting_receipt_expiry ON meeting_grant_receipts(expires);
      CREATE TABLE IF NOT EXISTS meeting_observers (
        room TEXT NOT NULL REFERENCES meetings(room) ON DELETE CASCADE, pubkey TEXT NOT NULL, expires INTEGER NOT NULL,
        PRIMARY KEY(room, pubkey)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS meeting_observer_expiry ON meeting_observers(expires);
    `);
    const columns = db.prepare('PRAGMA table_info(meetings)').all();
    for (const flag of ['waitingRoom', 'entryLocked', 'audio']) {
      if (!columns.some(c => c.name === flag)) db.exec(`ALTER TABLE meetings ADD COLUMN ${flag} INTEGER NOT NULL DEFAULT 0`);
    }
    for (const field of ['startsAt', 'reminderMinutes']) {
      if (!columns.some(c => c.name === field)) db.exec(`ALTER TABLE meetings ADD COLUMN ${field} INTEGER`);
    }
    if (!columns.some(c => c.name === 'scheduleKey')) db.exec('ALTER TABLE meetings ADD COLUMN scheduleKey TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS meeting_schedule_key ON meetings(scheduleKey) WHERE scheduleKey IS NOT NULL');
  });
  const lookup = db.prepare('SELECT * FROM meetings WHERE slug = ?');
  const get = (slug: string) => lookup.get(slug) as unknown as Meeting | undefined;
  const insert = db.prepare('INSERT INTO meetings (slug,title,owner,room,salt,hash,waitingRoom,startsAt,reminderMinutes,scheduleKey,audio) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  const byScheduleKey = db.prepare('SELECT * FROM meetings WHERE scheduleKey = ?');
  const schedules = db.prepare(`SELECT * FROM meetings WHERE owner = ? AND ending = 0 AND startsAt IS NOT NULL
    ORDER BY startsAt < ?, CASE WHEN startsAt < ? THEN -startsAt ELSE startsAt END, slug`);
  const countAll = db.prepare('SELECT count(*) AS n FROM meetings');
  const countOwner = db.prepare('SELECT count(*) AS n FROM meetings WHERE owner = ?');
  const markEnding = db.prepare('UPDATE meetings SET ending = 1 WHERE room = ?');
  const remove = db.prepare('DELETE FROM meetings WHERE room = ? AND ending = 1');
  // Rooms the app opens for a group's call (`mintGroupRoom`, src/lib/calls/protocol.ts).
  const groupCalls = db.prepare(`SELECT room FROM meetings WHERE ending = 0 AND startsAt IS NULL AND slug GLOB 'call-${'[0-9a-f]'.repeat(24)}'`);
  const pending = db.prepare('SELECT room FROM meetings WHERE ending = 1 AND room > ? ORDER BY room LIMIT 8');
  const sfu = new RoomServiceClient(config.apiUrl, config.apiKey, config.apiSecret, { requestTimeout: 5 });

  const now = () => Math.floor(Date.now() / 1000);
  const ticketLifetime = 15 * 60;
  const observerLifetime = 12 * 60 * 60;
  const receiptLifetime = 90;
  const receiptKey = Buffer.from(hkdfSync('sha256', config.apiSecret, '', 'nostr.buzz/meeting-admission-receipt/v1', 32));
  const pruneReceipts = db.prepare('DELETE FROM meeting_grant_receipts WHERE expires <= ?');
  const pruneTickets = db.prepare('DELETE FROM meeting_admissions WHERE expires <= ?');
  const pruneObservers = db.prepare('DELETE FROM meeting_observers WHERE expires <= ?');
  const pruneAccess = () => {
    pruneTickets.run(now());
    pruneObservers.run(now());
    pruneReceipts.run(now());
  };
  pruneAccess();
  setInterval(pruneAccess, 60_000).unref();

  const guestTicket = db.prepare('SELECT ticket, name, state FROM meeting_admissions WHERE room = ? AND guest = ? AND expires > ?');
  const findGuest = (room: string, signer: string, at = now()) => guestTicket.get(room, signer, at) as unknown as Admission | undefined;
  const newTicket = db.prepare(`INSERT INTO meeting_admissions(ticket, room, guest, name, expires, state)
    VALUES (?, ?, ?, ?, ?, 'pending')`);
  const queueSize = db.prepare('SELECT count(*) AS total, count(*) FILTER (WHERE room = ?) AS local FROM meeting_admissions');
  const decide = db.prepare(`UPDATE meeting_admissions SET state = ?, expires = ?
    WHERE room = ? AND ticket = ? AND state = 'pending' AND expires > ?`);
  const decision = db.prepare('SELECT state FROM meeting_admissions WHERE room = ? AND ticket = ? AND expires > ?');
  const redeem = db.prepare(`UPDATE meeting_admissions SET state = 'used', expires = ?
    WHERE room = ? AND guest = ? AND ticket = ? AND state = 'approved' AND expires > ?`);
  const cancel = db.prepare('DELETE FROM meeting_admissions WHERE room = ? AND guest = ? AND ticket = ?');
  const saveReceipt = db.prepare('INSERT INTO meeting_grant_receipts(ticket, identity, expires, sealed) VALUES (?,?,?,?)');
  const getReceipt = db.prepare('SELECT sealed FROM meeting_grant_receipts WHERE ticket = ? AND expires > ?');
  const forgetReceipt = db.prepare(`DELETE FROM meeting_grant_receipts WHERE identity = ?
    AND ticket IN (SELECT ticket FROM meeting_admissions WHERE room = ?)`);
  const waiting = db.prepare(`SELECT ticket, name FROM meeting_admissions
    WHERE room = ? AND state = 'pending' AND expires > ? ORDER BY rowid`);
  const entryLock = db.prepare('UPDATE meetings SET entryLocked = ? WHERE room = ?');
  const refreshObserver = db.prepare('UPDATE meeting_observers SET expires = ? WHERE room = ? AND pubkey = ? AND expires > ?');
  const observerSize = db.prepare('SELECT count(*) AS total, count(*) FILTER (WHERE room = ?) AS local FROM meeting_observers');
  const addObserver = db.prepare('INSERT INTO meeting_observers(room, pubkey, expires) VALUES (?, ?, ?)');
  function observerActive(room: string, pubkey: string) {
    return Boolean(refreshObserver.run(now() + observerLifetime, room, pubkey, now()).changes);
  }
  function delegate(room: string, pubkey: string) {
    if (observerActive(room, pubkey)) return;
    pruneObservers.run(now());
    const size = observerSize.get(room)!;
    if (Number(size.total) >= 4096 || Number(size.local) >= 32) throw new MeetingError(429, 'observer_quota');
    addObserver.run(room, pubkey, now() + observerLifetime);
  }

  function active(meeting: Meeting) {
    const current = get(meeting.slug);
    if (current?.room !== meeting.room || current.ending) throw new MeetingError(404, 'not_found');
    return current;
  }

  // One broker owns this volume. Coalesce concurrent joins and drain pending opens before deletion.
  const opening = new Map<string, Promise<unknown>>();
  const closing = new Map<string, Promise<void>>();
  function openRoom(room: string) {
    const existing = opening.get(room);
    if (existing) return existing;
    const operation = sfu.createRoom({ name: room, maxParticipants: 32, emptyTimeout: 300 })
      .finally(() => opening.delete(room));
    opening.set(room, operation);
    return operation;
  }
  function closeRoom(room: string) {
    const existing = closing.get(room);
    if (existing) return existing;
    const operation = (async () => {
      await opening.get(room)?.catch(() => {});
      try {
        await sfu.deleteRoom(room);
      } catch (error) {
        if (!(error instanceof TwirpError && error.code === 'not_found')) throw error;
      }
      remove.run(room);
    })().finally(() => closing.delete(room));
    closing.set(room, operation);
    return operation;
  }

  // A crash or unavailable SFU leaves durable work. A slug stays reserved until media is closed.
  let cursor = '';
  const retryClosures = () => {
    const rows = pending.all(cursor);
    for (const row of rows) void closeRoom(String(row.room)).catch(() => {});
    cursor = rows.length === 8 ? String(rows[7].room) : '';
  };
  retryClosures();
  setInterval(retryClosures, 10_000).unref();

  // A group call is over once its media room is gone: the caller may have left first, and nobody else
  // may close it. Absent twice in a row, so one just made has time to open.
  let absent = new Set<string>();
  const closeEmptyCalls = async () => {
    const rooms = groupCalls.all().map(row => String(row.room));
    if (!rooms.length) return absent.clear();
    const open = new Set((await sfu.listRooms()).map(room => room.name));
    const gone = rooms.filter(room => !open.has(room) && !opening.has(room));
    for (const room of gone.filter(room => absent.has(room))) {
      markEnding.run(room);
      void closeRoom(room).catch(() => {});
    }
    absent = new Set(gone);
  };
  setInterval(() => void closeEmptyCalls().catch(() => {}), 120_000).unref();

  async function grantFor(meeting: Meeting, name: string, host: boolean, pubkey?: string) {
    await openRoom(meeting.room);
    const identity = randomBytes(24).toString('base64url');
    const audio = !!meeting.audio;
    const grant = new AccessToken(config.apiKey, config.apiSecret, {
      identity, name, ttl: '5m', metadata: audio ? audioRole(host, host, pubkey) : JSON.stringify({ host }),
    });
    // In an audio room only the host speaks at first. Listeners may send data (a raised hand).
    grant.addGrant(audio ? {
      room: meeting.room, roomJoin: true, canSubscribe: true, canPublish: host,
      canPublishSources: [TrackSource.MICROPHONE], canPublishData: true, canUpdateOwnMetadata: false,
    } : {
      room: meeting.room, roomJoin: true, canSubscribe: true, canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      canPublishData: true, canUpdateOwnMetadata: false,
    });
    return { url: config.sfuUrl, token: await grant.toJwt(), identity };
  }

  function enqueue(meeting: Meeting, signer: string, name: string) {
    return transaction(() => {
      const at = now();
      pruneTickets.run(at);
      const previous = findGuest(meeting.room, signer, at);
      if (previous?.state === 'denied') throw new MeetingError(403, 'admission_denied');
      if (previous && previous.state !== 'used') return { waiting: true, ticket: previous.ticket };
      // A new join after redemption is a new request for approval. Retire the old receipt as well.
      if (previous) cancel.run(meeting.room, signer, previous.ticket);
      const size = queueSize.get(meeting.room)!;
      if (Number(size.total) >= 4096 || Number(size.local) >= 128) throw new MeetingError(429, 'waiting_room_full');
      const ticket = randomBytes(24).toString('base64url');
      newTicket.run(ticket, meeting.room, signer, name, at + ticketLifetime);
      return { waiting: true, ticket };
    });
  }

  // The same guest may recover the exact response after a lost connection. SQLite
  // holds only ciphertext, bound to the guest, ticket and generation. Polls never renew it.
  const issuing = new Map<string, Promise<void>>();
  async function admission(meeting: Meeting, signer: string, body: Record<string, unknown>, res: ServerResponse) {
    const ticket = opaqueId(body.ticket, 'ticket');
    if (body.cancel !== undefined && typeof body.cancel !== 'boolean') throw new MeetingError(400, 'invalid_cancel');
    const currentTicket = () => {
      const info = findGuest(meeting.room, signer);
      if (!info || info.ticket !== ticket) throw new MeetingError(404, 'ticket_expired');
      if (info.state === 'denied') throw new MeetingError(403, 'admission_denied');
      return info;
    };
    const info = currentTicket();
    if (body.cancel) {
      if (info.state === 'used') throw new MeetingError(409, 'ticket_used');
      cancel.run(meeting.room, signer, ticket);
      return reply(res, 204);
    }
    const pending = { waiting: true, ticket };
    if (info.state === 'pending' || meeting.entryLocked) return reply(res, 202, pending);
    const context = Buffer.from(JSON.stringify([meeting.room, signer, ticket]));
    if (info.state === 'approved') {
      let operation = issuing.get(ticket);
      if (!operation) {
        operation = grantFor(meeting, info.name, false).then(grant => {
          if (active(meeting).entryLocked) return;
          currentTicket();
          const iv = randomBytes(12);
          const cipher = createCipheriv('aes-256-gcm', receiptKey, iv);
          cipher.setAAD(context);
          const encrypted = Buffer.concat([cipher.update(JSON.stringify(grant), 'utf8'), cipher.final()]);
          const sealed = Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
          transaction(() => {
            if (!redeem.run(now() + ticketLifetime, meeting.room, signer, ticket, now()).changes) {
              throw new MeetingError(409, 'ticket_used');
            }
            saveReceipt.run(ticket, grant.identity, now() + receiptLifetime, sealed);
          });
        }).finally(() => issuing.delete(ticket));
        issuing.set(ticket, operation);
      }
      await operation;
    }
    const current = active(meeting);
    if (currentTicket().state !== 'used' || current.entryLocked) return reply(res, 202, pending);
    const sealed = getReceipt.get(ticket, now())?.sealed;
    if (!(sealed instanceof Uint8Array)) throw new MeetingError(409, 'ticket_used');
    let json: Buffer;
    try {
      const cipher = createDecipheriv('aes-256-gcm', receiptKey, sealed.subarray(0, 12));
      cipher.setAAD(context);
      cipher.setAuthTag(sealed.subarray(12, 28));
      json = Buffer.concat([cipher.update(sealed.subarray(28)), cipher.final()]);
    } catch {
      // Key rotation invalidates an outstanding receipt along with its SFU token.
      throw new MeetingError(409, 'ticket_used');
    }
    return res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(json);
  }

  async function moderateParticipant(room: string, identity: string, action: 'mute' | 'remove' | 'speak' | 'listen') {
    try {
      const participant = await sfu.getParticipant(room, identity);
      // Only the broker sets this metadata. Treat missing or unrecognized roles as protected.
      const role = participantRole(participant.metadata);
      if (participant.identity !== identity || role?.host !== false) {
        throw new MeetingError(403, 'protected_participant');
      }
      if (action === 'speak' || action === 'listen') {
        // Taking the right away also takes down a track already published.
        const speaker = action === 'speak';
        await sfu.updateParticipant(room, identity, {
          metadata: audioRole(false, speaker, role.pubkey),
          permission: { canSubscribe: true, canPublish: speaker, canPublishData: true, canPublishSources: [TrackSource.MICROPHONE] },
        });
        return;
      }
      if (action === 'remove') {
        await sfu.removeParticipant(room, identity);
        forgetReceipt.run(identity, room);
        return;
      }
      const microphones = participant.tracks.filter(track => track.source === TrackSource.MICROPHONE && !track.muted);
      await Promise.all(microphones.map(track => sfu.mutePublishedTrack(room, identity, track.sid, true)));
    } catch (err) {
      if (err instanceof TwirpError && err.code === 'not_found') throw new MeetingError(404, 'participant_not_found');
      throw err;
    }
  }

  async function moderate(meeting: Meeting, signer: string, body: Record<string, unknown>) {
    const action = body.action;
    // The host's session key may also move people on and off an audio room's stage.
    const delegated = action === 'list' || (!!meeting.audio && (action === 'speak' || action === 'listen' || action === 'mute'));
    if (signer !== meeting.owner && !(delegated && observerActive(meeting.room, signer))) {
      throw new MeetingError(403, 'owner_required');
    }
    switch (action) {
      case 'approve':
      case 'deny': {
        knownFields(body, ['action', 'ticket']);
        const ticket = opaqueId(body.ticket, 'ticket');
        const state = action === 'approve' ? 'approved' : 'denied';
        if (!decide.run(state, now() + ticketLifetime, meeting.room, ticket, now()).changes) {
          const existing = decision.get(meeting.room, ticket, now());
          if (!existing) throw new MeetingError(404, 'ticket_expired');
          if (existing.state !== state) throw new MeetingError(409, 'admission_decided');
        }
        break;
      }
      case 'lock':
      case 'unlock':
        knownFields(body, ['action']);
        entryLock.run(Number(action === 'lock'), meeting.room);
        break;
      case 'mute':
      case 'remove':
        knownFields(body, ['action', 'identity']);
        await moderateParticipant(meeting.room, opaqueId(body.identity, 'identity'), action);
        break;
      case 'speak':
      case 'listen':
        if (!meeting.audio) throw new MeetingError(400, 'invalid_action');
        knownFields(body, ['action', 'identity']);
        await moderateParticipant(meeting.room, opaqueId(body.identity, 'identity'), action);
        break;
      case 'list':
        knownFields(body, ['action']);
        break;
      default:
        throw new MeetingError(400, 'invalid_action');
    }
    return { locked: !!active(meeting).entryLocked, waiting: waiting.all(meeting.room, now()) };
  }

  let hashing = 0;
  async function passwordHash(password: string, salt: Uint8Array) {
    if (hashing >= 2) throw new MeetingError(429, 'busy');
    hashing++;
    try {
      return await new Promise<Buffer>((resolve, reject) =>
        scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
          (err, result) => err ? reject(err) : resolve(result)));
    } finally {
      hashing--;
    }
  }

  const counts = new Map<string, number>();
  let minute = -1;
  function consume(key: string, limit: number) {
    const used = counts.get(key) ?? 0;
    if (used >= limit) throw new MeetingError(429, 'rate_limited');
    counts.set(key, used + 1);
  }
  let inFlight = 0;

  async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    const window = Math.floor(Date.now() / 60_000);
    if (minute !== window) {
      counts.clear();
      minute = window;
    }
    consume('global', 2400);
    const ip = (!config.local && req.headers['x-real-ip']) || req.socket.remoteAddress;
    if (typeof ip !== 'string' || !isIP(ip)) throw new MeetingError(400, 'invalid_source');
    const match = /^\/api\/meetings(?:\/([^/?#]+)(?:\/(join|admission|moderate|end))?)?$/.exec(path);
    // A group of waiting guests may share a NAT and poll every five seconds.
    if (match?.[2] === 'admission') consume('poll:' + ip, 600);
    else consume('ip:' + ip, 180);
    const listSchedules = path === '/api/meetings/host/scheduled';
    if (!match && !listSchedules) throw new MeetingError(404, 'not_found');
    let slug: string | undefined;
    if (match?.[1]) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(match[1]);
      } catch {
        throw new MeetingError(400, 'invalid_slug');
      }
      slug = slugOf(decoded);
    }
    const action = listSchedules ? 'listSchedules' : match?.[2] ?? (slug ? 'lookup' : 'create');
    const method = action === 'lookup' ? 'GET' : 'POST';
    res.setHeader('Allow', method + ', OPTIONS');
    if (req.method === 'OPTIONS') {
      const headers = String(req.headers['access-control-request-headers'] ?? '').toLowerCase().split(',');
      if (!req.headers.origin || req.headers['access-control-request-method'] !== method ||
          headers.some(h => !['', 'authorization', 'content-type'].includes(h.trim()))) throw new MeetingError(403, 'invalid_preflight');
      res.setHeader('Access-Control-Allow-Methods', method);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '300');
      return reply(res, 204);
    }
    if (req.method !== method) throw new MeetingError(405, 'method_not_allowed');
    if (action === 'lookup') {
      const meeting = get(slug!);
      if (!meeting || meeting.ending) throw new MeetingError(404, 'not_found');
      return reply(res, 200, publicMeeting(meeting));
    }
    if (action !== 'admission') consume('post:' + ip, 90);
    if (action === 'join') consume('join:' + slug, 120);
    const header = req.headers.authorization;
    if (header === undefined && action !== 'join') throw new MeetingError(401, 'authorization_required');
    const initial = slug ? get(slug) : undefined;
    const { body, raw } = await readBody(req);
    const signer = header === undefined ? undefined : authenticate(header, config.brokerOrigin + path, raw, config.reserveEvent);

    if (action === 'listSchedules') {
      knownFields(body, []);
      const at = now();
      const rows = schedules.all(signer!, at, at) as unknown as Meeting[];
      return reply(res, 200, rows.map(publicMeeting));
    }
    if (action === 'create') {
      const schedule = scheduleOf(body.schedule);
      knownFields(body, [schedule ? 'schedule' : 'slug', 'title', 'password', 'waitingRoom', 'audio']);
      if (body.waitingRoom !== undefined && typeof body.waitingRoom !== 'boolean') throw new MeetingError(400, 'invalid_waiting_room');
      if (body.audio !== undefined && typeof body.audio !== 'boolean') throw new MeetingError(400, 'invalid_audio_room');
      // Audio rooms are open rooms that start now: anyone with the link listens.
      if (body.audio === true && (schedule || body.password !== undefined || body.waitingRoom === true)) {
        throw new MeetingError(400, 'invalid_audio_room');
      }
      const key = schedule ? 's-' + randomBytes(16).toString('hex') : slugOf(body.slug);
      // A retired scheduled invitation must never point to a new custom room.
      if (!schedule && /^s-[0-9a-f]{32}$/.test(key)) throw new MeetingError(400, 'reserved_slug');
      const title = label(body.title, 'title', 120);
      const password = optionalPassword(body.password);
      // A freshly signed retry of the same form recovers the original random invitation.
      // Include the owner and exact body, and keep password-derived material keyed.
      const scheduleKey = schedule ? createHmac('sha256', config.apiSecret)
        .update('meeting-schedule-v1:').update(signer!).update(raw).digest('hex') : null;
      const previousSchedule = () => scheduleKey ? byScheduleKey.get(scheduleKey) as unknown as Meeting | undefined : undefined;
      const recover = (existing: Meeting) => {
        if (existing.ending) throw new MeetingError(404, 'not_found');
        return reply(res, 200, publicMeeting(existing));
      };
      const previous = previousSchedule();
      if (previous) return recover(previous);
      if (schedule && schedule.startsAt <= now()) throw new MeetingError(400, 'invalid_schedule');
      if (get(key)) throw new MeetingError(409, 'slug_taken');
      const salt = password === undefined ? null : randomBytes(16);
      const hash = password !== undefined && salt ? await passwordHash(password, salt) : null;
      // Recheck after async hashing. The remaining quota checks and write run synchronously.
      const concurrent = previousSchedule();
      if (concurrent) return recover(concurrent);
      if (get(key)) throw new MeetingError(409, 'slug_taken');
      if (Number(countOwner.get(signer!)?.n) >= 32 || Number(countAll.get()?.n) >= 4096) {
        throw new MeetingError(429, 'meeting_quota');
      }
      const room = 'meeting-' + randomBytes(24).toString('hex');
      insert.run(key, title, signer!, room, salt, hash, Number(body.waitingRoom === true),
        schedule?.startsAt ?? null, schedule?.reminderMinutes ?? null, scheduleKey, Number(body.audio === true));
      return reply(res, 201, publicMeeting(get(key)!));
    }

    const meeting = get(slug!);
    if (!meeting || meeting.room !== initial?.room) throw new MeetingError(404, 'not_found');
    if (action === 'end') {
      knownFields(body, []);
      if (signer !== meeting.owner) throw new MeetingError(403, 'owner_required');
      markEnding.run(meeting.room);
      await closeRoom(meeting.room);
      return reply(res, 204);
    }
    if (meeting.ending) throw new MeetingError(404, 'not_found');
    if (action === 'moderate') return reply(res, 200, await moderate(meeting, signer!, body));
    if (action === 'admission') {
      knownFields(body, ['ticket', 'cancel']);
      return admission(meeting, signer!, body, res);
    }
    knownFields(body, ['name', 'password', 'observer']);
    const name = label(body.name, 'name', 80);
    const password = optionalPassword(body.password);
    const host = signer === meeting.owner;
    const observer = body.observer;
    if (observer !== undefined) {
      if (!host) throw new MeetingError(403, 'owner_required');
      if (typeof observer !== 'string' || !/^[0-9a-f]{64}$/.test(observer)) throw new MeetingError(400, 'invalid_observer');
    }
    if (!host && meeting.entryLocked) throw new MeetingError(403, 'room_locked');
    if (meeting.waitingRoom && !signer) throw new MeetingError(401, 'authorization_required');
    if (!host && meeting.hash && meeting.salt) {
      consume('password:' + ip + ':' + slug, 12);
      if (password === undefined || !timingSafeEqual(meeting.hash, await passwordHash(password, meeting.salt))) {
        throw new MeetingError(403, 'password_required');
      }
    }

    const checkEntry = () => {
      if (active(meeting).entryLocked && !host) throw new MeetingError(403, 'room_locked');
    };
    checkEntry();
    if (!host && meeting.waitingRoom) return reply(res, 202, enqueue(meeting, signer!, name));
    // In an audio room a signed join shows who is listening: the account goes in the metadata.
    const grant = await grantFor(meeting, name, host, meeting.audio ? signer : undefined);
    checkEntry();
    if (typeof observer === 'string') delegate(meeting.room, observer);
    return reply(res, 200, grant);
  }

  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Vary', 'Access-Control-Request-Method, Access-Control-Request-Headers');
    inFlight++;
    try {
      if (inFlight > 64) throw new MeetingError(429, 'busy');
      await handle(req, res, path);
    } catch (err) {
      const error = err instanceof MeetingError ? err : new MeetingError(503, 'service_unavailable');
      if (error.status === 429) res.setHeader('Retry-After', error.message === 'busy' ? '1' : '60');
      if (!req.complete) res.setHeader('Connection', 'close');
      reply(res, error.status, { error: error.message });
    } finally {
      inFlight--;
    }
  };
}
