import { Radio } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEndStream, useKeepStreamLive } from '@/hooks/useLive';
import { t } from '@/lib/i18n';
import { stopBroadcast, useBroadcast } from '@/lib/social/broadcast';
import { liveRoute } from '@/lib/social/live';

/**
 * While this device sends live video and its owner looks at another page: a way back, so the
 * camera is never on without a sign of it. Also keeps the stream marked live, and marks it over
 * when its time is up or its owner logs out.
 */
export function BroadcastDock() {
  const { phase, stream } = useBroadcast();
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const { mutate: end } = useEndStream(stream);
  useKeepStreamLive(phase === 'live' ? stream : undefined);

  useEffect(() => {
    if (phase !== 'over') return;
    end();
    stopBroadcast();
  }, [phase, end]);

  const owner = stream?.author;
  useEffect(() => {
    if (owner && user?.pubkey !== owner) stopBroadcast();
  }, [owner, user?.pubkey]);

  if (!stream || phase === 'over' || phase === 'off') return null;
  const route = liveRoute(stream);
  if (pathname === route) return null;
  return (
    <Link to={route}
      className="fixed end-4 bottom-[calc(var(--mobile-nav-offset)+5.5rem)] md:bottom-[calc(var(--safe-bottom)+5.5rem)] z-40 inline-flex h-11 items-center gap-2 rounded-full bg-red-600 px-4 text-sm font-semibold text-white shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:bottom-6">
      <Radio aria-hidden="true" className="size-4 motion-safe:animate-pulse" />
      {phase === 'live' ? t("You're live") : phase === 'lost' ? t('Connection lost') : t('Reconnecting…')}
    </Link>
  );
}
