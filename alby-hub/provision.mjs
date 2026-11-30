import { ECDH, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { HttpError, readSignedPost } from './http.mjs';

// Alby Hub v1.24.8: frontend/src/screens/subwallets/NewSubwallet.tsx and http/http_service.go.
const scopes = ['get_balance', 'get_info', 'list_transactions', 'lookup_invoice', 'make_invoice', 'notifications', 'pay_invoice'];
const backends = new Set(['LDK', 'LND', 'PHOENIX', 'BARK', 'CLN']);
const freeLimit = 3;
const base = '/api/alby/';
const unavailable = () => new HttpError(503, 'Alby Hub is unavailable. Retry with the same pairing key.');

function validPubkey(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) return false;
  try {
    ECDH.convertKey('02' + key, 'secp256k1', 'hex', 'hex', 'compressed');
    return true;
  } catch {
    return false;
  }
}

function origin(value, privateHub = false) {
  const url = new URL(value);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || (privateHub && url.hostname === 'hub');
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('Expected an HTTPS origin or a local HTTP origin.');
  return url.origin;
}

function relayUrls(info) {
  const urls = info.relays?.map(relay => relay.url);
  if (!Array.isArray(urls) || !urls.length || !urls.every(value => {
    if (typeof value !== 'string' || !URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'wss:' && !url.username && !url.password;
  })) throw new HttpError(503, 'Configure secure NWC relays on the Hub.');
  return urls;
}

/**
 * POST /api/alby/create {appPubkey}, /status {}, /revoke {appPubkey}.
 * The browser persists the random pairing secret locally before submitting its public key.
 * The database is private to this provisioner and must survive restarts. Never point it at Hub's database.
 */
export function createProvisionServer({
  publicOrigin, hubOrigin = 'http://127.0.0.1:18081', tokenFile, database,
  registration = 'open', browserOrigin = publicOrigin,
}) {
  publicOrigin = origin(publicOrigin);
  browserOrigin = origin(browserOrigin);
  hubOrigin = origin(hubOrigin, true);
  if (!database || !isAbsolute(database) || !tokenFile || !isAbsolute(tokenFile) || !['closed', 'open'].includes(registration)) {
    throw new Error('Invalid Alby provisioner configuration.');
  }
  const db = new DatabaseSync(database);
  try {
    // Hold a single writer lease across asynchronous Hub requests, including quota checks.
    db.exec(`PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS subwallets (
        owner TEXT PRIMARY KEY, client TEXT NOT NULL UNIQUE, binding TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL, hubId INTEGER, wallet TEXT
      );
      COMMIT`);
  } catch (error) {
    db.close();
    throw error;
  }
  const byOwner = db.prepare('SELECT * FROM subwallets WHERE owner = ?');
  const pendingOthers = db.prepare(`SELECT COUNT(*) AS n FROM subwallets WHERE hubId IS NULL AND owner != ?
    AND client NOT IN (SELECT value FROM json_each(?))`);

  async function hub(path, method = 'GET', body, allowMissing = false) {
    try {
      // Open the path for each privileged request so an atomic JWT rotation takes effect immediately.
      const token = readFileSync(tokenFile, 'utf8').trim();
      if (!token || /\s/.test(token)) throw unavailable();
      const response = await fetch(hubOrigin + '/api' + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      if (allowMissing && response.status === 404 && (await response.json()).message === 'App not found') return null;
      if (response.status === 429) throw new HttpError(429, 'Alby Hub is busy. Retry with the same pairing key.');
      if (method === 'PATCH' && response.status === 204) return;
      if (response.status !== 200 || method === 'PATCH') throw unavailable();
      const data = await response.json();
      if (!data || typeof data !== 'object') throw unavailable();
      return data;
    } catch (error) {
      // Upstream error bodies can contain administrator or connection details.
      throw error instanceof HttpError ? error : unavailable();
    }
  }

  async function authorizeCreation(owner, info) {
    if (!['v1.24.8', '1.24.8'].includes(info.version) || info.running !== true || info.setupCompleted !== true ||
        info.unlocked !== true || !backends.has(info.backendType)) {
      throw new HttpError(503, 'The supported Hub node must be set up and unlocked.');
    }
    relayUrls(info);
    const query = new URLSearchParams({ limit: String(freeLimit), filters: JSON.stringify({ subWallets: true }) });
    const { totalCount, apps } = await hub('/apps?' + query);
    if (!Number.isSafeInteger(totalCount) || totalCount < 0 || !Array.isArray(apps) ||
        apps.length !== Math.min(totalCount, freeLimit) || !apps.every(app => validPubkey(app?.appPubkey))) throw unavailable();
    // Count unresolved reservations once, including a POST still committing after our timeout.
    const visible = JSON.stringify(apps.map(app => app.appPubkey));
    if (totalCount + pendingOthers.get(owner, visible).n < freeLimit) return;
    const me = info.albyAccountConnected === true && await hub('/alby/me');
    if (typeof me?.subscription?.plan_code !== 'string' || !me.subscription.plan_code.trim()) {
      throw new HttpError(403, 'The Hub has reached its free subwallet limit. A linked Alby plan is required.');
    }
  }

  function verifyBinding(row, app) {
    if (app.appPubkey !== row.client || app.isolated !== true || !validPubkey(app.walletPubkey) ||
        !Number.isSafeInteger(app.id) || app.id <= 0 || app.metadata?.app_store_app_id !== 'uncle-jim' ||
        app.metadata?.nostr_buzz_binding !== row.binding ||
        (row.hubId !== null && (row.hubId !== app.id || row.wallet !== app.walletPubkey))) {
      throw new HttpError(409, 'The Hub app does not match this account’s isolated subwallet.');
    }
  }

  async function dispatch(owner, action, body) {
    const isStatus = action === 'status';
    const keys = Object.keys(body);
    if (isStatus ? keys.length !== 0 : keys.length !== 1 || !validPubkey(body.appPubkey) || body.appPubkey === owner) {
      throw new HttpError(400, isStatus ? 'Status expects an empty object.' : 'Supply a separate NWC appPubkey.');
    }
    let row = byOwner.get(owner);
    if (row && !isStatus && row.client !== body.appPubkey) throw new HttpError(409, 'This account is bound to another pairing key.');
    if (!row && isStatus) return { state: 'none' };
    if (!row && action === 'revoke') throw new HttpError(404, 'No subwallet for this account.');
    const client = row?.client ?? body.appPubkey;
    const path = '/apps/' + client;
    const fresh = !row;
    let info;
    if (fresh && registration === 'closed') throw new HttpError(403, 'Subwallet registration is closed.');
    if (action === 'revoke' && row.state !== 'revoked') {
      // Record intent even if Hub is down or a previous create is still settling.
      db.prepare("UPDATE subwallets SET state='revoking' WHERE owner=?").run(owner);
      row = byOwner.get(owner);
    }
    let app = await hub(path, 'GET', undefined, true);
    if (fresh && (app || db.prepare('SELECT 1 FROM subwallets WHERE client=?').get(client))) {
      throw new HttpError(409, 'Choose an unused pairing key.');
    }
    if (!app && (fresh || row.state === 'creating')) {
      if (action !== 'create') return { state: 'creating', appPubkey: client };
      if (registration === 'closed') throw new HttpError(403, 'Subwallet registration is closed.');
      info = await hub('/info');
      await authorizeCreation(owner, info);
      if (fresh) {
        // Commit ownership before POST. A restart reconciles using the same unique public key and binding.
        db.prepare("INSERT INTO subwallets(owner,client,binding,state) VALUES (?,?,?,'creating')").run(owner, client, randomUUID());
        row = byOwner.get(owner);
      }
      try {
        await hub('/apps', 'POST', {
          name: 'nostr.buzz ' + row.binding, pubkey: client, isolated: true, scopes,
          metadata: { app_store_app_id: 'uncle-jim', nostr_buzz_binding: row.binding },
        });
      } catch (error) {
        // Hub's rate limiter rejects before its create handler. Other failures can occur after commit.
        if (fresh && error instanceof HttpError && error.status === 429) db.prepare('DELETE FROM subwallets WHERE owner=?').run(owner);
        throw error;
      }
      app = await hub(path);
    }
    if (!app) {
      if (row.state === 'revoked') return { state: 'revoked', appPubkey: client };
      if (row.state === 'revoking') throw new HttpError(503, 'Revocation is pending confirmation. Check the Hub and retry status.');
      throw new HttpError(409, 'The recorded subwallet is missing from this Hub.');
    }
    verifyBinding(row, app);
    if (row.state === 'revoking' || row.state === 'revoked') {
      // Deleting an isolated app can erase its balance attribution. Expire financial scopes and remove notifications.
      const revoked = app => app.scopes?.length === 1 && app.scopes[0] === 'get_info' && Date.parse(app.expiresAt) < Date.now();
      if (!revoked(app)) {
        await hub(path, 'PATCH', { scopes: ['get_info'], expiresAt: '2000-01-01T00:00:00Z' });
        app = await hub(path);
        verifyBinding(row, app);
        if (!revoked(app)) throw new HttpError(503, 'The Hub has not confirmed revocation.');
      }
      if (row.state !== 'revoked') db.prepare("UPDATE subwallets SET state='revoked', hubId=?, wallet=? WHERE owner=?").run(app.id, app.walletPubkey, owner);
      return { state: 'revoked', appPubkey: client };
    }
    if (!Array.isArray(app.scopes) || app.scopes.length !== scopes.length || !scopes.every(s => app.scopes.includes(s)) ||
        (app.expiresAt != null && !(Date.parse(app.expiresAt) > Date.now()))) {
      throw new HttpError(409, 'The Hub app’s permissions have changed. Review them in Alby Hub.');
    }
    info ??= await hub('/info');
    const relays = relayUrls(info);
    if (row.state !== 'active') db.prepare("UPDATE subwallets SET state='active', hubId=?, wallet=? WHERE owner=?").run(app.id, app.walletPubkey, owner);
    return { state: 'active', appPubkey: client, walletPubkey: app.walletPubkey, relayUrls: relays };
  }

  let tail = Promise.resolve();
  let queued = 0;
  let channelCount;
  let channelCheckAfter = 0;
  async function respond(owner, action, body) {
    const result = await dispatch(owner, action, body);
    if (result.state === 'active' || result.state === 'none') {
      // Only disclose a count. Channel details and balances belong to the Hub administrator.
      if (Date.now() >= channelCheckAfter) {
        const channels = await hub('/channels').catch(() => null);
        channelCount = Array.isArray(channels) ? channels.length : undefined;
        channelCheckAfter = Date.now() + 30_000;
      }
      if (channelCount !== undefined) result.channelCount = channelCount;
    }
    return result;
  }
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    try {
      if (![base + 'create', base + 'status', base + 'revoke'].includes(req.url)) throw new HttpError(404, 'Unknown endpoint.');
      if (req.headers.origin) {
        if (req.headers.origin !== browserOrigin) throw new HttpError(403, 'Origin is not allowed.');
        res.setHeader('Access-Control-Allow-Origin', browserOrigin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.writeHead(204).end();
        return;
      }
      const { owner, body } = await readSignedPost(req, publicOrigin + req.url);
      if (queued >= 12) throw new HttpError(429, 'Provisioner busy. Retry shortly.');
      queued++;
      const task = tail.then(() => respond(owner, req.url.slice(base.length), body));
      tail = task.catch(() => {}).finally(() => { queued--; });
      res.end(JSON.stringify(await task));
    } catch (error) {
      const safe = error instanceof HttpError ? error : unavailable();
      res.writeHead(safe.status).end(JSON.stringify({ error: safe.message }));
    }
  });
  server.once('close', () => { void tail.then(() => db.close()); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const server = createProvisionServer({
    publicOrigin: env.ALBY_PUBLIC_ORIGIN, hubOrigin: env.ALBY_HUB_ORIGIN, browserOrigin: env.ALBY_BROWSER_ORIGIN,
    tokenFile: env.ALBY_HUB_TOKEN_FILE,
    database: env.ALBY_PROVISION_DB, registration: env.ALBY_REGISTRATION,
  });
  server.listen(Number(env.ALBY_PROVISION_PORT ?? 18082), env.ALBY_PROVISION_BIND ?? '127.0.0.1');
}
