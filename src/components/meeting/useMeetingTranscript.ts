import { useCallback, useSyncExternalStore } from 'react';
import type { CaptionLine } from '@/components/calls/useLiveCaptions';
import { handOver } from './useMeetingRecording';

import { locale, tf } from '@/lib/i18n';

export interface TranscriptLine {
  at: number;
  speaker?: string;
  text: string;
  /** What was said, when `text` is its translation. */
  original?: string;
}

export interface Transcript {
  /** The meeting it was written in. */
  meeting: string;
  title: string;
  lines: TranscriptLine[];
}

const two = (n: number) => String(n).padStart(2, '0');

/** The meeting's sentences as a text file, one per line with its time and speaker. */
export function transcriptFile({ title, lines }: Transcript) {
  const first = new Date(lines[0]?.at ?? Date.now());
  const time = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const body = lines.map(line => `[${time(line.at)}] ${line.speaker ? `${line.speaker}: ` : ''}${line.text}${line.original ? `\n        ${line.original}` : ''}`);
  const text = [title, first.toLocaleDateString(locale(), { dateStyle: 'full' }), '', ...body, ''].join('\n');
  const stamp = `${first.getFullYear()}-${two(first.getMonth() + 1)}-${two(first.getDate())} ${two(first.getHours())}.${two(first.getMinutes())}`;
  const name = `${tf('{title} transcript', { title }).replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim()} ${stamp}.txt`;
  // The mark tells editors on any system that the file is UTF-8, so Persian and Arabic open right.
  return new File(['﻿' + text], name, { type: 'text/plain;charset=utf-8' });
}

export const saveTranscript = (transcript: Transcript) => handOver(transcriptFile(transcript));

// The latest meeting's transcript, in memory only. It outlives the room, so it can still be saved
// after the host ends the meeting or the connection drops, until another meeting's captions begin.
let kept: Transcript | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const keep = (next: Transcript | null) => {
  kept = next;
  for (const listener of listeners) listener();
};

export const dropTranscript = () => keep(null);

/** This meeting's transcript, if live captions wrote any of it on this device. */
export function useKeptTranscript(meeting: string) {
  const transcript = useSyncExternalStore(subscribe, () => kept, () => null);
  return transcript?.meeting === meeting && transcript.lines.length ? transcript : null;
}

/** Keeps what live captions write in a meeting, sentence by sentence. */
export function useMeetingTranscript(meeting: string, title: string) {
  const transcript = useKeptTranscript(meeting);
  const add = useCallback((line: CaptionLine) => {
    const lines = kept?.meeting === meeting ? kept.lines.slice(-4999) : [];
    keep({ meeting, title, lines: [...lines, { at: Date.now(), speaker: line.speaker, text: line.text, original: line.original }] });
  }, [meeting, title]);
  return { transcript, add };
}
