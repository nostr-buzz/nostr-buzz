import * as THREE from 'three';

import { bakeStudio, disposeTree } from '@/components/brand/beeModel';

import { BombEffect } from './bombEffect';
import { BuzzEffect } from './buzzEffect';
import { FireworksEffect } from './fireworksEffect';
import { HeartsEffect } from './heartsEffect';
import { bakePuffAtlas } from './materials';
import { RainEffect } from './rainEffect';
import { ZapEffect } from './zapEffect';
import type { Effect, EffectKit, EffectOptions, EffectView } from './shared';

export type EffectKind = 'bomb' | 'buzz' | 'fireworks' | 'hearts' | 'rain' | 'zap';

const FOV = 30;

/** Few cores or little memory: fewer particles and a lower resolution. */
function lowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return (nav.hardwareConcurrency || 4) <= 3 || (nav.deviceMemory ?? 8) <= 3 || nav.connection?.saveData === true;
}

/**
 * One WebGL canvas over the app for the buzz, bomb and other chat effects. Built ahead of time (shaders
 * compiled, buffers uploaded) so an effect starts on the very next frame; between effects it
 * sleeps at 1x1 pixels and draws nothing. The resolution is capped, and lowered on its own
 * when frames come in slow.
 */
export class EffectsStage {
  /** The browser took the GPU back: this stage is gone, build a new one next time. */
  onLost?: () => void;

  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  private readonly studio: ReturnType<typeof bakeStudio>;
  private readonly atlas: THREE.WebGLRenderTarget;
  private readonly kit: EffectKit;
  private readonly effects: Record<EffectKind, Effect>;
  private readonly active = new Set<Effect>();
  private readonly view: EffectView = { halfW: 1, halfH: 1, pxPerUnit: 200 };
  private readonly home = new THREE.Vector3(0, 0, 4);

  private running = false;
  private frame = 0;
  private last = 0;
  private width = 0;
  private height = 0;
  private pixelRatio: number;
  private frames = 0;
  private slowFrames = 0;
  private lowered = false;
  private shake = true;
  private disposed = false;

  private constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    Object.assign(this.canvas.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '95',
      display: 'none',
    });
    document.body.append(this.canvas);

    const dpr = window.devicePixelRatio || 1;
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        alpha: true,
        premultipliedAlpha: true,
        antialias: dpr < 2,
        stencil: false,
        powerPreference: 'default',
      });
    } catch (error) {
      this.canvas.remove();
      throw error;
    }
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const tier = lowEnd() ? 'low' : 'high';
    this.pixelRatio = Math.min(dpr, tier === 'low' ? 1.25 : 1.75);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(1, 1, false);

    this.studio = bakeStudio(this.renderer);
    this.scene.environment = this.studio.target.texture;
    this.atlas = bakePuffAtlas(this.renderer);

    // The same studio lights as the logo bee.
    const key = new THREE.DirectionalLight('#fffaf0', 1.5);
    key.position.set(-3.5, 5.5, 6);
    const fill = new THREE.DirectionalLight('#ffffff', 0.7);
    fill.position.set(5, 0, 5);
    const rim = new THREE.DirectionalLight('#ffd27a', 1.4);
    rim.position.set(4, 3, -6);
    const lights = [new THREE.PointLight('#ffae42', 0, 0, 2), new THREE.PointLight('#ffa040', 0, 0, 2)];
    this.scene.add(key, fill, rim, new THREE.HemisphereLight('#ffffff', '#4a3a1c', 0.6), ...lights);

    this.kit = { tier, scale: { value: 1 }, atlas: this.atlas.texture, lights };
    this.effects = {
      bomb: new BombEffect(this.kit),
      buzz: new BuzzEffect(this.kit),
      fireworks: new FireworksEffect(this.kit),
      hearts: new HeartsEffect(this.kit),
      rain: new RainEffect(this.kit),
      zap: new ZapEffect(this.kit),
    };
    for (const effect of Object.values(this.effects)) this.scene.add(effect.root);
    this.camera.position.copy(this.home);

    this.canvas.addEventListener('webglcontextlost', this.lose);
  }

  static async create(): Promise<EffectsStage> {
    const stage = new EffectsStage();
    try {
      await stage.warm();
    } catch (error) {
      stage.dispose();
      throw error;
    }
    return stage;
  }

  /** Compiles every shader and uploads every buffer now, while nothing is playing. */
  private async warm() {
    for (const effect of Object.values(this.effects)) effect.prepare();
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) throw new Error('3D effects lost while loading');
    this.renderer.render(this.scene, this.camera);
    for (const effect of Object.values(this.effects)) effect.stop();
  }

  play(kind: EffectKind, options: EffectOptions): boolean {
    if (this.disposed) return false;
    const effect = this.effects[kind];
    this.shake = options.shake;
    this.wake();
    effect.start(options, this.view);
    this.active.add(effect);
    return true;
  }

  private wake() {
    if (this.running) return;
    this.running = true;
    this.canvas.style.display = 'block';
    this.resize();
    window.addEventListener('resize', this.resize);
    this.last = performance.now();
    this.frames = 0;
    this.slowFrames = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  private sleep() {
    this.running = false;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('resize', this.resize);
    this.canvas.style.display = 'none';
    // Give the screen-sized buffers back until the next effect.
    this.renderer.setSize(1, 1, false);
    this.width = 0;
    this.height = 0;
  }

  private readonly resize = () => {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    this.view.halfH = aspect < 1 ? 1 / aspect : 1;
    this.view.halfW = this.view.halfH * aspect;
    this.view.pxPerUnit = height / (2 * this.view.halfH);
    this.home.set(0, 0, this.view.halfH / Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    this.camera.aspect = aspect;
    this.camera.position.copy(this.home);
    this.camera.updateProjectionMatrix();
    this.kit.scale.value = height * this.renderer.getPixelRatio() * 0.5 * this.camera.projectionMatrix.elements[5];
  };

  private readonly tick = (now: number) => {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.adapt(dt);

    let trauma = 0;
    for (const effect of this.active) {
      if (!effect.update(now, dt)) {
        effect.stop();
        this.active.delete(effect);
        continue;
      }
      trauma = Math.max(trauma, effect.trauma);
    }
    if (this.active.size === 0) {
      this.sleep();
      return;
    }

    // Camera shake: two detuned waves per axis read as random but stay smooth.
    const s = this.shake ? trauma : 0;
    const t = now / 1000;
    this.camera.position.set(
      this.home.x + s * 0.07 * (Math.sin(t * 47.3) + 0.6 * Math.sin(t * 31.7)),
      this.home.y + s * 0.06 * (Math.sin(t * 39.1 + 1.3) + 0.6 * Math.sin(t * 27.4)),
      this.home.z,
    );
    this.camera.rotation.z = s * 0.025 * Math.sin(t * 33.3 + 0.7);

    this.renderer.render(this.scene, this.camera);
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Slow frames early on: draw fewer pixels, once. */
  private adapt(dt: number) {
    this.frames++;
    if (this.lowered || this.frames < 4 || this.frames > 40) return;
    if (dt > 0.026) this.slowFrames++;
    if (this.slowFrames < 8 || this.pixelRatio <= 1) return;
    this.lowered = true;
    this.pixelRatio = Math.max(1, this.pixelRatio * 0.7);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.width = 0;
    this.resize();
  }

  private readonly lose = () => {
    this.dispose();
    this.onLost?.();
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('resize', this.resize);
    this.canvas.removeEventListener('webglcontextlost', this.lose);
    disposeTree(this.scene);
    this.atlas.dispose();
    this.studio.target.dispose();
    this.studio.pmrem.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
