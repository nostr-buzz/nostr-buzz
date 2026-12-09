import * as THREE from 'three';

import { FIREWORKS_BURSTS, FIREWORKS_RISE, FIREWORKS_SENT_BURSTS } from '@/lib/sounds';

import { burstMaterial, glowMaterial, glowPointMaterial, instancedQuads, screenMaterial, SparkPool } from './materials';
import { anchorIn, type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random, randomDirection, smooth } from './shared';

/** Shell colours, as shown on screen. */
const PALETTE = ['#ff3b5c', '#ffd23f', '#3bd4ff', '#b46bff', '#4dff88', '#ff8a3d', '#ff5cc8'];
const GOLD = '#ffc44d';
const PINK = '#ff4d7d';

type Shell = 'peony' | 'ring' | 'double' | 'heart' | 'glitter' | 'willow';
/** The show, burst by burst (times in FIREWORKS_BURSTS). The sender's shorter show is the first few. */
const SHOW: Shell[] = ['peony', 'ring', 'double', 'heart', 'glitter', 'willow'];

const scratch = new THREE.Vector3();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();
const shade = new THREE.Color();
const rgb = { r: 0, g: 0, b: 0 };

interface Launch {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Burst time, seconds from the start. */
  at: number;
  color: string;
  debt: number;
}

/**
 * Fireworks: rockets climb on spark trails and burst into shells (a peony, a ring, two colours,
 * a heart, glitter and a golden willow) while the screen dims to night. Sent on a message, the
 * rockets launch from that message. Every spark of the show is one GPU particle in a single
 * draw call; only the rocket trails move on the CPU.
 */
export class FireworksEffect implements Effect {
  readonly root = new THREE.Group();
  trauma = 0;

  private readonly perShell: number;
  private readonly trailRate: number;
  private readonly sparks: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof burstMaterial>>;
  private readonly trails: SparkPool;
  private readonly flashes: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>[];
  private readonly night: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof screenMaterial>>;
  private launches: Launch[] = [];
  private startAt = 0;
  private end = 0;
  private outgoing = false;

  constructor(kit: EffectKit) {
    const low = kit.tier === 'low';
    this.perShell = low ? 64 : 110;
    this.trailRate = low ? 70 : 130;

    this.night = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screenMaterial('#070b1f', 0.5));
    this.night.frustumCulled = false;
    this.night.renderOrder = -10;

