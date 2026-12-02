import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { validateEvent, verifyEvent } from 'nostr-tools/pure';
import { createMeetingsHandler } from './meetings.ts';

const capability = '/.well-known/concord/av';
const roomPath = /^\/\.well-known\/concord\/av\/([0-9a-f]{64})$/;
const hex32 = /^[0-9a-f]{64}$/;

const local = process.env.ALLOW_INSECURE_LOCALHOST === '1';
const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host);
function publicOrigin(value: string): string {
  const url = new URL(value);
  const allowed = local ? url.protocol === 'http:' && loopback(url.hostname) : url.protocol === 'https:';
  if (!allowed || value !== url.origin) throw new Error('Invalid public broker origin.');
  return value;
}

const host = process.env.HOST ?? (local ? '127.0.0.1' : '0.0.0.0');
if (local && !loopback(host)) throw new Error('Local development requires a loopback listener.');
const brokerOrigin = publicOrigin(process.env.PUBLIC_ORIGIN ?? 'https://push.nostr.buzz');
const sfuUrl = brokerOrigin.replace(/^http/, 'ws');
const sfuHealthUrl = process.env.SFU_HEALTH_URL ?? 'http://buzz-call-sfu:7880/';
function readKey(path: string) {
  const keys = readFileSync(path, 'utf8').trim();
  const credentials = /^(LK[a-f0-9]{32}): ([a-f0-9]{64})$/.exec(keys);
  if (!credentials) throw new Error('Invalid LiveKit key file. Use the calls provisioning command.');
  return { apiKey: credentials[1], apiSecret: credentials[2] };
}
const { apiKey, apiSecret } = readKey(process.env.KEY_FILE ?? '/run/calls/livekit.keys');
const meetingKey = process.env.MEETING_KEY_FILE ? readKey(process.env.MEETING_KEY_FILE) : undefined;
if (meetingKey?.apiKey === apiKey || meetingKey?.apiSecret === apiSecret) throw new Error('Use independent meeting credentials.');
const meetingUrl = new URL(process.env.MEETING_SFU_URL ?? sfuUrl + '/meeting-sfu');
if (meetingUrl.username || meetingUrl.password || meetingUrl.search || meetingUrl.hash ||
    !(meetingUrl.protocol === 'wss:' || (local && loopback(meetingUrl.hostname) && meetingUrl.protocol === 'ws:'))) {
  throw new Error('Invalid public meeting SFU URL.');
}

// Keep only room-scoped nonce digests for the CORD-07 replay window, including across restarts.
const db = new DatabaseSync(process.env.REPLAY_DB ?? '/state/replay.sqlite');
db.exec('PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS used (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS expiry ON used(expires);');
const prune = db.prepare('DELETE FROM used WHERE expires <= ?');
const reserve = db.prepare('INSERT INTO used(digest, expires) VALUES (?, ?) ON CONFLICT DO NOTHING');
const seconds = () => Math.floor(Date.now() / 1000);
prune.run(seconds());
setInterval(() => prune.run(seconds()), 30_000).unref();

const serveMeetings = meetingKey && createMeetingsHandler({
  db, brokerOrigin, local, ...meetingKey, sfuUrl: meetingUrl.href.replace(/\/$/, ''),
  apiUrl: process.env.MEETING_SFU_API_URL ?? (local ? meetingUrl.origin.replace(/^ws/, 'http') : 'http://buzz-meeting-sfu:7880'),
  reserveEvent: (id, now) => Boolean(reserve.run('nip98:' + id, now + 240).changes),
});

