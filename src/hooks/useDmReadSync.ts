import type { NUser } from '@nostrify/react/login';
import { signedToken } from '@/lib/serverTime';
import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import { covers, MESSAGE_READ_WINDOW, readEnvelope, type ReadCursors } from '@/lib/dm/readCursor';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { GENERAL, topicRoom } from '@/lib/groups/topics';
import { acknowledgeChatRead, PUSH_SERVER, reconcileReadNotifications } from '@/lib/push/client';
import { flushExactReads, type ReadSession, ReadSessionExpired, roomReference, storedReadSession, syncReadMarks } from '@/lib/push/dmReads';
import { subscribeReactionReads } from '@/lib/push/reactionReads';
import { pushSet } from '@/lib/push/store';

const BATCH = 128;

/** Topics keep a read position each, which another device may have moved. */
const topicRooms = ({ id, group }: Conversation) => group?.topics.length ? [GENERAL, ...group.topics.map(topic => topic.id)].map(topic => topicRoom(id, topic)) : [];
const REFRESH = 15_000;

async function openSession(user: NUser, signal: AbortSignal, renew: boolean): Promise<ReadSession> {
  const stored = await storedReadSession(user.pubkey);
  if (!renew && stored?.owner === user.pubkey && stored.server === PUSH_SERVER && stored.expires > Date.now() + 60_000) return stored;
  const url = new URL(PUSH_SERVER + '/dm-read/session', location.origin).href;
  const auth = await signedToken(url, 'POST', event => user.signer.signEvent(event), true, {});
  signal.throwIfAborted();
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit', headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}', signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) throw new Error('Read session unavailable');
  const session: ReadSession = { ...await response.json(), server: PUSH_SERVER };
  if (session.owner !== user.pubkey || !/^[0-9a-f]{64}$/.test(session.roomKey) || !session.token || !(session.expires > Date.now())) {
    throw new Error('Invalid read session');
  }
  signal.throwIfAborted();
  await pushSet('dmReadSession', session, user.pubkey);
  return session;
}

