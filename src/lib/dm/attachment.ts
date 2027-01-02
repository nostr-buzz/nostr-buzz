import { getTagValue } from '@/lib/dm/conversation';
import { decryptFile } from '@/lib/dm/fileCrypto';
import { setFileProgress } from '@/lib/dm/fileProgress';
import type { ChatMessage } from '@/lib/dm/types';
import { movedFile } from '@/lib/move/files';
import { isImported } from '@/lib/move/imported';
import { type MediaKind, readBoundedBlob, safeMediaType, toDisplayImage } from '@/lib/media/blobs';
import { sanitizeUrl } from '@/lib/sanitize';

const objectUrls = new Map<string, string>();

export function attachmentInfo(message: ChatMessage) {
  const mimeType = (getTagValue(message, 'file-type') ?? message.localPreviewType ?? 'application/octet-stream').split(';', 1)[0].trim().toLowerCase();
  const kind: MediaKind = mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('video/') ? 'video' : mimeType.startsWith('audio/') ? 'audio' : 'file';
  const algorithm = getTagValue(message, 'encryption-algorithm');
  const key = getTagValue(message, 'decryption-key');
  const nonce = getTagValue(message, 'decryption-nonce');
  const encrypted = !!(algorithm || key || nonce);
  const supported = !encrypted || (!!key && !!nonce && (!algorithm || algorithm === 'aes-gcm'));
  return { mimeType, kind, algorithm, encrypted, supported, size: Number(getTagValue(message, 'size') ?? 0),
    remoteUrl: sanitizeUrl(message.content) };
}

/** What a photo, video or sound is, when the app can show its type by itself: the files that can be sent to view once. */
export function viewableKind(type: string): 'image' | 'video' | 'audio' | undefined {
  return (['image', 'video', 'audio'] as const).find((kind) => safeMediaType(type, kind) !== 'application/octet-stream');
}

/** Downloads a chat's file and decrypts it on the device. */
export async function downloadAttachment(message: ChatMessage, signal: AbortSignal, maxBytes = Infinity): Promise<Blob> {
  const { remoteUrl, supported, mimeType, kind } = attachmentInfo(message);
  const key = getTagValue(message, 'decryption-key');
  const nonce = getTagValue(message, 'decryption-nonce');
  if (!remoteUrl || !supported || !key || !nonce) throw new Error('Missing file details');
  const response = isImported(message) ? new Response(await movedFile(remoteUrl), { status: 200 })
    : await fetch(remoteUrl, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  // Read in pieces, so the bubble can show how far it is when the server tells the size.
  let cipher: ArrayBuffer;
  try {
    cipher = await (await readBoundedBlob(response, maxBytes, 'application/octet-stream',
      (loaded, total) => { if (total) setFileProgress(message.id, loaded / total); })).arrayBuffer();
  } finally {
    setFileProgress(message.id, undefined);
  }
  const plain = await decryptFile(cipher, key, nonce);
  const blob = kind === 'image' ? await toDisplayImage(new Blob([plain]), mimeType)
    : new Blob([plain], { type: safeMediaType(mimeType, kind) });
  signal.throwIfAborted();
  return blob;
}

/** Both the timeline and gallery observe this query. Only its message ID leaves the resolver as a cache key. */
export function decryptedFileQuery(message: ChatMessage, maxBytes?: number) {
  return {
    queryKey: ['dm-file', message.id],
    staleTime: Infinity, gcTime: Infinity,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const cached = objectUrls.get(message.id);
      if (cached) return cached;
      const blob = await downloadAttachment(message, signal, maxBytes);
      const src = URL.createObjectURL(blob);
      objectUrls.set(message.id, src);
      return src;
    },
  };
}
