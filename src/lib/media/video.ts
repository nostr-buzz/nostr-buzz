/**
 * Videos are made smaller before they leave the device, like photos: at most 720p in H.264 (plays
 * everywhere), and without the metadata a phone writes into them (where it was filmed, the device).
 * Runs on the browser's own encoders (WebCodecs). Where those are missing, or a video would not get
 * smaller, the original goes out unchanged. Loaded only when a video is sent.
 */
import { ALL_FORMATS, BlobSource, BufferTarget, canEncodeVideo, Conversion, Input, Mp4OutputFormat, Output, Quality } from 'mediabunny';

import { t } from '@/lib/i18n';
import { videoCompressionSupported } from '@/lib/media/compress';
import { type Edits, marksLayer } from '@/lib/media/edit';

/** Longest side after compression: 720p. */
const MAX_EDGE = 1280;
/** Video bitrate after compression, in bits per second: sharp at 720p, about 19 MB a minute. */
const TARGET_BITRATE = 2_500_000;
/** Smaller videos go out as they are. */
const MIN_BYTES = 3 * 1024 * 1024;
/** Longer videos go out as they are: compressing them would take too long on a phone. */
const MAX_SECONDS = 15 * 60;
/** Phones film at 60 fps; 30 is smooth for chats and halves the work. */
const MAX_FRAME_RATE = 30;

export interface CompressVideoOptions {
  signal?: AbortSignal;
  /** From 0 to 1. */
  onProgress?: (fraction: number) => void;
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** The video made smaller, or the file itself when that isn't possible or doesn't help. */
export async function compressVideo(file: File, { signal, onProgress }: CompressVideoOptions = {}): Promise<File> {
  if (!videoCompressionSupported() || file.size < MIN_BYTES) return file;
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return file;
    const duration = await input.computeDuration();
    if (!(duration > 0) || duration > MAX_SECONDS) return file;

    const { averageBitrate, averagePacketRate } = await video.computePacketStats(150);
    const sourceBitrate = Number.isFinite(averageBitrate) && averageBitrate > 0 ? averageBitrate : Infinity;
    const scale = Math.min(1, MAX_EDGE / Math.max(video.displayWidth, video.displayHeight));
    // Already small in both size and bitrate: nothing to gain.
    if (scale === 1 && sourceBitrate <= TARGET_BITRATE * 1.25) return file;

    const width = even(video.displayWidth * scale);
    const height = even(video.displayHeight * scale);
    const frameRate = averagePacketRate > MAX_FRAME_RATE + 1 ? MAX_FRAME_RATE : undefined;
    // An explicit bitrate: a bare number is not read as one.
    const quality = new Quality({ bitrate: Math.round(Math.min(TARGET_BITRATE, sourceBitrate)) });
    if (!(await canEncodeVideo('avc', { width, height, quality, frameRate }))) return file;
    signal?.throwIfAborted();

    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { width, height, fit: 'contain', codec: 'avc', quality, frameRate, forceTranscode: true },
      // Sound is copied as it is when the file format allows, otherwise encoded again.
      // No descriptive metadata: a phone's video can carry where it was filmed. The creation time
      // would be copied otherwise, so it becomes the time of sending.
      tags: { creationTime: new Date() },
      showWarnings: false,
    });
    // Never send a video without its sound, or with nothing in it.
    const lostAudio = conversion.discardedTracks.some(({ track }) => track.isAudioTrack());
    if (!conversion.isValid || lostAudio || !conversion.utilizedTracks.some((track) => track.isVideoTrack())) return file;

    const stop = () => void conversion.cancel();
    signal?.addEventListener('abort', stop, { once: true });
    if (onProgress) conversion.onProgress = (progress) => onProgress(Math.min(1, Math.max(0, progress)));
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', stop);
    }
    signal?.throwIfAborted();

    const buffer = target.buffer;
    // Keep the original unless the new file is clearly smaller.
    if (!buffer || buffer.byteLength > file.size * 0.9) return file;
    const name = `${file.name.replace(/\.[^./\\]+$/, '') || 'video'}.mp4`;
    return new File([buffer], name, { type: 'video/mp4', lastModified: file.lastModified });
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    // A format or codec this browser can't handle: send the original.
    return file;
  } finally {
    input.dispose();
  }
}

export interface VideoEdit {
  edits: Edits;
  /** Seconds. */
  start: number;
  end: number;
  muted: boolean;
}

/** The video with its edits made: shorter, cropped, silent, with drawing and words on every frame. */
export async function editVideo(file: File, { edits, start, end, muted }: VideoEdit, { signal, onProgress }: CompressVideoOptions = {}): Promise<File> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error(t("Couldn't edit this video."));
    const { crop } = edits;
    const cropped = { left: Math.round(crop.x * video.displayWidth), top: Math.round(crop.y * video.displayHeight), width: even(crop.width * video.displayWidth), height: even(crop.height * video.displayHeight) };
    const scale = Math.min(1, MAX_EDGE / Math.max(cropped.width, cropped.height));
    const width = even(cropped.width * scale);
    const height = even(cropped.height * scale);
    const layer = marksLayer(edits, width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: { start, end },
      video: {
        crop: cropped, width, height, fit: 'fill', codec: 'avc', quality: new Quality({ bitrate: TARGET_BITRATE }), forceTranscode: true, allowTransformationMetadata: false,
        ...(layer && context ? {
          process: (sample) => {
            sample.draw(context, 0, 0, width, height);
            context.drawImage(layer, 0, 0);
            return canvas;
          },
          processedWidth: width,
          processedHeight: height,
        } : {}),
      },
      audio: muted ? { discard: true } : undefined,
      tags: { creationTime: new Date() },
      showWarnings: false,
    });
    const lostAudio = !muted && conversion.discardedTracks.some(({ track }) => track.isAudioTrack());
    if (!conversion.isValid || lostAudio) throw new Error(t("Couldn't edit this video."));
    const stop = () => void conversion.cancel();
    signal?.addEventListener('abort', stop, { once: true });
    if (onProgress) conversion.onProgress = (progress) => onProgress(Math.min(1, Math.max(0, progress)));
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', stop);
    }
    signal?.throwIfAborted();
    if (!target.buffer) throw new Error(t("Couldn't edit this video."));
    return new File([target.buffer], `${file.name.replace(/\.[^./\\]+$/, '') || 'video'}.mp4`, { type: 'video/mp4', lastModified: Date.now() });
  } finally {
    input.dispose();
  }
}
