import { DatabaseSync } from 'node:sqlite';
import { createHash, ECDH } from 'node:crypto';
import { getPublicKey } from 'nostr-tools';
import { hostedIdentity } from '../dist-wallet-host/index.mjs';
import { HttpError } from './http.mjs';

const nostrKey = /^[a-f0-9]{64}$/;
const sparkKey = /^(02|03)[a-f0-9]{64}$/;
const publicGrant = 'id, client, name, mode AS paymentMode, history AS allowHistory, holds AS allowHolds';

export function openAccounts(path, vault, maxWallets) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS host (singleton INTEGER PRIMARY KEY CHECK(singleton=1), transport TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS wallets (wallet TEXT PRIMARY KEY, owner TEXT NOT NULL, capsule BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY, wallet TEXT NOT NULL REFERENCES wallets(wallet), client TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('automatic', 'blocked')), history INTEGER NOT NULL CHECK(history IN (0,1))
    );
    CREATE INDEX IF NOT EXISTS grants_wallet ON grants(wallet);
    CREATE TABLE IF NOT EXISTS revoked (id TEXT PRIMARY KEY, owner_binding TEXT NOT NULL);`);
  if (!db.prepare('PRAGMA table_info(grants)').all().some(row => row.name === 'holds')) {
    db.exec('ALTER TABLE grants ADD COLUMN holds INTEGER NOT NULL DEFAULT 0 CHECK(holds IN (0,1))');
  }
  db.prepare('INSERT OR IGNORE INTO host VALUES(1, ?)').run(vault.transportPubkey);
  if (db.prepare('SELECT transport FROM host').get().transport !== vault.transportPubkey) {
    db.close();
    throw new Error('Wallet host storage key does not match the database.');
  }
  const owned = db.prepare('SELECT owner FROM wallets WHERE wallet=?');
  const find = db.prepare('SELECT wallet, ' + publicGrant + ' FROM grants WHERE id=?');
  const grants = db.prepare('SELECT ' + publicGrant + ' FROM grants WHERE wallet=? ORDER BY name,id');
  const scope = db.prepare(`SELECT w.owner,w.wallet,g.id,g.client,g.mode AS paymentMode,g.history
    FROM wallets w JOIN grants g ON g.wallet=w.wallet WHERE w.wallet=? AND g.id=?`);

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function checkWallet(wallet) {
    if (typeof wallet !== 'string' || !sparkKey.test(wallet)) throw new HttpError(400, 'Invalid Spark wallet identity.');
  }
  function list(wallet) {
    return grants.all(wallet).map(row => ({ ...row, allowHistory: row.allowHistory === 1, allowHolds: row.allowHolds === 1 }));
  }

  return {
    wallets: () => db.prepare('SELECT wallet FROM wallets').all().map(row => row.wallet),
    grantScope(wallet, id) {
      const row = scope.get(wallet, id);
      if (row) return { ...row, allowHistory: row.history === 1 };
    },
    list(owner, wallet) {
      checkWallet(wallet);
      return owned.get(wallet)?.owner === owner ? list(wallet) : [];
    },
    loadWallet(wallet) {
      const row = db.prepare('SELECT owner,capsule FROM wallets WHERE wallet=?').get(wallet);
      if (!row) return;
      return {
        credential: vault.open(row.capsule, row.owner + '/' + wallet),
        grants: list(wallet).map(grant => ({
          ...grant, signingKey: vault.serviceKey(row.owner, wallet, grant.client).toString('hex'),
        })),
      };
    },
    create(owner, body, admitWallet) {
      const { wallet, client, transport, ciphertext, name, paymentMode, allowHistory, allowHolds = false, consent } = body;
      checkWallet(wallet);
      if (consent !== 'host-spending-v1' || !['blocked', 'automatic'].includes(paymentMode) ||
          typeof allowHistory !== 'boolean' || typeof allowHolds !== 'boolean' || typeof name !== 'string' || !name.trim() || name.length > 64 ||
          typeof client !== 'string' || !nostrKey.test(client) || typeof transport !== 'string' || !nostrKey.test(transport) ||
          client === owner || transport === client || transport === owner || typeof ciphertext !== 'string' || ciphertext.length > 3000) {
        throw new HttpError(400, 'A separate app key, valid permissions and explicit hosting consent are required.');
      }
      let credential;
      try {
        ECDH.convertKey('02' + client, 'secp256k1', 'hex', 'hex', 'compressed');
        credential = vault.unpack(transport, ciphertext);
        if (Object.keys(credential).length !== 1 || hostedIdentity(credential) !== wallet) throw new Error();
      } catch { throw new HttpError(400, 'The supplied signing key does not match the Spark wallet.'); }
      const id = getPublicKey(vault.serviceKey(owner, wallet, client));
      return transaction(() => {
        const current = owned.get(wallet);
        if (current && current.owner !== owner) throw new HttpError(409, 'This wallet already has another hosting account.');
        if (db.prepare('SELECT 1 FROM revoked WHERE id=?').get(id)) throw new HttpError(409, 'This connection was revoked. Create a new app key.');
        const existing = find.get(id);
        if (existing) {
          if (existing.wallet !== wallet || existing.client !== client || existing.name !== name.trim() ||
              existing.paymentMode !== paymentMode || existing.allowHistory !== Number(allowHistory) || existing.allowHolds !== Number(allowHolds)) {
            throw new HttpError(409, 'The existing connection has different permissions.');
          }
          return id;
        }
        if (db.prepare('SELECT 1 FROM grants WHERE client=?').get(client)) throw new HttpError(409, 'Use a new app key.');
        if (!current) {
          if (db.prepare('SELECT COUNT(*) AS n FROM wallets').get().n >= maxWallets) {
            throw new HttpError(503, 'The host has reached its wallet capacity.');
          }
          admitWallet();
          db.prepare('INSERT INTO wallets VALUES (?,?,?)').run(wallet, owner, vault.seal(credential, owner + '/' + wallet));
        }
        if (db.prepare('SELECT COUNT(*) AS n FROM grants WHERE wallet=?').get(wallet).n >= 16) {
          throw new HttpError(409, 'This wallet already has 16 hosted connections.');
        }
        db.prepare('INSERT INTO grants (id,wallet,client,name,mode,history,holds) VALUES(?,?,?,?,?,?,?)')
          .run(id, wallet, client, name.trim(), paymentMode, Number(allowHistory), Number(allowHolds));
        return id;
      });
    },
    revoke(owner, wallet, id) {
      checkWallet(wallet);
      if (typeof id !== 'string' || !nostrKey.test(id)) throw new HttpError(400, 'Invalid connection.');
      return transaction(() => {
        const binding = createHash('sha256').update([owner, wallet, id].join('/')).digest('hex');
        if (owned.get(wallet)?.owner !== owner || find.get(id)?.wallet !== wallet) {
          return db.prepare('SELECT owner_binding FROM revoked WHERE id=?').get(id)?.owner_binding === binding;
        }
        db.prepare('INSERT INTO revoked VALUES(?,?)').run(id, binding);
        db.prepare('DELETE FROM grants WHERE id=?').run(id);
        db.prepare('DELETE FROM wallets WHERE wallet=? AND NOT EXISTS (SELECT 1 FROM grants WHERE wallet=?)').run(wallet, wallet);
        return true;
      });
    },
    close: () => db.close(),
  };
}
