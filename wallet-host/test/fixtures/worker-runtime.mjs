import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { hostedIdentity } from '../../../dist-wallet-host/index.mjs';

export { hostedIdentity, createHostedSigner, openSparkHoldStore } from '../../../dist-wallet-host/index.mjs';

// Only replace the outbound Spark and relay connections inside the test child.
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../dist-wallet-host/index.mjs' && context.parentURL?.endsWith('/wallet-host/worker.mjs')) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return next(specifier, context);
} });

export async function createHostedWallet(credential) {
  return {
    async identityPubkey() {
      const release = once(process, 'SIGUSR2');
      process.send({ type: 'testCheckingIdentity' });
      await release;
      return process.env.TEST_WRONG_IDENTITY ? '' : hostedIdentity(credential);
    },
  };
}

export async function serveHostedConnection({ grant, signal, onReady }) {
  const release = once(process, 'SIGUSR2', { signal });
  process.send({ type: 'testConnectingApp', id: grant.id });
  await release;
  const stopped = once(signal, 'abort');
  onReady();
  await stopped;
}
