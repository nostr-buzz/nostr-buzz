import { useEffect, useEffectEvent, useRef } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { answeredChats, awaitsAnswer, isAway, markAnswered } from '@/lib/dm/away';
import { t } from '@/lib/i18n';

/** Each device waits its own while, so the answer of the first one reaches the others in time. */
const WAIT = 2000;
const SPREAD = 8000;

const seconds = () => Math.floor(Date.now() / 1000);

/** Sends the away message, once to each person, while the app is open. */
export function AwayRunner() {
  const me = useCurrentUser().user?.pubkey;
  const { settings } = useChatSettings();
  const { synced, allConversations, getConversation, sendText } = useDM();
  const { awaySince } = settings;
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const waiting = useEffectEvent((chat: string) => !!me && isAway(settings, seconds())
    && awaitsAnswer(getConversation(chat), me, awaySince, seconds()) && !answeredChats(me, awaySince).includes(chat));
  const answer = useEffectEvent(async (chat: string) => {
    if (!me || !waiting(chat)) return;
    // Noted first: an answer that fails is tried again by the chat itself, not by writing another.
    markAnswered(me, awaySince, chat);
    await sendText(chat, settings.awayText.trim() || t("I'm away right now. I'll answer when I'm back."), { away: true });
  });

  useEffect(() => {
    // Only a complete chat tells whether the user answered from another device.
    if (!me || !synced || !awaySince) return;
    const running = timers.current;
    for (const { id } of allConversations) {
      if (running.has(id) || !waiting(id)) continue;
      running.set(id, setTimeout(() => {
        const send = () => answer(id);
        void (navigator.locks ? navigator.locks.request(`nostr-buzz:away:${me}`, send) : send())
          .catch((error: unknown) => console.warn('Away message was not sent', error))
          .finally(() => running.delete(id));
      }, WAIT + Math.random() * SPREAD));
    }
  }, [me, synced, awaySince, allConversations]);

  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running.values()) clearTimeout(timer);
      running.clear();
    };
  }, [me, awaySince]);

  return null;
}
