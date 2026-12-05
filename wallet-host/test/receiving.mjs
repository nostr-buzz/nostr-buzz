import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HDKey } from '@scure/bip32';
import { finalizeEvent, generateSecretKey, getPublicKey, nip44 } from 'nostr-tools';
import { openAccounts } from '../accounts.mjs';
import { startHost } from '../server.mjs';
import { createSupervisor } from '../supervisor.mjs';
import { openVault } from '../vault.mjs';

const origin = 'https://host.example';
const off = { enabled: false, online: false, viaApps: false };
const warming = { ...off, enabled: true };
const dedicated = { ...warming, online: true };
const both = { ...dedicated, viaApps: true };
const apps = { ...both, enabled: false };

function enrollment(hostKey) {
  const account = HDKey.fromMasterSeed(randomBytes(32)).derive("m/8797555'/1'");
  const wallet = Buffer.from(account.deriveChild(0x80000000).publicKey).toString('hex');
  const ephemeral = generateSecretKey();
  const key = nip44.v2.utils.getConversationKey(ephemeral, hostKey);
  const ciphertext = nip44.v2.encrypt(JSON.stringify({ accountKey: account.privateExtendedKey }), key);
  return { wallet, transport: getPublicKey(ephemeral), ciphertext, consent: 'host-spending-v1' };
}

function appGrant(body) {
  return { ...body, client: getPublicKey(generateSecretKey()), name: 'Test app',
    paymentMode: 'blocked', allowHistory: false, allowHolds: false };
}

