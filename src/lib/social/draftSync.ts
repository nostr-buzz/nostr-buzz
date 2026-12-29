/**
 * Drafts on all of someone's devices (NIP-37): each is encrypted to its own author, so relays see
 * only that there is one. Off until turned on in the drafts window.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';

import { uniqueRelays } from '@/lib/dm/relays';
import { type DraftMedia, listDrafts, MAX_DRAFTS, type PostDraft, putDraft, removeDraft } from '@/lib/social/postQueue';
import { queryRelays } from '@/lib/social/queryRelays';
import { sanitizeUrl } from '@/lib/sanitize';

type Pool = ReturnType<typeof useNostr>['nostr'];

const DRAFT = 31234;
/** The relays someone keeps for what only they read. */
const PRIVATE_RELAYS = 10013;
const LIFETIME = 90 * 86_400;

/** What was last sent or taken for a draft: its local time (0 once deleted, -1 when it isn't ours to show) and the event's. */
interface Known { at: number; created: number }
interface SyncState { on: boolean; known: Record<string, Known> }

const key = (owner: string) => `nostr-buzz:draft-sync:${owner}`;
const listeners = new Set<() => void>();

function load(owner: string): SyncState {
  try {
    const value = JSON.parse(localStorage.getItem(key(owner)) ?? '{}') as Partial<SyncState> | null;
    return { on: value?.on === true, known: value?.known && typeof value.known === 'object' ? value.known : {} };
  } catch {
    return { on: false, known: {} };
  }
}

function save(owner: string, state: SyncState): void {
  try {
    localStorage.setItem(key(owner), JSON.stringify(state));
  } catch {
    // Full: the same drafts are looked at again next time.
  }
}

export const draftSyncOn = (owner: string | undefined): boolean => !!owner && load(owner).on;

export function setDraftSync(owner: string, on: boolean): void {
  // What is known starts over: drafts removed while it was off are not taken off other devices.
  save(owner, { on, known: {} });
  for (const listener of listeners) listener();
}

export function subscribeDraftSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/* ---------------------------------- a draft as an event ---------------------------------- */

const imeta = (media: DraftMedia) => ['imeta', ...media.tags.filter(([, value]) => value).map(([name, value]) => `${name} ${value}`)];

function draftEvent(draft: PostDraft, pubkey: string) {
  return {
    kind: draft.title === undefined ? 1 : 11, pubkey, created_at: Math.floor(draft.savedAt / 1000),
    content: [draft.text, ...draft.media.map(({ url }) => url)].filter(Boolean).join('\n'),
    tags: [...(draft.title === undefined ? [] : [['title', draft.title]]), ...draft.media.map(imeta), ...draft.emojis],
  };
}

const isTag = (value: unknown): value is string[] => Array.isArray(value) && value.every((part) => typeof part === 'string');

/** Undefined for what the composer can't show whole, such as another app's draft of a reply. */
export function readDraftEvent(json: string, id: string, savedAt: number): PostDraft | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  const { kind, content, tags } = (value ?? {}) as { kind?: unknown; content?: unknown; tags?: unknown };
  if ((kind !== 1 && kind !== 11) || typeof content !== 'string' || !Array.isArray(tags) || !tags.every(isTag)) return undefined;
  if (tags.some(([name]) => name === 'e' || name === 'a' || name === 'q')) return undefined;
  const media = tags.filter(([name]) => name === 'imeta').flatMap(([, ...parts]): DraftMedia[] => {
    const fields = parts.map((part) => { const at = part.indexOf(' '); return [part.slice(0, at), part.slice(at + 1)]; }).filter(([name]) => name);
    const url = sanitizeUrl(fields.find(([name]) => name === 'url')?.[1]);
    const type = fields.find(([name]) => name === 'm')?.[1] ?? '';
    return url && content.includes(url) ? [{ url, tags: fields, type, name: new URL(url).pathname.split('/').pop() ?? '' }] : [];
  });
  // The composer adds the addresses of files itself.
  let text = content.trimEnd();
  for (const { url } of [...media].reverse()) if (text.endsWith(url)) text = text.slice(0, -url.length).trimEnd();
  const title = tags.find(([name]) => name === 'title')?.[1];
  return { id, text, ...(kind === 11 ? { title: title ?? '' } : {}), media, emojis: tags.filter(([name, code, url]) => name === 'emoji' && code && url), savedAt };
}

/* --------------------------------------- the two ways ------------------------------------ */

const tag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

