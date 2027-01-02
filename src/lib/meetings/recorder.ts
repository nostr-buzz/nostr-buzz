import {
  RemoteVideoTrack, Track, type ElementInfo, type LocalParticipant, type Participant, type Room,
} from 'livekit-client';

/**
 * Records a meeting on the host's own device: everyone's camera (or name) in a grid, a shared screen
 * large, and the whole room's sound. Nothing goes to a server; the file is written as it is made.
 */

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const GAP = 12;
const MAX_TILES = 9;
const HONEY = 'hsl(43 96% 56%)';
const FONT = '"Inter Variable", "Vazirmatn Variable", system-ui, sans-serif';

const FORMATS = [
  { mime: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', extension: 'mp4' },
  { mime: 'video/mp4', extension: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', extension: 'webm' },
  { mime: 'video/webm', extension: 'webm' },
];

type SavePicker = (options: {
  suggestedName?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

export function supportsMeetingRecording(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function' && !!recordingFormat();
}

function recordingFormat() {
  return FORMATS.find(format => MediaRecorder.isTypeSupported(format.mime));
}

/** Where the recording goes while it is made. */
interface Sink {
  write(chunk: Blob): Promise<void>;
  /** The finished file, or nothing when it is already where the person chose. */
  finish(): Promise<File | undefined>;
}

const OPFS_PREFIX = 'meeting-recording-';

async function pickedSink(handle: FileSystemFileHandle): Promise<Sink> {
  const file = await handle.createWritable();
  return {
    write: chunk => file.write(chunk),
    finish: async () => {
      await file.close();
      return undefined;
    },
  };
}

/** The browser's private storage: long meetings don't have to fit in memory. */
async function privateSink(name: string, type: string): Promise<Sink> {
  const root = await navigator.storage.getDirectory();
  // Earlier recordings were handed over already: only the newest is ever kept.
  for await (const entry of root.keys()) {
    if (entry.startsWith(OPFS_PREFIX)) await root.removeEntry(entry).catch(() => undefined);
  }
  const handle = await root.getFileHandle(`${OPFS_PREFIX}${Date.now()}`, { create: true });
  const file = await handle.createWritable();
  return {
    write: chunk => file.write(chunk),
    finish: async () => {
      await file.close();
      const saved = await handle.getFile();
      return new File([saved], name, { type });
    },
  };
}

function memorySink(name: string, type: string): Sink {
  const chunks: Blob[] = [];
  return {
    write: async chunk => { chunks.push(chunk); },
    finish: async () => new File(chunks, name, { type }),
  };
}

/** Asks LiveKit for a participant's video at the size it is recorded, even when the gallery doesn't show it. */
class RecordingView implements ElementInfo {
  element = {};
  visible = true;
  // Keeps the video coming while the meeting is in a background tab.
  pictureInPicture = true;
  visibilityChangedAt: number | undefined = undefined;
  handleResize?: () => void;
  handleVisibilityChanged?: () => void;
  private size = { width: 640, height: 360 };

  width() { return this.size.width; }
  height() { return this.size.height; }
  observe() {}
  stopObserving() {}

  resize(width: number, height: number) {
    if (Math.abs(width - this.size.width) < 32 && Math.abs(height - this.size.height) < 32) return;
    this.size = { width: Math.round(width), height: Math.round(height) };
    this.handleResize?.();
  }
}

interface Rect { x: number; y: number; width: number; height: number }

function initials(name: string) {
  return name.split(/\s+/u).filter(Boolean).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
}

function displayName(person: Participant, you: string) {
  return person.name?.trim() || (person.isLocal ? you : person.identity.slice(0, 12));
}

function roundRect(context: CanvasRenderingContext2D, rect: Rect, radius: number) {
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
}

/** Fits `count` 16:9 tiles in `area`, in a grid as large as it can be. */
function grid(area: Rect, count: number): Rect[] {
  if (!count) return [];
  const columns = count === 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / columns);
  const width = Math.min((area.width - GAP * (columns - 1)) / columns, ((area.height - GAP * (rows - 1)) / rows) * 16 / 9);
  const height = width * 9 / 16;
  const top = area.y + (area.height - (rows * height + (rows - 1) * GAP)) / 2;
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns);
    const inRow = row === rows - 1 ? count - row * columns : columns;
    const left = area.x + (area.width - (inRow * width + (inRow - 1) * GAP)) / 2;
    return { x: left + (index % columns) * (width + GAP), y: top + row * (height + GAP), width, height };
  });
}

