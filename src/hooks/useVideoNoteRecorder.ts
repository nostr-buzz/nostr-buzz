import { t } from '@/lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Longest video message; recording stops by itself here, ready to watch and send. */
export const MAX_VIDEO_NOTE_SECONDS = 60;
/** Shorter than this is an accidental tap: nothing is kept. */
const MIN_VIDEO_NOTE_MS = 1000;
/** Asked of the camera: square and small, since it is shown as a circle. A minute stays near 8 MB. */
const SIZE = 480;
const VIDEO_BITS = 1_000_000;
const AUDIO_BITS = 64_000;

/** H.264 in MP4 plays everywhere (iPhone included); WebM is the fallback. */
const MIME_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function videoNoteSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

export interface VideoNoteRecording {
  file: File;
  /** blob: URL of the file, to watch it before sending. */
  url: string;
  /** Seconds. */
  duration: number;
}

type Phase = 'starting' | 'ready' | 'recording' | 'review' | 'failed';
export type Facing = 'user' | 'environment';

function cameraError(cause: unknown): string {
  if (cause instanceof DOMException && (cause.name === 'NotAllowedError' || cause.name === 'SecurityError')) {
    return t('Allow camera and microphone access to record.');
  }
  if (cause instanceof DOMException && (cause.name === 'NotFoundError' || cause.name === 'OverconstrainedError')) return t('No camera found.');
  return t('Could not start the camera.');
}

/**
 * A round video message: the camera opens at once to frame the shot, a tap records up to a
 * minute, then it can be watched, recorded again or sent. The camera is off while watching,
 * and everything is released when the recorder closes (nothing is sent then).
 */
export function useVideoNoteRecorder() {
  const [phase, setPhase] = useState<Phase>(() => (videoNoteSupported() ? 'starting' : 'failed'));
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<Facing>('user');
  const [canFlip, setCanFlip] = useState(false);
  /** Seconds recorded, in tenths, for the timer and the ring. */
  const [seconds, setSeconds] = useState(0);
  const [review, setReview] = useState<VideoNoteRecording | null>(null);
  const [error, setError] = useState<string | null>(() => (videoNoteSupported() ? null : t("This browser can't record video.")));

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const reviewRef = useRef<VideoNoteRecording | null>(null);
  /** Whether the recording being stopped is kept to watch, or thrown away. */
  const keepRef = useRef(false);
  /** Changes whenever the camera is opened or the recorder closes, so a late camera is turned off again. */
  const attemptRef = useRef(0);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStream(null);
  }, []);

  const dropReview = useCallback(() => {
    if (reviewRef.current) URL.revokeObjectURL(reviewRef.current.url);
    reviewRef.current = null;
    setReview(null);
  }, []);

  /** Asks for the camera; state changes only once the browser has answered. */
  const startCamera = useCallback(async (want: Facing, attempt: number) => {
    let next: MediaStream;
    try {
      next = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: { facingMode: want, width: { ideal: SIZE }, height: { ideal: SIZE }, aspectRatio: { ideal: 1 }, frameRate: { ideal: 30, max: 30 } },
      });
    } catch (cause) {
      if (attemptRef.current !== attempt) return;
      setError(cameraError(cause));
      setPhase('failed');
      return;
    }
    if (attemptRef.current !== attempt) {
      // Closed, or asked again, while the browser was still asking for the camera.
      next.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = next;
    setStream(next);
    setFacing(want);
    setPhase('ready');
    navigator.mediaDevices.enumerateDevices?.()
      .then((devices) => {
        if (attemptRef.current === attempt) setCanFlip(devices.filter((device) => device.kind === 'videoinput').length > 1);
      })
      .catch(() => undefined);
  }, []);

  /** Turns the camera on again, or the other camera, after a tap. */
  const openCamera = useCallback((want: Facing) => {
    if (!videoNoteSupported()) return;
    const attempt = ++attemptRef.current;
    stopCamera();
    setError(null);
    setPhase('starting');
    void startCamera(want, attempt);
  }, [stopCamera, startCamera]);

  /** Ends recording: kept to watch when `keep` and long enough, otherwise back to framing the shot. */
  const finish = useCallback((keep: boolean) => {
    clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    keepRef.current = keep && Date.now() - startedAtRef.current >= MIN_VIDEO_NOTE_MS;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, []);

  const record = useCallback(() => {
    const camera = streamRef.current;
    if (!camera || recorderRef.current) return;
    const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(camera, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    } catch {
      setError(t("This browser can't record video."));
      setPhase('failed');
      stopCamera();
      return;
    }
    chunksRef.current = [];
    keepRef.current = false;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const chunks = chunksRef.current;
      const duration = Math.round((Date.now() - startedAtRef.current) / 100) / 10;
      chunksRef.current = [];
      recorderRef.current = null;
      setSeconds(0);
      if (!keepRef.current || chunks.length === 0) {
        // Thrown away: the camera is still on to try again (unless the recorder closed).
        if (streamRef.current) setPhase('ready');
        return;
      }
      stopCamera();
      const type = (recorder.mimeType || mimeType || 'video/webm').split(';')[0];
      const file = new File(chunks, `video-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, { type });
      const recording = { file, url: URL.createObjectURL(file), duration: Math.min(duration, MAX_VIDEO_NOTE_SECONDS) };
      reviewRef.current = recording;
      setReview(recording);
      setPhase('review');
    };
    recorderRef.current = recorder;
    recorder.start(250);
    startedAtRef.current = Date.now();
    setSeconds(0);
    setPhase('recording');
    timerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startedAtRef.current) / 1000;
      setSeconds(Math.min(MAX_VIDEO_NOTE_SECONDS, Math.floor(elapsed * 10) / 10));
      if (elapsed >= MAX_VIDEO_NOTE_SECONDS) finish(true);
    }, 100);
  }, [finish, stopCamera]);

  const close = useCallback(() => {
    attemptRef.current++;
    keepRef.current = false;
    clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stopCamera();
    dropReview();
  }, [stopCamera, dropReview]);

  // The camera opens with the recorder, and everything is let go when it closes.
  useEffect(() => {
    if (videoNoteSupported()) void startCamera('user', ++attemptRef.current);
    return close;
  }, [startCamera, close]);

  return {
    phase,
    stream,
    facing,
    canFlip,
    seconds,
    review,
    error,
    record,
    /** Stop and watch before sending. */
    stop: () => finish(true),
    /** Stop and throw it away, keeping the camera on. */
    discard: () => finish(false),
    flip: () => {
      if (phase === 'ready') openCamera(facing === 'user' ? 'environment' : 'user');
    },
    /** Throw the recording away and frame a new one. */
    retake: () => {
      dropReview();
      openCamera(facing);
    },
    retry: () => openCamera(facing),
    /** The recording to send. Its file stays valid after the recorder closes. */
    take: (): VideoNoteRecording | null => reviewRef.current,
  };
}
