import { type ReactNode, useEffect, useId, useState } from 'react';
import { Switch } from '@/components/ui/switch';

import { t, tf } from '@/lib/i18n';

type Kind = 'audioinput' | 'videoinput' | 'audiooutput';
type OutputPicker = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

/** An on/off choice under the devices, such as the data saver. */
export interface DeviceToggle {
  label: string;
  description: string;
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
}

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
    // One microphone or one camera leaves nothing to choose.
    if (kind !== 'audiooutput' && options.length < 2) return null;
    return (
      <label key={kind} className="grid gap-1.5 text-sm font-medium">
        {labels[kind]()}
        <select value={value} disabled={!!pending} aria-busy={pending === kind || undefined}
          onChange={event => void choose(kind, route, event.target.value)}
          className="min-h-11 w-full rounded-md border bg-background px-2 text-sm font-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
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
        <p className="text-sm text-muted-foreground">{t('This browser uses your system audio route. Check your device’s sound controls for available outputs.')}</p>
      )}
      {toggles.length > 0 && (
        <div className={rows.length || speaker ? 'grid gap-4 border-t pt-4' : 'grid gap-4'}>
          {toggles.map(({ label, description, checked, onChange, detail }, i) => (
            <div key={label} className="grid gap-3">
              <div className="flex items-center justify-between gap-4">
                <label htmlFor={`${toggleId}-${i}`} className="grid gap-0.5">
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