/** Account-scoped, monotonic cursors. Local receipts double as the durable outbox after an offline read. */
export function useDmReadSync(
  user: NUser | undefined, conversations: Conversation[], messages: ChatMessage[], cursors: ReadCursors & { firstSeen: number },
  onRemote: (updates: ReadCursors, firstSeen?: number) => void,
) {
  const { read, readIds, firstSeen } = cursors;
  const latest = useEffectEvent(() => ({ conversations, messages, read, readIds, firstSeen }));
  const merge = useEffectEvent(onRemote);
  const wake = useRef<(() => void) | undefined>(undefined);
  const readySession = useRef<ReadSession | undefined>(undefined);
  const previousOwner = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!user) {
      if (previousOwner.current) void pushSet('dmReadSession', undefined, previousOwner.current);
      previousOwner.current = undefined;
      void pushSet('dmReadSession', undefined);
      return;
    }
    previousOwner.current = user.pubkey;
    if (!PUSH_SERVER) return;
    const account = user;
    const controller = new AbortController();
    const { signal } = controller;
    const confirmed = new Map<string, string>();
    const envelopes = new Map<string, number>();
    const keys = new Map<string, string>();
    let session: ReadSession | undefined;
    let renew = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let again = false;
    let refreshAt = 0;
    let retryAt = 0;
    let retryDelay = 2000;
    let noticeOffset = 0;

    async function sync() {
      // Install the worker's read credential even when this device has no local chat history.
      if (!session || session.expires < Date.now() + 60_000) {
        session = await openSession(account, signal, renew);
        signal.throwIfAborted();
        readySession.current = session;
        renew = false;
      }
      if (await flushExactReads(session, signal)) again = true;
      signal.throwIfAborted();
      const { conversations, messages, read, readIds, firstSeen } = latest();
      const now = Math.floor(Date.now() / 1000);
      const refresh = Date.now() >= refreshAt;
      const roomIds = new Set([...Object.keys(read), ...conversations.flatMap(c => [c.id, ...topicRooms(c)])]);
      const rooms: { id: string; key: string; at: number; ids?: string[]; dirty: boolean }[] = [];
      for (const id of roomIds) {
        const at = Math.min(now, read[id] ?? 0);
        const ids = readIds?.[id];
        const dirty = confirmed.get(id) !== JSON.stringify([at, ids]);
        if (!refresh && !dirty) continue;
        const key = keys.get(id) ?? roomReference(session, id);
        keys.set(id, key);
        rooms.push({ id, key, at, ids, dirty });
      }
      const events = new Map<string, number>();
      for (const message of messages) {
        const id = readEnvelope(message, account.pubkey, now);
        if (id && !envelopes.has(id) && covers(read[message.conversationId] ?? 0, readIds?.[message.conversationId], message.created_at, id)) {
          events.set(id, message.created_at);
        }
      }
      const eventIds = [...events.keys()];
      for (let i = 0; i < Math.max(rooms.length, eventIds.length, refresh ? 1 : 0); i += BATCH) {
        signal.throwIfAborted();
        const chunk = rooms.slice(i, i + BATCH);
        const wrapped = eventIds.slice(i, i + BATCH);
        const { marks, ties, baseline } = await syncReadMarks(session, chunk.map(r => !r.dirty ? [r.key, 0] : r.ids ? [r.key, r.at, r.ids] : [r.key, r.at]), wrapped, {
          signal, firstSeen: refresh && i === 0 ? Math.min(now, firstSeen) : undefined,
        });
        signal.throwIfAborted();
        const updates: Record<string, number> = {};
        const boundaries: Record<string, string[]> = {};
        for (const { id, key, at, ids } of chunk) {
          const value = marks[key];
          if (!Number.isSafeInteger(value) || value < at) continue;
          const fingerprint = JSON.stringify([value, ties[key]]);
          confirmed.set(id, fingerprint);
          if (value > 0 && fingerprint !== JSON.stringify([at, ids])) {
            updates[id] = value;
            if (ties[key]) boundaries[id] = ties[key];
          }
        }
        for (const id of wrapped) envelopes.set(id, events.get(id)!);
        if (Object.keys(updates).length || (baseline && baseline < firstSeen)) merge({ read: updates, readIds: boundaries }, baseline);
      }
      if (refresh) {
        noticeOffset = await reconcileReadNotifications(session, noticeOffset, signal).catch(() => noticeOffset);
        refreshAt = Date.now() + REFRESH;
        for (const [id, at] of envelopes) if (at < now - MESSAGE_READ_WINDOW) envelopes.delete(id);
      }
    }

    function schedule() {
      if (signal.aborted || !navigator.onLine) return;
      if (running) { again = true; return; }
      timer ??= setTimeout(() => {
        timer = undefined;
        running = true;
        void sync().then(() => { retryDelay = 2000; retryAt = 0; }).catch((error: unknown) => {
          if (error instanceof ReadSessionExpired) {
            session = undefined;
            readySession.current = undefined;
            renew = true;
            keys.clear();
            confirmed.clear();
            envelopes.clear();
          }
          retryAt = Date.now() + retryDelay;
          retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
        }).finally(() => {
          running = false;
          if (again || retryAt) { again = false; schedule(); }
        });
      }, Math.max(80, retryAt - Date.now()));
    }
    const refresh = () => { if (!document.hidden) { refreshAt = 0; schedule(); } };
    const online = () => {
      retryAt = 0;
      retryDelay = 2000;
      clearTimeout(timer);
      timer = undefined;
      refreshAt = 0;
      schedule();
    };
    wake.current = schedule;
    const unsubscribe = subscribeReactionReads(account.pubkey, schedule);
    schedule();
    const interval = setInterval(refresh, REFRESH);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      readySession.current = undefined;
      unsubscribe();
      wake.current = undefined;
      clearInterval(interval);
      clearTimeout(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user]);

  useEffect(() => { wake.current?.(); }, [read, readIds, firstSeen, conversations, messages]);

  return useCallback((room: string, at: number, boundary: string[], ids: string[]) => {
    if (user && ids.length) {
      void acknowledgeChatRead(user.pubkey, room, at, boundary, ids, readySession.current)
        .catch(() => { /* The persisted cursor also retries during reconciliation. */ });
    }
  }, [user]);
}
