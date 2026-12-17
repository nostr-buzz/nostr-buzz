import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Mic, Video, Volume2 } from 'lucide-react';
import { Combobox } from '@/components/ui/combobox';
import { Switch } from '@/components/ui/switch';

import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Kind = 'audioinput' | 'videoinput' | 'audiooutput';
type OutputPicker = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

/** An on/off choice under the devices, such as the data saver. */
export interface DeviceToggle {
  label: string;
  description: string;
  icon?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** More choices, shown while it is on. */
  detail?: ReactNode;
}

/** The device in use, and how to move to another one. */
export interface DeviceRoute {
  /** The device's id, or '' for the system's default. */
  current: string;
  choose: (deviceId: string) => Promise<void>;
  /** What it gives now, for the microphone's level meter. */
  track?: MediaStreamTrack;
}

const icons: Record<Kind, ReactNode> = {
  audioinput: <Mic />,
  videoinput: <Video />,
  audiooutput: <Volume2 />,
};
const labels: Record<Kind, () => string> = {
  audioinput: () => t('Microphone'),
  videoinput: () => t('Camera'),
  audiooutput: () => t('Speaker'),
};
const failures: Record<Kind, () => string> = {
  audioinput: () => t('Could not change the microphone'),
  videoinput: () => t('Could not change the camera'),
  audiooutput: () => t('Could not switch audio output. Check device access and try again.'),
};
function unnamed(kind: Kind, n: number) {
  if (kind === 'audioinput') return tf('Microphone {n}', { n });
  if (kind === 'videoinput') return tf('Camera {n}', { n });
  return tf('Audio output {n}', { n });
}

const canRouteAudio = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function';

/** How loud the microphone hears you, so you can see it works before anyone has to say so. */
function MicLevel({ track }: { track: MediaStreamTrack }) {
  const bar = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (track.readyState !== 'live' || typeof AudioContext === 'undefined') return;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let frame = 0;
    let level = 0;
    const draw = () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      // Loudness from -60 dB (silence) up, rising at once and falling back gently.
      const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-8);
      const target = Math.min(1, Math.max(0, (db + 60) / 50));
      level = target > level ? target : level * 0.85 + target * 0.15;
      if (bar.current) bar.current.style.transform = `scaleX(${level.toFixed(3)})`;
      frame = requestAnimationFrame(draw);
    };
    const started = () => { if (context.state === 'running') setRunning(true); };
    context.addEventListener('statechange', started);
    void context.resume().then(started, () => undefined);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      context.removeEventListener('statechange', started);
      source.disconnect();
      void context.close().catch(() => undefined);
    };
  }, [track]);
  // A meter that can't hear stays away rather than look like a dead microphone.
  if (!running) return null;
  return (
    <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div ref={bar} className="h-full origin-left scale-x-0 rounded-full bg-linear-to-r from-emerald-500 to-emerald-400 rtl:origin-right" />
    </div>
  );
}

/** Microphone, camera and speaker pickers for a call or meeting under way, and its on/off choices. */
export function DeviceSettings({ microphone, camera, speaker, toggles = [] }: {
  microphone?: DeviceRoute;
  camera?: DeviceRoute;
  speaker?: DeviceRoute;
  toggles?: DeviceToggle[];
}) {
  const media: OutputPicker | undefined = navigator.mediaDevices;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  // What was picked here, until the call reports the device it now uses.
  const [chosen, setChosen] = useState<Partial<Record<Kind, string>>>({});
  // A speaker allowed through the browser's own chooser, which the device list may leave out.
  const [picked, setPicked] = useState<MediaDeviceInfo>();
  const [pending, setPending] = useState<Kind>();
  const [error, setError] = useState('');
  const toggleId = useId();

  useEffect(() => {
    if (!media?.enumerateDevices) return;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const list = await media.enumerateDevices();
        if (request === revision) setDevices(list.filter(device => device.deviceId));
      } catch {
        // Some browsers allow capture but keep the list of devices to themselves.
      }
    };
    void refresh();
    media.addEventListener('devicechange', refresh);
    return () => {
      revision++;
      media.removeEventListener('devicechange', refresh);
    };
  }, [media]);

  const choose = async (kind: Kind, route: DeviceRoute, deviceId: string) => {
    if (pending) return;
    setPending(kind);
    setError('');
    try {
      await route.choose(deviceId);
      setChosen(previous => ({ ...previous, [kind]: deviceId }));
    } catch {
      setError(failures[kind]());
    } finally {
      setPending(undefined);
    }
  };
  const pickOutput = async () => {
    if (!speaker || !media?.selectAudioOutput || pending) return;
    try {
      const device = await media.selectAudioOutput();
      setPicked(device);
      await choose('audiooutput', speaker, device.deviceId);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(failures.audiooutput());
    }
  };

  const row = (kind: Kind, route?: DeviceRoute) => {
    if (!route || (kind === 'audiooutput' && !canRouteAudio)) return null;
    const list = devices.filter(device => device.kind === kind && !(kind === 'audiooutput' && device.deviceId === 'default'));
    if (kind === 'audiooutput' && picked && !list.some(device => device.deviceId === picked.deviceId)) list.push(picked);
    const options = list.map((device, i) => ({ id: device.deviceId, name: device.label || unnamed(kind, i + 1) }));
    const value = chosen[kind] ?? (kind === 'audiooutput' && route.current === 'default' ? '' : route.current);
    if (kind === 'audiooutput' || !options.some(option => option.id === value)) options.unshift({ id: kind === 'audiooutput' ? '' : value, name: t('System default') });
    if (!options.length) return null;
    const id = `${toggleId}-${kind}`;
    return (
      <div key={kind} className="grid gap-2">
        <label htmlFor={id} className="text-sm font-medium">{labels[kind]()}</label>
        <Combobox id={id} value={value} options={options.map(option => ({ value: option.id, label: option.name }))}
          icon={icons[kind]} busy={pending === kind} disabled={!!pending && pending !== kind}
          onValueChange={next => void choose(kind, route, next)} />
        {kind === 'audioinput' && route.track && <MicLevel track={route.track} />}
      </div>
    );
  };
  const rows = [row('audioinput', microphone), row('videoinput', camera), row('audiooutput', speaker)].filter(Boolean);

  return (
    <div className="grid gap-4">
      {rows}
      {speaker && canRouteAudio && media?.selectAudioOutput && (
        <button type="button" disabled={!!pending} onClick={() => void pickOutput()} className="min-h-11 justify-self-start rounded-md px-2 text-sm underline">
          {t('Choose another device…')}
        </button>
      )}
      {speaker && !canRouteAudio && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Volume2 aria-hidden="true" className="size-4 shrink-0" />
          {t('Choose the speaker in your device’s sound controls.')}
        </p>
      )}
      {toggles.length > 0 && (
        <div className={rows.length || speaker ? 'grid gap-4 border-t pt-4' : 'grid gap-4'}>
          {toggles.map(({ label, description, icon, checked, onChange, detail }, i) => (
            <div key={label} className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                {icon && (
                  <span aria-hidden="true" className={cn('grid size-9 shrink-0 place-items-center rounded-lg transition-colors [&_svg]:size-[1.125rem]',
                    checked ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>
                    {icon}
                  </span>
                )}
                <label htmlFor={`${toggleId}-${i}`} className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{description}</span>
                </label>
                <Switch id={`${toggleId}-${i}`} checked={checked} onCheckedChange={onChange} />
              </div>
              {checked && detail}
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
