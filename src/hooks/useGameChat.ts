import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import {
  clearGameChat, draftGameChat, GAME_CHAT_KIND, gameChatHeader, gameChatMessages, hasGameChat, openGameChat, putGameChat, signGameChat, subscribeGameChat,
} from '@/lib/games/chat';
import { endGameCall, gameCallHeader, hasGameCall, openGameCall, putGameCall } from '@/lib/games/call';
import { GAME_RELAYS } from '@/lib/games/combs';
import { sitWith } from '@/lib/games/table';
import { queryRelays } from '@/lib/social/queryRelays';

/** Games whose own messages this device already deleted, so it asks the signer only once. */
const CLEARED_KEY = 'nostr-buzz:game-chat-cleared';
const cleared = (): string[] => {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(CLEARED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * The chat of one game, for its players: while `open` it loads what was said and listens, and
 * once the game is `over` it forgets everything and deletes this player's messages from the relays.
 */
export function useGameChat(gameId: string, players: readonly string[], { open, over }: { open: boolean; over: boolean }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const signer = user?.signer;
  const ready = open && !!signer?.nip44;
  const seats = players.join(',');
  const mine = !!me && players.includes(me);
  const messages = useSyncExternalStore(subscribeGameChat, () => gameChatMessages(gameId));

  // People at this table may call each other while it is open.
  useEffect(() => {
    if (!open || !me) return;
    return sitWith(seats.split(',').filter((player) => player !== me));
  }, [open, seats, me]);

  useEffect(() => {
    if (!ready || !signer || !me) return;
    const everyone = seats.split(',');
    const controller = new AbortController();
    const { signal } = controller;
    const filter = { kinds: [GAME_CHAT_KIND], '#e': [gameId] };
    const take = (event: NostrEvent) => {
      // A call for the table travels the same way as its messages.
      const call = gameCallHeader(event, gameId, everyone, me);
      if (call) {
        if (!verifyEvent(event)) return;
        if (call.ended) endGameCall(gameId, call.room, call.by);
        else if (!hasGameCall(gameId, call.room)) void openGameCall(signer, event, call).then((found) => found && !signal.aborted && putGameCall(gameId, found), () => undefined);
        return;
      }
      const header = gameChatHeader(event, gameId, everyone, me);
      if (!header || hasGameChat(gameId, header.id) || !verifyEvent(event)) return;
      // Not readable: nothing to show.
      void openGameChat(signer, event, header).then((found) => found && !signal.aborted && putGameChat(gameId, found), () => undefined);
    };
    void (async () => {
      let since = Math.floor(Date.now() / 1000) - 30;
      // What was said before the window opened, while the live feed below is already connecting.
      void queryRelays(nostr, GAME_RELAYS, [{ ...filter, limit: 300 }], signal, { grace: 800, max: 6000 }).then((found) => found.forEach(take), () => undefined);
      while (!signal.aborted) {
        const started = Math.floor(Date.now() / 1000);
        try {
          for await (const message of nostr.group(GAME_RELAYS).req([{ ...filter, since }], { signal })) {
            if (message[0] === 'EVENT') take(message[2]);
          }
        } catch {
          // Closed or offline: tried again below.
        }
        since = started - 30;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    })();
    return () => controller.abort();
  }, [ready, signer, me, seats, gameId, nostr]);

  // The game is over: the chat goes, here and (this player's own messages) on the relays.
  useEffect(() => {
    if (!over) return;
    clearGameChat(gameId);
    if (!mine || !signer || cleared().includes(gameId)) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const own = await queryRelays(nostr, GAME_RELAYS, [{ kinds: [GAME_CHAT_KIND], authors: [me], '#e': [gameId], limit: 300 }], controller.signal, { grace: 1200, max: 8000 });
        if (controller.signal.aborted) return;
        if (own.length) {
          const removal = await signer.signEvent({
            kind: 5, content: '', created_at: Math.floor(Date.now() / 1000),
            tags: [...own.map((event) => ['e', event.id]), ['k', String(GAME_CHAT_KIND)]],
          });
          await nostr.event(removal, { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) });
        }
        localStorage.setItem(CLEARED_KEY, JSON.stringify([...cleared().filter((id) => id !== gameId), gameId].slice(-200)));
      } catch {
        // Offline, or the signer said no: tried again the next time the game is opened.
      }
    })();
    return () => controller.abort();
  }, [over, mine, signer, me, gameId, nostr]);

  const send = useCallback(async (text: string) => {
    if (!signer || !me) return;
    // On screen at once; encrypting and sending follow.
    const draft = draftGameChat(me, text);
    const { mark: _mark, ...message } = draft;
    putGameChat(gameId, { ...message, status: 'sending' });
    try {
      const events = await signGameChat(signer, gameId, seats.split(','), draft);
      await Promise.all(events.map((event) => nostr.event(event, { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) })));
      putGameChat(gameId, message);
    } catch (error) {
      putGameChat(gameId, { ...message, status: 'failed' });
      throw error;
    }
  }, [signer, me, gameId, seats, nostr]);

  return { messages, send, canSend: ready };
}
