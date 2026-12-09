import * as THREE from 'three';

import { emojiMaterial, instancedQuads } from './materials';
import { anchorIn, type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random } from './shared';

const DEFAULT_EMOJI = '🎉';
/** The stage's field of view (stage.ts), to spread far emoji over the wider view behind. */
const HALF_FOV = THREE.MathUtils.degToRad(15);
const TEXTURE = 128;

/**
 * Emoji rain: the chosen emoji falls across the screen at different depths (near ones bigger
 * and faster), swaying and spinning. The sender sees a handful fly up and away. Sent on a
 * message, they float up out of that message instead. All of it is one draw call; the emoji is
 * painted once on a small canvas per play.
 */
export class RainEffect implements Effect {
  readonly root = new THREE.Group();
  readonly trauma = 0;

  private readonly count: number;
  private readonly canvas: HTMLCanvasElement;
  private readonly texture: THREE.CanvasTexture;
  private readonly drops: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof emojiMaterial>>;
  private emoji = '';
  private startAt = 0;
  private end = 0;

  constructor(kit: EffectKit) {
    this.count = kit.tier === 'low' ? 40 : 72;
    this.canvas = document.createElement('canvas');
    this.canvas.width = TEXTURE;
    this.canvas.height = TEXTURE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.premultiplyAlpha = true;
    this.texture.anisotropy = 2;
    this.drops = new THREE.Mesh(
      instancedQuads(this.count, { aStart: 3, aParams: 4, aMotion: 4 }),
      emojiMaterial(this.texture),
    );
    this.drops.frustumCulled = false;
    this.root.add(this.drops);
    this.paint(DEFAULT_EMOJI);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    this.paint(options.emoji ?? DEFAULT_EMOJI);
    this.startAt = options.start;

    const from = options.anchor ? anchorIn(options.anchor, view, scale) : undefined;
    const up = options.outgoing || !!from;
    this.drops.material.uniforms.uDirection.value = up ? 1 : -1;
    const w = view.halfW / scale;
    const h = view.halfH / scale;
    const width = from ? Math.min(from.halfWidth, w * 0.9) : 0;
    const camera = view.halfH / Math.tan(HALF_FOV);
    const geometry = this.drops.geometry;
    const start = geometry.getAttribute('aStart') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const motion = geometry.getAttribute('aMotion') as THREE.InstancedBufferAttribute;
    this.end = 0;
    for (let i = 0; i < this.count; i++) {
      const hero = !up && Math.random() < 0.08;
      const z = hero ? random(0.5, 0.9) : from ? random(-0.9, 0.5) : random(-1.6, 0.6);
      // How much more of the scene is in view at this depth than at depth 0.
      const spread = (camera - z * scale) / camera;
      const size = hero ? random(0.34, 0.42) : from ? random(0.14, 0.22) : random(0.15, 0.25);
      const edge = h * spread + size;
      let x: number;
      let y: number;
      if (from) {
        // Out of the message, along its width, each placed so it shows there at its depth.
        x = (from.x + random(-1, 1) * width) * spread;
        y = from.y * spread;
      } else {
        x = (up ? random(-0.8, 0.8) * Math.min(w, 1.8) : random(-1.05, 1.05) * w) * spread;
        y = up ? -edge : edge;
      }
      // From a message they bubble up for a while, slower, like a fountain.
      const delay = from ? Math.pow(Math.random(), 1.1) * (options.outgoing ? 0.7 : 1.5) : up ? random(0, 0.45) : Math.pow(Math.random(), 1.3) * 1.5;
      const speed = from ? random(1.4, 2.5) : up ? random(2.6, 3.5) : random(1.5, 2.3) * (1 + z * 0.15) * (hero ? 1.25 : 1);
      const acceleration = up ? 0.4 : 1.1;
      start.setXYZ(i, x, y, z);
      params.setXYZW(i, delay, speed, size, Math.random());
      motion.setXYZW(i, random(0.03, 0.1), random(2, 4), random(-1.6, 1.6), acceleration);
      // Seconds until it has left the screen: speed * t + a t² / 2 = distance.
      const distance = from ? edge - y : 2 * edge;
      const crossing = (-speed + Math.sqrt(speed * speed + 2 * acceleration * distance)) / acceleration;
      this.end = Math.max(this.end, delay + crossing);
    }
    for (const attribute of [start, params, motion]) attribute.needsUpdate = true;
    this.end += 0.05;
    this.prepare();
  }

  prepare() {
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
  }

  update(now: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > this.end) return false;
    this.drops.material.uniforms.uTime.value = t;
    return true;
  }

  /** Paints the emoji, centred by its real ink box, with a soft shadow so it reads on any theme. */
  private paint(emoji: string) {
    if (emoji === this.emoji) return;
    this.emoji = emoji;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, TEXTURE, TEXTURE);
    ctx.font = `${Math.round(TEXTURE * 0.72)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const box = ctx.measureText(emoji);
    const width = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
    const height = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    ctx.fillText(emoji, (TEXTURE - width) / 2 + box.actualBoundingBoxLeft, (TEXTURE - height) / 2 + box.actualBoundingBoxAscent - 2);
    this.texture.needsUpdate = true;
  }
}
