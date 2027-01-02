/**
 * The photos and files of brought chats, kept on this device only. Each is encrypted with a key of its
 * own, which is in its message: under the app lock neither can be read.
 */

const CACHE = 'nostr-buzz-imported-v1';
const ADDRESS = 'https://nostr.buzz/imported-file/';

export const movedFileAddress = (hash: string) => ADDRESS + hash;

export async function keepMovedFile(hash: string, file: Blob): Promise<void> {
  await (await caches.open(CACHE)).put(movedFileAddress(hash), new Response(file, { headers: { 'Content-Type': 'application/octet-stream' } }));
}

export async function movedFile(address: string): Promise<Blob | undefined> {
  return (await (await caches.open(CACHE)).match(address))?.blob();
}

export const hasMovedFile = async (address: string): Promise<boolean> => !!await (await caches.open(CACHE)).match(address);

export async function dropMovedFiles(addresses: readonly string[]): Promise<void> {
  if (!addresses.length || typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE).catch(() => undefined);
  for (const address of addresses) await cache?.delete(address).catch(() => false);
}

export const forgetMovedFiles = async (): Promise<void> => {
  if (typeof caches !== 'undefined') await caches.delete(CACHE).catch(() => false);
};
