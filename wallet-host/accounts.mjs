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
    CREATE TABLE IF NOT EXISTS spent_receiving_requests (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS spent_receiving_expiry ON spent_receiving_requests(expires_at);
    CREATE TABLE IF NOT EXISTS revoked (id TEXT PRIMARY KEY, owner_binding TEXT NOT NULL);`);
  if (!db.prepare('PRAGMA table_info(grants)').all().some(row => row.name === 'holds')) {
    db.exec('ALTER TABLE grants ADD COLUMN holds INTEGER NOT NULL DEFAULT 0 CHECK(holds IN (0,1))');
  }
  if (!db.prepare('PRAGMA table_info(wallets)').all().some(row => row.name === 'receiving')) {
    db.exec('ALTER TABLE wallets ADD COLUMN receiving INTEGER NOT NULL DEFAULT 0 CHECK(receiving IN (0,1))');
  }
  db.prepare('INSERT OR IGNORE INTO host VALUES(1, ?)').run(vault.transportPubkey);
  if (db.prepare('SELECT transport FROM host').get().transport !== vault.transportPubkey) {
    db.close();
    throw new Error('Wallet host storage key does not match the database.');
  }
  const owned = db.prepare('SELECT owner, receiving FROM wallets WHERE wallet=?');
  const receivingStatus = db.prepare(`SELECT receiving, EXISTS (SELECT 1 FROM grants WHERE grants.wallet=wallets.wallet) AS apps
    FROM wallets WHERE wallet=? AND owner=?`);
  const dropUnused = db.prepare(`DELETE FROM wallets WHERE wallet=? AND receiving=0
    AND NOT EXISTS (SELECT 1 FROM grants WHERE grants.wallet=wallets.wallet)`);
  const find = db.prepare('SELECT wallet, ' + publicGrant + ' FROM grants WHERE id=?');
  const pruneSpent = db.prepare('DELETE FROM spent_receiving_requests WHERE expires_at < ?');
  const spend = db.prepare('INSERT INTO spent_receiving_requests (id,expires_at) VALUES(?,?) ON CONFLICT(id) DO NOTHING');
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
  // The receipt survives deletion of the wallet's last credential. Check expiry under the
  // write lock as the body may have arrived after the initial signature check.
  function consumeReceivingRequest({ id, expiresAt }) {
    const now = Date.now() / 1000;
    if (expiresAt < now) throw new HttpError(401, 'This authorization has expired.');
    pruneSpent.run(now);
    if (!spend.run(id, expiresAt).changes) throw new HttpError(409, 'This signed request was already used. Check offline receiving status.');
  }
  function ownedWallet(owner, wallet) {
    const current = owned.get(wallet);
    if (current && current.owner !== owner) throw new HttpError(409, 'This wallet already has another hosting account.');
    return current;
  }
  function verifyCapsule(owner, { wallet, transport, ciphertext, consent }) {
    checkWallet(wallet);
    if (consent !== 'host-spending-v1' || typeof transport !== 'string' || !nostrKey.test(transport) ||
        transport === owner || typeof ciphertext !== 'string' || ciphertext.length > 3000) {
      throw new HttpError(400, 'A valid encrypted wallet key and explicit hosting consent are required.');
    }
    try {
      const credential = vault.unpack(transport, ciphertext);
      if (Object.keys(credential).length !== 1 || hostedIdentity(credential) !== wallet) throw new Error();
      return credential;
    } catch { throw new HttpError(400, 'The supplied signing key does not match the Spark wallet.'); }
  }
  function insertWallet(owner, wallet, credential, admitWallet) {
    if (db.prepare('SELECT COUNT(*) AS n FROM wallets').get().n >= maxWallets) {
      throw new HttpError(503, 'The host has reached its wallet capacity.');
    }
    admitWallet();
    db.prepare('INSERT INTO wallets (wallet,owner,capsule) VALUES (?,?,?)').run(wallet, owner, vault.seal(credential, owner + '/' + wallet));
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
      const row = db.prepare('SELECT owner,capsule,receiving FROM wallets WHERE wallet=?').get(wallet);
      if (!row) return;
      return {
        receiving: row.receiving === 1,
        credential: vault.open(row.capsule, row.owner + '/' + wallet),
        grants: list(wallet).map(grant => ({
          ...grant, signingKey: vault.serviceKey(row.owner, wallet, grant.client).toString('hex'),
        })),
      };
    },
    receivingStatus(owner, wallet) {
      checkWallet(wallet);
      const row = receivingStatus.get(wallet, owner);
      return { enabled: row?.receiving === 1, viaApps: row?.apps === 1 };
    },
    enableReceiving(owner, body, authorization, admitWallet) {
      const { wallet } = body;
      transaction(() => {
        consumeReceivingRequest(authorization);
        const credential = verifyCapsule(owner, body);
        if (!ownedWallet(owner, wallet)) insertWallet(owner, wallet, credential, admitWallet);
        db.prepare('UPDATE wallets SET receiving=1 WHERE wallet=?').run(wallet);
      });
    },
    disableReceiving(owner, wallet, authorization) {
      checkWallet(wallet);
      return transaction(() => {
        consumeReceivingRequest(authorization);
        const current = owned.get(wallet);
        if (current && current.owner !== owner) return false;
        if (current?.receiving) {
          db.prepare('UPDATE wallets SET receiving=0 WHERE wallet=?').run(wallet);
          dropUnused.run(wallet);
        }
        return true;
      });
    },
    create(owner, body, admitWallet) {
      const { wallet, client, transport, name, paymentMode, allowHistory, allowHolds = false } = body;
      if (!['blocked', 'automatic'].includes(paymentMode) ||
          typeof allowHistory !== 'boolean' || typeof allowHolds !== 'boolean' || typeof name !== 'string' || !name.trim() || name.length > 64 ||
          typeof client !== 'string' || !nostrKey.test(client) || client === owner || transport === client) {
        throw new HttpError(400, 'A separate app key, valid permissions and explicit hosting consent are required.');
      }
      try {
        ECDH.convertKey('02' + client, 'secp256k1', 'hex', 'hex', 'compressed');
      } catch { throw new HttpError(400, 'The supplied signing key does not match the Spark wallet.'); }
      const credential = verifyCapsule(owner, body);
      const id = getPublicKey(vault.serviceKey(owner, wallet, client));
      return transaction(() => {
        const current = ownedWallet(owner, wallet);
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
        if (!current) insertWallet(owner, wallet, credential, admitWallet);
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
        dropUnused.run(wallet);
        return true;
      });
    },
    close: () => db.close(),
  };
}
