import { useEffect, useEffectEvent, useRef } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { answeredChats, awaitsAnswer, isAway, markAnswered, unmarkAnswered, wroteSince } from '@/lib/dm/away';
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

  const waiting = useEffectEvent((chat: string) => !!me && isAway(settings, me, seconds())
    && awaitsAnswer(getConversation(chat), me, awaySince, seconds()) && !answeredChats(me, awaySince).includes(chat));
  const answer = useEffectEvent(async (chat: string) => {
    if (!me || !waiting(chat)) return;
    markAnswered(me, awaySince, [chat]);
    try {
      // Once it is in the chat, the chat itself tries again when it can't be delivered.
      await sendText(chat, settings.awayText.trim() || t("I'm away right now. I'll answer when I'm back."), { away: true });
    } catch (error) {
      // It never got there (the signer refused, say): the next message may get it.
      unmarkAnswered(me, awaySince, chat);
      throw error;
    }
  });

  /** Kept apart from the messages: those of a chat with a timer are gone after a while. */
  const noteAnswered = useEffectEvent(() => {
    if (!me || !isAway(settings, me, seconds())) return;
    const known = new Set(answeredChats(me, awaySince));
    const more = allConversations.filter((chat) => !known.has(chat.id) && wroteSince(chat, me, awaySince)).map(({ id }) => id);
    if (more.length) markAnswered(me, awaySince, more);
  });

  useEffect(() => {
    // Only a complete chat tells whether the user answered from another device.
    if (!me || !synced || !awaySince) return;
    noteAnswered();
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