let healthyAt = 0;
async function checkSfu() {
  try {
    const response = await fetch(sfuHealthUrl, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    await response.body?.cancel();
    healthyAt = response.ok ? Date.now() : 0;
  } catch {
    healthyAt = 0;
  }
}
await checkSfu();
setInterval(() => void checkSfu(), 5000).unref();

// A global ceiling before signature verification also bounds per-minute map cardinality.
// Only a verified grant consumes the room's allowance.
const attempts = new Map<string, number>();
let minute = -1;
let total = 0;
function consume(key: string, limit: number): boolean {
  const used = attempts.get(key) ?? 0;
  if (used >= limit) return false;
  attempts.set(key, used + 1);
  return true;
}

function acceptAttempt(ip: string, now: number): boolean {
  const window = Math.floor(now / 60);
  if (minute !== window) {
    minute = window;
    total = 0;
    attempts.clear();
  }
  if (total >= 1200 || !consume('ip:' + ip, 30)) return false;
  total++;
  return true;
}

function verifiedNonce(header: string | undefined, url: string, room: string, now: number): string | undefined {
  if (!header || header.length > 6144) return;
  const encoded = /^Concord ([A-Za-z0-9+/]+={0,2})$/i.exec(header)?.[1];
  if (!encoded) return;
  try {
    const event: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    if (!validateEvent(event) || !('id' in event) || typeof event.id !== 'string' || !hex32.test(event.id)
      || !('sig' in event) || typeof event.sig !== 'string' || !/^[0-9a-f]{128}$/.test(event.sig)
      || event.kind !== 27235 || event.content !== '' || event.pubkey !== room
      || !Number.isSafeInteger(event.created_at) || Math.abs(now - event.created_at) > 60) return;

    const tag = (name: string) => {
      const matches = event.tags.filter(([key]) => key === name);
      return matches.length === 1 && matches[0].length === 2 ? matches[0][1] : undefined;
    };
    const nonce = tag('nonce');
    if (!nonce || !hex32.test(nonce) || tag('u') !== url || tag('method') !== 'GET') return;
    if (event.tags.some(([name]) => name === 'expiration')) {
      const expiry = tag('expiration');
      if (!expiry || !/^\d{1,12}$/.test(expiry) || Number(expiry) <= now) return;
    }
    if (verifyEvent({ ...event, id: event.id, sig: event.sig })) return nonce;
  } catch {
    // Malformed JSON, curve points and signatures are all rejected identically.
  }
}

async function serve(req: IncomingMessage, res: ServerResponse) {
  const end = (status: number) => { res.writeHead(status).end(); };
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const path = req.url ?? '';
  if (path === '/api/meetings' || path.startsWith('/api/meetings/')) {
    if (serveMeetings) return serveMeetings(req, res, path);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }).end('{"error":"service_unavailable"}');
    return;
  }
  const room = roomPath.exec(path)?.[1];
  if (path !== capability && !room) return end(404);
  // Public protocol endpoint. Authentication uses the signed header, never cookies.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Vary', 'Access-Control-Request-Method, Access-Control-Request-Headers');
  if (req.method === 'OPTIONS') {
    const headers = req.headers['access-control-request-headers'] ?? '';
    if (!req.headers.origin || req.headers['access-control-request-method'] !== 'GET'
      || (headers && String(headers).trim().toLowerCase() !== 'authorization')) return end(403);
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    res.setHeader('Access-Control-Max-Age', '300');
    return end(204);
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return end(405);
  }
  if (Date.now() - healthyAt > 15000) return end(503);
  if (!room) return end(204);

  const now = seconds();
  // The TLS proxy overwrites this header. The broker has no published port.
  const ip = req.headers['x-real-ip'] ?? req.socket.remoteAddress;
  if (typeof ip !== 'string' || !isIP(ip)) return end(400);
  const limited = () => {
    res.setHeader('Retry-After', String(60 - now % 60));
    end(429);
  };
  if (!acceptAttempt(ip, now)) return limited();
  const nonce = verifiedNonce(req.headers.authorization, brokerOrigin + path, room, now);
  if (!nonce) return end(401);
  if (!consume('room:' + room, 16)) return limited();
  const digest = createHash('sha256').update(room + nonce).digest('hex');
  if (!reserve.run(digest, now + 240).changes) return end(409);

  const identity = randomBytes(24).toString('base64url');
  const grant = new AccessToken(apiKey, apiSecret, { identity, ttl: '5m' });
  grant.addGrant({
    room, roomJoin: true, canSubscribe: true, canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE],
    canPublishData: false, canUpdateOwnMetadata: false,
  });
  const token = await grant.toJwt();
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token, url: sfuUrl, identity }));
}

const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
  void serve(req, res).catch(() => res.writeHead(503).end());
});
server.listen(Number(process.env.PORT ?? 8788), host);
