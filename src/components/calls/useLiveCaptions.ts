import { useEffect, useRef, useState } from 'react';
import { toast } from '@/hooks/useToast';
import { LiveCaptions, type CaptionsEvent } from '@/lib/captions/liveCaptions';

import { t } from '@/lib/i18n';

export interface CaptionLine {
  id: number;
  text: string;
  /** Whether this is all they said, or what they have said so far. */
  final: boolean;
  speaker?: string;
}

export type CaptionsState = 'off' | 'loading' | 'on' | 'failed';

interface Run {
  status: Exclude<CaptionsState, 'off'>;
  /** How much of the speech model is here, from 0 to 1. */
  progress: number;
  lines: CaptionLine[];
}

const FRESH: Run = { status: 'loading', progress: 0, lines: [] };
const OFF = { state: 'off' as CaptionsState, progress: 0, lines: [] as CaptionLine[] };
// A finished sentence stays this long, unless newer ones push it out first.
const LINGER = 7000;
const SHOWN = 2;

/**
 * Live captions of the other people in a call or meeting, written on this device.
 * `speaking`: the name of whoever speaks now, in a meeting, to put before their words.
 */
export function useLiveCaptions({ enabled, language, tracks, gpu, speaking }: {
  enabled: boolean;
  language: string;
  tracks: MediaStreamTrack[];
  /** May use the graphics chip and the larger model. */
  gpu: boolean;
  speaking?: string;
}) {
  const [run, setRun] = useState<Run>(FRESH);
  const engine = useRef<LiveCaptions | undefined>(undefined);
  const latest = useRef({ language, tracks, speaking });

  useEffect(() => {
    latest.current = { language, tracks, speaking };
  }, [language, tracks, speaking]);

  useEffect(() => {
    if (!enabled) return;
    const speakers = new Map<number, string | undefined>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      setRun(previous => ({ ...previous, status: 'failed', lines: [] }));
      toast({ title: t('Live captions could not start'), variant: 'destructive' });
    };
    const write = (id: number, text: string, final: boolean) => {
      const speaker = speakers.get(id) ?? latest.current.speaking;
      if (final) speakers.delete(id);
      else speakers.set(id, speaker);
      setRun(previous => {
        const rest = previous.lines.filter(line => line.id !== id);
        if (!text) return { ...previous, lines: rest };
        const lines = [...rest, { id, text, final, speaker }].sort((a, b) => a.id - b.id).slice(-SHOWN);
        return { ...previous, lines };
      });
      if (!final || !text) return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        setRun(previous => ({ ...previous, lines: previous.lines.filter(line => line.id !== id) }));
      }, LINGER);
      timers.add(timer);
    };
    const onEvent = (event: CaptionsEvent) => {
      if (event.type === 'progress') setRun(previous => ({ ...previous, progress: event.total ? event.loaded / event.total : 0 }));
      else if (event.type === 'ready') setRun(previous => ({ ...previous, status: 'on', progress: 1 }));
      else if (event.type === 'speech') speakers.set(event.id, latest.current.speaking);
      else if (event.type === 'text') write(event.id, event.text, event.final);
      else fail();
    };
    let captions: LiveCaptions;
    try {
      captions = new LiveCaptions(onEvent);
    } catch {
      fail();
      return;
    }
    engine.current = captions;
    captions.setTracks(latest.current.tracks);
    captions.start(latest.current.language, gpu).catch(fail);
    return () => {
      // Turned off while it was still starting: that is not a failure to report.
      failed = true;
      captions.stop();
      engine.current = undefined;
      for (const timer of timers) clearTimeout(timer);
      setRun(FRESH);
    };
  }, [enabled, gpu]);

  // A new list with the same tracks changes nothing.
  const heard = tracks.map(track => track.id).join();
  useEffect(() => {
    engine.current?.setTracks(latest.current.tracks);
  }, [heard]);

  useEffect(() => {
    engine.current?.setLanguage(language);
  }, [language]);

  if (!enabled) return OFF;
  return { state: run.status as CaptionsState, progress: run.progress, lines: run.lines };
}
