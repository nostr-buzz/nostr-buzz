import { useNostr } from '@nostrify/react';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { nowSeconds } from '@/lib/dm/nip17';
import { clearGameChat, GAME_CHAT_WRAP, gameChatMessages, putGameChat, readGameChat, subscribeGameChat, writeGameChat } from '@/lib/games/chat';
import { GAME_RELAYS } from '@/lib/games/combs';

/**
 * The chat of one game, for its players while it is being played: it listens while `open`,
 * and forgets everything once the game is `over`.
 */
export function useGameChat(gameId: string, players: readonly string[], { open, over }: { open: boolean; over: boolean }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const signer = user?.signer;
  const ready = open && !!signer?.nip44;
  const seats = players.join(',');
  const messages = useSyncExternalStore(subscribeGameChat, () => gameChatMessages(gameId));

  useEffect(() => {
    if (over) clearGameChat(gameId);
  }, [over, gameId]);

  useEffect(() => {
    if (!ready || !signer || !me) return;
    const everyone = seats.split(',');
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let since = nowSeconds() - 15;
      while (!signal.aborted) {
        const started = nowSeconds();
        try {
          for await (const message of nostr.group(GAME_RELAYS).req([{ kinds: [GAME_CHAT_WRAP], '#e': [gameId], '#p': [me], since }], { signal })) {
            if (message[0] !== 'EVENT') continue;
            // Not ours to read, or not a message of this game: nothing to show.
            void readGameChat(signer, message[2], gameId, everyone).then((found) => found && !signal.aborted && putGameChat(gameId, found), () => undefined);
          }
        } catch {
          // Closed or offline: tried again below.
        }
        since = started - 15;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    })();
    return () => controller.abort();
  }, [ready, signer, me, seats, gameId, nostr]);

  const send = useCallback(async (text: string) => {
    if (!signer || !me) return;
    const { message, wraps } = await writeGameChat(signer, me, gameId, seats.split(','), text);
    putGameChat(gameId, { ...message, status: 'sending' });
    const sent = await Promise.allSettled(wraps.map((wrap) => nostr.event(wrap, { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) })));
    // It counts as sent when every other player's copy went out.
    const lost = wraps.some((wrap, index) => sent[index].status === 'rejected' && !wrap.tags.some(([name, value]) => name === 'p' && value === me));
    putGameChat(gameId, { ...message, status: lost ? 'failed' : undefined });
    if (lost) throw new Error('not sent');
  }, [signer, me, gameId, seats, nostr]);

  return { messages, send, canSend: ready };
}
