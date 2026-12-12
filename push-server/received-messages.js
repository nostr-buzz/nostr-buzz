import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getPublicKey } from 'nostr-tools/pure';
import { openSupporterBadges } from './supporter-badge.js';
import { openSupporterBoard, SUPPORTER_OWNER } from './supporters.js';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
export const COMMENT_LIMIT = 140;
export const MAX_REFS = 96;

// New distinct messages per owner and per admission class. Retries and late transfer IDs are free.
const outgoingLimits = {
  unregistered: { owner: 128, global: 1024 },
  registered: { owner: 128, global: 4096 },
  host: { owner: 256, global: 8192 },
};

// Also used by the browser. Even the request body carries no raw history identifiers.
function reference(owner, spark, kind, value) {
  return createHash('sha256').update(['nostr.buzz/received/v1', owner, spark, kind, value.toLowerCase()].join('/')).digest('hex');
}

export function openReceivedMessages(filename, zapKey) {
  closeSync(openSync(filename, 'a', 0o600));
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS receipts (
      payment TEXT PRIMARY KEY, owner TEXT NOT NULL, spark TEXT NOT NULL, fallback TEXT, transfer TEXT,
      note BLOB, job BLOB, paid INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, due INTEGER
    );
    CREATE TABLE IF NOT EXISTS zap_outbox (
      payment TEXT PRIMARY KEY, delivery BLOB NOT NULL, deadline INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER
    );
    CREATE TABLE IF NOT EXISTS outgoing_messages (
      owner TEXT NOT NULL, spark TEXT NOT NULL, payment TEXT NOT NULL, transfer TEXT, note BLOB NOT NULL,
      admission TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,spark,payment), UNIQUE(owner,spark,transfer)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS outgoing_class ON outgoing_messages(admission,created);
    CREATE INDEX IF NOT EXISTS outgoing_owner ON outgoing_messages(admission,owner,created);
    CREATE INDEX IF NOT EXISTS zap_due ON zap_outbox(due) WHERE due IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS receipt_fallback ON receipts(owner,spark,fallback) WHERE fallback IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS receipt_transfer ON receipts(owner,spark,transfer) WHERE transfer IS NOT NULL;
    CREATE INDEX IF NOT EXISTS receipt_due ON receipts(due) WHERE due IS NOT NULL;
    CREATE INDEX IF NOT EXISTS wallet_jobs ON receipts(spark) WHERE due IS NOT NULL;`);
  // Existing paid rows may only have opaque hashes. Pending jobs still carry the issuer's original.
  if (!db.prepare('PRAGMA table_info(receipts)').all().some(column => column.name === 'issued_hash')) {
    db.exec('ALTER TABLE receipts ADD COLUMN issued_hash BLOB');
  }
  const supporters = openSupporterBoard(db, getPublicKey(zapKey));
  const badges = openSupporterBadges(db, zapKey);
  const key = hkdfSync('sha256', zapKey, '', 'nostr.buzz/received-message-storage/v1', 32);

  function seal(value, context) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), data]);
  }
  function open(blob, context) {
    const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(blob.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8'));
  }
  const context = (row) => [row.owner, row.spark, row.payment].join('/');
  const count = db.prepare('SELECT count(*) AS n FROM receipts WHERE due IS NOT NULL');
  const walletCount = db.prepare('SELECT count(*) AS n FROM receipts WHERE due IS NOT NULL AND spark=?');
  const insert = db.prepare('INSERT INTO receipts(payment,owner,spark,fallback,note,job,created,due) VALUES (?,?,?,?,?,?,?,?)');
  const next = db.prepare('SELECT * FROM receipts WHERE due<=? ORDER BY due LIMIT 8');
  const retry = db.prepare('UPDATE receipts SET due=? WHERE payment=?');
  const enqueue = db.prepare('INSERT INTO zap_outbox(payment,delivery,deadline,due) VALUES (?,?,?,?)');
  const newDeliveries = db.prepare('SELECT * FROM zap_outbox WHERE attempts=0 AND due<=? ORDER BY due LIMIT 2');
  const retryDeliveries = db.prepare('SELECT * FROM zap_outbox WHERE attempts>0 AND due<=? ORDER BY due LIMIT 2');
  const publishing = new Set();
  const reschedule = db.prepare('UPDATE zap_outbox SET due=?, attempts=attempts+1 WHERE payment=?');
  const outstanding = db.prepare('UPDATE zap_outbox SET delivery=? WHERE payment=?');
  const delivered = db.prepare('DELETE FROM zap_outbox WHERE payment=?');
  const paid = db.prepare('UPDATE receipts SET paid=1, transfer=coalesce(?, transfer), issued_hash=coalesce(issued_hash,?) WHERE payment=?');
  const forget = db.prepare('DELETE FROM receipts WHERE payment=?');
  const finish = db.prepare('UPDATE receipts SET job=NULL,due=NULL WHERE payment=?');
  const byPayment = db.prepare('SELECT * FROM outgoing_messages WHERE owner=? AND spark=? AND payment=?');
  const byTransfer = db.prepare('SELECT payment FROM outgoing_messages WHERE owner=? AND spark=? AND transfer=?');
  const linkTransfer = db.prepare('UPDATE outgoing_messages SET transfer=? WHERE owner=? AND spark=? AND payment=?');
  const addOutgoing = db.prepare('INSERT INTO outgoing_messages(owner,spark,payment,transfer,note,admission,created) VALUES(?,?,?,?,?,?,?)');
  const usage = 'SELECT count(*) AS n FROM outgoing_messages WHERE admission=? AND created>? AND created<=?';
  const ownerUsage = db.prepare(usage + ' AND owner=?');
  const classUsage = db.prepare(usage);

  function writeOutgoing(owner, spark, { paymentHash, transferId, message }, admission) {
    const payment = reference(owner, spark, 'outgoing-hash', paymentHash);
    const transfer = transferId ? reference(owner, spark, 'outgoing-transfer', transferId) : null;
    const aad = 'outgoing/' + context({ owner, spark, payment });
    const prior = byPayment.get(owner, spark, payment);
    const linked = transfer && byTransfer.get(owner, spark, transfer);
    if (linked && linked.payment !== payment) return 'conflict';
    if (prior) {
      if (open(prior.note, aad) !== message || (transfer && prior.transfer && prior.transfer !== transfer)) return 'conflict';
      if (transfer && !prior.transfer) linkTransfer.run(transfer, owner, spark, payment);
      return 'saved';
    }
    const limits = outgoingLimits[admission];
    const now = Date.now();
    const since = now - DAY;
    if (ownerUsage.get(admission, since, now, owner).n >= limits.owner ||
        classUsage.get(admission, since, now).n >= limits.global) return 'limited';
    addOutgoing.run(owner, spark, payment, transfer, seal(message, aad), admission, now);
    return 'saved';
  }
  const inFlight = new Map();
  let issuing = 0;
  return {
    supporters,
    badges,
    // Called synchronously before invoice creation. Concurrent callbacks count toward both caps.
    reserve(spark) {
      const active = inFlight.get(spark) ?? 0;
      if (issuing >= 16 || active >= 4) return;
      if (count.get().n + issuing >= 1024 || walletCount.get(spark).n + active >= 64) return;
      issuing++;
      inFlight.set(spark, active + 1);
      return () => {
        issuing--;
        const left = inFlight.get(spark) - 1;
        if (left) inFlight.set(spark, left);
        else inFlight.delete(spark);
      };
    },
    add(owner, spark, created, message, zapText, ordinarySupport) {
      const now = Date.now();
      const payment = reference(owner, spark, 'hash', created.paymentHash);
      const aad = context({ owner, spark, payment });
      const fallback = created.sparkInvoice ? reference(owner, spark, 'invoice', created.sparkInvoice) : null;
      const job = { id: created.id, hash: created.paymentHash, fallback: created.sparkInvoice,
        ...(zapText && { zapText, invoice: created.invoice }),
        ...(ordinarySupport && { ordinarySupport }) };
      insert.run(payment, owner, spark, fallback, message ? seal(message, 'note/' + aad) : null,
        seal(job, 'job/' + aad), now, now + 3000);
    },
    // A provider outage can outlast an invoice. Only its settlement evidence can retire an unpaid job.
    async poll(status, makeDelivery) {
      const rows = next.all(Date.now());
      await Promise.all(rows.map(async row => {
        const now = Date.now();
        const age = now - row.created;
        // An invoice lives ten minutes, and whoever pays it is watching the zap window meanwhile:
        // look often until then. Later only a slow settlement is left to find.
        const retryDelay = age < MINUTE ? 5_000 : age < 10 * MINUTE ? 10_000 : age >= DAY ? 60 * MINUTE : MINUTE;
        retry.run(now + retryDelay, row.payment);
        const job = open(row.job, 'job/' + context(row));
        let result;
        try { result = await status(job, row.spark); }
        catch { /* Retry provider failures without logging private request data. */ }
        if (result?.settled) {
          const transfer = result.transferId ? reference(row.owner, row.spark, 'transfer', result.transferId) : null;
          // Publish from the outbox only after settlement and the signed event commit together.
          db.exec('BEGIN IMMEDIATE');
          try {
            if (job.zapText && !row.paid) {
              const delivery = makeDelivery(row.owner, job, result.preimage, now);
              if (row.owner === SUPPORTER_OWNER) supporters.record(delivery.receipt);
              enqueue.run(row.payment, seal(delivery, 'delivery/' + row.payment), now + DAY, now);
            } else if (!row.paid && !job.zapText && row.owner === SUPPORTER_OWNER && job.ordinarySupport) {
              // Only new support invoices carry this payload. Wallet history notes are never a public source.
              supporters.recordAnonymous({ hash: job.hash, sats: job.ordinarySupport.sats,
                message: job.ordinarySupport.message, createdAt: Math.floor(now / 1000) });
            }
            const issuedHash = row.note && !row.issued_hash ? seal(job.hash, 'issued-hash/' + context(row)) : null;
            paid.run(transfer, issuedHash, row.payment);
            if (!row.note) forget.run(row.payment);
            else if (transfer || age >= DAY) finish.run(row.payment);
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        } else if (age >= 15 * MINUTE && result?.unpaid === true) {
          if (row.paid && row.note) finish.run(row.payment);
          else forget.run(row.payment);
        }
      }));
    },
    async deliver(publish, onDeadline, retry = false) {
      const now = Date.now();
      const queue = retry ? retryDeliveries : newDeliveries;
      await Promise.all(queue.all(now).map(async row => {
        if (publishing.has(row.payment)) return;
        if (row.deadline <= now) {
          // Keep the signed receipt and its outstanding destinations available for recovery.
          reschedule.run(null, row.payment);
          onDeadline();
          return;
        }
        const aad = 'delivery/' + row.payment;
        const { receipt, relays, acknowledged } = open(row.delivery, aad);
        // While no relay has confirmed publication, a brief outage must not hide a fresh paid zap for minutes.
        const fresh = now - receipt.created_at * 1000 < 60 * MINUTE;
        const cap = fresh && !acknowledged ? 30_000 : 15 * MINUTE;
        const delay = Math.min(cap, 15_000 * 2 ** Math.min(row.attempts, 6));
        reschedule.run(Math.min(row.deadline, now + delay), row.payment);
        const remaining = new Set(relays);
        publishing.add(row.payment);
        try {
          await publish(receipt, relays, row.deadline, url => {
            if (!remaining.delete(url)) return;
            // Commit each matching ACK immediately, even while slower peers are still connected.
            if (remaining.size) outstanding.run(seal({ receipt, relays: [...remaining], acknowledged: true }, aad), row.payment);
            else delivered.run(row.payment);
          });
        } finally {
          publishing.delete(row.payment);
        }
      }));
    },
    saveOutgoing(owner, spark, fields, admission) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = writeOutgoing(owner, spark, fields, admission);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    lookup(owner, spark, refs, includeHostHashes = false) {
      if (!refs.length) return [];
      const places = refs.map(() => '?').join(',');
      // Separate indexed queries to keep a read proportional to the requested page.
      const matches = (col, table, purpose, extra = '', proof = 'NULL') =>
        `SELECT ${col} AS ref,owner,spark,payment,note,'${purpose}' AS purpose,${proof} AS proof FROM ${table}
         WHERE owner=? AND spark=? AND ${col} IN (${places}) ${extra}`;
      const queries = [
        ...['payment', 'fallback', 'transfer'].map(col => matches(col, 'receipts', 'note', 'AND paid=1 AND note IS NOT NULL',
          includeHostHashes && col !== 'payment' ? 'issued_hash' : 'NULL')),
        matches('payment', 'outgoing_messages', 'outgoing'),
        matches('transfer', 'outgoing_messages', 'outgoing'),
      ];
      return db.prepare(queries.join(' UNION ALL ')).all(...queries.flatMap(() => [owner, spark, ...refs]))
        .map(row => ({
          ref: row.ref, message: open(row.note, row.purpose + '/' + context(row)),
          ...(row.proof && { paymentHash: open(row.proof, 'issued-hash/' + context(row)) }),
        }));
    },
  };
}
