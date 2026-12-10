import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { decode } from 'light-bolt11-decoder';
import { SimplePool } from 'nostr-tools/pool';
import { verifyEvent } from 'nostr-tools/pure';
import WebSocket from 'ws';

// Public NIP-05 recipient of nostr.buzz@nostr.buzz. A later reassignment must not inherit the board.
export const SUPPORTER_OWNER = 'ac4ceef450def19ff690bf640ca6f29df1be47490876513094c79dfbc38985df';

function tag(event, name) {
  const matches = event.tags.filter(t => t[0] === name);
  return matches.length === 1 ? matches[0][1] : undefined;
}

// Only the service that settled this payment may attest it. A signed request alone earns nothing.
export function supporterPayment(receipt, issuer) {
  try {
    if (receipt?.kind !== 9735 || receipt.pubkey !== issuer || tag(receipt, 'p') !== SUPPORTER_OWNER ||
        !Number.isSafeInteger(receipt.created_at) || receipt.created_at < 0 || !verifyEvent(receipt)) return;
    const raw = tag(receipt, 'description');
    if (!raw || Buffer.byteLength(raw) > 8192) return;
    const request = JSON.parse(raw);
    if (request.kind !== 9734 || tag(request, 'p') !== SUPPORTER_OWNER ||
        !verifyEvent(request) || (receipt.tags.some(t => t[0] === 'P') && tag(receipt, 'P') !== request.pubkey)) return;
    const invoice = tag(receipt, 'bolt11');
    if (!invoice || invoice.length > 16384 || !/^lnbc[0-9]/i.test(invoice)) return;
    const { sections } = decode(invoice);
    const field = name => sections.find(item => item.name === name)?.value;
    const hash = field('payment_hash');
    const msats = Number(field('amount'));
    if (!/^[0-9a-f]{64}$/.test(hash) || !Number.isSafeInteger(msats) || msats <= 0 || msats % 1000 ||
        field('description_hash') !== createHash('sha256').update(raw).digest('hex') ||
        (request.tags.some(t => t[0] === 'amount') && tag(request, 'amount') !== String(msats))) return;
    const anonymous = [...request.tags, ...receipt.tags].filter(t => t[0] === 'anon');
    return { hash, pubkey: anonymous.length ? null : request.pubkey, sats: msats / 1000,
      message: anonymous.some(t => t.length > 1) ? '' : request.content, createdAt: receipt.created_at };
  } catch { return; }
}

