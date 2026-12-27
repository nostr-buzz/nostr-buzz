/** Files kept only to be quick. Clearing them loses nothing: they download again when needed. */
const REUSABLE = {
  pictures: ['nostr-buzz-emoji-v1', 'nostr-buzz-avatars-v1', 'nostr-buzz-notification-icons-v1'],
  speech: ['speech-models'],
} as const;

export type ReusableFiles = keyof typeof REUSABLE;

async function cacheSize(name: string): Promise<number> {
  if (typeof caches === 'undefined' || !(await caches.has(name))) return 0;
  const cache = await caches.open(name);
  const responses = await cache.matchAll();
  const sizes = await Promise.all(responses.map(async response => Number(response.headers.get('content-length')) || (await response.blob()).size));
  return sizes.reduce((sum, size) => sum + size, 0);
}

export async function reusableFilesSize(files: ReusableFiles): Promise<number> {
  const sizes = await Promise.all(REUSABLE[files].map(name => cacheSize(name).catch(() => 0)));
  return sizes.reduce((sum, size) => sum + size, 0);
}

export async function clearReusableFiles(files: ReusableFiles): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(REUSABLE[files].map(name => caches.delete(name)));
}

/** Everything the app keeps on this device, as the browser counts it. */
export async function totalUsage(): Promise<number | undefined> {
  try {
    return (await navigator.storage.estimate()).usage;
  } catch {
    return undefined;
  }
}
