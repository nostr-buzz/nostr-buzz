import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import https from 'node:https';

// Give phone providers their own networking process. Slow relay DNS and reconnects
// in the main process must not use up the lifetime of an incoming call.
let transport;
function getTransport() {
  if (transport) return transport;
  const child = fork(new URL(import.meta.url), ['--deliver'], {
    env: {}, execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const pending = new Map();
  transport = { child, pending };
  child.on('message', ({ id, status }) => pending.get(id)?.(status));
  const stopped = () => {
    if (transport?.child === child) transport = undefined;
    for (const finish of pending.values()) finish(0);
  };
  child.on('error', stopped);
  child.once('disconnect', stopped);
  return transport;
}

/** Hand off an already encrypted, VAPID-signed HTTP request. No signing keys cross IPC. */
/** `timeoutMs` bounds one attempt, so a caller can try again while a call is still ringing. */
export function sendToProvider(request, ttl, timeoutMs = 20_000) {
  const { child, pending } = getTransport();
  const id = randomUUID();
  const expires = Date.now() + ttl * 1000;
  return new Promise(resolve => {
    const finish = status => { clearTimeout(timer); pending.delete(id); resolve(status); };
    const timer = setTimeout(() => finish(0), Math.min(ttl * 1000, timeoutMs) + 2000);
    pending.set(id, finish);
    try {
      child.send({ id, endpoint: request.endpoint, headers: request.headers, body: request.body, expires, timeoutMs },
        error => { if (error) finish(0); });
    } catch { finish(0); }
  });
}

if (process.argv[2] === '--deliver' && process.send) {
  const agent = new https.Agent({ keepAlive: true, maxSockets: 32, maxTotalSockets: 128 });
  process.once('disconnect', () => process.exit(0));
  process.on('message', async ({ id, endpoint, headers, body, expires, timeoutMs = 20_000 }) => {
    let status = 0;
    const remaining = expires - Date.now();
    if (remaining > 0) {
      try {
        status = await new Promise((resolve, reject) => {
          const request = https.request(endpoint, {
            method: 'POST', agent, headers: { ...headers, TTL: Math.ceil(remaining / 1000) },
            signal: AbortSignal.timeout(Math.min(remaining, timeoutMs)),
          }, response => {
            response.resume();
            response.on('error', reject);
            response.on('end', () => resolve(response.statusCode));
          });
          request.on('error', reject);
          request.end(body);
        });
      } catch { /* An expired or unreachable device cannot acknowledge this delivery. */ }
    }
    if (process.connected) process.send({ id, status }, () => {});
  });
}
