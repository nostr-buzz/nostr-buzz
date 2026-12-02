import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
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

function publicMeeting({ slug, title, owner, hash }: Meeting) {
  return { slug, title, owner, locked: hash !== null };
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
  db.exec(`
    CREATE TABLE IF NOT EXISTS meetings (
      slug TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL, room TEXT NOT NULL UNIQUE,
      salt BLOB, hash BLOB, ending INTEGER NOT NULL DEFAULT 0,
      CHECK ((salt IS NULL) = (hash IS NULL))
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS meetings_owner ON meetings(owner);
    CREATE INDEX IF NOT EXISTS meetings_ending ON meetings(ending, room);
  `);
  const lookup = db.prepare('SELECT * FROM meetings WHERE slug = ?');
  const get = (slug: string) => lookup.get(slug) as unknown as Meeting | undefined;
  const insert = db.prepare('INSERT INTO meetings (slug,title,owner,room,salt,hash) VALUES (?,?,?,?,?,?)');
  const countAll = db.prepare('SELECT count(*) AS n FROM meetings');
  const countOwner = db.prepare('SELECT count(*) AS n FROM meetings WHERE owner = ?');
  const markEnding = db.prepare('UPDATE meetings SET ending = 1 WHERE room = ?');
  const remove = db.prepare('DELETE FROM meetings WHERE room = ? AND ending = 1');
  const pending = db.prepare('SELECT room FROM meetings WHERE ending = 1 AND room > ? ORDER BY room LIMIT 8');
  const sfu = new RoomServiceClient(config.apiUrl, config.apiKey, config.apiSecret, { requestTimeout: 5 });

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
    consume('ip:' + ip, 180);

    const match = /^\/api\/meetings(?:\/([^/?#]+)(?:\/(join|end))?)?$/.exec(path);
    if (!match) throw new MeetingError(404, 'not_found');
    let slug: string | undefined;
    if (match[1]) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(match[1]);
      } catch {
        throw new MeetingError(400, 'invalid_slug');
      }
      slug = slugOf(decoded);
    }
    const action = match[2] ?? (slug ? 'lookup' : 'create');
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
    consume('post:' + ip, 90);
    if (action === 'join') consume('join:' + slug, 120);
    const header = req.headers.authorization;
    if (header === undefined && action !== 'join') throw new MeetingError(401, 'authorization_required');
    const { body, raw } = await readBody(req);
    const owner = header === undefined ? undefined : authenticate(header, config.brokerOrigin + path, raw, config.reserveEvent);
    const fields = action === 'create' ? ['slug', 'title', 'password'] : action === 'join' ? ['name', 'password'] : [];
    if (Object.keys(body).some(k => !fields.includes(k))) throw new MeetingError(400, 'unknown_field');

    if (action === 'create') {
      const key = slugOf(body.slug);
      const title = label(body.title, 'title', 120);
      const password = optionalPassword(body.password);
      if (get(key)) throw new MeetingError(409, 'slug_taken');
      const salt = password === undefined ? null : randomBytes(16);
      const hash = password !== undefined && salt ? await passwordHash(password, salt) : null;
      // Recheck after async hashing. The remaining quota checks and write run synchronously.
      if (get(key)) throw new MeetingError(409, 'slug_taken');
      if (Number(countOwner.get(owner!)?.n) >= 32 || Number(countAll.get()?.n) >= 4096) {
        throw new MeetingError(429, 'meeting_quota');
      }
      const room = 'meeting-' + randomBytes(24).toString('hex');
      insert.run(key, title, owner!, room, salt, hash);
      return reply(res, 201, { slug: key, title, owner, locked: !!hash });
    }

    const meeting = get(slug!);
    if (!meeting) throw new MeetingError(404, 'not_found');
    if (action === 'end') {
      if (owner !== meeting.owner) throw new MeetingError(403, 'owner_required');
      markEnding.run(meeting.room);
      await closeRoom(meeting.room);
      return reply(res, 204);
    }
    if (meeting.ending) throw new MeetingError(404, 'not_found');
    const name = label(body.name, 'name', 80);
    const password = optionalPassword(body.password);
    const host = owner === meeting.owner;
    if (!host && meeting.hash && meeting.salt) {
      consume('password:' + ip + ':' + slug, 12);
      if (password === undefined || !timingSafeEqual(meeting.hash, await passwordHash(password, meeting.salt))) {
        throw new MeetingError(403, 'password_required');
      }
    }

    // End or slug reuse may have raced password verification or the SFU request.
    const active = () => {
      const current = get(meeting.slug);
      if (current?.room !== meeting.room || current.ending) throw new MeetingError(404, 'not_found');
    };
    active();
    await openRoom(meeting.room);
    const identity = randomBytes(24).toString('base64url');
    const grant = new AccessToken(config.apiKey, config.apiSecret, {
      identity, name, ttl: '5m', metadata: JSON.stringify({ host }),
    });
    grant.addGrant({
      room: meeting.room, roomJoin: true, canSubscribe: true, canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      canPublishData: true, canUpdateOwnMetadata: false,
    });
    const token = await grant.toJwt();
    active();
    return reply(res, 200, { url: config.sfuUrl, token, identity });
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
