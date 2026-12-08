import type { MediaSize } from '@/lib/media/dimensions';

/** Longest side of a video's cover picture. */
const MAX_EDGE = 1280;

export interface VideoFacts {
  size?: MediaSize;
  /** Seconds. */
  duration?: number;
  /** A frame near the start, as a JPEG: the video's cover. */
  poster?: File;
}

/** A video's size, length and cover, read on the device. Best effort: what can't be read is left out. */
export async function readVideoFacts(file: File, timeoutMs = 10_000): Promise<VideoFacts> {
  if (typeof document === 'undefined') return {};
  const facts: VideoFacts = {};
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.onloadedmetadata = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0) facts.size = { width: video.videoWidth, height: video.videoHeight };
        if (Number.isFinite(video.duration) && video.duration > 0) facts.duration = video.duration;
        // A little way in: the very first frame is often black.
        video.currentTime = Math.min(1, Math.max(0.05, (facts.duration ?? 0) / 4));
      };
      video.onseeked = () => resolve();
      video.onerror = () => reject(new Error('decode'));
      video.src = url;
    });
    if (!facts.size) return facts;
    const scale = Math.min(1, MAX_EDGE / Math.max(facts.size.width, facts.size.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(facts.size.width * scale));
    canvas.height = Math.max(1, Math.round(facts.size.height * scale));
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (blob?.type === 'image/jpeg') facts.poster = new File([blob], 'cover.jpg', { type: 'image/jpeg' });
  } catch {
    // The video still posts, without what couldn't be read.
  } finally {
    clearTimeout(timer);
    video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return facts;
}
