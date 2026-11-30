/** Commit the reservation before calling Spark. An interrupted write stays pending until
 * the signed NWC request expires, including across process restarts. */
export function openJournal(db, grant) {
  db.exec(`CREATE TABLE IF NOT EXISTS receipts (
    grant_id TEXT NOT NULL, request TEXT NOT NULL, expires INTEGER NOT NULL, response TEXT,
    PRIMARY KEY (grant_id, request)
  );
  CREATE INDEX IF NOT EXISTS receipts_expiration ON receipts(expires)`);
  const prune = db.prepare('DELETE FROM receipts WHERE expires <= ?');
  const find = db.prepare('SELECT response FROM receipts WHERE grant_id = ? AND request = ?');
  const count = db.prepare('SELECT count(*) AS n FROM receipts WHERE grant_id = ?');
  const insert = db.prepare('INSERT INTO receipts(grant_id, request, expires) VALUES (?, ?, ?)');
  const finish = db.prepare('UPDATE receipts SET response = ? WHERE grant_id = ? AND request = ? AND response IS NULL');
  return {
    reserve(request, until) {
      db.exec('BEGIN IMMEDIATE');
      try {
        prune.run(Math.floor(Date.now() / 1000));
        const existing = find.get(grant, request);
        let result;
        if (existing) result = existing.response ? JSON.parse(existing.response) : 'pending';
        else if (count.get(grant).n >= 60) result = 'limited';
        else {
          insert.run(grant, request, until);
          result = 'reserved';
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    complete(request, response) {
      if (finish.run(JSON.stringify(response), grant, request).changes !== 1) {
        throw new Error('Wallet receipt is no longer pending.');
      }
    },
  };
}
