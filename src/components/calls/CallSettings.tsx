import { ScrollArea } from '@/components/ui/scroll-area';
import { Settings2 } from 'lucide-react';
import { type RefObject, useEffect, useState } from 'react';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import type { InputKind } from '@/lib/calls/mediaRoom';
import { DeviceSettings, type DeviceToggle } from './DeviceSettings';

import { t } from '@/lib/i18n';

/** Microphone, camera and speaker for the call under way, and its data saver and noise removal. */
export function CallSettings({ audioRef, inputDevice, microphoneTrack, video, visible, onOpenChange, onChooseInput, toggles }: {
  audioRef: RefObject<HTMLAudioElement | null>;
  /** Your microphone as sent, for its level meter. */
  microphoneTrack?: MediaStreamTrack;
  /** The microphone or camera in use. */
  inputDevice: (kind: InputKind) => string;
  /** The call has a camera to choose. */
  video: boolean;
  visible: boolean;
  onOpenChange: (open: boolean) => void;
  onChooseInput: (kind: InputKind, deviceId: string) => Promise<void>;
  toggles: DeviceToggle[];
}) {
  const [open, setOpen] = useState(false);
  // Read when the panel opens: devices can change under it (unplugged, or another app).
  const [inUse, setInUse] = useState({ microphone: '', camera: '', speaker: '' });
  useSpeakerFallback(audioRef);
  const change = (next: boolean) => {
    if (next) setInUse({ microphone: inputDevice('audioinput'), camera: inputDevice('videoinput'), speaker: audioRef.current?.sinkId ?? '' });
    setOpen(next);
    onOpenChange(next);
  };
  return (
    <Popover open={visible && open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('Call settings')} title={t('Call settings')}
          className="flex size-13 shrink-0 items-center justify-center rounded-full bg-white/15 text-white shadow-lg backdrop-blur-md hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none sm:size-14">
          <Settings2 className="size-6" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} collisionPadding={12} aria-label={t('Call settings')}
        className="z-[110] w-80 max-w-[calc(100vw-1.5rem)]">
        <ScrollArea className="max-h-[65dvh]">
          <PopoverTitle className="mb-3">{t('Call settings')}</PopoverTitle>
          <DeviceSettings
            microphone={{ current: inUse.microphone, choose: id => onChooseInput('audioinput', id), track: microphoneTrack }}
            camera={video ? { current: inUse.camera, choose: id => onChooseInput('videoinput', id) } : undefined}
            speaker={{
              current: inUse.speaker,
              choose: async id => {
                const audio = audioRef.current;
                if (!audio) throw new Error('No call audio');
                await audio.setSinkId(id);
              },
            }}
            toggles={toggles}
          />
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/** Back to the default speaker when the chosen one goes away, so the call isn't left silent. */
function useSpeakerFallback(audioRef: RefObject<HTMLAudioElement | null>) {
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (typeof HTMLMediaElement.prototype.setSinkId !== 'function' || !media?.enumerateDevices) return;
    const changed = async () => {
      const audio = audioRef.current;
      if (!audio?.sinkId) return;
      const selected = audio.sinkId;
      try {
        const list = await media.enumerateDevices();
        if (audioRef.current === audio && audio.sinkId === selected &&
            !list.some(device => device.kind === 'audiooutput' && device.deviceId === selected)) {
          await audio.setSinkId('');
        }
      } catch {
        // The system's own route stays in place.
      }
    };
    const resume = () => { if (document.visibilityState === 'visible') void changed(); };
    media.addEventListener('devicechange', changed);
    document.addEventListener('visibilitychange', resume);
    return () => {
      media.removeEventListener('devicechange', changed);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [audioRef]);
}
