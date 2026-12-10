import * as THREE from 'three';

import { boltMaterial, burstMaterial, glowMaterial, instancedQuads, ringMaterial, screenMaterial } from './materials';
import { anchorIn, type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random, randomDirection, smooth } from './shared';

const GOLD = '#ffc43d';
const AMBER = '#ff9a1f';
/** Seconds for the bolt to reach its target. */
const STRIKE = 0.13;
/** Most bolt pieces (main line and forks together). */
const SEGMENTS = 72;
const COINS = 28;
const SPARKS = 190;
/** Pull on the coins, units per second squared. */
const FALL = 4.2;

const shade = new THREE.Color();
const rgb = { r: 0, g: 0, b: 0 };
const direction = new THREE.Vector3();
const placed = new THREE.Object3D();
const spin = new THREE.Quaternion();
const lean = new THREE.Euler();

interface Coin {
  velocity: THREE.Vector3;
  axis: THREE.Vector3;
  turn: number;
  delay: number;
  life: number;
  size: number;
  tilt: THREE.Quaternion;
}

/** A jagged line between two points by midpoint displacement, in the root's plane. */
function jagged(from: THREE.Vector2, to: THREE.Vector2, depth: number, roughness: number): THREE.Vector2[] {
  let points = [from.clone(), to.clone()];
  let offset = from.distanceTo(to) * roughness;
  for (let d = 0; d < depth; d++) {
    const next: THREE.Vector2[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const nx = a.y - b.y;
      const ny = b.x - a.x;
      const length = Math.hypot(nx, ny) || 1;
      const k = random(-1, 1) * offset;
      next.push(a, new THREE.Vector2((a.x + b.x) / 2 + (nx / length) * k, (a.y + b.y) / 2 + (ny / length) * k));
    }
    next.push(points[points.length - 1]);
    points = next;
    offset *= 0.55;
  }
  return points;
}

