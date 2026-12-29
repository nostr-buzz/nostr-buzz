import { ProcessorWrapper, type VideoTrackTransformer, type VideoTransformerInitOptions } from '@livekit/track-processors';
import { FaceLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { LocalTrack, ProcessorOptions, Track } from 'livekit-client';
// MediaPipe's WebAssembly, served from our own site. The package doesn't export these paths, so they're reached directly.
import loaderUrl from '../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmUrl from '../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
// Google's MediaPipe models (Apache 2.0): the person in the picture (one for upright and one for wide frames), and the face in 3D.
import faceUrl from './models/face_landmarker.task?url';
import segmenterUrl from './models/selfie_segmenter.tflite?url';
import wideSegmenterUrl from './models/selfie_segmenter_landscape.tflite?url';
import { isScene, type LookName, type SceneName, type VideoEffects } from '../videoEffects';
import { FaceTracker } from './faceTracker';
import type { FaceProps } from './props';
import { EffectsRenderer, type LookParams } from './renderer';

export const EFFECTS_PROCESSOR = 'nostr-buzz-effects';

/** The effects as the processor's options (a plain object type, as the wrapper wants). */
type Options = { [K in keyof VideoEffects]: VideoEffects[K] };

type Fileset = Parameters<typeof ImageSegmenter.createFromOptions>[0];
const fileset: Fileset = { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl };

// Photos from Poly Haven (CC0), slightly out of focus like a room behind someone.
const SCENE_URLS = import.meta.glob<string>('./scenes/*.webp', { query: '?url', import: 'default', eager: true });
const sceneUrl = (scene: SceneName) => SCENE_URLS[`./scenes/${scene}.webp`];

const PLAIN: LookParams = { gain: [1, 1, 1], shadows: [0, 0, 0], highlights: [0, 0, 0], saturation: 1, contrast: 0, fade: 0, vignette: 0, bloom: 0, grain: 0, special: 'none' };
export const LOOK_PARAMS: Record<LookName, LookParams | undefined> = {
  none: undefined,
  warm: { ...PLAIN, gain: [1.05, 1, 0.9], shadows: [0.03, 0.01, 0], highlights: [0.05, 0.02, -0.04], saturation: 1.12, contrast: 0.25, bloom: 0.12 },
  cool: { ...PLAIN, gain: [0.93, 1, 1.07], shadows: [-0.02, 0.01, 0.06], highlights: [-0.02, 0.01, 0.03], contrast: 0.3 },
  vivid: { ...PLAIN, saturation: 1.42, contrast: 0.45, vignette: 0.12 },
  cinema: { ...PLAIN, shadows: [-0.05, 0.03, 0.08], highlights: [0.08, 0.02, -0.07], saturation: 1.05, contrast: 0.55, vignette: 0.35 },
  dream: { ...PLAIN, gain: [1.03, 0.98, 1.02], shadows: [0.05, 0.01, 0.06], highlights: [0.04, 0, 0.02], saturation: 1.08, fade: 0.05, contrast: 0.2, bloom: 0.55 },
  retro: { ...PLAIN, gain: [1.04, 1, 0.9], shadows: [0.05, 0.02, 0.05], highlights: [0.05, 0.03, -0.08], saturation: 0.72, contrast: 0.35, fade: 0.13, vignette: 0.35, grain: 0.11 },
  mono: { ...PLAIN, saturation: 0, contrast: 0.7, vignette: 0.3, grain: 0.08 },
  leak: { ...PLAIN, gain: [1.03, 1, 0.96], saturation: 1.05, contrast: 0.2, fade: 0.05, grain: 0.05, special: 'leak' },
  prism: { ...PLAIN, saturation: 1.18, contrast: 0.25, bloom: 0.2, special: 'prism' },
  duo: { ...PLAIN, contrast: 0.35, special: 'duo' },
  tv: { ...PLAIN, gain: [1.02, 1.05, 1], saturation: 1.15, contrast: 0.35, fade: 0.04, vignette: 0.45, bloom: 0.25, grain: 0.1, special: 'tv' },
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

let landmarker: Promise<FaceLandmarker> | undefined;
/** One face model for the page: it draws in a canvas of its own, so any camera can use it. */
function faceLandmarker() {
  return (landmarker ??= create(delegate => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: faceUrl, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: 0.4,
    minFacePresenceConfidence: 0.4,
    minTrackingConfidence: 0.4,
    outputFacialTransformationMatrixes: true,
  })).catch((error: unknown) => {
    landmarker = undefined;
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
  private landmarker?: FaceLandmarker;
  private readonly tracker = new FaceTracker();
  /** What the person wears; its 3D code loads with the first thing they put on. */
  private props?: FaceProps;
  private propsLoading = false;
  private scene?: SceneName;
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
    this.props?.dispose();
    this.props = undefined;
    this.propsLoading = false;
    this.scene = undefined;
  }

  update(effects: Options) {
    this.effects = effects;
    this.prepare();
  }

  /** Loads what the chosen effects need. Until the person is found, a changed background blurs the whole picture. */
  private prepare() {
    const { effects, renderer, generation } = this;
    if (!renderer) return;
    if ((effects.touchUp || effects.face !== 'none') && !this.landmarker) {
      faceLandmarker().then(found => { this.landmarker = found; }, () => undefined);
    }
    if (effects.face !== 'none' && !this.props && !this.propsLoading) {
      this.propsLoading = true;
      void import('./props').then(({ FaceProps }) => {
        if (generation === this.generation) this.props = new FaceProps();
      }).catch(() => undefined).finally(() => {
        if (generation === this.generation) this.propsLoading = false;
      });
    }
    const scene = isScene(effects.background) ? effects.background : undefined;
    if (scene !== this.scene) {
      this.scene = scene;
      renderer.setScene(undefined);
      if (scene) void this.loadScene(scene, generation).catch(() => undefined);
    }
  }

  private async loadScene(scene: SceneName, generation: number) {
    const picture = await createImageBitmap(await (await fetch(sceneUrl(scene))).blob());
    if (generation === this.generation && scene === this.scene) this.renderer?.setScene(picture);
    picture.close();
  }

  /** The model that finds the person, for this shape of frame. */
  private loadSegmenter(wide: boolean) {
    const { canvas, generation } = this;
    if (!canvas || this.segmenter || this.segmenterLoading) return;
    this.segmenterLoading = true;
    void create(delegate => ImageSegmenter.createFromOptions(fileset, {
      canvas,
      baseOptions: { modelAssetPath: wide ? wideSegmenterUrl : segmenterUrl, delegate },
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
      if (effects.background !== 'off') this.loadSegmenter(width > height);
      if (effects.background !== 'off' && this.segmenter && turn === 0) {
        this.segmenter.segmentForVideo(frame, stamp(), result => {
          const mask = result.confidenceMasks?.[0];
          if (mask) renderer.updateMask(mask.getAsWebGLTexture());
          result.close();
        });
      }
      const wantsFace = effects.touchUp || effects.face !== 'none';
      if (wantsFace && this.landmarker && turn === stride - 1) this.findFace(this.landmarker, frame, width, height, started);
      const pose = wantsFace ? this.tracker.current(started) : undefined;
      const worn = effects.face !== 'none' && !!pose && !!this.props;
      if (worn) {
        this.props?.wear(effects.face);
        this.props?.draw(pose.head, width, height, started);
        if (this.props) renderer.setProps(this.props.canvas);
      }
      renderer.render({
        background: isScene(effects.background) ? 'scene' : effects.background,
        touchUp: effects.touchUp,
        look: LOOK_PARAMS[effects.look],
        face: pose?.face,
        props: worn,
        seconds: started / 1000,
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

  private findFace(landmarker: FaceLandmarker, frame: VideoFrame, width: number, height: number, now: number) {
    // A part is cut in the frame's own pixels: only when they are the ones shown.
    const whole = frame.codedWidth !== width || frame.codedHeight !== height;
    const region = this.tracker.look(width, height, now, whole);
    if (region.width === width && region.height === height) {
      this.tracker.update(landmarker.detectForVideo(frame, stamp()), region, now);
      return;
    }
    const part = new VideoFrame(frame, { visibleRect: region });
    try {
      this.tracker.update(landmarker.detectForVideo(part, stamp()), region, now);
    } finally {
      part.close();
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
