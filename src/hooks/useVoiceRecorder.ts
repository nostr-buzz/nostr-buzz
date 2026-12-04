import { t } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';

/** Longest voice message; recording stops and sends by itself at this point. */
export const MAX_VOICE_SECONDS = 5 * 60;
/** Shorter than this is an accidental tap: nothing is sent. */
const MIN_VOICE_MS = 800;

/** AAC in MP4 plays everywhere (iPhone included); Opus is the fallback. */
const MIME_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

function pickMimeType(): string | undefined {
  return MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

function extensionFor(type: string): string {
  if (type.includes('mp4')) return 'm4a';
  if (type.includes('ogg')) return 'ogg';
  return 'webm';
}

export function voiceRecordingSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

type Phase = 'idle' | 'starting' | 'recording';

/**
 * Tap to record a voice message, then send or cancel. The microphone is released as soon as
 * recording ends, and also if the chat closes mid-recording (nothing is sent then).
 */
export function useVoiceRecorder(onRecorded: (file: File) => void) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const sendRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const onRecordedRef = useRef(onRecorded);

  useEffect(() => {
    onRecordedRef.current = onRecorded;
  }, [onRecorded]);

  /** Changes on every stop, so a microphone that opens after a cancel is closed again. */
  const attemptRef = useRef(0);

  const release = () => {
    attemptRef.current++;
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setPhase('idle');
    setSeconds(0);
  };

  const stop = (send: boolean) => {
    const recorder = recorderRef.current;
    if (!recorder) {
      release();
      return;
    }
    sendRef.current = send && Date.now() - startedAtRef.current >= MIN_VOICE_MS;
    if (recorder.state !== 'inactive') recorder.stop();
    else release();
  };

  const start = async () => {
    if (phase !== 'idle') return;
    if (!voiceRecordingSupported()) throw new Error(t("This browser can't record audio."));
    setPhase('starting');
    const attempt = ++attemptRef.current;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      setPhase('idle');
      throw error instanceof DOMException && error.name === 'NotAllowedError'
        ? new Error(t('Allow microphone access to record.'))
        : error;
    }
    if (attemptRef.current !== attempt) {
      // Cancelled while the browser was still asking for the microphone.
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
    } catch (error) {
      // Without a recorder nothing would ever turn the microphone off again.
      for (const track of stream.getTracks()) track.stop();
      setPhase('idle');
      throw error;
    }
    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    sendRef.current = false;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const type = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
      const chunks = chunksRef.current;
      chunksRef.current = [];
      const send = sendRef.current;
      release();
      if (!send || chunks.length === 0) return;
      const file = new File(chunks, `voice-${Date.now()}.${extensionFor(type)}`, { type });
      onRecordedRef.current(file);
    };

    recorder.start(250);
    startedAtRef.current = Date.now();
    setPhase('recording');
    timerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_VOICE_SECONDS) stop(true);
    }, 250);
  };

  // Leaving the chat mid-recording: drop it and free the microphone.
  useEffect(
    () => () => {
      sendRef.current = false;
      clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  return {
    phase,
    seconds,
    start,
    send: () => stop(true),
    cancel: () => stop(false),
  };
}
