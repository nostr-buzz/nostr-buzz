import { Bluetooth, Check, Ear, Headphones, Loader2, Monitor, Speaker, Usb, Volume2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { type SoundKind, type SoundPlace } from '@/lib/calls/soundRoute';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { type SoundRouteOptions, useSoundRoute } from './useSoundRoute';

const icons: Record<SoundKind, typeof Ear> = {
  ear: Ear, speaker: Volume2, wired: Headphones, headphones: Headphones, bluetooth: Bluetooth, usb: Usb, screen: Monitor, system: Speaker,
};
function label({ kind, name }: SoundPlace, n: number) {
  if (kind === 'system') return t('System default');
  if (name) return name;
  if (kind === 'ear') return t('Earpiece');
  if (kind === 'bluetooth') return t('Bluetooth');
  if (kind === 'usb') return t('USB audio');
  if (kind === 'wired' || kind === 'headphones') return t('Headphones');
  // A browser that keeps the names to itself.
  return n ? tf('Audio output {n}', { n }) : t('Speaker');
}

type Picker = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

/**
 * One tap from any call: ear or loudspeaker, and a list once there are headphones or other devices.
 * Stays away where neither the browser nor the phone lets a page move the sound.
 */
export function SoundOutput({ look, visible = true, onOpenChange, ...route }: SoundRouteOptions & {
  look: 'call' | 'meeting';
  visible?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { places, current, choose, busy, failed } = useSoundRoute(route);
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  if (!current || (places.length < 2)) return null;

  const Icon = icons[current.kind];
  const phone = !!current.phone;
  const pair = phone && places.length === 2 && places.some(place => place.kind === 'ear') && places.some(place => place.kind === 'speaker');
  const out = current.kind === 'speaker';
  const caption = phone && !pair && current.kind !== 'ear' ? label(current, 0) : t('Speaker');
  const face: ReactNode = busy ? <Loader2 aria-hidden="true" className={cn('motion-safe:animate-spin', look === 'call' ? 'size-6' : 'size-5')} />
    : pair ? <Volume2 aria-hidden="true" className={look === 'call' ? 'size-6' : 'size-5'} />
      : <Icon aria-hidden="true" className={look === 'call' ? 'size-6' : 'size-5'} />;
  const lit = phone && out;
  const props = {
    type: 'button' as const,
    'aria-busy': busy || undefined,
    ...(pair ? {
      'aria-pressed': out,
      'aria-label': t('Speaker'),
      title: out ? t('Earpiece') : t('Speaker'),
      onClick: () => void choose(places.find(place => place.kind === (out ? 'ear' : 'speaker'))!),
    } : { 'aria-label': tf('Sound: {name}', { name: label(current, 0) }), title: t('Play sound on') }),
  };
  const button = look === 'call' ? (
    <button {...props} className={cn('flex size-13 shrink-0 items-center justify-center rounded-full shadow-lg backdrop-blur-md transition-transform active:scale-95 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none motion-reduce:transition-none sm:size-14',
      lit ? 'bg-white text-stone-950' : 'bg-white/15 text-white hover:bg-white/25')}>
      {face}
    </button>
  ) : (
    <Button {...props} variant="ghost" className={cn('h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 text-xs sm:max-w-24',
      lit ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground')}>
      {face}
      <span className="-mx-2 max-w-[calc(100%+1rem)] truncate">{caption}</span>
    </Button>
  );

  const media: Picker | undefined = navigator.mediaDevices;
  const pick = async (place: SoundPlace) => {
    if (await choose(place)) change(false);
  };
  const other = async () => {
    try {
      const device = await media?.selectAudioOutput?.();
      if (device) await pick({ id: device.deviceId, kind: 'speaker', name: device.label });
    } catch { /* Closed without a choice. */ }
  };
  const control = pair ? button : (
    <Popover open={visible && open} onOpenChange={change}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} collisionPadding={12} aria-label={t('Play sound on')} className="z-[110] w-80 max-w-[calc(100vw-1.5rem)] p-2">
        <PopoverTitle className="px-3 pt-2 pb-1">{t('Play sound on')}</PopoverTitle>
        <ScrollArea className="max-h-[50dvh]">
          <div role="radiogroup" aria-label={t('Play sound on')} className="grid gap-1">
            {places.map((place, i) => {
              const Mark = icons[place.kind];
              const on = place.id === current.id && place.kind === current.kind;
              return (
                <button key={`${place.kind}-${place.id}`} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => void pick(place)}
                  className={cn('flex min-h-13 w-full items-center gap-3 rounded-xl px-3 py-2 text-start outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:opacity-60', on && 'bg-accent text-accent-foreground')}>
                  <Mark aria-hidden="true" className="size-5 shrink-0" />
                  <span className="grid min-w-0 flex-1">
                    <bdi className="truncate text-sm font-medium">{label(place, phone ? 0 : i)}</bdi>
                    {place.kind === 'system' && place.name && <bdi className="truncate text-xs text-muted-foreground">{place.name}</bdi>}
                  </span>
                  {on && <Check aria-hidden="true" className="size-5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </ScrollArea>
        {!phone && media?.selectAudioOutput && (
          <button type="button" disabled={busy} onClick={() => void other()} className="mt-1 min-h-11 w-full rounded-xl px-3 text-start text-sm underline">{t('Choose another device…')}</button>
        )}
        {failed && <p role="alert" className="px-3 py-2 text-sm text-destructive">{t('Could not switch audio output. Check device access and try again.')}</p>}
      </PopoverContent>
    </Popover>
  );
  if (look === 'meeting') return control;
  return (
    <div className="flex max-w-20 min-w-0 flex-1 basis-0 flex-col items-center gap-1.5">
      {control}
      <span aria-hidden="true" className="max-w-full truncate text-xs text-white/80">{caption}</span>
    </div>
  );
}
