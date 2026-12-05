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
        receipt.tags.some(t => t[0] === 'anon') || !verifyEvent(receipt)) return;
    const raw = tag(receipt, 'description');
    if (!raw || Buffer.byteLength(raw) > 8192) return;
    const request = JSON.parse(raw);
    if (request.kind !== 9734 || tag(request, 'p') !== SUPPORTER_OWNER || request.tags.some(t => t[0] === 'anon') ||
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
    return { hash, pubkey: request.pubkey, sats: msats / 1000 };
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
  const credit = db.prepare('INSERT OR IGNORE INTO supporter_credits(recipient,hash,pubkey,sats) VALUES(?,?,?,?)');
  const top = db.prepare('SELECT pubkey,sats FROM supporter_balances WHERE recipient=? ORDER BY sats DESC,pubkey LIMIT 100');
  const listeners = new Set();
  let queued = false;
  return {
    record(receipt) {
      const payment = supporterPayment(receipt, issuer);
      if (!payment || !credit.run(SUPPORTER_OWNER, payment.hash, payment.pubkey, payment.sats).changes) return;
      // A settlement may still be inside its SQLite transaction. Read the board
      // after commit (or rollback) and coalesce receipts imported in one batch.
      if (!queued && listeners.size) {
        queued = true;
        queueMicrotask(() => {
          queued = false;
          const rows = top.all(SUPPORTER_OWNER);
          for (const listener of listeners) listener(rows);
        });
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    top: () => top.all(SUPPORTER_OWNER),
  };
}

// Import public receipts from before the board launched. Read each publication relay independently.
// Settlement continues writing through the same payment-hash constraint during the import.
export async function syncSupporterHistory(relays, issuer, record) {
  // ws can close a failed handshake without synchronously dispatching another error to the pool.
  const pool = new SimplePool({ maxWaitForConnection: 5000, websocketImplementation: WebSocket });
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