function cover(source: { width: number; height: number }, target: Rect, contain: boolean) {
  const scale = contain
    ? Math.min(target.width / source.width, target.height / source.height)
    : Math.max(target.width / source.width, target.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  return { x: target.x + (target.width - width) / 2, y: target.y + (target.height - height) / 2, width, height };
}

export interface RecordingResult {
  /** The file to hand over, or nothing when it was written where the person chose. */
  file?: File;
  name: string;
}

/** Draws what the people marked on someone's shared screen, over its picture. */
export type PaintScreen = (context: CanvasRenderingContext2D, identity: string, rect: Rect) => void;

export class MeetingRecorder {
  readonly startedAt = Date.now();
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private readonly mix: MediaStreamAudioDestinationNode;
  private readonly sources = new Map<MediaStreamTrack, { node: MediaStreamAudioSourceNode; element?: HTMLAudioElement }>();
  private readonly videos = new Map<MediaStreamTrack, HTMLVideoElement>();
  private readonly views = new Map<RemoteVideoTrack, RecordingView>();
  private readonly clock: Worker;
  private recorder?: MediaRecorder;
  private writing: Promise<void> = Promise.resolve();
  private failed = false;
  private stopped?: Promise<RecordingResult>;

  private constructor(
    private readonly room: Room,
    private readonly audio: AudioContext,
    private readonly sink: Sink,
    private readonly name: string,
    private readonly you: string,
    private readonly onFail: () => void,
    private readonly onScreen: PaintScreen,
  ) {
    this.mix = audio.createMediaStreamDestination();
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('No canvas');
    this.context = context;
    // A worker's timer keeps its pace in a background tab, where the page's own slows to once a second.
    this.clock = new Worker(new URL('./recorderClock.ts', import.meta.url), { type: 'module' });
    this.clock.onmessage = () => this.draw();
  }

  /**
   * Starts recording. Call it from the tap that asked for it: the file picker and the sound need that tap.
   * `title` names the file; `you` is how the host's own tile is labeled when they have no name.
   */
  static async start(room: Room, title: string, you: string, onFail: () => void, onScreen: PaintScreen): Promise<MeetingRecorder> {
    const format = recordingFormat();
    if (!format) throw new Error('Recording is not supported');
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
    const name = `${(title || 'Meeting').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)} ${stamp}.${format.extension}`;
    const type = format.mime.split(';')[0];
    // Made before anything is awaited: Safari lets sound start only within the tap itself.
    const audio = new AudioContext();
    const resumed = audio.resume().catch(() => undefined);
    try {
      const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
      let sink: Sink;
      if (picker) {
        // On a computer it goes straight into a file the person picks.
        const handle = await picker({ suggestedName: name, types: [{ description: 'Video', accept: { [type]: [`.${format.extension}`] } }] });
        sink = await pickedSink(handle);
      } else {
        sink = await privateSink(name, type).catch(() => memorySink(name, type));
      }
      await resumed;
      const recorder = new MeetingRecorder(room, audio, sink, name, you, onFail, onScreen);
      try {
        recorder.begin(format.mime);
      } catch (error) {
        await recorder.stop().catch(() => undefined);
        throw error;
      }
      return recorder;
    } catch (error) {
      void audio.close().catch(() => undefined);
      throw error;
    }
  }

  private begin(mime: string) {
    this.draw();
    const video = this.canvas.captureStream(FPS).getVideoTracks();
    const stream = new MediaStream([...video, ...this.mix.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
    recorder.ondataavailable = event => {
      if (!event.data.size) return;
      this.writing = this.writing.then(() => this.sink.write(event.data)).catch(() => this.fail());
    };
    recorder.onerror = () => this.fail();
    this.recorder = recorder;
    recorder.start(1000);
    this.clock.postMessage(1000 / FPS);
  }

  /** The disk is full, the file went away or the browser gave up: stop instead of recording into nothing. */
  private fail() {
    if (this.failed) return;
    this.failed = true;
    this.onFail();
  }

  /** Ends the recording and returns the file to hand over, if it isn't saved already. */
  stop(): Promise<RecordingResult> {
    this.stopped ??= this.finish();
    return this.stopped;
  }

  private async finish(): Promise<RecordingResult> {
    const recorder = this.recorder;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>(resolve => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
    }
    this.clock.terminate();
    for (const track of recorder?.stream.getTracks() ?? []) track.stop();
    for (const [track, view] of this.views) track.stopObservingElementInfo(view);
    this.views.clear();
    for (const video of this.videos.values()) video.srcObject = null;
    this.videos.clear();
    for (const { node, element } of this.sources.values()) {
      node.disconnect();
      if (element) element.srcObject = null;
    }
    this.sources.clear();
    void this.audio.close().catch(() => undefined);
    await this.writing;
    const file = await this.sink.finish();
    return { file, name: this.name };
  }

  private people(): Participant[] {
    const everyone: Participant[] = [this.room.localParticipant, ...this.room.remoteParticipants.values()];
    if (everyone.length <= MAX_TILES) return everyone;
    // The ones who spoke last come first when not everyone fits.
    return everyone.sort((a, b) => (b.lastSpokeAt?.getTime() ?? 0) - (a.lastSpokeAt?.getTime() ?? 0)).slice(0, MAX_TILES);
  }

  private syncAudio() {
    const wanted = new Set<MediaStreamTrack>();
    const local: LocalParticipant = this.room.localParticipant;
    for (const source of [Track.Source.Microphone, Track.Source.ScreenShareAudio]) {
      const track = local.getTrackPublication(source)?.track?.mediaStreamTrack;
      if (track && track.readyState === 'live') wanted.add(track);
    }
    const remote = new Set<MediaStreamTrack>();
    for (const person of this.room.remoteParticipants.values()) {
      for (const publication of person.audioTrackPublications.values()) {
        const track = publication.audioTrack?.mediaStreamTrack;
        if (track && track.readyState === 'live') {
          wanted.add(track);
          remote.add(track);
        }
      }
    }
    for (const [track, { node, element }] of this.sources) {
      if (wanted.has(track)) continue;
      node.disconnect();
      if (element) element.srcObject = null;
      this.sources.delete(track);
    }
    for (const track of wanted) {
      if (this.sources.has(track)) continue;
      const stream = new MediaStream([track]);
      const node = this.audio.createMediaStreamSource(stream);
      node.connect(this.mix);
      let element: HTMLAudioElement | undefined;
      if (remote.has(track)) {
        // Chrome only lets a call's incoming sound into Web Audio while a media element plays it too.
        element = new Audio();
        element.muted = true;
        element.srcObject = stream;
        void element.play().catch(() => undefined);
      }
      this.sources.set(track, { node, element });
    }
  }

  private videoFor(track: Track | undefined, size: Rect): HTMLVideoElement | undefined {
    const media = track?.mediaStreamTrack;
    if (!track || !media || media.readyState !== 'live') return undefined;
    if (track instanceof RemoteVideoTrack) {
      let view = this.views.get(track);
      if (!view) {
        view = new RecordingView();
        this.views.set(track, view);
        track.observeElementInfo(view);
      }
      view.resize(size.width, size.height);
    }
    let video = this.videos.get(media);
    if (!video) {
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = new MediaStream([media]);
      void video.play().catch(() => undefined);
      this.videos.set(media, video);
    }
    return video.videoWidth ? video : undefined;
  }

  private forget(used: Set<MediaStreamTrack>) {
    for (const [media, video] of this.videos) {
      if (used.has(media)) continue;
      video.srcObject = null;
      this.videos.delete(media);
    }
    for (const [track, view] of this.views) {
      if (track.mediaStreamTrack && used.has(track.mediaStreamTrack)) continue;
      track.stopObservingElementInfo(view);
      this.views.delete(track);
    }
  }

  private draw() {
    const { context } = this;
    this.syncAudio();
    context.fillStyle = '#0c0a09';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    const used = new Set<MediaStreamTrack>();
    const people = this.people();
    const presenter = people.find(person => {
      const publication = person.getTrackPublication(Track.Source.ScreenShare);
      return publication?.track && !publication.isMuted;
    });
    const margin = 16;
    let area: Rect = { x: margin, y: margin, width: WIDTH - margin * 2, height: HEIGHT - margin * 2 };
    if (presenter) {
      // A shared screen gets most of the picture; up to four people stand beside it.
      const strip = 288;
      const stage = { ...area, width: area.width - strip - GAP };
      const screen = presenter.getTrackPublication(Track.Source.ScreenShare)?.track;
      context.fillStyle = '#000';
      context.fillRect(stage.x, stage.y, stage.width, stage.height);
      const video = this.videoFor(screen, stage);
      if (screen?.mediaStreamTrack) used.add(screen.mediaStreamTrack);
      if (video) {
        const fit = cover({ width: video.videoWidth, height: video.videoHeight }, stage, true);
        context.drawImage(video, fit.x, fit.y, fit.width, fit.height);
        this.onScreen(context, presenter.identity, fit);
      }
      area = { x: stage.x + stage.width + GAP, y: area.y, width: strip, height: area.height };
      const side = people.slice(0, 4);
      const height = strip * 9 / 16;
      const top = area.y + (area.height - (side.length * height + (side.length - 1) * GAP)) / 2;
      side.forEach((person, index) => this.tile(person, { x: area.x, y: top + index * (height + GAP), width: strip, height }, used));
    } else {
      grid(area, people.length).forEach((rect, index) => this.tile(people[index], rect, used));
    }
    this.forget(used);
  }

  private tile(person: Participant, rect: Rect, used: Set<MediaStreamTrack>) {
    const { context } = this;
    const name = displayName(person, this.you);
    context.save();
    roundRect(context, rect, 16);
    context.clip();
    context.fillStyle = '#292524';
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    const publication = person.getTrackPublication(Track.Source.Camera);
    const camera = publication && !publication.isMuted ? publication.track : undefined;
    const video = this.videoFor(camera, rect);
    if (camera?.mediaStreamTrack) used.add(camera.mediaStreamTrack);
    if (video) {
      const fit = cover({ width: video.videoWidth, height: video.videoHeight }, rect, false);
      context.drawImage(video, fit.x, fit.y, fit.width, fit.height);
    } else {
      const radius = Math.min(rect.width, rect.height) * 0.18;
      const centerX = rect.x + rect.width / 2;
      const centerY = rect.y + rect.height / 2 - radius * 0.2;
      const fill = context.createLinearGradient(centerX - radius, centerY - radius, centerX + radius, centerY + radius);
      fill.addColorStop(0, '#57534e');
      fill.addColorStop(1, '#451a03');
      context.fillStyle = fill;
      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#fef3c7';
      context.font = `600 ${Math.round(radius * 0.8)}px ${FONT}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(initials(name), centerX, centerY);
    }
    // The name on a soft shade at the bottom, like the meeting's own tiles.
    const band = Math.max(36, rect.height * 0.16);
    const shade = context.createLinearGradient(0, rect.y + rect.height - band * 1.6, 0, rect.y + rect.height);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.75)');
    context.fillStyle = shade;
    context.fillRect(rect.x, rect.y + rect.height - band * 1.6, rect.width, band * 1.6);
    const size = Math.round(Math.min(22, Math.max(13, rect.height * 0.07)));
    context.font = `600 ${size}px ${FONT}`;
    context.fillStyle = '#fafaf9';
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    const label = name.length > 32 ? `${name.slice(0, 31)}…` : name;
    context.fillText(label, rect.x + 14, rect.y + rect.height - 12, rect.width - 28);
    context.restore();
    if (person.isSpeaking) {
      context.save();
      context.strokeStyle = HONEY;
      context.lineWidth = 4;
      roundRect(context, { x: rect.x + 2, y: rect.y + 2, width: rect.width - 4, height: rect.height - 4 }, 14);
      context.stroke();
      context.restore();
    }
  }
}