function fixture(t, { wrongFirstIdentity = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'host-receiving-'));
  const keyFile = join(dir, 'master');
  writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
  const vault = openVault(keyFile);
  const env = { DATA_DIR: dir, MASTER_KEY_FILE: keyFile, MAX_WALLETS: 1, PUBLIC_ORIGIN: origin, BROWSER_ORIGIN: origin };
  const workerRuntime = new URL('./fixtures/worker-runtime.mjs', import.meta.url);
  const workers = [];
  const fork = childProcess.fork;
  const mockFork = t.mock.method(childProcess, 'fork', (file, args, options) => {
    const env = wrongFirstIdentity && workers.length === 0 ? { ...options.env, TEST_WRONG_IDENTITY: '1' } : options.env;
    const child = fork(file, args, { ...options, env, execArgv: [
      ...options.execArgv, '--allow-fs-read=' + fileURLToPath(workerRuntime), '--import=' + workerRuntime.href,
    ] });
    const worker = { child, messages: [], closed: false };
    child.on('message', message => worker.messages.push(message));
    child.once('close', () => { worker.closed = true; });
    workers.push(worker);
    return child;
  });
  syncBuiltinESMExports();
  // Exercise the real request handler and NIP-98 verification entirely in memory.
  t.mock.method(Server.prototype, 'listen', function () { return this; });
  let host = startHost(env);
  t.after(async () => {
    try { await host.close(); }
    finally {
      mockFork.mock.restore();
      syncBuiltinESMExports();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const signer = generateSecretKey();
  const body = enrollment(vault.transportPubkey);
  const target = { wallet: body.wallet };
  const dbPath = join(dir, 'accounts.sqlite');
  let requestNumber = 0;
  function post(path, payload = target, key = signer, signedPath = path) {
    const url = '/wallet-host/' + path;
    const raw = Buffer.from(JSON.stringify(payload));
    const req = Readable.from([raw]);
    req.method = 'POST';
    req.url = url;
    req.socket = { remoteAddress: '127.0.0.1' };
    req.headers = { 'content-type': 'application/json' };
    if (key) {
      // Independently authorized actions in the same second need distinct event IDs.
      const tags = [['u', origin + '/wallet-host/' + signedPath], ['method', 'POST'], ['request', String(++requestNumber)],
        ['payload', createHash('sha256').update(raw).digest('hex')]];
      const event = finalizeEvent({ kind: 27235, content: '', tags, created_at: Math.floor(Date.now() / 1000) }, key);
      req.headers.authorization = 'Nostr ' + Buffer.from(JSON.stringify(event)).toString('base64');
    }
    return new Promise(resolve => host.server.emit('request', req, {
      status: 200, setHeader() {}, writeHead(status) { this.status = status; },
      end(text) { resolve({ status: this.status, body: JSON.parse(text) }); },
    }));
  }
  async function ok(...args) {
    const response = await post(...args);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  }
  async function message(index, type) {
    await t.waitFor(() => assert.ok(workers[index]?.messages.some(m => m.type === type),
      'Waiting for worker ' + index + ' to report ' + type), { timeout: 8000 });
    return workers[index];
  }
  return { post, ok, body, signer, workers, message, vault, dbPath,
    async restart() { await host.close(); host = startHost(env); },
  };
}

test('requires signed, owner-scoped requests, matching encrypted credentials and consent', async t => {
  const h = fixture(t);
  const other = generateSecretKey();
  for (const path of ['receiving/status', 'receiving/enable', 'receiving/disable']) {
    assert.equal((await h.post(path, h.body, null)).status, 401);
    assert.equal((await h.post(path, h.body, h.signer, 'list')).status, 401);
  }
  assert.deepEqual(await h.ok('receiving/status'), off);
  const otherWallet = enrollment(h.vault.transportPubkey);
  for (const change of [{ wallet: otherWallet.wallet }, { consent: '' }, { ciphertext: 'broken' },
    { ciphertext: 'a'.repeat(3001) }, { transport: getPublicKey(h.signer) }]) {
    assert.equal((await h.post('receiving/enable', { ...h.body, ...change })).status, 400);
  }
  const enabling = h.post('receiving/enable', h.body);
  const { child } = await h.message(0, 'applied');
  assert.deepEqual(await h.ok('receiving/status'), warming);
  assert.equal((await h.post('receiving/enable', { ...h.body, ciphertext: 'broken' })).status, 400);
  assert.equal((await h.post('receiving/enable', h.body, other)).status, 409);
  assert.deepEqual(await h.ok('receiving/status', h.body, other), off);
  assert.deepEqual(await h.ok('receiving/disable', h.body, other), off);
  assert.equal((await h.post('receiving/enable', otherWallet)).status, 503);
  assert.equal((await h.post('create', appGrant(otherWallet))).status, 503);
  assert.deepEqual(await h.ok('list'), { connections: [] });
  await h.message(0, 'testCheckingIdentity');
  child.kill('SIGUSR2');
  assert.deepEqual(await enabling, { status: 200, body: dedicated });
  assert.equal(h.workers.length, 1);
});

test('restores receiving alone after restart and worker loss, then fences and forgets the last credential', async t => {
  const h = fixture(t);
  const enabling = h.ok('receiving/enable', h.body);
  const first = await h.message(0, 'testCheckingIdentity');
  first.child.kill('SIGUSR2');
  assert.deepEqual(await enabling, dedicated);
  await h.restart();
  assert.ok(first.closed);
  const second = await h.message(1, 'testCheckingIdentity');
  assert.deepEqual(await h.ok('receiving/status'), warming);
  second.child.kill('SIGUSR2');
  await h.message(1, 'walletReady');
  assert.deepEqual(await h.ok('receiving/status'), dedicated);
  second.child.kill('SIGKILL');
  await t.waitFor(() => assert.ok(second.closed));
  assert.deepEqual(await h.ok('receiving/status'), warming);
  const third = await h.message(2, 'testCheckingIdentity');
  third.child.kill('SIGUSR2');
  await h.message(2, 'walletReady');
  assert.deepEqual(await h.ok('receiving/status'), dedicated);
  assert.deepEqual(await h.ok('list'), { connections: [] });
  assert.deepEqual(await Promise.all([h.ok('receiving/disable'), h.ok('receiving/disable')]), [off, off]);
  assert.ok(third.closed);
  const db = new DatabaseSync(h.dbPath, { readOnly: true });
  try { assert.deepEqual(db.prepare('SELECT capsule FROM wallets').all(), []); }
  finally { db.close(); }
  await h.restart();
  assert.deepEqual(await h.ok('receiving/status'), off);
  assert.equal(h.workers.length, 3);
});

test('Spark readiness is independent of NWC readiness and each purpose survives removal of the other', async t => {
  const h = fixture(t);
  const grant = appGrant(h.body);
  const pairing = h.ok('create', grant);
  const worker = await h.message(0, 'testCheckingIdentity');
  worker.child.kill('SIGUSR2');
  await h.message(0, 'testConnectingApp');
  assert.deepEqual(await h.ok('receiving/status'), apps);
  assert.deepEqual(await h.ok('receiving/enable', h.body), both);
  worker.child.kill('SIGUSR2');
  const { id } = await pairing;
  const before = await h.ok('list');
  assert.equal(before.connections[0].id, id);
  const other = generateSecretKey();
  assert.deepEqual(await h.ok('receiving/status', h.body, other), off);
  assert.deepEqual(await h.ok('receiving/disable', h.body, other), off);
  assert.deepEqual(await h.ok('receiving/status'), both);
  assert.deepEqual(await h.ok('receiving/disable'), apps);
  assert.deepEqual(await h.ok('list'), before);
  assert.equal(worker.messages.filter(m => m.type === 'applied').length, 1);
  assert.deepEqual(await h.ok('receiving/enable', h.body), both);
  assert.deepEqual(await h.ok('revoke', { wallet: grant.wallet, id }), { ok: true });
  assert.deepEqual(await h.ok('list'), { connections: [] });
  assert.deepEqual(await h.ok('receiving/status'), dedicated);
  assert.ok(!worker.closed);

  // Adding an app to a receiving-only wallet also reuses the capacity slot and SDK.
  const newPairing = h.ok('create', appGrant(h.body));
  await t.waitFor(() => assert.equal(worker.messages.filter(m => m.type === 'testConnectingApp').length, 2));
  worker.child.kill('SIGUSR2');
  const replacement = await newPairing;
  assert.deepEqual(await h.ok('receiving/disable'), apps);
  await h.ok('revoke', { wallet: grant.wallet, id: replacement.id });
  assert.ok(worker.closed);
  assert.deepEqual(await h.ok('receiving/status'), off);
  assert.equal(h.workers.length, 1);
});

test('bounds pending enrollment and lets the owner opt out during SDK startup', async t => {
  const h = fixture(t);
  const pending = Array.from({ length: 3 }, () => h.post('receiving/enable', h.body));
  const worker = await h.message(0, 'applied');
  assert.equal((await h.post('receiving/enable', h.body)).status, 429);
  assert.equal((await h.post('create', appGrant(h.body))).status, 429);
  assert.deepEqual(await h.ok('receiving/disable'), off);
  assert.ok(worker.closed);
  for (const request of await Promise.all(pending)) assert.equal(request.status, 409);
});

test('spent receiving authorizations survive wallet deletion and restart until signed expiry', t => {
  const h = fixture(t);
  const owner = getPublicKey(h.signer);
  const wallet = h.body.wallet;
  const path = join(dirname(h.dbPath), 'mutations.sqlite');
  const start = Math.floor(Date.now() / 1000);
  const expiresAt = start + 120; // A signature dated 60 seconds ahead is still valid then.
  const enable = { id: '1'.repeat(64), expiresAt };
  const disable = { id: '2'.repeat(64), expiresAt };
  t.mock.timers.enable({ apis: ['Date'], now: start * 1000 });
  let store = openAccounts(path, h.vault, 1);
  try {
    // Storage and the authorization must roll back together on a failed enrollment.
    assert.throws(() => store.enableReceiving(owner, h.body, enable, () => { throw Error('admission failed'); }), /admission failed/);
    store.enableReceiving(owner, h.body, enable, () => {});
    store.disableReceiving(owner, wallet, disable);
    store.close();
    store = openAccounts(path, h.vault, 1);
    t.mock.timers.setTime(expiresAt * 1000);
    assert.throws(() => store.enableReceiving(owner, h.body, enable, () => {}), { status: 409 });
    assert.equal(store.loadWallet(wallet), undefined);
    const fresh = { id: '3'.repeat(64), expiresAt: expiresAt + 60 };
    store.enableReceiving(owner, h.body, fresh, () => {});
    assert.throws(() => store.disableReceiving(owner, wallet, disable), { status: 409 });
    assert.equal(store.receivingStatus(owner, wallet).enabled, true);
    t.mock.timers.setTime(expiresAt * 1000 + 1);
    assert.throws(() => store.disableReceiving(owner, wallet, disable), { status: 401 });
    store.disableReceiving(owner, wallet, { ...fresh, id: '4'.repeat(64) });
    const reader = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM spent_receiving_requests').get().n, 2);
    } finally { reader.close(); }
  } finally { store.close(); }
});

test('wallet readiness resolves immediately on a live, already-ready app worker', async t => {
  const h = fixture(t);
  const dataDir = mkdtempSync(join(dirname(h.dbPath), 'app-worker-'));
  const store = openAccounts(join(dataDir, 'accounts.sqlite'), h.vault, 1);
  const supervisor = createSupervisor({ dataDir, loadWallet: store.loadWallet });
  const { wallet } = h.body;
  try {
    const app = store.create(getPublicKey(h.signer), appGrant(h.body), () => {});
    await supervisor.reconcile(wallet);
    const worker = await h.message(0, 'testCheckingIdentity');
    worker.child.kill('SIGUSR2');
    await h.message(0, 'testConnectingApp');
    worker.child.kill('SIGUSR2');
    await supervisor.ready(wallet, app, 2000);
    assert.equal(supervisor.online(wallet), true);
    await supervisor.ready(wallet, null, 0);
    store.enableReceiving(getPublicKey(h.signer), h.body, { id: '5'.repeat(64), expiresAt: Math.ceil(Date.now() / 1000) + 60 }, () => {});
    await supervisor.reconcileReceiving(wallet, true);
    await supervisor.receivingReady(wallet, 0);
    assert.equal(h.workers.length, 1);
  } finally {
    await supervisor.close();
    store.close();
  }
});

test('a readiness timeout keeps enrollment saved and a mismatched live identity never goes online', async t => {
  const h = fixture(t, { wrongFirstIdentity: true });
  const setTimer = globalThis.setTimeout;
  const timer = t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) =>
    setTimer(callback, ms === 28_000 ? 10 : ms, ...args));
  const response = await h.post('receiving/enable', h.body);
  timer.mock.restore();
  assert.equal(response.status, 503);
  assert.match(response.body.error, /saved/);
  assert.deepEqual(await h.ok('receiving/status'), warming);
  const retry = h.ok('receiving/enable', h.body);
  const first = await h.message(0, 'testCheckingIdentity');
  first.child.kill('SIGUSR2');
  const replacement = await h.message(1, 'testCheckingIdentity');
  assert.ok(first.closed);
  assert.ok(!first.messages.some(m => m.type === 'walletReady'));
  assert.deepEqual(await h.ok('receiving/status'), warming);
  replacement.child.kill('SIGUSR2');
  assert.deepEqual(await retry, dedicated);
});

test('upgrades a legacy app wallet with dedicated receiving off and its original capsule and grant', t => {
  const h = fixture(t);
  const owner = getPublicKey(h.signer);
  const path = join(dirname(h.dbPath), 'legacy.sqlite');
  const accounts = openAccounts(path, h.vault, 1);
  const grant = appGrant(h.body);
  accounts.create(owner, grant, () => {});
  const snapshot = accounts.loadWallet(grant.wallet);
  accounts.close();
  const legacy = new DatabaseSync(path);
  try { legacy.exec('ALTER TABLE wallets DROP COLUMN receiving'); }
  finally { legacy.close(); }
  const migrated = openAccounts(path, h.vault, 1);
  try {
    assert.deepEqual(migrated.receivingStatus(owner, grant.wallet), { enabled: false, viaApps: true });
    assert.deepEqual(migrated.loadWallet(grant.wallet), snapshot);
  } finally { migrated.close(); }
});
