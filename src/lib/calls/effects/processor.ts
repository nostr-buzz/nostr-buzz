import { ProcessorWrapper, type VideoTrackTransformer, type VideoTransformerInitOptions } from '@livekit/track-processors';
import { FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { LocalTrack, ProcessorOptions, Track } from 'livekit-client';
// MediaPipe's WebAssembly, served from our own site. The package doesn't export these paths, so they're reached directly.
import loaderUrl from '../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmUrl from '../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
// Google's MediaPipe models (Apache 2.0): who is the person in the picture, and where faces are up close.
import faceUrl from './models/blaze_face_short_range.tflite?url';
import segmenterUrl from './models/selfie_segmenter.tflite?url';
import type { FaceFilter, LookName, VideoEffects } from '../videoEffects';
import { FaceTracker, type Region } from './faceTracker';
import { EffectsRenderer, type LookParams } from './renderer';
import { buildAtlas, placeSprites, type Atlas } from './stickers';

export const EFFECTS_PROCESSOR = 'nostr-buzz-effects';

/** The effects as the processor's options (a plain object type, as the wrapper wants). */
type Options = { [K in keyof VideoEffects]: VideoEffects[K] };

type Fileset = Parameters<typeof ImageSegmenter.createFromOptions>[0];
const fileset: Fileset = { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl };

const PLAIN: LookParams = { gain: [1, 1, 1], lift: [0, 0, 0], sepia: 0, saturation: 1, contrast: 1, fade: 0, vignette: 0 };
const LOOK_PARAMS: Record<LookName, LookParams> = {
  none: PLAIN,
  warm: { ...PLAIN, gain: [1.07, 1, 0.88], lift: [0.02, 0.01, 0], saturation: 1.08, contrast: 1.03 },
  cool: { ...PLAIN, gain: [0.92, 1, 1.07], lift: [0, 0.01, 0.03], contrast: 1.03 },
  vivid: { ...PLAIN, saturation: 1.35, contrast: 1.1, vignette: 0.15 },
  dream: { ...PLAIN, gain: [1.04, 0.97, 1.02], lift: [0.04, 0.02, 0.04], saturation: 1.1, contrast: 0.94, fade: 0.04 },
  retro: { ...PLAIN, sepia: 0.45, saturation: 0.85, contrast: 0.95, fade: 0.07, vignette: 0.35 },
  mono: { ...PLAIN, saturation: 0, contrast: 1.15, vignette: 0.2 },
};

let loading: Promise<unknown> = Promise.resolve();
/**
 * On the GPU when it can, else the CPU. One model at a time: both run on the same 9 MB engine,
 * so the second finds it in the cache instead of downloading it again.
 */
function create<T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>): Promise<T> {
  const made = loading.then(() => make('GPU').catch(() => make('CPU')));
  loading = made.catch(() => undefined);
  return made;
}

let detector: Promise<FaceDetector> | undefined;
/** One face detector for the page: it draws in a canvas of its own, so any camera can use it. */
function faceDetector() {
  return (detector ??= create(delegate => FaceDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: faceUrl, delegate },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.4,
  })).catch((error: unknown) => {
    detector = undefined;
    throw error;
  }));
}

// Video tasks want every call later than the one before.
let clock = 0;
const stamp = () => (clock = Math.max(clock + 1, performance.now()));

class EffectsTransformer implements VideoTrackTransformer<Options> {
  transformer?: TransformStream<VideoFrame, VideoFrame>;
  onFail?: () => void;
  private renderer?: EffectsRenderer;
  private canvas?: OffscreenCanvas | HTMLCanvasElement;
  /** Draws in this transformer's canvas, so its masks are textures the renderer can read directly. */
  private segmenter?: ImageSegmenter;
  private segmenterLoading = false;
  private detector?: FaceDetector;
  private readonly tracker = new FaceTracker();
  private atlas?: Atlas;
  private atlasFilter: FaceFilter = 'none';
  /** Changes on every start and stop, so work that finishes late knows it's stale. */
  private generation = 0;
  private frames = 0;
  /** Milliseconds per frame, averaged. */
  private cost = 0;
  private failures = 0;

  constructor(private effects: Options) {}

  async init({ outputCanvas }: VideoTransformerInitOptions) {
    this.generation++;
    this.canvas = outputCanvas;
    this.renderer = new EffectsRenderer(outputCanvas);
    (outputCanvas as EventTarget).addEventListener('webglcontextlost', () => this.onFail?.(), { once: true });
    this.transformer = new TransformStream<VideoFrame, VideoFrame>({ transform: (frame, controller) => this.transform(frame, controller) });
    this.prepare();
  }

  async restart(options: VideoTransformerInitOptions) {
    await this.destroy();
    await this.init(options);
  }

