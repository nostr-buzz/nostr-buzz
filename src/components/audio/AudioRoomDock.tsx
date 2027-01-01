import { Suspense, useEffect, useRef } from 'react';
import { useMatch } from 'react-router-dom';

import { PageLoading } from '@/components/PageLoading';
import { toast } from '@/hooks/useToast';
import { leaveAudioRoom, useAudioRoom } from '@/lib/audioRoomSession';
import { lazy } from '@/lib/lazy';

const AudioRoomPage = lazy(() => import('@/pages/AudioRoomPage'));

/**
 * Audio rooms render here rather than inside the routes, so the room this device is in plays
 * on while the person reads elsewhere: away from its page it shrinks to a small player.
 */
export function AudioRoomDock() {
  const here = useMatch('/rooms/:slug')?.params.slug;
  const room = useAudioRoom();
  const joined = room.phase !== 'idle' ? room.slug : undefined;
  const ended = room.phase === 'ended';
  const message = room.message;
  // The room ended while its page was open: the page already said why.
  const seen = useRef(false);

  useEffect(() => {
    if (!ended) {
      seen.current = false;
      return;
    }
    if (joined === here) {
      seen.current = true;
      return;
    }
    // Over while the person was elsewhere: say why, and put the player away.
    if (!seen.current && message) toast({ title: message });
    seen.current = false;
    leaveAudioRoom();
  }, [ended, joined, here, message]);

  const slugs = [...new Set([joined, here])].filter((slug): slug is string => !!slug);
  return slugs.map((slug) => {
    const shown = slug === here;
    if (!shown && ended) return null;
    return (
      <Suspense key={slug} fallback={shown ? <PageLoading /> : null}>
        <AudioRoomPage slug={slug} minimized={!shown} />
      </Suspense>
    );
  });
}
