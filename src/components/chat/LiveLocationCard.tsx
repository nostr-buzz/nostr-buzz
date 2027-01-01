import { Maximize2 } from 'lucide-react';
import { Suspense, useState } from 'react';

import { LocationCard, PlaceMap } from '@/components/chat/LocationCard';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { useDM } from '@/hooks/useDM';
import { useLiveState, useNow } from '@/hooks/useLiveLocation';
import { liveUntil } from '@/lib/dm/liveLocation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { locale, t, tf } from '@/lib/i18n';
import { locationLink, mapLinkPlace } from '@/lib/location';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const LiveLocationDialog = lazy(() => import('@/components/chat/LiveLocationDialog').then((module) => ({ default: module.LiveLocationDialog })));

const clock = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** No word for this long: the place may be old. */
const QUIET_SECONDS = 180;

export function LiveDot({ quiet = false }: { quiet?: boolean }) {
  return (
    <span aria-hidden="true" className="relative flex size-2.5 shrink-0">
      {!quiet && <span className="absolute inset-0 rounded-full bg-sky-500/60 motion-safe:animate-ping" />}
      <span className={cn('relative size-2.5 rounded-full', quiet ? 'bg-muted-foreground/60' : 'bg-sky-500')} />
    </span>
  );
}

/** Someone's place while they share it: the map follows them until it ends or they stop. */
export function LiveLocationCard({ message, mine, conversation }: { message: ChatMessage; mine: boolean; conversation: Conversation }) {
  const { sendLivePlace } = useDM();
  const state = useLiveState(message);
  const until = liveUntil(message) ?? 0;
  const [open, setOpen] = useState(false);
  const [mountedAt] = useState(() => Date.now() / 1000);
  const now = useNow(!state?.stopped && until > mountedAt);
  const place = state?.last?.place ?? mapLinkPlace(message.content.trim());
  if (!place) return null;
  if (state?.stopped || now >= until) return <LocationCard place={place} url={locationLink(place)} title={t('Live location ended')} />;

  const at = state?.last ? state.at : message.created_at;
  return (
    <div className="w-64 max-w-full overflow-hidden rounded-xl border bg-card text-start text-card-foreground">
      <button type="button" onClick={() => setOpen(true)} aria-label={t('Open live location')}
        className="block w-full text-start transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <PlaceMap place={place}>
          <span className="absolute -translate-x-1/2 -translate-y-1/2"><UserAvatar pubkey={message.pubkey} className="size-10 ring-3 ring-sky-500" /></span>
        </PlaceMap>
        <span className="flex items-center gap-2.5 px-3 py-2">
          <LiveDot quiet={now - at > QUIET_SECONDS} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{t('Live location')}</span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              {tf('Until {when}', { when: clock.format(until * 1000) })} · <RelativeTime seconds={at} interactive={false} />
            </span>
          </span>
          <Maximize2 aria-hidden="true" className="size-4 shrink-0 opacity-60" />
        </span>
      </button>
      {mine && (
        <button type="button" onClick={() => void sendLivePlace({ id: message.id, chat: message.conversationId, until }, undefined, true)}
          className="block min-h-11 w-full border-t text-center text-sm font-semibold text-destructive transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          {t('Stop sharing')}
        </button>
      )}
      {open && <Suspense fallback={null}><LiveLocationDialog conversation={conversation} startId={message.id} onClose={() => setOpen(false)} /></Suspense>}
    </div>
  );
}
