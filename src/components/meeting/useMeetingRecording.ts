import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { toast } from '@/hooks/useToast';
import { hasHostRole } from '@/lib/meetings/api';
import { MeetingRecorder, type PaintScreen, type RecordingResult } from '@/lib/meetings/recorder';

import { t, tf } from '@/lib/i18n';

/**
 * The host records the meeting on their own device; everyone in it sees that, from the moment it starts
 * or from when they join. The notice is a data message, and only a host's is believed.
 */
const TOPIC = 'recording';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function announce(room: Room, recording: boolean, to?: string[]) {
  return room.localParticipant.publishData(encoder.encode(recording ? '1' : '0'), { topic: TOPIC, reliable: true, destinationIdentities: to })
    .catch(() => undefined);
}

function nameOf(person: Participant) {
  return person.name?.trim() || t('Host');
}

/** Saves the finished file: the share sheet on a phone, a download elsewhere. */
export async function handOver(file: File) {
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
}

export type MeetingRecording = ReturnType<typeof useMeetingRecording>;

export function useMeetingRecording(room: Room, title: string, onScreen: PaintScreen) {
  const [status, setStatus] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const [startedAt, setStartedAt] = useState(0);
  const [others, setOthers] = useState<ReadonlyMap<string, string>>(new Map());
  const [ready, setReady] = useState<RecordingResult>();
  const active = useRef<MeetingRecorder>(undefined);

  const stop = useCallback(async (failed = false) => {
    const recorder = active.current;
    if (!recorder) return;
    active.current = undefined;
    setStatus('saving');
    void announce(room, false);
    try {
      const result = await recorder.stop();
      if (failed) toast({ title: t('Recording stopped'), description: t('This device could not keep recording.'), variant: 'destructive' });
      if (result.file) setReady(result);
      else toast({ title: t('Recording saved'), description: result.name });
    } catch {
      toast({ title: t('Could not save the recording'), variant: 'destructive' });
    } finally {
      setStatus('idle');
    }
  }, [room]);

  const start = useCallback(async () => {
    if (active.current) return;
    setStatus('starting');
    try {
      const recorder = await MeetingRecorder.start(room, title, t('You'), () => void stop(true), onScreen);
      active.current = recorder;
      setStartedAt(recorder.startedAt);
      setStatus('recording');
      await announce(room, true);
    } catch (error) {
      setStatus('idle');
      // Closing the file picker is a choice, not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      toast({ title: t('Could not start recording'), variant: 'destructive' });
    }
  }, [room, title, stop, onScreen]);

  // Hosts' notices, and newcomers told when this device is recording.
  useEffect(() => {
    const received = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== TOPIC || !sender || !hasHostRole(sender.metadata)) return;
      const on = decoder.decode(payload) === '1';
      setOthers(current => {
        if (on === current.has(sender.identity)) return current;
        const next = new Map(current);
        if (on) next.set(sender.identity, nameOf(sender));
        else next.delete(sender.identity);
        return next;
      });
    };
    const left = (person: RemoteParticipant) => setOthers(current => {
      if (!current.has(person.identity)) return current;
      const next = new Map(current);
      next.delete(person.identity);
      return next;
    });
    const joined = (person: RemoteParticipant) => {
      if (active.current) void announce(room, true, [person.identity]);
    };
    const reconnected = () => {
      if (active.current) void announce(room, true);
    };
    room.on(RoomEvent.DataReceived, received).on(RoomEvent.ParticipantDisconnected, left)
      .on(RoomEvent.ParticipantConnected, joined).on(RoomEvent.Reconnected, reconnected);
    return () => {
      room.off(RoomEvent.DataReceived, received).off(RoomEvent.ParticipantDisconnected, left)
        .off(RoomEvent.ParticipantConnected, joined).off(RoomEvent.Reconnected, reconnected);
    };
  }, [room]);

  // Leaving with a recording under way still keeps it.
  useEffect(() => () => {
    const recorder = active.current;
    if (!recorder) return;
    active.current = undefined;
    void announce(room, false);
    void recorder.stop().then(result => result.file && handOver(result.file), () => undefined);
  }, [room]);

  // Closing the tab would lose it. And the notice is said again now and then, for anyone who joined
  // before their meeting screen was listening.
  useEffect(() => {
    if (status !== 'recording') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    const again = window.setInterval(() => {
      if (active.current) void announce(room, true);
    }, 10_000);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.clearInterval(again);
    };
  }, [status, room]);

  // A toast when someone else starts recording, once for each.
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const [identity, name] of others) {
      if (told.current.has(identity)) continue;
      told.current.add(identity);
      toast({ title: tf('{name} is recording', { name }) });
    }
    for (const identity of told.current) if (!others.has(identity)) told.current.delete(identity);
  }, [others]);

  return { status, startedAt, others: [...others.values()], ready, clearReady: () => setReady(undefined), start, stop };
}