export function openSupporterBoard(db, issuer) {
  // The legacy tables only contain credits for the previous support wallet. Leave them intact.
  db.exec(`CREATE TABLE IF NOT EXISTS supporter_credits (
    recipient TEXT NOT NULL, hash TEXT NOT NULL, pubkey TEXT NOT NULL, sats INTEGER NOT NULL CHECK(sats > 0),
    PRIMARY KEY(recipient,hash)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS supporter_balances (
    recipient TEXT NOT NULL, pubkey TEXT NOT NULL, sats INTEGER NOT NULL, PRIMARY KEY(recipient,pubkey)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS supporter_balance_rank ON supporter_balances(recipient,sats DESC,pubkey);
  CREATE TRIGGER IF NOT EXISTS supporter_credit_added AFTER INSERT ON supporter_credits BEGIN
    INSERT INTO supporter_balances(recipient,pubkey,sats) VALUES(NEW.recipient,NEW.pubkey,NEW.sats)
    ON CONFLICT(recipient,pubkey) DO UPDATE SET sats=sats+excluded.sats;
  END;`);
  const columns = db.prepare('PRAGMA table_info(supporter_credits)').all();
  if (!columns.some(column => column.name === 'message')) db.exec('ALTER TABLE supporter_credits ADD COLUMN message TEXT');
  if (!columns.some(column => column.name === 'message_at')) db.exec('ALTER TABLE supporter_credits ADD COLUMN message_at INTEGER');
  db.exec(`CREATE INDEX IF NOT EXISTS supporter_messages ON supporter_credits(recipient,pubkey,message_at DESC,hash DESC)
    WHERE message IS NOT NULL`);
  // A verified historical receipt may supply the public message for a pre-migration credit.
  // Updating the existing row never fires the balance-increment trigger.
  const credit = db.prepare(`INSERT INTO supporter_credits(recipient,hash,pubkey,sats,message,message_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(recipient,hash) DO UPDATE SET message=excluded.message, message_at=excluded.message_at
    WHERE supporter_credits.pubkey=excluded.pubkey AND supporter_credits.sats=excluded.sats
      AND excluded.pubkey NOT GLOB 'anon:*'
      AND supporter_credits.message IS NULL AND excluded.message IS NOT NULL`);
  const named = db.prepare(`SELECT pubkey,sats FROM supporter_balances WHERE recipient=? AND pubkey NOT GLOB 'anon:*'
    ORDER BY sats DESC,pubkey LIMIT 100`);
  const ranked = db.prepare(`SELECT b.pubkey,b.sats,
    (SELECT c.message FROM supporter_credits c WHERE c.recipient=b.recipient AND c.pubkey=b.pubkey AND c.message IS NOT NULL
     ORDER BY c.message_at DESC,c.hash DESC LIMIT 1) AS message
    FROM supporter_balances b WHERE b.recipient=? ORDER BY b.sats DESC,b.pubkey LIMIT 100`);
  function top({ namedOnly = false } = {}) {
    if (namedOnly) return named.all(SUPPORTER_OWNER);
    return ranked.all(SUPPORTER_OWNER).map(({ pubkey, sats, message }) => ({
      ...(pubkey.startsWith('anon:') ? { pubkey: null, id: pubkey.slice(5) } : { pubkey }),
      sats, ...(message && { message }),
    }));
  }
  const listeners = new Set();
  let queued = false;
  function recordPayment({ hash, pubkey, sats, message, createdAt }) {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !Number.isSafeInteger(sats) || sats <= 0 ||
        !Number.isSafeInteger(createdAt) || createdAt < 0) return;
    // A plain Lightning invoice identifies one payment. It cannot identify a repeat donor.
    const actor = pubkey ?? 'anon:' + createHash('sha256').update('nostr.buzz/supporter/v1/' + hash).digest('hex');
    const note = typeof message === 'string' ? message.trim() || null : null;
    if (!credit.run(SUPPORTER_OWNER, hash, actor, sats, note, note ? createdAt : null).changes) return;
    // Read after the enclosing settlement transaction commits; coalesce relay history imports.
    if (!queued && listeners.size) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        const rows = top();
        for (const listener of listeners) listener(rows);
      });
    }
  }
  return {
    record(receipt) {
      const payment = supporterPayment(receipt, issuer);
      if (payment) recordPayment(payment);
    },
    recordAnonymous({ hash, sats, message, createdAt }) {
      recordPayment({ hash, pubkey: null, sats, message, createdAt });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    top,
  };
}

/**
 * On a connect timeout nostr-tools closes the socket and then drops its onerror handler, so the
 * error ws emits for the aborted handshake had no listener and crashed the process.
 */
export class QuietWebSocket extends WebSocket {
  constructor(...args) {
    super(...args);
    this.on('error', () => {});
  }
}

// Import public receipts from before the board launched. Read each publication relay independently.
// Settlement continues writing through the same payment-hash constraint during the import.
export async function syncSupporterHistory(relays, issuer, record) {
  const pool = new SimplePool({ maxWaitForConnection: 5000, websocketImplementation: QuietWebSocket });
  const limit = 128;
  try {
    for (const relay of relays) {
      let until = Math.floor(Date.now() / 1000);
      while (until > 0) {
        const batch = await pool.querySync([relay], { kinds: [9735], authors: [issuer], '#p': [SUPPORTER_OWNER], until, limit }, { maxWait: 8000 });
        if (!batch.length) break;
        for (const event of batch) record(event);
        const oldest = Math.min(...batch.map(event => event.created_at));
        // Include the boundary second once in case two receipts share a timestamp.
        until = oldest < until ? oldest : until - 1;
        await delay(100);
      }
      pool.close([relay]);
    }
  } finally { pool.destroy(); }
}
