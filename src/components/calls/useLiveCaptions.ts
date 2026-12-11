import { useEffect, useRef, useState } from 'react';
import { toast } from '@/hooks/useToast';
import { LiveCaptions, type CaptionsEvent } from '@/lib/captions/liveCaptions';
import { pairTranslator } from '@/lib/translate';

import { t } from '@/lib/i18n';

export interface CaptionLine {
  id: number;
  /** What was said, or its translation. */
  text: string;
  /** What was said, when `text` is a translation of it. */
  original?: string;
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
  /** A translation waits for the person to tap, which the browser asks for before its first download. */
  waiting: boolean;
}

const FRESH: Run = { status: 'loading', progress: 0, lines: [], waiting: false };
const OFF = { state: 'off' as CaptionsState, progress: 0, lines: [] as CaptionLine[], waiting: false };
// A finished sentence stays this long, unless newer ones push it out first.
const LINGER = 7000;
const SHOWN = 2;

/**
 * Live captions of the people in a call or meeting, written on this device.
 * `language`: what they speak, or 'auto'. `translate`: the language to show them in, or '', where
 * the browser translates on the device; elsewhere captions stay as said.
 * `speaking`: the name of whoever speaks now, in a meeting, to put before their words.
 * `onFinal`: each finished sentence, for a transcript.
 */
export function useLiveCaptions({ enabled, language, translate = '', tracks, gpu, speaking, onFinal }: {
  enabled: boolean;
  language: string;
  translate?: string;
  tracks: MediaStreamTrack[];
  /** May use the graphics chip and the larger model. */
  gpu: boolean;
  speaking?: string;
  onFinal?: (line: CaptionLine) => void;
}) {
  const [run, setRun] = useState<Run>(FRESH);
  const engine = useRef<LiveCaptions | undefined>(undefined);
  const latest = useRef({ language, translate, tracks, speaking, onFinal });

  useEffect(() => {
    latest.current = { language, translate, tracks, speaking, onFinal };
  }, [language, translate, tracks, speaking, onFinal]);

  useEffect(() => {
    if (!enabled) return;
    const speakers = new Map<number, string | undefined>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    // The newest translation asked for each sentence: an older one that comes back later is dropped.
    const asked = new Map<number, number>();
    let tickets = 0;
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      setRun(previous => ({ ...previous, status: 'failed', lines: [] }));
      toast({ title: t('Live captions could not start'), variant: 'destructive' });
    };
    const write = (id: number, text: string, final: boolean, original?: string) => {
      const speaker = speakers.get(id) ?? latest.current.speaking;
      if (final) speakers.delete(id);
      else speakers.set(id, speaker);
      const line = { id, text, original: original !== text ? original : undefined, final, speaker };
      setRun(previous => {
        const rest = previous.lines.filter(item => item.id !== id);
        if (!text) return { ...previous, lines: rest };
        return { ...previous, lines: [...rest, line].sort((a, b) => a.id - b.id).slice(-SHOWN) };
      });
      if (!final || !text) return;
      latest.current.onFinal?.(line);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setRun(previous => ({ ...previous, lines: previous.lines.filter(item => item.id !== id) }));
      }, LINGER);
      timers.add(timer);
    };
    const translated = (id: number, text: string, final: boolean, from: string) => {
      const target = latest.current.translate;
      if (!target || !text || !from || from === target) {
        write(id, text, final);
        return;
      }
      const ticket = ++tickets;
      asked.set(id, ticket);
      // Until its translation is here, a new sentence shows as it was said.
      const slow = setTimeout(() => {
        timers.delete(slow);
        setRun(previous => previous.waiting ? previous : { ...previous, waiting: true });
      }, 2000);
      timers.add(slow);
      void pairTranslator(from, target)
        .then(translator => translator ? translator.translate(text) : null)
        .catch(() => null)
        .then(result => {
          clearTimeout(slow);
          timers.delete(slow);
          if (failed || asked.get(id) !== ticket) return;
          if (final) asked.delete(id);
          setRun(previous => previous.waiting ? { ...previous, waiting: false } : previous);
          write(id, result ?? text, final, result === null ? undefined : text);
        });
      if (!final) setRun(previous => previous.lines.some(line => line.id === id) ? previous : {
        ...previous, lines: [...previous.lines, { id, text, final, speaker: speakers.get(id) ?? latest.current.speaking }].slice(-SHOWN),
      });
    };
    const onEvent = (event: CaptionsEvent) => {
      if (event.type === 'progress') setRun(previous => ({ ...previous, progress: event.total ? event.loaded / event.total : 0 }));
      else if (event.type === 'ready') setRun(previous => ({ ...previous, status: 'on', progress: 1 }));
      else if (event.type === 'speech') speakers.set(event.id, latest.current.speaking);
      else if (event.type === 'text') translated(event.id, event.text, event.final, event.language);
      else if (event.type === 'failed') fail();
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
  return { state: run.status as CaptionsState, progress: run.progress, lines: run.lines, waiting: run.waiting };
}
