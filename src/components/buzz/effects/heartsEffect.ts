import * as THREE from 'three';

import { HEART_BEATS, HEARTS_BURST } from '@/lib/sounds';

import { glowMaterial, glowPointMaterial, ringMaterial, screenMaterial, SparkPool } from './materials';
import { anchorIn, type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random, randomDirection, smooth } from './shared';

const HEART_COLORS = ['#ff2d55', '#ff5c8a', '#e11d48', '#ff7aa2', '#ff3b6b', '#d6246e'];
/** The big heart's width on screen, in view units. */
const BIG = 0.85;
const BIG_Y = 0.08;
/** On a message the big heart is smaller, so the message still shows around it. */
const BIG_ON_MESSAGE = 0.52;

const scratch = new THREE.Vector3();
const dummy = new THREE.Object3D();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** A puffy heart about one unit wide, facing the camera. */
function heartGeometry(detail: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -1);
  shape.bezierCurveTo(0.2, -0.75, 1, -0.35, 1, 0.25);
  shape.bezierCurveTo(1, 0.65, 0.8, 0.9, 0.5, 0.9);
  shape.bezierCurveTo(0.25, 0.9, 0.05, 0.75, 0, 0.55);
  shape.bezierCurveTo(-0.05, 0.75, -0.25, 0.9, -0.5, 0.9);
  shape.bezierCurveTo(-0.8, 0.9, -1, 0.65, -1, 0.25);
  shape.bezierCurveTo(-1, -0.35, -0.2, -0.75, 0, -1);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.3,
    bevelEnabled: true,
    bevelThickness: 0.28,
    bevelSize: 0.16,
    bevelSegments: Math.max(3, Math.round(6 * detail)),
    curveSegments: Math.max(10, Math.round(28 * detail)),
  });
  geometry.center();
  geometry.scale(0.43, 0.43, 0.43);
  return geometry;
}

/** Springs past 1 and settles, like something popping into place. */
function elastic(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 + Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3));
}

/** A quick swell that peaks 0.06 s after `x` = 0 and fades. */
function bump(x: number): number {
  if (x < 0) return 0;
  const k = x / 0.06;
  return k * Math.exp(1 - k);
}

/**
 * Hearts: a big glossy heart pops in and beats twice (lub-dub, lub-dub, with the sound), then
 * bursts into small hearts that spin and float up, with sparkles and a pink ring. The sender
 * sees small hearts rise from the bottom and fly away. Sent on a message, all of it comes out
 * of that message instead.
 */
export class HeartsEffect implements Effect {
  readonly root = new THREE.Group();
  trauma = 0;

  private readonly count: number;
  private readonly big: THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshPhysicalMaterial>;
  private readonly hearts: THREE.InstancedMesh<THREE.ExtrudeGeometry, THREE.MeshPhysicalMaterial>;
  private readonly glow: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>;
  private readonly ring: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof ringMaterial>>;
  private readonly sparkles: SparkPool;
  private readonly dim: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof screenMaterial>>;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  /** Per heart: sway speed, wobble speed, phase. */
  private readonly motion: Float32Array;
  private readonly size: Float32Array;
  private readonly born: Float32Array;
  private readonly life: Float32Array;
  private startAt = 0;
  private end = 0;
  private last = 0;
  private outgoing = false;
  /** Rising from the bottom edge (sent, not on a message) rather than bursting out of a point. */
  private rising = false;
  private bigSize = BIG;
  private burst = false;
  private sparkleDebt = 0;

