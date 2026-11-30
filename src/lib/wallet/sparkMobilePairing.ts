import { readGrant, serviceSigningKey, walletIsCurrent, type SparkConnection, type SparkConnectionIdentity } from '@/lib/wallet/sparkConnections';
import { sparkNwcInfo } from '@/lib/wallet/sparkNwcMethods';
import type { WalletBackend } from '@/lib/wallet/types';

export interface MobilePairing {
  type: 'spark-pairing';
  grant: SparkConnection;
  signingKey: Uint8Array<ArrayBuffer>;
  info: Awaited<ReturnType<typeof sparkNwcInfo>>;
}

export type PairingStatus = 'preparing' | 'ready' | 'unavailable' | 'ended';
export const pairingLifetimeMs = 120_000;

export async function prepareMobilePairing(identity: SparkConnectionIdentity, wallet: WalletBackend, id: string,
  signal: AbortSignal, onStatus: (status: PairingStatus) => void) {
  const grant = readGrant(identity, id);
  if (!grant || !walletIsCurrent(identity) || !('serviceWorker' in navigator)) throw new Error('Pairing unavailable.');
  const worker = (await navigator.serviceWorker.getRegistration())?.active;
  if (!worker) throw new Error('Pairing worker unavailable.');
  const [info, signingKey] = await Promise.all([sparkNwcInfo(wallet, grant), serviceSigningKey(identity, grant.client)]);
  signal.throwIfAborted();
  const saved = readGrant(identity, id);
  if (!walletIsCurrent(identity) || !saved || saved.allowHistory !== grant.allowHistory || saved.paymentMode !== grant.paymentMode) {
    throw new Error('Connection changed.');
  }
  const { port1, port2 } = new MessageChannel();
  let expires = 0;
  const expire = () => { close(); onStatus('ended'); };
  const checkTime = () => { if (expires && Date.now() >= expires) expire(); };
  const close = () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', checkTime);
    port1.postMessage('stop');
    port1.close();
    signal.removeEventListener('abort', close);
  };
  let timer = setTimeout(() => { close(); onStatus('unavailable'); }, 8000);
  signal.addEventListener('abort', close, { once: true });
  port1.onmessage = ({ data }) => {
    clearTimeout(timer);
    if (typeof data?.expires === 'number' && Number.isFinite(data.expires)) {
      expires = data.expires;
      if (expires <= Date.now()) return expire();
      document.addEventListener('visibilitychange', checkTime);
      timer = setTimeout(expire, expires - Date.now());
      onStatus('ready');
    } else {
      close();
      onStatus(data === 'ended' ? 'ended' : 'unavailable');
    }
  };
  try {
    worker.postMessage({ type: 'spark-pairing', grant, info, signingKey } satisfies MobilePairing, [port2, signingKey.buffer]);
  } catch (error) {
    close();
    throw error;
  }
}
