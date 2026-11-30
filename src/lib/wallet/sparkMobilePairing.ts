import { readGrant, serviceSigningKey, walletIsCurrent, type SparkConnection, type SparkConnectionIdentity } from '@/lib/wallet/sparkConnections';
import { readAccountSnapshot, type SparkAccountSnapshot } from '@/lib/wallet/sparkAccountSnapshot';
import { sparkNwcInfo } from '@/lib/wallet/sparkNwcMethods';
import type { WalletBackend } from '@/lib/wallet/types';

export interface MobilePairing {
  type: 'spark-pairing';
  grant: SparkConnection;
  signingKey: Uint8Array<ArrayBuffer>;
  info: Awaited<ReturnType<typeof sparkNwcInfo>>;
  snapshot?: SparkAccountSnapshot;
}

export type PairingStatus = 'preparing' | 'ready' | 'unavailable' | 'ended';
export interface SyncDetails { asOf: number; balance: boolean; history: 'off' | 'synced' | 'unavailable'; recentCount?: number }
export type PairingUpdate = (status: PairingStatus, sync?: SyncDetails) => void;
export const pairingLifetimeMs = 120_000;

export async function prepareMobilePairing(identity: SparkConnectionIdentity, wallet: WalletBackend, id: string,
  signal: AbortSignal, onStatus: PairingUpdate) {
  const grant = readGrant(identity, id);
  if (!grant || !walletIsCurrent(identity) || !('serviceWorker' in navigator)) throw new Error('Pairing unavailable.');
  const worker = (await navigator.serviceWorker.getRegistration())?.active;
  if (!worker) throw new Error('Pairing worker unavailable.');
  const [info, signingKey, snapshot] = await Promise.all([
    sparkNwcInfo(wallet, grant), serviceSigningKey(identity, grant.client), readAccountSnapshot(wallet, grant.allowHistory, signal),
  ]);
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
      onStatus('ready', data.accountReads ? {
        asOf: snapshot.asOf, balance: !!snapshot.balance, history: !grant.allowHistory ? 'off' : snapshot.history ? 'synced' : 'unavailable',
        recentCount: snapshot.history && !snapshot.history.complete ? snapshot.history.rows.length : undefined,
      } : undefined);
    } else {
      close();
      onStatus(data === 'ended' ? 'ended' : 'unavailable');
    }
  };
  try {
    worker.postMessage({ type: 'spark-pairing', grant, info, signingKey, snapshot } satisfies MobilePairing, [port2, signingKey.buffer]);
  } catch (error) {
    close();
    throw error;
  }
}