  constructor(kit: EffectKit) {
    const low = kit.tier === 'low';
    this.count = low ? 16 : 28;
    const geometry = heartGeometry(low ? 0.5 : 1);

    this.dim = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screenMaterial('#1a0510', 0.6));
    this.dim.frustumCulled = false;
    this.dim.renderOrder = -10;

    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), glowMaterial('#ff4d7d'));
    this.glow.position.set(0, BIG_Y, -0.4);
    this.glow.renderOrder = 1;

    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), ringMaterial('#ff8fb1'));
    this.ring.position.set(0, BIG_Y, -0.2);
    this.ring.renderOrder = 5;

    this.big = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
      color: '#ff1f4f',
      roughness: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      emissive: '#ff1f4f',
      emissiveIntensity: 0.06,
    }));
    this.big.position.y = BIG_Y;

    this.hearts = new THREE.InstancedMesh(geometry, new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      roughness: 0.24,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
      emissive: '#40000f',
      emissiveIntensity: 0.4,
    }), this.count);
    this.hearts.frustumCulled = false;
    const shade = new THREE.Color();
    for (let i = 0; i < this.count; i++) {
      this.hearts.setColorAt(i, shade.set(HEART_COLORS[i % HEART_COLORS.length]));
      this.hearts.setMatrixAt(i, hidden);
    }

    this.sparkles = new SparkPool(low ? 120 : 220, glowPointMaterial(kit.scale, '#ffffff', '#ff6b9a', 0.45));
    this.sparkles.points.renderOrder = 6;

    this.position = new Float32Array(this.count * 3);
    this.velocity = new Float32Array(this.count * 3);
    this.motion = new Float32Array(this.count * 3);
    this.size = new Float32Array(this.count);
    this.born = new Float32Array(this.count);
    this.life = new Float32Array(this.count);

    this.root.add(this.dim, this.glow, this.ring, this.big, this.hearts, this.sparkles.points);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    this.dim.material.uniforms.uAspect.value = view.halfW / view.halfH;
    this.startAt = options.start;
    this.outgoing = options.outgoing;
    this.rising = options.outgoing && !options.anchor;
    this.bigSize = options.anchor ? BIG_ON_MESSAGE : BIG;
    this.burst = false;
    this.sparkleDebt = 0;
    this.last = 0;
    this.sparkles.clear();

    const w = view.halfW / scale;
    const h = view.halfH / scale;
    const focus = options.anchor ? anchorIn(options.anchor, view, scale, 0.45) : { x: 0, y: BIG_Y };
    this.big.position.set(focus.x, focus.y, 0);
    this.glow.position.set(focus.x, focus.y, -0.4);
    this.ring.position.set(focus.x, focus.y, -0.2);
    this.end = 0;
    for (let i = 0; i < this.count; i++) {
      const v = i * 3;
      if (this.rising) {
        // Up from the bottom edge and off the top.
        this.born[i] = random(0, 0.55);
        this.position.set([random(-0.75, 0.75) * Math.min(w, 1.6), -h - 0.25, random(-0.4, 0.3)], v);
        this.velocity.set([random(-0.35, 0.35), random(2.6, 3.6), 0], v);
        this.life[i] = random(1.7, 2.1);
        this.size[i] = random(0.12, 0.2);
      } else {
        // Out of the big heart as it bursts (or, sent on a message, out of the message at once), then up.
        randomDirection(scratch, 0.45).normalize();
        const speed = options.outgoing ? random(1.1, 2.3) : random(1.3, 2.8);
        this.born[i] = options.outgoing ? random(0, 0.35) : HEARTS_BURST + random(0, 0.04);
        this.position.set([focus.x + scratch.x * 0.15, focus.y + scratch.y * 0.15, scratch.z * 0.15], v);
        this.velocity.set([scratch.x * speed, scratch.y * speed + 0.6, scratch.z * speed], v);
        this.life[i] = random(1.6, 2.4);
        this.size[i] = random(0.09, 0.18);
      }
      this.motion.set([random(2.2, 4) * (Math.random() < 0.5 ? -1 : 1), random(3, 6), random(0, Math.PI * 2)], v);
      this.end = Math.max(this.end, this.born[i] + this.life[i]);
    }
    this.end += 0.1;
    if (options.outgoing && options.anchor) {
      // A puff of sparkles as the hearts leave the message.
      for (let i = 0; i < this.sparkles.capacity / 5; i++) {
        randomDirection(scratch, 0.5).normalize().multiplyScalar(random(0.5, 1.6));
        this.sparkles.emit(this.big.position, scratch.x, scratch.y, scratch.z, random(0.4, 0.9), random(0.02, 0.04));
      }
    }
    this.prepare();
    this.ring.visible = false;
    this.big.visible = !options.outgoing;
    this.glow.visible = !options.outgoing;
  }

  prepare() {
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
    this.sparkles.clear();
    this.trauma = 0;
  }

  update(now: number, dt: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > this.end) return false;
    // Small hearts move by steps; keep their clock in step with the effect's.
    const step = Math.max(0, Math.min(0.05, t - this.last));
    this.last = t;

    this.dim.material.uniforms.uAlpha.value = (this.outgoing ? 0.06 : 0.16) * smooth(0, 0.3, t) * (1 - smooth(this.end - 0.8, this.end, t));
    if (!this.outgoing) this.updateBig(t);
    this.updateHearts(t, step);
    this.sparkles.update(dt, 0.35, 1.6);
    return true;
  }

  /* ------------------------------------------------------------------ */

  private updateBig(t: number) {
    let pulse = 0;
    HEART_BEATS.forEach((beat, i) => {
      pulse += (i % 2 === 0 ? 0.17 : 0.11) * bump(t - beat);
    });
    const since = t - HEARTS_BURST;
    const appear = elastic(t / 0.4);
    const squeeze = 1 - 0.1 * smooth(HEARTS_BURST - 0.25, HEARTS_BURST - 0.02, t);
    const pop = since < 0 ? 1 : 1.15 * (1 - smooth(0, 0.1, since));
    const s = this.bigSize * appear * (1 + pulse) * squeeze * pop;
    this.big.visible = s > 0.001;
    this.big.scale.setScalar(Math.max(s, 0.0001));
    this.big.rotation.set(Math.sin(t * 1.9) * 0.08, Math.sin(t * 2.2) * 0.3, Math.sin(t * 1.7) * 0.05);
    this.big.material.emissiveIntensity = 0.06 + 1.6 * pulse;

    const glow = since < 0 ? (0.3 + 3 * pulse) * Math.min(1, t / 0.3) : 1.8 * Math.exp(-since * 5);
    this.glow.material.uniforms.uIntensity.value = glow;
    this.glow.visible = glow > 0.01;
    this.glow.scale.setScalar((since < 0 ? 1 + pulse : 1 + since * 1.5) * (this.bigSize / BIG));

    const k = since / 0.9;
    this.ring.visible = k >= 0 && k < 1;
    if (this.ring.visible) {
      const uniforms = this.ring.material.uniforms;
      uniforms.uRadius.value = 0.8 * (this.bigSize / BIG) * (1 - Math.exp(-k * 4));
      uniforms.uWidth.value = 0.025;
      uniforms.uFill.value = 0.08;
      uniforms.uAlpha.value = 0.85 * (1 - smooth(0.2, 1, k));
    }

    if (since >= 0 && !this.burst) {
      this.burst = true;
      const sparks = this.sparkles.capacity / 3;
      for (let i = 0; i < sparks; i++) {
        randomDirection(scratch, 0.5).normalize().multiplyScalar(random(0.6, 2.2));
        this.sparkles.emit(this.big.position, scratch.x, scratch.y, scratch.z, random(0.5, 1.1), random(0.02, 0.045));
      }
    }
    this.trauma = Math.min(0.45, pulse * 0.9 + (since >= 0 ? 0.35 * Math.exp(-since * 8) : 0));
  }

  private updateHearts(t: number, step: number) {
    const slow = Math.exp(-(this.rising ? 0.6 : 1.8) * step);
    const lift = (this.rising ? 0.3 : 1.1) * step;
    let alive = 0;
    for (let i = 0; i < this.count; i++) {
      const age = t - this.born[i];
      if (age < 0 || age > this.life[i]) {
        this.hearts.setMatrixAt(i, hidden);
        continue;
      }
      alive++;
      const v = i * 3;
      this.velocity[v] *= slow;
      this.velocity[v + 1] = this.velocity[v + 1] * slow + lift;
      this.velocity[v + 2] *= slow;
      this.position[v] += this.velocity[v] * step;
      this.position[v + 1] += this.velocity[v + 1] * step;
      this.position[v + 2] += this.velocity[v + 2] * step;
      const grow = elastic(age / 0.3) * (1 - smooth(this.life[i] - 0.45, this.life[i], age));
      const spin = this.motion[v];
      const wobble = this.motion[v + 1];
      const phase = this.motion[v + 2];
      dummy.position.set(this.position[v], this.position[v + 1], this.position[v + 2]);
      // Swaying, not spinning: a heart seen edge-on stops reading as a heart.
      dummy.rotation.set(Math.sin(age * wobble + phase) * 0.2, Math.sin(age * spin + phase) * 0.85, Math.sin(age * wobble * 0.8 + phase) * 0.35);
      dummy.scale.setScalar(Math.max(this.size[i] * 2 * grow, 0.0001));
      dummy.updateMatrix();
      this.hearts.setMatrixAt(i, dummy.matrix);
    }
    this.hearts.instanceMatrix.needsUpdate = true;

    // A few sparkles drift off the rising hearts.
    if (alive === 0) return;
    this.sparkleDebt += step * (this.outgoing ? 40 : 28);
    while (this.sparkleDebt >= 1) {
      this.sparkleDebt -= 1;
      const i = Math.floor(Math.random() * this.count);
      const age = t - this.born[i];
      if (age < 0 || age > this.life[i]) continue;
      scratch.fromArray(this.position, i * 3);
      this.sparkles.emit(scratch, random(-0.2, 0.2), random(-0.3, 0.1), 0, random(0.3, 0.6), random(0.015, 0.03));
    }
  }
}
