import * as THREE from 'three';

import { BEE_LAYOUT, type BeeModel, createBeeModel, flapWings } from '@/components/brand/beeModel';

import { glowPointMaterial, ringMaterial, SparkPool } from './materials';
import { type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random } from './shared';

/** A flying bee's body radius, in world units. */
const BEE_SIZE = 0.13;
/** Where the stinger tip is, in bee units: the trail comes out of it. */
const TAIL = new THREE.Vector3(-0.78, -1.05, 0);
/** How long the golden trail lingers after the last bee has gone. */
const TRAIL_FADE = 0.9;

const point = new THREE.Vector3();
const tangent = new THREE.Vector3();
const tail = new THREE.Vector3();

interface Flyer {
  model: BeeModel;
  path?: THREE.CatmullRomCurve3;
  delay: number;
  duration: number;
  /** Turned towards where it flies; through the front, so you see its face on the turn. */
  yaw: number;
  debt: number;
}

/**
 * A buzz: the nostr.buzz bees zip in, loop around and zip out, trailing gold, while buzz waves
 * pulse from the middle. One bee flies up and away when you send one.
 */
export class BuzzEffect implements Effect {
  readonly root = new THREE.Group();
  readonly trauma = 0;

  private readonly flyers: Flyer[];
  private readonly trail: SparkPool;
  private readonly trailRate: number;
  private readonly waves: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof ringMaterial>>[];
  private startAt = 0;
  private end = 0;
  private outgoing = false;

