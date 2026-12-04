import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { cn } from '@/lib/utils';
import { captureOptions, deviceError, type MeetingDeviceChoice, type MeetingInput } from './meetingPreflightMedia';

import { t } from '@/lib/i18n';
export type { MeetingDeviceChoice } from './meetingPreflightMedia';

function useInputDevices(permissionRevision: number) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let revision = 0;
    async function refresh() {
      const request = ++revision;
      try {
        const list = await media.enumerateDevices();
        if (request === revision) setDevices(list.filter(d => d.deviceId && d.deviceId !== 'default'));
      } catch {
        // Some browsers allow default capture while restricting device enumeration.
      }
    }
    void refresh();
    media.addEventListener('devicechange', refresh);
    return () => {
      revision++;
      media.removeEventListener('devicechange', refresh);
    };
  }, [permissionRevision]);
  return devices;
}

function CameraPreview({ stream }: { stream: MediaStream }) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.srcObject = stream;
    void element.play().catch(() => { if (element.srcObject === stream) setPaused(true); });
    return () => { element.srcObject = null; };
  }, [stream]);
  return (
    <div className="relative aspect-video overflow-hidden rounded-xl bg-black shadow-sm">
      <video ref={video} autoPlay playsInline muted aria-label={t('Private camera preview')}
        onPlaying={() => setPaused(false)} onPause={() => setPaused(true)}
        className={cn('size-full object-contain', mirrorSelfView(stream.getVideoTracks()[0]) && '-scale-x-100')} />
      {paused && <div className="absolute inset-0 grid place-items-center">
        <Button type="button" variant="secondary" onClick={() => void video.current?.play().catch(() => setPaused(true))}>
          {t('Resume preview')}
        </Button>
      </div>}
    </div>
  );
}

function MicrophoneLevel({ stream }: { stream: MediaStream }) {
  const audio = useRef<AudioContext | null>(null);
  const [state, setState] = useState<'starting' | 'running' | 'paused' | 'unavailable'>('starting');
  const attachMeter = useCallback((meter: HTMLMeterElement | null) => {
    if (!meter) return;
    let context: AudioContext | undefined;
    let timer: number | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    function syncState() {
      setState(context?.state === 'running' ? 'running' : 'paused');
    }
    try {
      context = new AudioContext();
      audio.current = context;
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // Keep the microphone out of the speakers.
      const samples = new Float32Array(analyser.fftSize);
      const input = analyser;
      timer = window.setInterval(() => {
        input.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const decibels = 10 * Math.log10(sum / samples.length);
        meter.value = Math.max(0, Math.min(100, (decibels + 60) * 100 / 60));
      }, 100);
      context.addEventListener('statechange', syncState);
      syncState();
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      setState('unavailable');
    }
    return () => {
      window.clearInterval(timer);
      source?.disconnect();
      analyser?.disconnect();
      context?.removeEventListener('statechange', syncState);
      if (context && context.state !== 'closed') void context.close().catch(() => {});
      audio.current = null;
    };
  }, [stream]);
  if (state === 'unavailable') return <p role="status" className="text-sm text-muted-foreground">{t('Your microphone is on. This browser can’t show its level.')}</p>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span>{t('Mic level')}</span>
      <meter ref={attachMeter} min={0} max={100} aria-label={t('Microphone input level')} className="h-4 min-w-16 flex-1" />
      {state === 'paused' && <Button type="button" variant="outline" className="min-h-11"
        onClick={() => void audio.current?.resume().catch(() => setState('unavailable'))}>{t('Start level meter')}</Button>}
    </div>
  );
}

function PrivatePreview({ device, deviceId, onReady, onFailure }: {
  device: MeetingInput; deviceId?: string; onReady: () => void; onFailure: (message: string) => void;
}) {
  const [stream, setStream] = useState<MediaStream>();
  const ready = useEffectEvent(onReady);
  const failed = useEffectEvent(onFailure);
  useLayoutEffect(() => {
    let disposed = false;
    let owned: MediaStream | undefined;
    function release() {
      disposed = true;
      for (const track of owned?.getTracks() ?? []) {
        track.removeEventListener('ended', interrupted);
        track.stop();
      }
      owned = undefined;
    }
    function interrupted() {
      if (disposed) return;
      release();
      failed(device === 'camera' ? t('Your camera stopped. Turn it on again to retry.') : t('Your microphone stopped. Turn it on again to retry.'));
    }
    async function start() {
      // A discarded Strict Mode mount should never open a permission prompt.
      await Promise.resolve();
      if (disposed) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        failed(device === 'camera'
          ? t('To use your camera, open this meeting in a browser with secure device access.')
          : t('To use your microphone, open this meeting in a browser with secure device access.'));
        return;
      }
      try {
        const options = captureOptions(device, deviceId);
        owned = await navigator.mediaDevices.getUserMedia(device === 'camera' ? { video: options } : { audio: options });
        // A permission prompt may resolve after a switch, Join, or navigation.
        if (disposed) { release(); return; }
        const tracks = owned.getTracks();
        if (!tracks.length || tracks.some(track => track.readyState === 'ended')) { interrupted(); return; }
        for (const track of tracks) track.addEventListener('ended', interrupted);
        setStream(owned);
        ready();
      } catch (cause) {
        if (disposed) return;
        release();
        failed(deviceError(device, cause));
      }
    }
    void start();
    window.addEventListener('pagehide', interrupted);
    return () => {
      release();
      window.removeEventListener('pagehide', interrupted);
    };
  }, [device, deviceId]);
  if (!stream) return (
    <p role="status" className={cn('text-sm text-muted-foreground',
      device === 'camera' && 'grid aspect-video place-items-center rounded-xl bg-muted')}>
      {device === 'camera' ? t('Starting camera…') : t('Starting microphone…')}
    </p>
  );
  return device === 'camera' ? <CameraPreview stream={stream} /> : <MicrophoneLevel stream={stream} />;
}

