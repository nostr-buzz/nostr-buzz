import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Give each bounded outbox job its own DNS and socket pool. Push subscriptions can keep the
// main process's resolver busy. Only the already-signed public event and its destinations cross IPC.
export function publishZap(receipt, relays, expiresAt, acknowledge) {
  const deadline = Math.min(expiresAt, Date.now() + 20_000);
  if (!relays.length || deadline <= Date.now()) return;
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), [], { env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let finished = false;
    const finish = error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.removeListener('message', onRelay);
      if (child.exitCode === null && !child.killed) child.kill();
      if (error) reject(error);
      else resolve();
    };
    const onRelay = url => {
      if (!relays.includes(url)) return;
      try { acknowledge(url); } catch (error) { finish(error); }
    };
    const timer = setTimeout(finish, Math.max(1, deadline - Date.now()) + 1000);
    child.on('message', onRelay);
    child.once('error', () => finish());
    child.once('close', () => finish());
    child.send({ receipt, relays, deadline }, error => { if (error) finish(); });
  });
}

function sendToRelay(receipt, url, deadline) {
  return new Promise(resolve => {
    let socket;
    function finish(accepted = false) {
      clearTimeout(timer);
      if (socket) {
        socket.onclose = socket.onerror = socket.onmessage = socket.onopen = null;
        socket.close();
      }
      resolve(accepted);
    }
    const timer = setTimeout(finish, Math.max(1, deadline - Date.now()));
    try {
      socket = new WebSocket(url);
      socket.onopen = () => {
        try { socket.send(JSON.stringify(['EVENT', receipt])); } catch { finish(); }
      };
      socket.onmessage = ({ data }) => {
        if (typeof data !== 'string' || data.length > 4096) return;
        let ack;
        try { ack = JSON.parse(data); } catch { return; }
        if (Array.isArray(ack) && ack.length === 4 && ack[0] === 'OK' && ack[1] === receipt.id &&
            typeof ack[2] === 'boolean' && typeof ack[3] === 'string') {
          finish(ack[2] || ack[3].startsWith('duplicate:'));
        }
      };
      socket.onclose = socket.onerror = () => finish();
    } catch { finish(); }
  });
}

if (process.send && process.argv[1] === fileURLToPath(import.meta.url)) {
  process.once('disconnect', () => process.exit(0));
  process.once('message', async ({ receipt, relays, deadline }) => {
    await Promise.allSettled(relays.map(async url => {
      if (await sendToRelay(receipt, url, deadline)) {
        await new Promise(resolve => process.send(url, resolve));
      }
    }));
    process.disconnect();
  });
}
