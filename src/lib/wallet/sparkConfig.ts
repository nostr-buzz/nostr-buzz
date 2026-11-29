/**
 * Settings for the built-in wallet (Breez SDK, Spark). This file doesn't import the SDK:
 * its engine (about 13 MB of WebAssembly) loads only when someone opens the built-in wallet.
 */

/** "regtest" is a test network with play money; anything else means real bitcoin. */
export const SPARK_NETWORK: 'mainnet' | 'regtest' = import.meta.env.VITE_BREEZ_NETWORK === 'regtest' ? 'regtest' : 'mainnet';

/** Free from https://breez.technology/request-api-key. Required on mainnet. */
export const BREEZ_API_KEY = (import.meta.env.VITE_BREEZ_API_KEY ?? '').trim();

/**
 * Our own domain for Lightning addresses (name@wallet.nostr.buzz) instead of breez.tips. It must
 * point to Breez (CNAME to breez.tips) and Breez must have allowed it. Mainnet only.
 */
export const BREEZ_LNURL_DOMAIN = (import.meta.env.VITE_BREEZ_LNURL_DOMAIN ?? '').trim().toLowerCase();

/** Whether this build can offer the built-in wallet. */
export const SPARK_AVAILABLE = SPARK_NETWORK === 'regtest' || BREEZ_API_KEY.length > 0;

/** Each account keeps its own wallet data (IndexedDB) on this device. */
export function sparkStorageName(pubkey: string): string {
  return `nostr-buzz-spark-${SPARK_NETWORK}-${pubkey.slice(0, 16)}`;
}

/** Removes the wallet's local data (payments cache, keys tree). The recovery phrase restores it all. */
export async function deleteSparkData(storageName: string): Promise<void> {
  try {
    const names = (await indexedDB.databases()).map((db) => db.name).filter((name): name is string => !!name?.startsWith(storageName));
    await Promise.all(
      names.map(
        (name) =>
          new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve();
            request.onerror = () => resolve();
            request.onblocked = () => resolve();
          }),
      ),
    );
  } catch {
    // Nothing to delete, or the browser doesn't list databases.
  }
}
