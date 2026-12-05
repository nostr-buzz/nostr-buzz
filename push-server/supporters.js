import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { decode } from 'light-bolt11-decoder';
import { SimplePool } from 'nostr-tools/pool';
import { verifyEvent } from 'nostr-tools/pure';

// Public NIP-05 recipient of milad@nostr.buzz. A later reassignment must not inherit the board.
export const SUPPORTER_OWNER = '5f432a9f39b58ff132fc0a4c8af10d42efd917d8076f68bb7f2f91ed7d4f6a41';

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
  db.exec(`CREATE TABLE IF NOT EXISTS supporter_payments (
    hash TEXT PRIMARY KEY, pubkey TEXT NOT NULL, sats INTEGER NOT NULL CHECK(sats > 0)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS supporter_totals (pubkey TEXT PRIMARY KEY, sats INTEGER NOT NULL) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS supporter_rank ON supporter_totals(sats DESC, pubkey);
  CREATE TRIGGER IF NOT EXISTS supporter_paid AFTER INSERT ON supporter_payments BEGIN
    INSERT INTO supporter_totals(pubkey,sats) VALUES(NEW.pubkey,NEW.sats)
    ON CONFLICT(pubkey) DO UPDATE SET sats=sats+excluded.sats;
  END;`);
  const credit = db.prepare('INSERT OR IGNORE INTO supporter_payments(hash,pubkey,sats) VALUES(?,?,?)');
  const top = db.prepare('SELECT pubkey,sats FROM supporter_totals ORDER BY sats DESC,pubkey LIMIT 100');
  return {
    record(receipt) {
      const payment = supporterPayment(receipt, issuer);
      if (payment) credit.run(payment.hash, payment.pubkey, payment.sats);
    },
    top: () => top.all(),
  };
}

// Import public receipts from before the board launched. Read each publication relay independently.
// Settlement continues writing through the same payment-hash constraint during the import.
export async function syncSupporterHistory(relays, issuer, record) {
  const pool = new SimplePool({ maxWaitForConnection: 5000 });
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
