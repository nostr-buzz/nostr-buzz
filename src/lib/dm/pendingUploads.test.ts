import { File as NodeFile } from 'node:buffer';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { dropPendingUpload, keepPendingUpload, loadPendingUploads } from './pendingUploads';

/** A stand-in for Cache Storage that keeps responses in memory. */
function fakeCaches() {
  const entries = new Map<string, Response>();
  const key = (request: string | { url: string }) => new URL(typeof request === 'string' ? request : request.url, 'https://app.example').href;
  const cache = {
    put: async (request: string, response: Response) => { entries.set(key(request), response); },
    match: async (request: string | { url: string }) => entries.get(key(request))?.clone(),
    delete: async (request: string | { url: string }) => entries.delete(key(request)),
    keys: async () => [...entries.keys()].map(url => ({ url })),
  };
  return { caches: { open: async () => cache }, entries };
}

const owner = 'a'.repeat(64);
const other = 'b'.repeat(64);
const now = () => Math.floor(Date.now() / 1000);
const upload = (id: string, extra: Partial<Parameters<typeof keepPendingUpload>[0]> = {}) => ({
  id, owner, conversationId: 'c'.repeat(64), created: now(), file: new File(['hello'], 'note.txt', { type: 'text/plain' }), ...extra,
});

let store: ReturnType<typeof fakeCaches>;
beforeEach(() => {
  store = fakeCaches();
  vi.stubGlobal('caches', store.caches);
  // Node's Response only understands Node's own File. The test page's File is a different
  // class, and what Response does with it differs between Node versions.
  vi.stubGlobal('File', NodeFile);
});
afterEach(() => vi.unstubAllGlobals());

it('brings an unsent file back with its name, type and chat', async () => {
  await keepPendingUpload(upload('local-1', { subject: 'Trip', replyId: 'd'.repeat(64) }));
  const [found] = await loadPendingUploads(owner);
  expect(found.id).toBe('local-1');
  expect(found.file.name).toBe('note.txt');
  expect(found.file.type).toBe('text/plain');
  expect(found.subject).toBe('Trip');
  expect(found.replyId).toBe('d'.repeat(64));
});

it('keeps accounts apart and returns the oldest first', async () => {
  await keepPendingUpload(upload('local-new', { created: now() }));
  await keepPendingUpload(upload('local-old', { created: now() - 60 }));
  await keepPendingUpload(upload('local-theirs', { owner: other }));
  expect((await loadPendingUploads(owner)).map(item => item.id)).toEqual(['local-old', 'local-new']);
  expect((await loadPendingUploads(other)).map(item => item.id)).toEqual(['local-theirs']);
});

it('removes a file once it is sent or discarded', async () => {
  await keepPendingUpload(upload('local-1'));
  await dropPendingUpload('local-1');
  expect(await loadPendingUploads(owner)).toEqual([]);
});

it('throws away files older than two days, whoever they belong to', async () => {
  await keepPendingUpload(upload('local-stale', { owner: other, created: now() - 3 * 86400 }));
  expect(await loadPendingUploads(owner)).toEqual([]);
  expect(store.entries.size).toBe(0);
});

it('does not copy a file larger than the limit', async () => {
  const big = { size: 65 * 1024 * 1024, name: 'video.mp4', type: 'video/mp4' } as File;
  await keepPendingUpload(upload('local-big', { file: big }));
  expect(store.entries.size).toBe(0);
});

it('works without storage', async () => {
  vi.stubGlobal('caches', undefined);
  await keepPendingUpload(upload('local-1'));
  expect(await loadPendingUploads(owner)).toEqual([]);
});