function DeviceInput({ device, devices, enabled, deviceId, disabled, change, onReady }: {
  device: MeetingInput; devices: MediaDeviceInfo[]; enabled: boolean; deviceId?: string; disabled?: boolean;
  change: (patch: Partial<MeetingDeviceChoice>) => void; onReady: () => void;
}) {
  const [error, setError] = useState('');
  const camera = device === 'camera';
  const label = camera ? t('Camera') : t('Microphone');
  const Icon = camera ? (enabled ? Video : VideoOff) : (enabled ? Mic : MicOff);
  const options = devices.filter(d => d.kind === (camera ? 'videoinput' : 'audioinput'));
  const controls = (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
      <Button type="button" variant={enabled ? 'default' : 'outline'} className="h-11 justify-start rounded-full px-4"
        disabled={disabled} aria-label={label} aria-pressed={enabled} onClick={() => {
          setError('');
          change({ [device]: !enabled });
        }}>
        <Icon aria-hidden="true" /> {enabled ? t('On') : t('Off')}
      </Button>
      <select aria-label={camera ? t('Camera device') : t('Microphone device')} value={deviceId ?? ''} disabled={disabled}
        className="h-11 w-full min-w-0 rounded-lg border bg-background px-3 text-base text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onChange={event => {
          setError('');
          change({ [camera ? 'cameraId' : 'microphoneId']: event.target.value || undefined });
        }}>
        <option value="">{camera ? t('Camera: system default') : t('Microphone: system default')}</option>
        {deviceId && !options.some(d => d.deviceId === deviceId) && <option value={deviceId}>{camera ? t('Selected camera') : t('Selected microphone')}</option>}
        {options.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
      </select>
    </div>
  );
  const preview = enabled && !disabled ? (
    <PrivatePreview key={deviceId ?? ''} device={device} deviceId={deviceId} onReady={onReady}
      onFailure={message => { setError(message); change({ [device]: false }); }} />
  ) : camera && (
    <div className="grid aspect-video place-content-center justify-items-center gap-2 rounded-xl bg-muted text-sm text-muted-foreground">
      <VideoOff aria-hidden="true" className="size-7" />{disabled && enabled ? t('Preview paused') : t('Camera is off')}
    </div>
  );
  return (
    <div className="grid min-w-0 gap-2.5">
      {/* The picture leads, like a mirror; the microphone's controls lead its level. */}
      {camera ? <>{preview}{controls}</> : <>{controls}{preview}</>}
      {!enabled && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function MeetingPreflight({ value, onChange, disabled }: {
  value: MeetingDeviceChoice; onChange: (choice: MeetingDeviceChoice) => void; disabled?: boolean;
}) {
  const [revision, refreshDevices] = useReducer((n: number) => n + 1, 0);
  const devices = useInputDevices(revision);
  const latest = useRef(value);
  useLayoutEffect(() => { latest.current = value; }, [value]);
  function change(patch: Partial<MeetingDeviceChoice>) {
    // Both devices can fail before React commits the parent's next value.
    latest.current = { ...latest.current, ...patch };
    onChange(latest.current);
  }
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4">
      <legend className="sr-only">{t('Private preview')}</legend>
      <DeviceInput device="camera" enabled={value.camera} deviceId={value.cameraId} devices={devices}
        disabled={disabled} change={change} onReady={refreshDevices} />
      <DeviceInput device="microphone" enabled={value.microphone} deviceId={value.microphoneId} devices={devices}
        disabled={disabled} change={change} onReady={refreshDevices} />
      <p className="text-sm text-muted-foreground">{t('Only you see this until you join. What is on will be shared.')}</p>
    </fieldset>
  );
}