/** A gold coin face with a lightning bolt struck into it. */
function coinFace(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const fill = g.createRadialGradient(size * 0.4, size * 0.35, size * 0.05, size / 2, size / 2, size / 2);
    fill.addColorStop(0, '#ffe9a3');
    fill.addColorStop(0.6, '#f6bd3a');
    fill.addColorStop(1, '#c98410');
    g.fillStyle = fill;
    g.fillRect(0, 0, size, size);
    g.strokeStyle = 'rgba(120, 66, 0, 0.45)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2);
    g.stroke();
    const bolt: [number, number][] = [[0.57, 0.16], [0.31, 0.55], [0.48, 0.55], [0.41, 0.86], [0.71, 0.43], [0.53, 0.43], [0.62, 0.16]];
    const trace = (dx: number, dy: number) => {
      g.beginPath();
      bolt.forEach(([x, y], i) => (i ? g.lineTo(x * size + dx, y * size + dy) : g.moveTo(x * size + dx, y * size + dy)));
      g.closePath();
      g.fill();
    };
    g.fillStyle = 'rgba(255, 244, 200, 0.85)';
    trace(-1.5, -1.5);
    g.fillStyle = '#a35f00';
    trace(0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * A zap: a bolt of lightning strikes the zap's symbol, which bursts into light, a shock wave,
 * golden sparks and spinning sats coins. Bigger zaps strike harder and throw more coins.
 * Sparks move on the GPU in one draw call; the few coins move on the CPU.
 */
export class ZapEffect implements Effect {
  readonly root = new THREE.Group();
  trauma = 0;

  private readonly kit: EffectKit;
  private readonly boltGeometry: THREE.BufferGeometry;
  private readonly glow: THREE.Mesh<THREE.BufferGeometry, ReturnType<typeof boltMaterial>>;
  private readonly core: THREE.Mesh<THREE.BufferGeometry, ReturnType<typeof boltMaterial>>;
  private readonly flash: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>;
  private readonly halo: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>;
  private readonly rings: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof ringMaterial>>[];
  private readonly tint: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof screenMaterial>>;
  private readonly sparks: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof burstMaterial>>;
  private readonly coins: THREE.InstancedMesh;
  private readonly flights: Coin[];
  private readonly target = new THREE.Vector3();
  private startAt = 0;
  private end = 0;
  private power = 0.5;
  /** A zap someone sent this person: a shorter, lighter strike. */
  private incoming = false;
  private used = 0;
  private bottom = -2;

  constructor(kit: EffectKit) {
    this.kit = kit;
    const low = kit.tier === 'low';

    // The bolt: six vertices per piece, filled in on every strike.
    const vertices = SEGMENTS * 6;
    this.boltGeometry = new THREE.BufferGeometry();
    this.boltGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
    this.boltGeometry.setAttribute('aNormal', new THREE.BufferAttribute(new Float32Array(vertices * 2), 2));
    this.boltGeometry.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(vertices), 1));
    this.boltGeometry.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(vertices), 1));
    this.boltGeometry.setAttribute('aWeight', new THREE.BufferAttribute(new Float32Array(vertices), 1));
    this.glow = new THREE.Mesh(this.boltGeometry, boltMaterial(AMBER, 0.085, 2.2));
    this.core = new THREE.Mesh(this.boltGeometry, boltMaterial('#fff1c2', 0.016, 3));
    for (const mesh of [this.glow, this.core]) mesh.frustumCulled = false;
    this.glow.renderOrder = 3;
    this.core.renderOrder = 4;

    this.tint = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screenMaterial('#ffb21f', 0.2));
    this.tint.frustumCulled = false;
    this.tint.renderOrder = -10;

    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), glowMaterial(AMBER));
    this.halo.renderOrder = 1;
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), glowMaterial(GOLD, 1));
    this.flash.renderOrder = 5;
    this.rings = [GOLD, '#fff3cf'].map((color) => {
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), ringMaterial(color));
      ring.renderOrder = 2;
      return ring;
    });

    this.sparks = new THREE.Mesh(
      instancedQuads(low ? Math.round(SPARKS * 0.55) : SPARKS, { aOrigin: 3, aVelocity: 3, aParams: 4, aColor: 3, aMotion: 3 }),
      burstMaterial(),
    );
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 6;

    // Coins: faces with the bolt, a plain gold rim, lit by the stage's studio.
    const coin = new THREE.CylinderGeometry(1, 1, 0.14, 36);
    coin.rotateX(Math.PI / 2);
    const rim = new THREE.MeshStandardMaterial({ color: '#f0b030', emissive: '#7a4a00', emissiveIntensity: 0.3, metalness: 1, roughness: 0.32 });
    const art = coinFace();
    const face = new THREE.MeshStandardMaterial({ map: art, emissiveMap: art, emissive: '#ffffff', emissiveIntensity: 0.28, metalness: 0.7, roughness: 0.3 });
    this.coins = new THREE.InstancedMesh(coin, [rim, face, face], low ? Math.round(COINS * 0.6) : COINS);
    this.coins.frustumCulled = false;
    this.coins.renderOrder = 7;
    this.flights = Array.from({ length: this.coins.count }, () => ({
      velocity: new THREE.Vector3(),
      axis: new THREE.Vector3(0, 1, 0),
      turn: 0,
      delay: 0,
      life: 0,
      size: 0,
      tilt: new THREE.Quaternion(),
    }));
    this.hideCoins();

    this.root.add(this.tint, this.halo, ...this.rings, this.glow, this.core, this.flash, this.sparks, this.coins);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    this.tint.material.uniforms.uAspect.value = view.halfW / view.halfH;
    this.startAt = options.start;
    this.incoming = !options.outgoing;
    this.power = Math.min(1, Math.max(0, options.power ?? 0.5)) * (this.incoming ? 0.75 : 1);
    const w = view.halfW / scale;
    const h = view.halfH / scale;
    this.bottom = -h - 0.3;

    if (options.anchor) {
      const at = anchorIn(options.anchor, view, scale, 0.15);
      this.target.set(at.x, at.y, 0);
    } else {
      this.target.set(0, h * 0.2, 0);
    }
    for (const mesh of [this.flash, this.halo, ...this.rings]) mesh.position.copy(this.target);
    this.flash.material.uniforms.uAngle.value = random(0, Math.PI / 4);

    this.strike(w, h);
    this.end = 1.6;
    this.fillSparks();
    this.launchCoins();
    this.prepare();
  }

  prepare() {
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
    this.trauma = 0;
    this.kit.lights[0].intensity = 0;
    this.hideCoins();
  }

  update(now: number, dt: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > this.end) return false;
    const p = this.power;
    const since = t - STRIKE;

    // The bolt runs down, flickers, strikes again once and fades.
    const reveal = Math.min(1.05, (t / STRIKE) * 1.05);
    const flicker = t < STRIKE ? 1 : t < 0.2 ? 0.35 : t < 0.27 ? 1 : 0.8;
    const bolt = flicker * (1 - smooth(0.3, 0.55, t));
    this.glow.material.uniforms.uReveal.value = reveal;
    this.core.material.uniforms.uReveal.value = reveal;
    this.glow.material.uniforms.uAlpha.value = bolt * 0.75;
    this.core.material.uniforms.uAlpha.value = bolt * 1.25;

    const hit = Math.max(0, since);
    const struck = since >= 0 ? 1 : 0;
    this.flash.material.uniforms.uIntensity.value = struck * (1.2 + 0.8 * p) * Math.exp(-hit * 6);
    this.flash.material.uniforms.uAngle.value += dt * 0.6;
    this.flash.scale.setScalar(0.7 + 0.5 * p + hit * 0.6);
    this.halo.material.uniforms.uIntensity.value = struck * (0.14 + 0.18 * p) * Math.exp(-hit * 2.5);
    this.tint.material.uniforms.uAlpha.value = this.incoming ? 0 : struck * (0.06 + 0.1 * p) * Math.exp(-hit * 4);

    this.rings.forEach((ring, i) => {
      const age = hit - i * 0.12;
      const k = Math.min(1, Math.max(0, age / (0.65 + 0.2 * p)));
      ring.visible = struck > 0 && age > 0 && k < 1 && (i === 0 || p > 0.35);
      ring.material.uniforms.uRadius.value = (1 - (1 - k) ** 3) * (0.55 + 0.4 * p);
      ring.material.uniforms.uWidth.value = 0.01 + 0.01 * (1 - k);
      ring.material.uniforms.uAlpha.value = (0.8 - i * 0.3) * (1 - smooth(0.2, 1, k));
    });

    // The strike lights up the coins as they leave.
    const light = this.kit.lights[0];
    light.position.set(this.target.x * this.root.scale.x, this.target.y * this.root.scale.y, 0.6);
    light.color.set('#ffb347');
    light.intensity = struck * (1 + 1.2 * p) * Math.exp(-hit * 4);

    this.sparks.material.uniforms.uTime.value = t;
    this.moveCoins(t);
    this.trauma = struck * (0.12 + 0.28 * p) * Math.exp(-hit * 9);
    return true;
  }

  /* ------------------------------------------------------------------ */

  /** Draws a new bolt from above the top of the screen down to the target, with a few forks. */
  private strike(w: number, h: number) {
    const to = new THREE.Vector2(this.target.x, this.target.y);
    const from = new THREE.Vector2(Math.min(w * 0.9, Math.max(-w * 0.9, to.x + random(-0.45, 0.45))), h + 0.15);
    const main = jagged(from, to, 5, 0.16);
    let piece = this.writeLine(main, 0, 1, 1, 0);

    const forks = this.power > 0.5 ? 3 : 2;
    for (let f = 0; f < forks; f++) {
      const at = Math.floor(random(0.25, 0.7) * (main.length - 1));
      const base = main[at];
      const next = main[Math.min(main.length - 1, at + 2)];
      const angle = Math.atan2(next.y - base.y, next.x - base.x) + (Math.random() < 0.5 ? -1 : 1) * random(0.35, 0.8);
      const length = from.distanceTo(to) * random(0.18, 0.32);
      const end = new THREE.Vector2(base.x + Math.cos(angle) * length, base.y + Math.sin(angle) * length);
      const along = at / (main.length - 1);
      piece = this.writeLine(jagged(base, end, 3, 0.2), along, along + 0.18, 0.5, piece);
    }
    this.boltGeometry.setDrawRange(0, piece * 6);
    for (const name of ['position', 'aNormal', 'aSide', 'aAlong', 'aWeight']) this.boltGeometry.getAttribute(name).needsUpdate = true;
  }

  /** Writes a ribbon along `points` starting at piece `first`; returns the next free piece. */
  private writeLine(points: THREE.Vector2[], alongFrom: number, alongTo: number, weight: number, first: number): number {
    const position = this.boltGeometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.boltGeometry.getAttribute('aNormal') as THREE.BufferAttribute;
    const side = this.boltGeometry.getAttribute('aSide') as THREE.BufferAttribute;
    const along = this.boltGeometry.getAttribute('aAlong') as THREE.BufferAttribute;
    const strength = this.boltGeometry.getAttribute('aWeight') as THREE.BufferAttribute;

    // A normal per point, averaged over the pieces either side so the ribbon has no gaps.
    const normals = points.map((_, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const nx = a.y - b.y;
      const ny = b.x - a.x;
      const length = Math.hypot(nx, ny) || 1;
      return [nx / length, ny / length] as const;
    });

    let piece = first;
    for (let i = 0; i < points.length - 1 && piece < SEGMENTS; i++, piece++) {
      // Two triangles: (a-, a+, b+) and (a-, b+, b-).
      const corners: [number, number][] = [[i, -1], [i, 1], [i + 1, 1], [i, -1], [i + 1, 1], [i + 1, -1]];
      corners.forEach(([point, s], c) => {
        const v = piece * 6 + c;
        const k = point / (points.length - 1);
        position.setXYZ(v, points[point].x, points[point].y, 0);
        normal.setXY(v, normals[point][0], normals[point][1]);
        side.setX(v, s);
        along.setX(v, alongFrom + (alongTo - alongFrom) * k);
        // Forks thin out towards their tips.
        strength.setX(v, weight === 1 ? 1 : weight * (1 - 0.7 * k));
      });
    }
    return piece;
  }

  /** Golden sparks thrown out from the strike. */
  private fillSparks() {
    const geometry = this.sparks.geometry;
    const origin = geometry.getAttribute('aOrigin') as THREE.InstancedBufferAttribute;
    const velocity = geometry.getAttribute('aVelocity') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const color = geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const motion = geometry.getAttribute('aMotion') as THREE.InstancedBufferAttribute;
    for (const attribute of [origin, velocity, params, color, motion]) attribute.needsUpdate = true;

    const total = geometry.instanceCount;
    const used = Math.round(total * (0.35 + 0.65 * this.power));
    for (let i = 0; i < total; i++) {
      if (i >= used) {
        params.setXYZW(i, 999, 1, 0, 0);
        continue;
      }
      randomDirection(direction, 0.5).normalize();
      const speed = random(0.7, 1.5) * (0.85 + 0.45 * this.power);
      const glitter = Math.random() < 0.15 + 0.35 * this.power;
      const life = random(0.6, 1.25) * (glitter ? 1.3 : 1);
      const start = STRIKE + random(0, 0.05);
      origin.setXYZ(i, this.target.x, this.target.y, this.target.z);
      velocity.setXYZ(i, direction.x * speed, direction.y * speed + 0.2, direction.z * speed);
      params.setXYZW(i, start, life, random(0.011, 0.018), glitter ? random(0.76, 1) : Math.random() * 0.75);
      shade.set(Math.random() < 0.2 ? '#ffffff' : Math.random() < 0.55 ? GOLD : AMBER).getRGB(rgb, THREE.SRGBColorSpace);
      color.setXYZ(i, rgb.r, rgb.g, rgb.b);
      motion.setXYZ(i, 2.4, glitter ? 1.4 : 0.9, 0.08);
      this.end = Math.max(this.end, start + life + 0.1);
    }
  }

  /** Coins jump out of the strike, spinning, and fall away off the bottom of the screen. */
  private launchCoins() {
    this.used = Math.min(this.coins.count, this.incoming ? 10 : this.coins.count, Math.round(3 + (this.coins.count - 3) * this.power ** 1.3));
    for (let i = 0; i < this.used; i++) {
      const flight = this.flights[i];
      const angle = random(-1.05, 1.05);
      const speed = random(1.4, 2.5) * (0.9 + 0.25 * this.power);
      flight.velocity.set(Math.sin(angle) * speed, Math.cos(angle) * speed, random(-0.25, 0.35));
      flight.axis.set(random(-0.3, 0.3), 1, random(-0.3, 0.3)).normalize();
      flight.turn = random(7, 15) * (Math.random() < 0.5 ? -1 : 1);
      flight.delay = STRIKE + random(0, 0.12);
      flight.size = random(0.06, 0.09);
      flight.tilt.setFromEuler(lean.set(random(-0.5, 0.5), 0, random(-0.4, 0.4)));
      // Until it falls past the bottom of the screen.
      const vy = flight.velocity.y;
      const drop = this.target.y - this.bottom;
      flight.life = Math.min(2.6, (vy + Math.sqrt(vy * vy + 2 * FALL * drop)) / FALL);
      this.end = Math.max(this.end, flight.delay + flight.life);
    }
  }

  private moveCoins(t: number) {
    for (let i = 0; i < this.coins.count; i++) {
      const flight = this.flights[i];
      const age = t - flight.delay;
      if (i >= this.used || age < 0 || age > flight.life) {
        placed.scale.setScalar(0);
        placed.updateMatrix();
        this.coins.setMatrixAt(i, placed.matrix);
        continue;
      }
      placed.position.set(
        this.target.x + flight.velocity.x * age,
        this.target.y + flight.velocity.y * age - 0.5 * FALL * age * age,
        this.target.z + flight.velocity.z * age,
      );
      spin.setFromAxisAngle(flight.axis, flight.turn * age);
      placed.quaternion.copy(flight.tilt).multiply(spin);
      const grow = Math.min(1, age / 0.08);
      const fade = 1 - smooth(flight.life - 0.25, flight.life, age);
      placed.scale.setScalar(flight.size * grow * fade);
      placed.updateMatrix();
      this.coins.setMatrixAt(i, placed.matrix);
    }
    this.coins.instanceMatrix.needsUpdate = true;
  }

  private hideCoins() {
    placed.position.set(0, 0, 0);
    placed.quaternion.identity();
    placed.scale.setScalar(0);
    placed.updateMatrix();
    for (let i = 0; i < this.coins.count; i++) this.coins.setMatrixAt(i, placed.matrix);
    this.coins.instanceMatrix.needsUpdate = true;
  }
}
