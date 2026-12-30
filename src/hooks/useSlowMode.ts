import { useEffect, useState } from 'react';

import { nowSeconds } from '@/lib/dm/nip17';
import type { Conversation } from '@/lib/dm/types';
import { slowWait } from '@/lib/groups/slowMode';

/** Seconds until the current user may write here again, counting down; 0 = now. */
export function useSlowMode(conversation: Conversation): number {
  const [now, setNow] = useState(nowSeconds);
  const pause = conversation.group?.slowForMe ?? 0;
  const until = (conversation.lastPostAt ?? 0) + pause;
  useEffect(() => {
    if (!pause) return;
    const timer = window.setInterval(() => {
      const next = nowSeconds();
      setNow(next);
      if (next >= until) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [pause, until]);
  // `now` stands still between waits: never count from before the last message.
  return slowWait(conversation, Math.max(now, conversation.lastPostAt ?? 0));
}
