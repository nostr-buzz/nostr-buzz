import { createHash } from 'node:crypto';
import { verifyEvent } from 'nostr-tools';

const signedWindowSeconds = 60;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Authenticate the exact public URL and exact bytes. Never derive the signed URL from proxy headers. */
export async function readSignedPost(request, publicUrl) {
  const unauthorized = () => new HttpError(401, 'Sign this request with the active Nostr account.');
  if (request.method !== 'POST' || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected a JSON request.');
  }
  const token = request.headers.authorization;
  if (typeof token !== 'string' || token.length > 8192 || !token.startsWith('Nostr ')) throw unauthorized();
  let event;
  try {
    event = JSON.parse(Buffer.from(token.slice(6), 'base64').toString('utf8'));
    if (!verifyEvent(event)) throw unauthorized();
  } catch { throw unauthorized(); }
  function tag(name) {
    const matches = event.tags.filter(t => t[0] === name);
    return matches.length === 1 ? matches[0][1] : undefined;
  }
  if (event.kind !== 27235 || !Number.isSafeInteger(event.created_at) || Math.abs(Date.now() / 1000 - event.created_at) > signedWindowSeconds ||
      tag('method') !== 'POST' || tag('u') !== publicUrl || !/^[0-9a-f]{64}$/.test(tag('payload') ?? '')) throw unauthorized();
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 8192) throw new HttpError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (createHash('sha256').update(raw).digest('hex') !== tag('payload')) throw unauthorized();
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid request.');
  return { owner: event.pubkey, body, authorization: { id: event.id, expiresAt: event.created_at + signedWindowSeconds } };
}
