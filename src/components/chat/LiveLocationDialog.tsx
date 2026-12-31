import { ArrowUpRight } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { LiveDot } from '@/components/chat/LiveLocationCard';
import { LocationMap, type LocationMapHandle } from '@/components/chat/LocationMap';
import { useFlatOnceOpen } from '@/components/chat/useFlatOnceOpen';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLiveStates, useNow } from '@/hooks/useLiveLocation';
import { liveStates, liveUntil } from '@/lib/dm/liveLocation';
import type { Conversation } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { locationLink, MAP_CREDIT_URL, mapLinkPlace } from '@/lib/location';
import { cn } from '@/lib/utils';

/** Everyone sharing a live location in this chat, on one map that follows the picked person. */
export function LiveLocationDialog({ conversation, startId, onClose }: { conversation: Conversation; startId: string; onClose(): void }) {
  const map = useRef<LocationMapHandle>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  useFlatOnceOpen(mapBox);
  const states = useLiveStates();
  const now = useNow();
  const [picked, setPicked] = useState(startId);
  /** The map keeps up with the picked person until it is moved by hand. */
  const [following, setFollowing] = useState(true);
  const [ready, setReady] = useState(false);

  const sharing = conversation.messages.flatMap((message) => {
    const until = liveUntil(message);
    const state = liveStates.of(states, message);
    const place = state?.last?.place ?? mapLinkPlace(message.content.trim());
    // The one that was opened stays on the map after it ends.
    const over = until === undefined || state?.stopped || until <= now;
    if (until === undefined || !place || (over && message.id !== startId)) return [];
    return [{ id: message.id, pubkey: message.pubkey, place, over, at: state?.last ? state.at : message.created_at }];
  });
  const current = sharing.find(({ id }) => id === picked) ?? sharing[0];
  const [start] = useState(() => ({ place: current?.place ?? { lat: 0, lon: 0 }, zoom: 16 }));

  const follow = useEffectEvent(() => {
    if (following && current) map.current?.show(current.place);
  });
  const { lat, lon } = current?.place ?? start.place;
  useEffect(() => {
    if (ready) follow();
  }, [ready, lat, lon]);

  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('Live location')}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-3">
          <div ref={mapBox} className="relative isolate h-[min(60dvh,30rem)] overflow-hidden rounded-xl border bg-muted">
            <LocationMap ref={map} start={start} label={t('Map')} onReady={() => setReady(true)} onMove={() => undefined} onTouch={() => setFollowing(false)}
              pins={sharing.map(({ id, pubkey, place, over }) => ({
                id, place, front: id === current?.id,
                content: <UserAvatar pubkey={pubkey} className={cn('size-11 shadow-md ring-3', over ? 'opacity-70 ring-muted-foreground' : 'ring-sky-500')} />,
              }))} />
            <a href={MAP_CREDIT_URL} target="_blank" rel="noopener noreferrer"
              className="absolute start-1.5 bottom-1.5 z-[1000] rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              © OpenStreetMap
            </a>
          </div>
          <ul className="space-y-1">
            {sharing.map(({ id, pubkey, place, over, at }) => (
              <li key={id} className="flex items-center gap-1">
                <button type="button" aria-pressed={following && id === current?.id}
                  onClick={() => { setPicked(id); setFollowing(true); map.current?.show(place, { minZoom: 16 }); }}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-start transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent/60">
                  <UserAvatar pubkey={pubkey} className="size-9" />
                  <span className="min-w-0 flex-1">
                    <AuthorName pubkey={pubkey} className="block truncate text-sm font-semibold" />
                    <span className="block truncate text-xs text-muted-foreground">
                      {over ? t('Live location ended') : <RelativeTime seconds={at} interactive={false} />}
                    </span>
                  </span>
                  <LiveDot quiet={over} />
                </button>
                <a href={locationLink(place)} target="_blank" rel="noopener noreferrer" aria-label={t('Open map')} title={t('Open map')}
                  className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                  <ArrowUpRight className="size-5 rtl:-scale-x-100" />
                </a>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
