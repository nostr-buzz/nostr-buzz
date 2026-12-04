import { Volume2 } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';

import { t, tf } from '@/lib/i18n';
type OutputPicker = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

export function CallAudioOutput({ audioRef, visible }: { audioRef: RefObject<HTMLAudioElement | null>; visible: boolean }) {
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState('');
  const [chosen, setChosen] = useState<MediaDeviceInfo>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const choosing = useRef(false);
  const devices: OutputPicker | undefined = navigator.mediaDevices;
  const canRoute = typeof HTMLMediaElement.prototype.setSinkId === 'function';

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !canRoute || !devices?.enumerateDevices) return;
    let revision = 0;
    const refresh = async (deviceChanged: boolean) => {
      const version = ++revision;
      try {
        const list = (await devices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId);
        if (version !== revision) return;
        setOutputs(list);
        if (deviceChanged && audio.sinkId && !choosing.current && !list.some(d => d.deviceId === audio.sinkId)) {
          await audio.setSinkId('');
          if (version !== revision) return;
          setChosen(undefined);
        }
        setSelected(audio.sinkId);
      } catch {
        // The system default remains available when device enumeration is restricted.
      }
    };
    const changed = () => { void refresh(true); };
    void refresh(false);
    devices.addEventListener('devicechange', changed);
    return () => {
      revision++;
      devices.removeEventListener('devicechange', changed);
    };
  }, [audioRef, canRoute, devices, open]);

  const choose = async (deviceId?: string) => {
    const audio = audioRef.current;
    if (!audio || choosing.current) return;
    choosing.current = true;
    setPending(true);
    setError('');
    try {
      const device = deviceId === undefined ? await devices?.selectAudioOutput?.() : undefined;
      if (audio !== audioRef.current) return;
      const id = device?.deviceId ?? deviceId;
      if (id === undefined) return;
      await audio.setSinkId(id);
      if (device) setChosen(device);
      setSelected(audio.sinkId);
      setOpen(false);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        setError(t('Could not switch audio output. Check device access and try again.'));
      }
    } finally {
      choosing.current = false;
      setPending(false);
    }
  };

  const options = outputs.filter(d => d.deviceId !== 'default');
  if (chosen && chosen.deviceId !== 'default' && !options.some(d => d.deviceId === chosen.deviceId)) options.push(chosen);
  const routes = [{ id: '', name: t('System default') }, ...options.map((d, i) => ({
    id: d.deviceId, name: d.label || tf('Audio output {n}', { n: i + 1 }),
  }))];
  return (
    <Popover open={visible && open} onOpenChange={next => { setOpen(next); setError(''); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('Audio output')} title={t('Audio output')}
          className="flex size-13 shrink-0 items-center justify-center rounded-full bg-white/15 text-white shadow-lg backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none sm:size-14">
          <Volume2 className="size-6" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} collisionPadding={12} aria-label={t('Audio output')} className="z-[110] max-h-[65dvh] max-w-[calc(100vw-1.5rem)] overflow-y-auto">
        <PopoverTitle>{t('Audio output')}</PopoverTitle>
        {canRoute && (
          <select aria-label={t('Playback device')} value={selected === 'default' ? '' : selected} disabled={pending}
            onChange={event => void choose(event.target.value)} className="mt-2 min-h-11 w-full rounded-md border bg-background px-2 text-sm">
            {routes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        )}
        {canRoute && devices?.selectAudioOutput && (
          <button type="button" disabled={pending} onClick={() => void choose()} className="min-h-11 rounded-md px-2 text-sm underline">
            {t('Choose another device…')}
          </button>
        )}
        {(!canRoute || (options.length === 0 && !devices?.selectAudioOutput)) && (
          <p className="mt-2 text-sm text-muted-foreground">{t('This browser uses your system audio route. Check your device’s sound controls for available outputs.')}</p>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}
