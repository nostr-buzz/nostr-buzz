import { t } from '@/lib/i18n';
import { encodeWaveform } from '@/lib/media/waveform';
import { useEffect, useRef, useState } from 'react';

/** Longest voice message; recording stops by itself at this point, ready to listen to and send. */
export const MAX_VOICE_SECONDS = 5 * 60;
/** Shorter than this is an accidental tap: nothing is sent. */
const MIN_VOICE_MS = 800;
/** How often the microphone's loudness is measured, for the live bars and the message's shape. */
const LEVEL_MS = 80;
/** Bars shown live while recording. */
export const LIVE_BARS = 32;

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

/** What a voice message says about itself, so players can draw it before the file arrives. */
export interface VoiceInfo {
  /** Loudness, whole numbers from 0 to 100 (NIP-A0 `waveform`). */
  waveform: string;
  /** Seconds. */
  duration: number;
}

export interface VoiceRecording {
  file: File;
  /** blob: URL of the file, to listen to it before sending. */
  url: string;
  voice: VoiceInfo;
}

type Phase = 'idle' | 'starting' | 'recording' | 'review';

type AudioContextClass = typeof AudioContext;

/** Measures the microphone's loudness (RMS) without playing it back. */
function levelMeter(stream: MediaStream): { read: () => number; close: () => void } | undefined {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextClass };
  const Context = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Context) return undefined;
  try {
    const context = new Context();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    return {
      read: () => {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        return Math.sqrt(sum / samples.length);
      },
      close: () => void context.close().catch(() => undefined),
    };
  } catch {
    return undefined;
  }
}

/**
 * Tap to record a voice message, watch its loudness live, then stop to listen to it, send it, or
 * throw it away. The microphone is released as soon as recording ends, and also if the chat
 * closes mid-recording (nothing is sent then).
 */
export function useVoiceRecorder(onRecorded: (file: File, voice: VoiceInfo) => void, maxSeconds = MAX_VOICE_SECONDS) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  /** The latest loudness readings, 0 to 1, oldest first. */
  const [live, setLive] = useState<number[]>([]);
  const [review, setReview] = useState<VoiceRecording | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const meterRef = useRef<ReturnType<typeof levelMeter>>(undefined);
  const levelsRef = useRef<number[]>([]);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  /** What to do with the recording once the recorder has handed over its last piece. */
  const afterRef = useRef<'drop' | 'send' | 'review'>('drop');
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const onRecordedRef = useRef(onRecorded);
  const reviewRef = useRef<VoiceRecording | null>(null);

  useEffect(() => {
    onRecordedRef.current = onRecorded;
  }, [onRecorded]);

  /** Changes on every stop, so a microphone that opens after a cancel is closed again. */
  const attemptRef = useRef(0);

  /** Ends listening before sending; the file is kept only if it is being sent. */
  const closeReview = () => {
    if (reviewRef.current) URL.revokeObjectURL(reviewRef.current.url);
    reviewRef.current = null;
    setReview(null);
    setPhase('idle');
  };

  const release = () => {
    attemptRef.current++;
    clearInterval(timerRef.current);
    clearInterval(meterTimerRef.current);
    meterRef.current?.close();
    meterRef.current = undefined;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setPhase('idle');
    setSeconds(0);
    setLive([]);
  };

  const stop = (after: 'drop' | 'send' | 'review') => {
    const recorder = recorderRef.current;
    if (!recorder) {
      release();
      return;
    }
    afterRef.current = after !== 'drop' && Date.now() - startedAtRef.current >= MIN_VOICE_MS ? after : 'drop';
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
    levelsRef.current = [];
    afterRef.current = 'drop';
    meterRef.current = levelMeter(stream);

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const type = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
      const chunks = chunksRef.current;
      const duration = Math.max(0, (Date.now() - startedAtRef.current) / 1000);
      const levels = levelsRef.current;
      chunksRef.current = [];
      levelsRef.current = [];
      const after = afterRef.current;
      release();
      if (after === 'drop' || chunks.length === 0) return;
      const file = new File(chunks, `voice-${Date.now()}.${extensionFor(type)}`, { type });
      const voice: VoiceInfo = { waveform: encodeWaveform(levels.length ? levels : [1]), duration: Math.round(duration * 10) / 10 };
      if (after === 'send') {
        onRecordedRef.current(file, voice);
        return;
      }
      const recording = { file, url: URL.createObjectURL(file), voice };
      reviewRef.current = recording;
      setReview(recording);
      setPhase('review');
    };

    recorder.start(250);
    startedAtRef.current = Date.now();
    setPhase('recording');
    timerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setSeconds(elapsed);
      if (elapsed >= maxSeconds) stop('review');
    }, 250);
    meterTimerRef.current = setInterval(() => {
      const level = meterRef.current?.read() ?? 0;
      levelsRef.current.push(level);
      // Speech peaks around 0.1 to 0.3: scaled so a normal voice fills the bars.
      setLive((current) => [...current.slice(1 - LIVE_BARS), Math.min(1, level * 4)]);
    }, LEVEL_MS);
  };

  // Leaving the chat mid-recording: drop it and free the microphone.
  useEffect(
    () => () => {
      afterRef.current = 'drop';
      clearInterval(timerRef.current);
      clearInterval(meterTimerRef.current);
      meterRef.current?.close();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (reviewRef.current) URL.revokeObjectURL(reviewRef.current.url);
    },
    [],
  );

  return {
    phase,
    seconds,
    live,
    review,
    start,
    /** Stop and listen before sending. */
    stop: () => stop('review'),
    send: () => {
      const recording = reviewRef.current;
      if (phase === 'review' && recording) {
        closeReview();
        onRecordedRef.current(recording.file, recording.voice);
        return;
      }
      stop('send');
    },
    cancel: () => {
      if (phase === 'review') closeReview();
      else stop('drop');
    },
  };
}
