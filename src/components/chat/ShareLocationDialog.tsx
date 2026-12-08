import { Loader2, MapPinOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { LocationCard } from '@/components/chat/LocationCard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';
import type { LatLon } from '@/lib/geohash';
import { t } from '@/lib/i18n';
import { locationLink } from '@/lib/location';

type Fix = { status: 'locating' } | { status: 'found'; place: LatLon; accuracy: number } | { status: 'failed'; message: string };

const supported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

function failure(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return t('Location access is off.');
  if (error.code === error.TIMEOUT) return t('Finding you took too long.');
  return t("Couldn't find where you are.");
}

/** Finds where the user is, shows it, and sends it only when they choose to. */
export function ShareLocationDialog({ conversationId, onClose }: { conversationId: string; onClose(): void }) {
  const { sendText } = useDM();
  const [fix, setFix] = useState<Fix>({ status: 'locating' });
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = useRef(true);
  useEffect(() => () => { open.current = false; }, []);

  useEffect(() => {
    if (!supported()) return;
    let current = true;
    navigator.geolocation.getCurrentPosition(
      position => {
        if (current) setFix({ status: 'found', place: { lat: position.coords.latitude, lon: position.coords.longitude }, accuracy: position.coords.accuracy });
      },
      reason => { if (current) setFix({ status: 'failed', message: failure(reason) }); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
    return () => { current = false; };
  }, [round]);

  function retry() {
    setFix({ status: 'locating' });
    setError('');
    setRound(value => value + 1);
  }

  async function send() {
    if (fix.status !== 'found' || busy) return;
    setBusy(true);
    setError('');
    try {
      // The messenger owns delivery and retries once the message enters its outbox.
      await sendText(conversationId, locationLink(fix.place));
      if (open.current) onClose();
    } catch {
      if (open.current) setError(t("Couldn't send the location."));
    } finally {
      if (open.current) setBusy(false);
    }
  }

  const shown: Fix = supported() ? fix : { status: 'failed', message: t("Location isn't available here.") };

  return <Dialog open onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy} className="sm:max-w-sm" aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t('Share location')}</DialogTitle></DialogHeader>
      <DialogBody>
        <div aria-live="polite" className="flex min-h-48 flex-col items-center justify-center gap-3 text-center">
          {shown.status === 'locating' && <>
            <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t('Finding you…')}</p>
          </>}
          {shown.status === 'found' && <LocationCard place={shown.place} url={locationLink(shown.place)} accuracy={shown.accuracy} className="w-full" />}
          {shown.status === 'failed' && <>
            <MapPinOff aria-hidden="true" className="size-6 text-muted-foreground" />
            <p className="max-w-60 text-sm text-muted-foreground">{shown.message}</p>
          </>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      </DialogBody>
      <DialogFooter>
        {shown.status === 'failed' && supported() && <Button variant="outline" onClick={retry}>{t('Try again')}</Button>}
        {shown.status === 'found' && <>
          <Button variant="outline" disabled={busy} onClick={retry}>{t('Refresh')}</Button>
          <Button disabled={busy} onClick={() => void send()}>{busy ? t('Sending…') : t('Send')}</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