  constructor(kit: EffectKit) {
    const low = kit.tier === 'low';
    this.trailRate = low ? 40 : 70;
    this.flyers = Array.from({ length: low ? 2 : 3 }, () => {
      const model = createBeeModel(0.32);
      model.head.rotation.y = BEE_LAYOUT.headYaw;
      for (const eye of model.eyes) eye.scale.set(1.2, 1.2, 1);
      this.root.add(model.root);
      return { model, delay: 0, duration: 1, yaw: 0, debt: 0 };
    });
    this.trail = new SparkPool(low ? 170 : 280, glowPointMaterial(kit.scale, '#fff3bf', '#f59f00', 0.85));
    this.trail.points.renderOrder = 4;
    this.waves = [0, 1, 2].map(() => {
      const wave = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), ringMaterial('#fcc419'));
      wave.position.z = -0.3;
      wave.renderOrder = 3;
      return wave;
    });
    this.root.add(this.trail.points, ...this.waves);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    const w = view.halfW / scale;
    const h = view.halfH / scale;
    this.startAt = options.start;
    this.outgoing = options.outgoing;
    this.trail.clear();
    this.root.visible = true;
    this.trail.points.visible = true;
    for (const wave of this.waves) wave.visible = false;

    let last = 0;
    this.flyers.forEach((flyer, i) => {
      flyer.debt = 0;
      flyer.model.root.visible = false;
      flyer.model.root.scale.setScalar(BEE_SIZE);
      if (this.outgoing && i > 0) {
        flyer.path = undefined;
        return;
      }
      flyer.path = this.outgoing ? this.outgoingPath(w, h) : this.incomingPath(i, this.flyers.length, w, h);
      const speed = this.outgoing ? 3.2 : 2.6;
      flyer.duration = Math.min(this.outgoing ? 1.4 : 2.4, Math.max(this.outgoing ? 0.9 : 1.6, flyer.path.getLength() / speed));
      flyer.delay = this.outgoing ? 0 : i * 0.17;
      flyer.yaw = flyer.path.getTangentAt(0, tangent).x < 0 ? -Math.PI : 0;
      last = Math.max(last, flyer.delay + flyer.duration);
    });
    this.end = last + TRAIL_FADE;
  }

  prepare() {
    this.root.visible = true;
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
    this.trail.clear();
  }

  update(now: number, dt: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > this.end) return false;

    this.flyers.forEach((flyer, i) => {
      const root = flyer.model.root;
      const p = flyer.path ? (t - flyer.delay) / flyer.duration : -1;
      root.visible = p >= 0 && p <= 1;
      if (!flyer.path || !root.visible) return;

      flyer.path.getPointAt(p, point);
      flyer.path.getTangentAt(p, tangent);
      root.position.copy(point);
      root.position.y += Math.sin(t * 21 + i * 2) * 0.012;

      const target = tangent.x < 0 ? -Math.PI : 0;
      flyer.yaw += (target - flyer.yaw) * (1 - Math.exp(-dt * 11));
      const pitch = Math.max(-0.75, Math.min(0.75, Math.atan2(tangent.y, Math.abs(tangent.x) + 0.001)));
      root.rotation.set(Math.sin(t * 9 + i) * 0.12, flyer.yaw, pitch * 0.85);

      flapWings(flyer.model.wings, t, 95, 0.34);
      flyer.model.antennae.forEach((antenna, k) => {
        antenna.rotation.z = Math.sin(t * 30 + k * 1.3 + i) * 0.14;
      });

      // Gold dust from the stinger.
      flyer.debt += dt * this.trailRate;
      if (flyer.debt >= 1) {
        root.updateMatrixWorld(true);
        this.root.worldToLocal(root.localToWorld(tail.copy(TAIL)));
        while (flyer.debt >= 1) {
          flyer.debt -= 1;
          this.trail.emit(
            tail,
            -tangent.x * 0.25 + random(-0.15, 0.15),
            -tangent.y * 0.25 + random(-0.15, 0.15) - 0.12,
            random(-0.08, 0.08),
            random(0.5, 0.85),
            random(0.035, 0.06),
          );
        }
      }
    });
    this.trail.update(dt, -0.25, 1.2);

    if (!this.outgoing) {
      this.waves.forEach((wave, i) => {
        const k = t - i * 0.13;
        wave.visible = k >= 0 && k <= 1;
        if (!wave.visible) return;
        const u = wave.material.uniforms;
        u.uRadius.value = 0.9 * (1 - (1 - k) ** 3);
        u.uWidth.value = 0.012 + 0.01 * (1 - k);
        u.uFill.value = 0.08;
        u.uAlpha.value = 0.75 * (1 - k) ** 1.5;
      });
    }
    return true;
  }

  /** In from one side, a loop the loop near the middle, out of the other side. */
  private incomingPath(i: number, count: number, w: number, h: number): THREE.CatmullRomCurve3 {
    const s = i % 2 === 0 ? 1 : -1;
    const lane = count === 1 ? 0 : i / (count - 1) - 0.5;
    const cx = random(-0.18, 0.18) * Math.min(w, 1.4);
    const cy = lane * Math.min(h, 1.6) * 0.9 + random(-0.08, 0.08);
    const r = random(0.24, 0.34);
    const points = [
      new THREE.Vector3(-s * (w + 0.5), cy + random(-0.35, -0.05), -0.2),
      new THREE.Vector3(cx - s * r * 1.8, cy - r * 0.95, 0),
    ];
    for (let k = 0; k < 6; k++) {
      const angle = -Math.PI / 2 + (s * k * Math.PI) / 3;
      points.push(new THREE.Vector3(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, Math.sin(angle) * 0.15));
    }
    points.push(new THREE.Vector3(cx + s * r * 1.2, cy - r * 0.75, 0.05));
    points.push(new THREE.Vector3(s * (w + 0.5), cy + random(0.35, 0.75), 0.2));
    return new THREE.CatmullRomCurve3(points, false, 'centripetal');
  }

  /** Up from the bottom with a wiggle, out of the top. */
  private outgoingPath(w: number, h: number): THREE.CatmullRomCurve3 {
    const s = Math.random() < 0.5 ? -1 : 1;
    return new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(s * 0.15, -h - 0.4, 0.1),
        new THREE.Vector3(s * 0.3, -h * 0.45, 0),
        new THREE.Vector3(-s * 0.2, -h * 0.05, 0.1),
        new THREE.Vector3(s * 0.15, h * 0.35, 0),
        new THREE.Vector3(s * Math.min(0.55, w * 0.5), h + 0.5, -0.1),
      ],
      false,
      'centripetal',
    );
  }
}
