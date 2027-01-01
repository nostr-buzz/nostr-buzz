/**
 * Photos, files and voice messages that have not been sent yet, kept on the device so that
 * closing the app (or an update) does not lose them. A file stays here, unencrypted like
 * any file the person picked, only until it is sent or discarded, and for two days at most.
 */

const CACHE = 'nostr-buzz-uploads-v1';
const PREFIX = '/pending-upload/';
/** Larger files are not copied: a long video would double its space on the phone. */
const MAX_BYTES = 64 * 1024 * 1024;
/** Matches how long an unsent text is retried automatically. */
const MAX_AGE_SECONDS = 2 * 24 * 60 * 60;

export interface PendingUpload {
  id: string;
  owner: string;
  conversationId: string;
  file: File;
  /** Unix seconds the person sent it. */
  created: number;
  subject?: string;
  /** The group topic it goes to. */
  topic?: string;
  replyId?: string;
  /** The part of the replied message it quotes. */
  quote?: string;
  /** The album it goes out in, with the photos sent alongside it. */
  album?: string;
  /** A round video message's length in seconds. */
  videoNote?: number;
  /** Each receiver can open it one time. */
  viewOnce?: boolean;
  /** It arrives without a sound. */
  silent?: boolean;
}

interface Meta {
  owner: string;
  conversationId: string;
  name: string;
  created: number;
  subject?: string;
  /** The group topic it goes to. */
  topic?: string;
  replyId?: string;
  /** The part of the replied message it quotes. */
  quote?: string;
  album?: string;
  videoNote?: number;
  /** Each receiver can open it one time. */
  viewOnce?: boolean;
  /** It arrives without a sound. */
  silent?: boolean;
}

async function open(): Promise<Cache | undefined> {
  try {
    return typeof caches === 'undefined' ? undefined : await caches.open(CACHE);
  } catch {
    return undefined;
  }
}

export async function keepPendingUpload(upload: PendingUpload): Promise<void> {
  if (upload.file.size > MAX_BYTES) return;
  const cache = await open();
  if (!cache) return;
  const meta: Meta = {
    owner: upload.owner, conversationId: upload.conversationId, name: upload.file.name, created: upload.created,
    subject: upload.subject, topic: upload.topic, replyId: upload.replyId, quote: upload.quote, album: upload.album, videoNote: upload.videoNote, viewOnce: upload.viewOnce, silent: upload.silent,
  };
  try {
    await cache.put(PREFIX + upload.id, new Response(upload.file, {
      headers: { 'Content-Type': upload.file.type || 'application/octet-stream', 'x-upload': encodeURIComponent(JSON.stringify(meta)) },
    }));
  } catch {
    // Storage is full or blocked: the upload still works, it just does not survive a restart.
  }
}

export async function dropPendingUpload(id: string): Promise<void> {
  const cache = await open();
  await cache?.delete(PREFIX + id).catch(() => false);
}

/** This account's unsent files. Anything too old, of any account, is removed on the way. */
export async function loadPendingUploads(owner: string): Promise<PendingUpload[]> {
  const cache = await open();
  if (!cache) return [];
  const found: PendingUpload[] = [];
  const oldest = Math.floor(Date.now() / 1000) - MAX_AGE_SECONDS;
  try {
    for (const request of await cache.keys()) {
      const id = new URL(request.url).pathname.slice(PREFIX.length);
      const response = await cache.match(request);
      let meta: Meta | undefined;
      try {
        meta = JSON.parse(decodeURIComponent(response?.headers.get('x-upload') ?? '')) as Meta;
      } catch {
        meta = undefined;
      }
      if (!response || !meta || typeof meta.owner !== 'string' || typeof meta.conversationId !== 'string' ||
          !Number.isSafeInteger(meta.created) || meta.created < oldest) {
        await cache.delete(request);
        continue;
      }
      if (meta.owner !== owner) continue;
      const blob = await response.blob();
      const type = (response.headers.get('content-type') ?? '').split(';')[0];
      found.push({
        id, owner, conversationId: meta.conversationId, created: meta.created, subject: meta.subject, replyId: meta.replyId,
        topic: typeof meta.topic === 'string' ? meta.topic : undefined,
        quote: typeof meta.quote === 'string' ? meta.quote : undefined,
        album: typeof meta.album === 'string' ? meta.album : undefined,
        videoNote: typeof meta.videoNote === 'number' && meta.videoNote > 0 ? meta.videoNote : undefined,
        viewOnce: meta.viewOnce === true || undefined,
        silent: meta.silent === true || undefined,
        file: new File([blob], typeof meta.name === 'string' ? meta.name : 'file', { type }),
      });
    }
  } catch {
    return found;
  }
  return found.sort((a, b) => a.created - b.created);
}
