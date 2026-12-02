// Read cursors and exact DM envelope / public reaction acknowledgments share the backed-up SQLite file.
// An account proves ownership once with NIP-98. Its device subscription is not a credential.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DAY = 86_400_000;
const HEX = /^[\da-f]{64}$/;
const BATCH = 128;

export class ReadCapacityError extends Error {}

const validId = id => typeof id === 'string' && HEX.test(id);
function validRoom(row, now) {
  if (!Array.isArray(row) || row.length < 2 || row.length > 3) return false;
  const [room, until, ids] = row;
  return validId(room) && Number.isSafeInteger(until) && until >= 0 && until <= now + 60 &&
    (ids === undefined || (Array.isArray(ids) && ids.length <= 768 && ids.every(validId)));
}

export function openDmReads(file, secret) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS dm_read_marks (
    key BLOB PRIMARY KEY, until INTEGER NOT NULL, ids TEXT
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS dm_read_events (
    key BLOB PRIMARY KEY, expires INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS dm_read_expiry ON dm_read_events(expires);`);
  const cursor = db.prepare('SELECT until,ids FROM dm_read_marks WHERE key=?');
  const advance = db.prepare('INSERT OR REPLACE INTO dm_read_marks VALUES(?,?,?)');
  const ack = db.prepare('INSERT OR IGNORE INTO dm_read_events VALUES(?,?)');
  const acknowledged = db.prepare('SELECT 1 FROM dm_read_events WHERE key=? AND expires>?');
  const prune = db.prepare('DELETE FROM dm_read_events WHERE expires<=?');
  const mac = (scope, owner, data = '') => createHmac('sha256', secret).update(['dm-read-v1', scope, owner, data].join('/')).digest();
  // Bound new storage from cheaply created accounts. Queries and idempotent retries remain free.
  const admissions = new Map();
  let hour = 0;
  let total = 0;
  function admit(owner, count) {
    if (!count) return;
    const current = Math.floor(Date.now() / 3_600_000);
    if (hour !== current) { hour = current; admissions.clear(); total = 0; }
    const used = admissions.get(owner) ?? 0;
    if (used + count > 16_384 || total + count > 262_144) throw new ReadCapacityError();
    admissions.set(owner, used + count);
    total += count;
  }
  function hasRead(owner, id) {
    return !!acknowledged.get(mac('event', owner, id), Date.now());
  }

  return {
    session(owner) {
      const expires = Date.now() + 30 * DAY;
      return { owner, expires, roomKey: mac('rooms', owner).toString('hex'),
        token: [owner, expires, mac('session', owner, String(expires)).toString('hex')].join('.') };
    },
    authenticate(header) {
      const match = /^Bearer ([a-f0-9]{64})\.(\d{13})\.([a-f0-9]{64})$/.exec(header ?? '');
      if (match && Number(match[2]) > Date.now() && timingSafeEqual(mac('session', match[1], match[2]), Buffer.from(match[3], 'hex'))) return match[1];
    },
    hasRead,
    sync(owner, body) {
      const { rooms, events, check, checks, firstSeen } = body ?? {};
      if (!Array.isArray(rooms) || rooms.length > BATCH || !Array.isArray(events) || events.length > BATCH ||
          (checks !== undefined && (!Array.isArray(checks) || checks.length > BATCH || !checks.every(validId))) ||
          (firstSeen !== undefined && (!Number.isSafeInteger(firstSeen) || firstSeen < 1 || firstSeen > Date.now() / 1000 + 60)) ||
          !rooms.every(row => validRoom(row, Math.floor(Date.now() / 1000))) ||
          !events.every(validId) || (check !== undefined && !validId(check))) return;
      const marks = {};
      const ties = {};
      let baseline;
      let added = 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (firstSeen !== undefined) {
          const key = mac('first-seen', owner);
          const prior = cursor.get(key);
          baseline = Math.min(firstSeen, prior?.until ?? firstSeen);
          if (baseline !== prior?.until) advance.run(key, baseline, null);
          if (!prior) added++;
        }
        for (const [room, until, ids] of rooms) {
          const key = mac('mark', owner, room);
          const prior = cursor.get(key);
          const before = prior?.until ?? 0;
          let boundary = prior?.ids ? JSON.parse(prior.ids) : undefined;
          if (until > before || (until > 0 && until === before && boundary)) {
            const next = ids && [...new Set(until === before ? [...boundary, ...ids] : ids)].sort();
            if (next && next.length > 768) throw new ReadCapacityError();
            if (until > before || next?.length !== boundary?.length) {
              if (!prior) added++;
              if (next) added += Math.max(0, next.length - (boundary?.length ?? 0));
              advance.run(key, until, next ? JSON.stringify(next) : null);
              boundary = next;
            }
          }
          marks[room] = Math.max(before, until);
          if (boundary) ties[room] = boundary;
        }
        for (const id of events) added += Number(ack.run(mac('event', owner, id), Date.now() + 3 * DAY).changes);
        admit(owner, added);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const result = { marks, ties, baseline, read: check !== undefined && hasRead(owner, check) };
      if (checks !== undefined) result.seen = [...new Set(checks)].filter(id => hasRead(owner, id));
      return result;
    },
    prune: () => prune.run(Date.now()),
    close: () => db.close(),
  };
}
