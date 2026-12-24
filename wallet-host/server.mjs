import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openAccounts } from './accounts.mjs';
import { HttpError, readSignedPost } from './http.mjs';
import { historyBridge } from './history.mjs';
import { createSupervisor } from './supervisor.mjs';
import { openVault } from './vault.mjs';

const base = '/wallet-host/';
const posts = ['create', 'list', 'revoke', 'receiving/status', 'receiving/enable', 'receiving/disable'];
const paths = new Set(['config', 'health', ...posts].map(name => base + name));
const relay = 'wss://relay.getalby.com/v1';

/** An IPv4 address, or the /64 an IPv6 address sits in: one customer holds all of a /64. */
export function network(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (isIP(address) !== 6) return address;
  const [head, tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':') + '::/64';
}

function origin(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== value || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new Error('The wallet host requires an explicit HTTPS origin.');
  }
  return value;
}

export function startHost(env) {
  const publicOrigin = origin(env.PUBLIC_ORIGIN);
  const browserOrigin = origin(env.BROWSER_ORIGIN);
  const maxWallets = Number(env.MAX_WALLETS ?? 32);
  if (!Number.isSafeInteger(maxWallets) || maxWallets < 1) throw new Error('Invalid wallet capacity.');
  const vault = openVault(env.MASTER_KEY_FILE, env.HOST_HISTORY_URL);
  const accounts = openAccounts(join(env.DATA_DIR, 'accounts.sqlite'), vault, maxWallets);
  const supervisor = createSupervisor({ dataDir: env.DATA_DIR, loadWallet: accounts.loadWallet, history: historyBridge(accounts, vault),
    log: line => console.log(new Date().toISOString(), line) });
  const creations = new Map();
  const enrollments = new Map();
  let pending = 0;
  let stopping = false;
  function admitWallet(req, owner) {
    // nginx-proxy sets X-Real-IP. Only distinct new wallets consume this allowance.
    const ip = req.headers['x-real-ip'];
    const address = network(typeof ip === 'string' && isIP(ip) ? ip : req.socket.remoteAddress ?? '');
    const at = Date.now();
    for (const [key, window] of enrollments) if (window.until <= at) enrollments.delete(key);
    const keys = [owner, 'ip/' + address];
    if (keys.some(key => (enrollments.get(key)?.count ?? 0) >= 8)) {
      throw new HttpError(429, 'Too many new wallet enrollments. Try again in an hour.');
    }
    for (const key of keys) {
      const window = enrollments.get(key) ?? { count: 0, until: at + 3_600_000 };
      window.count++;
      enrollments.set(key, window);
    }
  }

  function receivingStatus(owner, wallet) {
    const { enabled, viaApps } = accounts.receivingStatus(owner, wallet);
    return { enabled, online: (enabled || viaApps) && supervisor.online(wallet), viaApps };
  }

  async function handle(req, res) {
    if (!paths.has(req.url)) throw new HttpError(404, 'Unknown endpoint.');
    if (req.headers.origin !== undefined) {
      if (req.headers.origin !== browserOrigin) throw new HttpError(403, 'Origin is not allowed.');
      res.setHeader('Access-Control-Allow-Origin', browserOrigin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.writeHead(204).end();
      return;
    }
    const path = req.url.slice(base.length);
    // `offline` counts wallets that are not serving. The status page alerts on it: a wallet off its
    // relay answers no app, while this process and its workers still look alive.
    if (req.method === 'GET' && path === 'health') return { ok: !stopping, offline: supervisor.offline() };
    if (req.method === 'GET' && path === 'config') return { transportPubkey: vault.transportPubkey, historyReaderPubkey: vault.historyReaderPubkey };
    if (req.method !== 'POST' || !posts.includes(path)) throw new HttpError(405, 'Unsupported method.');
    if (stopping) throw new HttpError(503, 'The wallet host is restarting. Retry shortly.');
    const { owner, body, authorization } = await readSignedPost(req, publicOrigin + req.url);
    const wallet = body.wallet;
    if (path === 'receiving/status') return receivingStatus(owner, wallet);
    if (path === 'receiving/disable') {
      // Also fence an in-flight last-purpose removal on an authenticated retry.
      if (accounts.disableReceiving(owner, wallet, authorization)) await supervisor.reconcileReceiving(wallet, false);
      return receivingStatus(owner, wallet);
    }
    if (path === 'list') return { connections: accounts.list(owner, wallet) };
    if (path === 'revoke') {
      // A repeated, authenticated revocation also waits for the worker to acknowledge it.
      if (accounts.revoke(owner, wallet, body.id)) await supervisor.reconcile(wallet);
      return { ok: true };
    }
    if (pending >= 16 || (creations.get(owner) ?? 0) >= 3) throw new HttpError(429, 'The wallet host is busy. Retry shortly.');
    pending++;
    creations.set(owner, (creations.get(owner) ?? 0) + 1);
    try {
      if (path === 'receiving/enable') {
        accounts.enableReceiving(owner, body, authorization, () => admitWallet(req, owner));
        await supervisor.reconcileReceiving(wallet, true);
        await supervisor.receivingReady(wallet, 28_000).catch(() => {});
        const status = receivingStatus(owner, wallet);
        if (!status.enabled) throw new HttpError(409, 'Offline receiving was disabled.');
        if (!status.online) throw new HttpError(503, 'Offline receiving is saved. Retry to finish connecting to Spark.');
        return status;
      }
      const id = accounts.create(owner, body, () => admitWallet(req, owner));
      await supervisor.reconcile(wallet);
      try {
        if (await supervisor.ready(wallet, id, 28_000) === false) throw new Error();
      } catch { throw new HttpError(503, 'Your connection is saved. Retry to finish connecting to Spark and the wallet relay.'); }
      if (!accounts.list(owner, wallet).some(g => g.id === id)) throw new HttpError(409, 'The connection was revoked.');
      return { id, relay };
    } finally {
      pending--;
      const remaining = creations.get(owner) - 1;
      if (remaining) creations.set(owner, remaining);
      else creations.delete(owner);
    }
  }
  const server = createServer({ requestTimeout: 12_000, headersTimeout: 8_000, maxHeaderSize: 12_288 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const result = await handle(req, res);
      if (!res.writableEnded) res.end(JSON.stringify(result));
    } catch (err) {
      const safe = err instanceof HttpError ? err : new HttpError(503, 'The wallet host could not finish this request. Retry shortly.');
      // A refused change left no trace before, so a user's "it does not work" could not be traced.
      // Only the path, the status and the host's own text are logged: never the request or the error's text.
      if (paths.has(req.url) && req.method === 'POST') {
        console.log(new Date().toISOString(), `request ${req.url.slice(base.length)} refused ${safe.status}: ` +
          (err instanceof HttpError ? safe.message : 'unexpected ' + (err?.name ?? 'error')));
      }
      if (!res.headersSent) res.writeHead(safe.status);
      res.end(JSON.stringify({ error: safe.message }));
    }
  });
  server.maxConnections = 128;
  server.listen(Number(env.PORT ?? 8788), env.BIND ?? '0.0.0.0');
  for (const wallet of accounts.wallets()) void supervisor.reconcile(wallet).catch(() => {});
  async function close() {
    if (stopping) return;
    stopping = true;
    const closed = new Promise(resolve => server.close(resolve));
    await supervisor.close();
    await closed;
    accounts.close();
  }
  return { server, close };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.umask(0o077);
  const host = startHost(process.env);
  const shutdown = () => { void host.close().then(() => process.exit(0), () => process.exit(1)); };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
