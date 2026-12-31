import { useEffect, useEffectEvent, useRef } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useLiveShares, useLiveState } from '@/hooks/useLiveLocation';
import { useToast } from '@/hooks/useToast';
import { useWakeLock } from '@/hooks/useWakeLock';
import { type LivePlace, type LiveShare, liveShares } from '@/lib/dm/liveLocation';
import { t } from '@/lib/i18n';
import { distanceMeters } from '@/lib/location';

/** While moving, a place goes out this often at most. */
const MOVE_MS = 10_000;
const MOVE_METERS = 10;
/** Standing still, it only says "still here". */
const STILL_MS = 60_000;
/** Now and then relays keep one, for whoever opens the chat later. */
const KEEP_MS = 120_000;
const CHECK_MS = 2000;
/** The device slept: what it knew before is old. */
const SLEPT_MS = 30_000;

/** Sends this device's live locations while the app is open, whatever page is on screen. */
export function LiveLocationRunner() {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const shares = useLiveShares(owner);
  // A phone that locks its screen stops finding itself.
  useWakeLock(shares.length > 0);
  return owner ? shares.map((share) => <RunningShare key={share.id} owner={owner} share={share} />) : null;
}

function RunningShare({ owner, share }: { owner: string; share: LiveShare }) {
  const { getConversation, sendLivePlace } = useDM();
  const { toast } = useToast();
  const state = useLiveState({ id: share.id, pubkey: owner });
  const there = getConversation(share.chat).messages.some(({ id }) => id === share.id);
  const seen = useRef(false);
  const stopped = !!state?.stopped;

  const send = useEffectEvent((at: LivePlace | undefined, keep: boolean) => sendLivePlace(share, at, keep));
  const refused = useEffectEvent(() => {
    toast({ title: t('Location access is off.'), description: t('Live location stopped.'), variant: 'destructive' });
    void sendLivePlace(share, undefined, true);
  });

  // Stopped here or on another device, or its message is gone (deleted, or the chat was left or blocked).
  useEffect(() => {
    if (there) seen.current = true;
    if (stopped) liveShares.remove(owner, share.id);
    else if (!there && seen.current) void send(undefined, true);
  }, [there, stopped, owner, share.id]);

  useEffect(() => {
    const end = setTimeout(() => liveShares.remove(owner, share.id), Math.max(0, share.until * 1000 - Date.now()));
    return () => clearTimeout(end);
  }, [owner, share.id, share.until]);

  useEffect(() => {
    if (!there || stopped) return;
    const over = new AbortController();

    const run = () => new Promise<void>((resolve) => {
      if (over.signal.aborted || !('geolocation' in navigator)) return resolve();
      let latest: LivePlace | undefined;
      let sent: LivePlace | undefined;
      let sentAt = 0;
      let keptAt = 0;
      let busy = false;
      let checkedAt = Date.now();
      let watch = 0;

      const start = () => {
        navigator.geolocation.clearWatch(watch);
        latest = undefined;
        watch = navigator.geolocation.watchPosition(
          ({ coords }) => {
            latest = { place: { lat: coords.latitude, lon: coords.longitude }, accuracy: coords.accuracy };
            void check();
          },
          (error) => {
            // Lost for now: say nothing rather than an old place.
            latest = undefined;
            if (error.code === error.PERMISSION_DENIED && !over.signal.aborted) refused();
          },
          { enableHighAccuracy: true, maximumAge: 5000 },
        );
      };
      const check = async () => {
        const now = Date.now();
        const slept = now - checkedAt > SLEPT_MS;
        checkedAt = now;
        if (slept) return start();
        if (!latest || busy || over.signal.aborted || now >= share.until * 1000) return;
        const moved = !sent || distanceMeters(sent.place, latest.place) >= MOVE_METERS;
        if (now - sentAt < (moved ? MOVE_MS : STILL_MS)) return;
        const at = latest;
        const keep = now - keptAt >= KEEP_MS;
        busy = true;
        sentAt = now;
        if (await send(at, keep)) {
          sent = at;
          if (keep) keptAt = now;
        }
        busy = false;
      };

      start();
      const timer = setInterval(() => void check(), CHECK_MS);
      over.signal.addEventListener('abort', () => {
        clearInterval(timer);
        navigator.geolocation.clearWatch(watch);
        resolve();
      });
    });

    // One tab of this device sends; another takes over when it closes.
    if (navigator.locks) void navigator.locks.request(`nostr-buzz:live-location:${share.id}`, { signal: over.signal }, run).catch(() => undefined);
    else void run();
    return () => over.abort();
  }, [there, stopped, owner, share.id, share.until]);

  return null;
}