  async destroy() {
    this.generation++;
    const segmenter = this.segmenter;
    this.segmenter = undefined;
    this.segmenterLoading = false;
    // The segmenter draws in the renderer's context: close it before the context goes.
    segmenter?.close();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.canvas = undefined;
    this.atlas = undefined;
    this.atlasFilter = 'none';
  }

  update(effects: Options) {
    this.effects = effects;
    this.prepare();
  }

  /** Loads what the chosen effects need. Until the person is found, a blurred background blurs the whole picture. */
  private prepare() {
    const { effects, canvas, renderer } = this;
    if (!canvas || !renderer) return;
    if (effects.background !== 'off' && !this.segmenter && !this.segmenterLoading) {
      this.segmenterLoading = true;
      const generation = this.generation;
      void create(delegate => ImageSegmenter.createFromOptions(fileset, {
        canvas,
        baseOptions: { modelAssetPath: segmenterUrl, delegate },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      })).then(segmenter => {
        if (generation === this.generation) this.segmenter = segmenter;
        else segmenter.close();
      }, () => undefined).finally(() => {
        if (generation === this.generation) this.segmenterLoading = false;
      });
    }
    if ((effects.touchUp || effects.face !== 'none') && !this.detector) {
      faceDetector().then(found => { this.detector = found; }, () => undefined);
    }
    if (effects.face !== this.atlasFilter) {
      this.atlasFilter = effects.face;
      this.atlas = buildAtlas(effects.face);
      renderer.setAtlas(this.atlas?.canvas);
    }
  }

  transform(frame: VideoFrame, controller: TransformStreamDefaultController<VideoFrame>) {
    const { renderer, canvas } = this;
    if (!renderer || !canvas || !frame.displayWidth || !frame.displayHeight) {
      frame.close();
      return;
    }
    const started = performance.now();
    try {
      const width = frame.displayWidth;
      const height = frame.displayHeight;
      renderer.upload(frame, width, height);
      const effects = this.effects;
      // On a slow device the models run every second or third frame; the picture keeps every frame.
      const stride = this.cost > 40 ? 3 : this.cost > 22 ? 2 : 1;
      const turn = this.frames++ % stride;
      if (effects.background !== 'off' && this.segmenter && turn === 0) {
        this.segmenter.segmentForVideo(frame, stamp(), result => {
          const mask = result.confidenceMasks?.[0];
          if (mask) renderer.updateMask(mask.getAsWebGLTexture());
          result.close();
        });
      }
      const wantsFace = effects.touchUp || effects.face !== 'none';
      if (wantsFace && this.detector && turn === stride - 1) this.detectFace(this.detector, frame, width, height, started);
      const face = wantsFace ? this.tracker.current(started) : undefined;
      renderer.render({
        background: effects.background,
        touchUp: effects.touchUp,
        look: LOOK_PARAMS[effects.look],
        face,
        sprites: face && this.atlas ? placeSprites(effects.face, face, started / 1000, this.atlas) : undefined,
      });
      controller.enqueue(new VideoFrame(canvas, { timestamp: frame.timestamp }));
      this.failures = 0;
    } catch {
      // A frame that can't be drawn is left out, never sent as it came; many in a row end the effects.
      if (++this.failures === 30) this.onFail?.();
    } finally {
      frame.close();
      this.cost = this.cost * 0.9 + (performance.now() - started) * 0.1;
    }
  }

  /** Looks in a crop when it can: around the face while it's followed, else the middle square every other try. */
  private detectFace(detector: FaceDetector, frame: VideoFrame, width: number, height: number, now: number) {
    let region: Region | undefined = this.tracker.region(now, width, height);
    if (!region && this.frames % 2 === 0 && width !== height) {
      const side = Math.floor(Math.min(width, height) / 2) * 2;
      region = { x: Math.floor((width - side) / 4) * 2, y: Math.floor((height - side) / 4) * 2, width: side, height: side };
    }
    // A crop is cut in the frame's own pixels: only when they are the ones shown.
    if (!region || frame.codedWidth !== width || frame.codedHeight !== height) {
      this.tracker.update(detector.detectForVideo(frame, stamp()).detections, { x: 0, y: 0, width, height }, now);
      return;
    }
    const crop = new VideoFrame(frame, { visibleRect: region });
    try {
      this.tracker.update(detector.detectForVideo(crop, stamp()).detections, region, now);
    } finally {
      crop.close();
    }
  }
}

/** The camera effects as a LiveKit track processor. When they can't run, the camera goes back to the plain picture. */
export class EffectsProcessor extends ProcessorWrapper<Options, EffectsTransformer> {
  private track?: LocalTrack;

  constructor(effects: VideoEffects) {
    super(new EffectsTransformer({ ...effects }), EFFECTS_PROCESSOR);
    this.transformer.onFail = () => void this.track?.stopProcessor().catch(() => undefined);
  }

  async init(options: ProcessorOptions<Track.Kind>) {
    this.track = options.localTrack;
    await super.init(options);
  }
}
