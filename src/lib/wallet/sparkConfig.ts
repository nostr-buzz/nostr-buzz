/**
 * The built-in wallet's engine (Spark SDK) keeps nothing on the device: the wallet lives on Spark
 * and comes back from the recovery phrase. Earlier versions of the app used another engine that
 * kept a cache in IndexedDB; this clears it.
 */
export async function deleteLegacyWalletData(pubkey: string): Promise<void> {
  const prefix = `nostr-buzz-spark-mainnet-${pubkey.slice(0, 16)}`;
  try {
    const names = (await indexedDB.databases()).map((db) => db.name).filter((name): name is string => !!name?.startsWith(prefix));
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