    this.flashes = SHOW.map(() => {
      const flash = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), glowMaterial('#ffffff'));
      flash.renderOrder = 2;
      return flash;
    });

    this.trails = new SparkPool(low ? 240 : 460, glowPointMaterial(kit.scale, '#fff6dc', '#ffae42', 0.5));
    this.trails.points.renderOrder = 3;

    const count = SHOW.length * this.perShell;
    this.sparks = new THREE.Mesh(
      instancedQuads(count, { aOrigin: 3, aVelocity: 3, aParams: 4, aColor: 3, aMotion: 3 }),
      burstMaterial(),
    );
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 4;

    this.root.add(this.night, ...this.flashes, this.trails.points, this.sparks);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    this.night.material.uniforms.uAspect.value = view.halfW / view.halfH;
    this.startAt = options.start;
    this.outgoing = options.outgoing;
    this.trails.clear();

    // Burst points spread across the upper part of the screen, never two in the same column.
    const w = view.halfW / scale;
    const h = view.halfH / scale;
    const shells = options.outgoing ? FIREWORKS_SENT_BURSTS : SHOW.length;
    const columns = Array.from({ length: shells }, (_, i) => ((i + 0.5) / shells) * 2 - 1).sort(() => Math.random() - 0.5);
    const colors = [...PALETTE].sort(() => Math.random() - 0.5);
    const pad = options.anchor ? anchorIn(options.anchor, view, scale, 0.1) : undefined;
    // Room above the message for the bursts; near the top they burst beside it instead.
    const room = pad ? Math.min(1.1, h * 0.8 - pad.y) : 0;
    this.launches = columns.map((column, i) => {
      let x: number;
      let y: number;
      if (pad) {
        x = Math.min(w * 0.8, Math.max(-w * 0.8, pad.x + column * Math.min(w * 0.6, 1.1) + random(-0.06, 0.06)));
        y = pad.y + (room > 0.45 ? random(0.4, 1) * room : random(-0.4, 0.1));
      } else {
        x = column * Math.min(w * 0.62, 1.5) + random(-0.08, 0.08);
        y = options.outgoing ? random(0.3, 0.6) * h : random(0.15, 0.62) * Math.min(h, 1.8);
      }
      const to = new THREE.Vector3(x, y, random(-0.3, 0.2));
      const from = pad
        ? new THREE.Vector3(pad.x + random(-0.5, 0.5) * pad.halfWidth, pad.y, to.z)
        : new THREE.Vector3(x + random(-0.25, 0.25), -h - 0.15, to.z);
      return { from, to, at: FIREWORKS_BURSTS[i], color: SHOW[i] === 'heart' ? PINK : SHOW[i] === 'willow' ? GOLD : colors[i % colors.length], debt: 0 };
    });
    this.flashes.forEach((flash, i) => {
      const launch = this.launches[i];
      if (!launch) return;
      flash.position.copy(launch.to);
      flash.material.uniforms.uColor.value.set(launch.color);
    });

    this.end = 0;
    for (let i = 0; i < SHOW.length; i++) this.end = Math.max(this.end, this.fillShell(i, this.launches[i]));
    this.prepare();
  }

  prepare() {
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
    this.trails.clear();
    this.trauma = 0;
  }

  update(now: number, dt: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > this.end) return false;

    const dark = this.outgoing ? 0.22 : 0.42;
    this.night.material.uniforms.uAlpha.value = dark * smooth(0, 0.45, t) * (1 - smooth(this.end - 1, this.end - 0.1, t));
    this.sparks.material.uniforms.uTime.value = t;

    let trauma = 0;
    this.flashes.forEach((flash, i) => {
      const launch = this.launches[i];
      if (!launch) {
        flash.visible = false;
        return;
      }
      const climb = (t - (launch.at - FIREWORKS_RISE)) / FIREWORKS_RISE;
      if (climb >= 0 && climb < 1) this.climb(launch, climb, i, dt);
      const since = t - launch.at;
      const glow = since < 0 ? 0 : 1.5 * Math.exp(-since * 9);
      flash.material.uniforms.uIntensity.value = glow;
      flash.visible = glow > 0.01;
      flash.scale.setScalar(1 + Math.max(0, since) * 0.8);
      if (since >= 0) trauma += 0.2 * Math.exp(-since * 10);
    });
    this.trauma = Math.min(0.4, trauma) * (this.outgoing ? 0.5 : 1);
    this.trails.update(dt, -1.4, 1.2);
    return true;
  }

  /* ------------------------------------------------------------------ */

  /** The rocket climbs, slowing near the top, and leaves a trail of falling sparks. */
  private climb(launch: Launch, k: number, i: number, dt: number) {
    const eased = 1 - (1 - k) * (1 - k);
    scratch.lerpVectors(launch.from, launch.to, eased);
    scratch.x += Math.sin(k * 11 + i) * 0.012;
    launch.debt += dt * this.trailRate * (1 - k * 0.5);
    while (launch.debt >= 1) {
      launch.debt -= 1;
      this.trails.emit(scratch, random(-0.12, 0.12), random(-0.6, -0.15), 0, random(0.22, 0.45), random(0.016, 0.028));
    }
    // The rocket's head: one bright, short-lived point per frame.
    this.trails.emit(scratch, 0, 0, 0, 0.05, 0.07);
  }

  /** Writes one shell's particles; returns when its last spark dies (s). Unused shells stay hidden. */
  private fillShell(index: number, launch: Launch | undefined): number {
    const geometry = this.sparks.geometry;
    const origin = geometry.getAttribute('aOrigin') as THREE.InstancedBufferAttribute;
    const velocity = geometry.getAttribute('aVelocity') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const color = geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const motion = geometry.getAttribute('aMotion') as THREE.InstancedBufferAttribute;
    const first = index * this.perShell;
    for (const attribute of [origin, velocity, params, color, motion]) attribute.needsUpdate = true;

    if (!launch) {
      for (let i = first; i < first + this.perShell; i++) params.setXYZW(i, 999, 1, 0, 0);
      return 0;
    }

    const shell = SHOW[index];
    const n = this.perShell;
    const second = PALETTE[(PALETTE.indexOf(launch.color) + 3) % PALETTE.length] ?? GOLD;
    if (shell === 'ring') {
      euler.set(random(0.6, 1.1), random(-0.5, 0.5), random(0, Math.PI));
      turn.setFromEuler(euler);
    }
    let last = 0;
    for (let k = 0; k < n; k++) {
      const i = first + k;
      let speed = 1.25 * random(0.92, 1.06);
      let life = random(1.2, 1.55);
      let drag = 2.2;
      let gravity = 1;
      let trail = 0.1;
      let width = 0.017;
      let seed = Math.random() * 0.75;
      let hex = Math.random() < 0.1 ? '#ffffff' : launch.color;

      if (shell === 'peony') {
        randomDirection(scratch, 0.6).normalize();
      } else if (shell === 'ring') {
        if (k < n * 0.75) {
          const angle = (k / (n * 0.75)) * Math.PI * 2 + random(-0.02, 0.02);
          scratch.set(Math.cos(angle), Math.sin(angle), 0).applyQuaternion(turn);
        } else {
          randomDirection(scratch, 0.6).normalize();
          speed *= 0.35;
          hex = '#ffffff';
        }
      } else if (shell === 'double') {
        randomDirection(scratch, 0.6).normalize();
        if (k < n * 0.4) {
          speed *= 0.5;
          hex = second;
        }
      } else if (shell === 'heart') {
        const a = (k / n) * Math.PI * 2;
        const hx = 16 * Math.sin(a) ** 3;
        const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
        scratch.set(hx / 17, hy / 17 + 0.15, random(-0.06, 0.06));
        speed = 1.3;
        gravity = 0.55;
        life = random(1.35, 1.6);
      } else if (shell === 'glitter') {
        randomDirection(scratch, 0.6).normalize();
        speed *= random(0.85, 1);
        seed = random(0.76, 1);
        hex = Math.random() < 0.5 ? '#fff3c4' : launch.color;
        life = random(1.5, 1.9);
        gravity = 1.2;
        trail = 0.05;
        width = 0.015;
      } else {
        // Willow: slow, heavy gold that droops into long falling trails.
        randomDirection(scratch, 0.6).normalize();
        speed = 1.35 * random(0.9, 1.05);
        drag = 2.6;
        gravity = 1.7;
        life = random(1.7, 2.05);
        trail = 0.3;
        width = 0.014;
        seed = Math.random() < 0.5 ? random(0.76, 1) : Math.random() * 0.75;
        hex = GOLD;
      }

      const start = launch.at + random(0, 0.03);
      origin.setXYZ(i, launch.to.x, launch.to.y, launch.to.z);
      velocity.setXYZ(i, scratch.x * speed, scratch.y * speed, scratch.z * speed);
      params.setXYZW(i, start, life, width, seed);
      shade.set(hex).getRGB(rgb, THREE.SRGBColorSpace);
      color.setXYZ(i, rgb.r, rgb.g, rgb.b);
      motion.setXYZ(i, drag, gravity, trail);
      last = Math.max(last, start + life);
    }
    return last + 0.1;
  }
}