async function privateRelays(nostr: Pool, me: string, signer: NostrSigner, own: string[], signal: AbortSignal): Promise<string[]> {
  const lists = (await queryRelays(nostr, own, [{ kinds: [PRIVATE_RELAYS], authors: [me], limit: 1 }], signal, { grace: 1000, max: 5000 }))
    .filter((event) => event.kind === PRIVATE_RELAYS && event.pubkey === me && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at);
  if (!lists[0]?.content) return own;
  try {
    const tags: unknown = JSON.parse(await signer.nip44!.decrypt(me, lists[0].content));
    const chosen = Array.isArray(tags) ? uniqueRelays(tags.filter(isTag).filter(([name]) => name === 'relay').map(([, url]) => url)) : [];
    return chosen.length ? chosen : own;
  } catch {
    return own;
  }
}

export interface DraftSyncWork { nostr: Pool; me: string; signer: NostrSigner; relays: string[]; signal: AbortSignal }

/** Where this account's drafts are kept. */
export const draftRelays = ({ nostr, me, signer, relays, signal }: DraftSyncWork): Promise<string[]> => privateRelays(nostr, me, signer, relays, signal);

/** Takes what other devices saved or deleted. The newer of two versions stays. */
export async function pullDrafts({ nostr, me, signer, relays, signal }: DraftSyncWork): Promise<void> {
  const events = (await queryRelays(nostr, relays, [{ kinds: [DRAFT], authors: [me], '#k': ['1', '11'], limit: 200 }], signal))
    .filter((event) => event.kind === DRAFT && event.pubkey === me && !!tag(event, 'd') && verifyEvent(event));
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const id = tag(event, 'd')!;
    if (event.created_at > (newest.get(id)?.created_at ?? 0)) newest.set(id, event);
  }
  let room = MAX_DRAFTS;
  const taken = [...newest].sort(([, a], [, b]) => b.created_at - a.created_at).filter(([, event]) => !event.content || room-- > 0).reverse();
  for (const [id, event] of taken) {
    const known = load(me).known[id];
    if (known && known.created >= event.created_at) continue;
    let at = 0;
    if (event.content) {
      let draft: PostDraft | undefined;
      try {
        draft = readDraftEvent(await signer.nip44!.decrypt(me, event.content), id, event.created_at * 1000);
      } catch {
        signal.throwIfAborted();
        continue;
      }
      signal.throwIfAborted();
      const here = listDrafts(me).find((item) => item.id === id);
      if (!draft) at = -1;
      else if (here && here.savedAt > draft.savedAt) at = known?.at ?? 0;
      else {
        putDraft(me, draft);
        at = draft.savedAt;
      }
    } else {
      const here = listDrafts(me).find((item) => item.id === id);
      if (here && here.savedAt <= event.created_at * 1000) removeDraft(me, id);
    }
    // Read again: turned off meanwhile, nothing more is written down.
    const state = load(me);
    if (!state.on) return;
    save(me, { ...state, known: { ...state.known, [id]: { at, created: event.created_at } } });
  }
}

/** Sends what was saved or deleted here since the last time. */
export async function pushDrafts({ nostr, me, signer, relays, signal }: DraftSyncWork): Promise<void> {
  const drafts = listDrafts(me);
  const { known } = load(me);
  const changed = drafts.filter((draft) => known[draft.id]?.at !== draft.savedAt);
  // With a full list the oldest fall off by themselves, which deletes nothing elsewhere.
  const gone = drafts.length >= MAX_DRAFTS ? [] : Object.keys(known).filter((id) => known[id].at > 0 && !drafts.some((draft) => draft.id === id));
  const send = async (id: string, kind: string, content: string, at: number) => {
    signal.throwIfAborted();
    const now = Math.floor(Date.now() / 1000);
    const created_at = Math.max(now, (known[id]?.created ?? 0) + 1);
    const event = await signer.signEvent({ kind: DRAFT, content, created_at, tags: [['d', id], ['k', kind], ['expiration', String(now + LIFETIME)]] });
    await nostr.event(event, { relays, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    const state = load(me);
    if (state.on) save(me, { ...state, known: { ...state.known, [id]: { at, created: created_at } } });
  };
  for (const draft of changed) {
    const event = draftEvent(draft, me);
    await send(draft.id, String(event.kind), await signer.nip44!.encrypt(me, JSON.stringify(event)), draft.savedAt);
  }
  for (const id of gone) await send(id, '1', '', 0);
}
