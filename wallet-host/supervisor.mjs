import { fork } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const workerFile = join(import.meta.dirname, 'worker.mjs');
const root = resolve(import.meta.dirname, '..');
const walletKey = /^(02|03)[a-f0-9]{64}$/;
const ackTimeout = 6000;
const failed = () => new Error('Hosted wallet worker unavailable.');

function deadline(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(failed()), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function launch(wallet, dataDir) {
  const cwd = join(dataDir, 'workers', wallet);
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const databases = [join(dataDir, 'receipts.sqlite'), join(cwd, 'lease.sqlite')];
  const files = databases.flatMap(db => ['', '-wal', '-shm', '-journal'].map(suffix => db + suffix));
  const readable = [workerFile, join(import.meta.dirname, 'journal.mjs'), join(root, 'dist-wallet-host'),
    join(root, 'package.json'), join(root, 'node_modules'), ...files];
  // Supply only runtime dependencies and the receipt/lease files. Never inherit
  // server secrets, preload/inspector options, or SDK output streams.
  return fork(workerFile, [], {
    cwd, env: { NODE_ENV: 'production' }, serialization: 'advanced',
    execArgv: ['--permission', ...readable.map(p => '--allow-fs-read=' + p),
      ...files.map(p => '--allow-fs-write=' + p)],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
}

/** loadWallet synchronously reads the most recent committed snapshot. Call reconcile after each commit. */
export function createSupervisor({ dataDir, loadWallet, history, log = () => {} }) {
  // Workers send no output of their own (it could carry secrets), so their life is told here:
  // only the start of a wallet's or a connection's public key, and what happened to it.
  const tell = (state, text) => log(`wallet ${state.wallet.slice(0, 10)} ${text}`);
  dataDir = realpathSync(dataDir);
  // Two HTTP supervisors could otherwise acknowledge one another's stale workers.
  const lease = new DatabaseSync(join(dataDir, 'supervisor.lock'));
  try {
    lease.exec('BEGIN EXCLUSIVE');
  } catch {
    lease.close();
    throw new Error('Could not acquire the wallet supervisor lease.');
  }
  const states = new Map();
  let closed = false;

  function notify(state) {
    for (const waiter of state.waiters) {
      const walletLevel = waiter.id === null;
      const active = walletLevel ? state.receiving || state.ids.size > 0 : state.ids.has(waiter.id);
      if (closed || (!state.sync && !active)) {
        waiter.finish(new Error('Hosted connection is inactive.'));
      } else if (!state.sync && (walletLevel ? online(state.wallet) : state.ready.has(waiter.id))) {
        waiter.finish();
      }
    }
  }

  function retry(state) {
    if (closed || state.retry || states.get(state.wallet) !== state) return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(state.failures++, 6));
    state.retry = setTimeout(() => {
      state.retry = undefined;
      void reconcile(state.wallet).catch(() => {});
    }, delay);
  }

  function start(state) {
    const child = launch(state.wallet, dataDir);
    const stopped = Promise.withResolvers();
    const worker = { child, stopped: stopped.promise, historyCalls: 0 };
    state.worker = worker;
    tell(state, 'worker started');
    function fence() {
      if (state.worker !== worker || worker.stopping) return;
      state.walletReady = false;
      state.ready.clear();
      worker.ack?.reject(failed());
      worker.stopping = true;
      child.kill('SIGKILL');
    }
    const watchdog = setTimeout(fence, 30_000);
    const started = Date.now();
    child.on('message', message => {
      if (state.worker !== worker || worker.stopping) return;
      if (message?.type === 'heartbeat') {
        watchdog.refresh();
        if ((state.ready.size || (state.receiving && state.walletReady)) && Date.now() - started >= 60_000) state.failures = 0;
        return;
      }
      if (message?.revision !== state.revision) return;
      if (message.type === 'history') {
        const { revision, call, id } = message;
        const current = () => !closed && !state.dirty && !state.sync && state.worker === worker && !worker.stopping &&
          state.revision === revision && state.ids.has(id) && child.connected;
        if (!Number.isSafeInteger(call) || !current() || worker.historyCalls >= 32 || !history) return;
        worker.historyCalls++;
        void history(state.wallet, message, current, state.epoch.signal).catch(() => []).then(hits => {
          if (current()) child.send({ type: 'historyResult', revision, call, hits }, () => {});
        }).finally(() => { worker.historyCalls--; });
        return;
      } else if (message.type === 'applied') {
        state.walletReady = message.walletReady === true;
        state.ready = new Set(message.ready.filter(id => state.ids.has(id)));
        worker.ack?.resolve();
      } else if (message.type === 'walletReady') {
        state.walletReady = true;
        tell(state, 'on Spark');
      } else if (state.ids.has(message.id)) {
        if (message.type === 'ready') {
          state.ready.add(message.id);
          tell(state, `connection ${message.id.slice(0, 8)} on its relay`);
        } else if (message.type === 'offline') {
          state.ready.delete(message.id);
          tell(state, `connection ${message.id.slice(0, 8)} off its relay`);
        }
      }
      notify(state);
    });
    child.on('error', fence);
    child.once('disconnect', fence);
    child.once('close', (code, signal) => {
      tell(state, `worker stopped (${worker.stopping ? 'by the host' : signal ?? 'exit ' + code})`);
      clearTimeout(watchdog);
      state.worker = undefined;
      state.walletReady = false;
      state.ready.clear();
      worker.ack?.reject(failed());
      stopped.resolve();
      if (state.receiving || state.ids.size) retry(state);
    });
    return worker;
  }

  async function stop(worker) {
    if (!worker) return;
    worker.stopping = true;
    worker.child.kill('SIGKILL');
    // A missing ACK can only be replaced by confirmed process death.
    await deadline(worker.stopped, ackTimeout);
  }

  async function apply(state) {
    let snapshot;
    state.walletReady = false;
    try {
      snapshot = loadWallet(state.wallet);
      state.receiving = snapshot?.receiving === true;
      state.ids = new Set(snapshot?.grants.map(g => g.id));
    } catch {
      // A failed storage/decryption read must never leave stale grants serving.
      state.receiving = false;
      state.ids.clear();
      await stop(state.worker);
      retry(state);
      throw failed();
    }
    state.ready.clear();
    if (!state.receiving && !state.ids.size) {
      clearTimeout(state.retry);
      state.retry = undefined;
      await stop(state.worker);
      return;
    }
    if (state.retry && !state.worker) return;
    const first = !state.worker;
    let worker;
    try {
      worker = state.worker ?? start(state);
      const ack = Promise.withResolvers();
      worker.ack = ack;
      const applied = deadline(ack.promise, ackTimeout);
      const message = { revision: ++state.revision, grants: snapshot.grants };
      if (first) Object.assign(message, { wallet: state.wallet, credential: snapshot.credential, dataDir, parentPid: process.pid });
      try {
        worker.child.send(message, error => { if (error) ack.reject(failed()); });
      } catch { ack.reject(failed()); }
      await applied;
    } catch {
      await stop(worker);
      retry(state);
      // The old permissions have been fenced by process death. ready() waits for recovery.
    } finally {
      if (worker) worker.ack = undefined;
    }
  }

  async function reconcile(wallet) {
    if (closed || typeof wallet !== 'string' || !walletKey.test(wallet)) throw failed();
    let state = states.get(wallet);
    if (!state) {
      state = { wallet, ids: new Set(), ready: new Set(), waiters: new Set(), revision: 0, failures: 0 };
      states.set(wallet, state);
    }
    state.dirty = true;
    state.epoch?.abort();
    state.epoch = new AbortController();
    state.sync ??= Promise.resolve().then(async () => {
      try {
        while (state.dirty && !closed) {
          state.dirty = false;
          await apply(state);
        }
      } finally {
        state.sync = undefined;
        notify(state);
        if (!state.worker && !state.receiving && !state.ids.size && !state.retry) states.delete(wallet);
      }
    });
    return state.sync;
  }

  function ready(wallet, id, timeoutMs = 30_000) {
    const state = states.get(wallet);
    if (closed || !state || !Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) {
      return Promise.reject(failed());
    }
    return new Promise((resolve, reject) => {
      const waiter = { id, finish(error) {
        clearTimeout(timer);
        state.waiters.delete(waiter);
        if (error) reject(error);
        else resolve();
      } };
      const timer = setTimeout(() => waiter.finish(new Error('Hosted wallet readiness timed out.')), timeoutMs);
      state.waiters.add(waiter);
      notify(state);
    });
  }

  async function close() {
    closed = true;
    await Promise.all(Array.from(states.values(), async state => {
      state.epoch?.abort();
      clearTimeout(state.retry);
      notify(state);
      await stop(state.worker);
      await state.sync?.catch(() => {});
    }));
    states.clear();
    if (lease.isOpen) lease.close();
  }

  function online(wallet) {
    const state = states.get(wallet);
    return Boolean(!closed && state?.walletReady && !state.sync && state.worker && !state.worker.stopping);
  }

  /** Wallets that should be serving but are not on Spark, or have a connection off its relay. */
  function offline() {
    let count = 0;
    for (const state of states.values()) {
      if ((state.receiving || state.ids.size) && (!state.walletReady || state.ready.size < state.ids.size)) count++;
    }
    return count;
  }

  function reconcileReceiving(wallet, enabled) {
    const state = states.get(wallet);
    if (!state && !enabled) return;
    // A change of receiving consent alone leaves a running app's permissions,
    // relay subscription and in-flight history calls intact.
    if (state && !state.sync && (state.ids.size || (enabled && state.receiving))) {
      state.receiving = enabled;
      notify(state);
      return;
    }
    return reconcile(wallet);
  }

  return { reconcile, reconcileReceiving, ready, receivingReady: (wallet, timeoutMs) => ready(wallet, null, timeoutMs), online, offline, close };
}
