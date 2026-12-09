import * as THREE from 'three';

import { BEE_LAYOUT, type BeeModel, createBeeModel, flapWings } from '@/components/brand/beeModel';
import { BOMB_FUSE_MS } from '@/lib/sounds';

import { glowMaterial, glowPointMaterial, instancedQuads, puffMaterial, ringMaterial, screenMaterial, SparkPool, streakMaterial } from './materials';
import { clamp01, type Effect, type EffectKit, type EffectOptions, type EffectView, effectScale, random, randomDirection, smooth } from './shared';

/** Seconds from the bomb appearing to the blast (the boom in sounds.ts lands here too). */
const FUSE = BOMB_FUSE_MS / 1000;
/** Seconds from the blast to the last wisp of smoke (BOMB_BLAST_MS). */
const AFTER = 1.9;
/** Bomb radius in its own units, the group's scale on screen and where it rests. */
const R = 0.5;
const BOMB_SCALE = 0.78;
const REST_Y = 0.1;
/** How big the flung bee is (its body radius). */
const BEE_SIZE = 0.12;

const scratch = new THREE.Vector3();
const axis = new THREE.Vector3();
const dummy = new THREE.Object3D();

/**
 * BombMark's face, painted for an orthographic projection onto the front of the sphere: the
 * texture spans the bomb's circle (54, 70, r 40 in BombMark's 120 box), so the 3D bomb looks
 * at you exactly like the icon does.
 */
function faceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.fillStyle = '#2b2f39';
  ctx.fillRect(0, 0, 512, 512);
  const unit = 512 / 80;
  ctx.setTransform(unit, 0, 0, unit, -14 * unit, -30 * unit);
  ctx.fillStyle = '#ffffff';
  for (const x of [42, 64]) {
    ctx.beginPath();
    ctx.ellipse(x, 70, 7, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#0a0c10';
  for (const x of [44.5, 66.5]) {
    ctx.beginPath();
    ctx.arc(x, 72.5, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#fbbf24';
  ctx.stroke(new Path2D('M33 59l14 5M73 59l-14 5'));
  ctx.strokeStyle = '#ffffff';
  ctx.stroke(new Path2D('M43 88q11 9 22 0'));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * The bomb: it drops in and bounces, its fuse burns down throwing sparks while it trembles,
 * swells and glows red, then it blows up. A flash, fire that cools into smoke, streaks of light,
 * bits of its shell, two shock waves, and the bee flung out spinning.
 */
export class BombEffect implements Effect {
  readonly root = new THREE.Group();
  trauma = 0;

  private readonly counts: { fireball: number; smoke: number; sparks: number; debris: number };
  private readonly fuseRate: number;

  private readonly bomb = new THREE.Group();
  private readonly body: THREE.MeshPhysicalMaterial;
  private readonly fuse: THREE.Mesh<THREE.TubeGeometry, THREE.MeshStandardMaterial>;
  private readonly fuseCurve: THREE.CatmullRomCurve3;
  private readonly ember: THREE.Mesh;
  private readonly spark: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>;
  private readonly fuseSparks: SparkPool;

  private readonly dim: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof screenMaterial>>;
  private readonly flash: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof screenMaterial>>;

  private readonly blast = new THREE.Group();
  private readonly heat: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof glowMaterial>>;
  private readonly fireball: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof puffMaterial>>;
  private readonly smoke: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof puffMaterial>>;
  private readonly sparks: THREE.Mesh<THREE.InstancedBufferGeometry, ReturnType<typeof streakMaterial>>;
  private readonly rings: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof ringMaterial>>[];
  private readonly debris: THREE.InstancedMesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial>;
  private readonly shards: { position: Float32Array; velocity: Float32Array; axis: Float32Array; spin: Float32Array; size: Float32Array };
  private readonly bee: BeeModel;
  private readonly beeVelocity = new THREE.Vector3();
  private readonly fuseLight: THREE.PointLight;
  private readonly blastLight: THREE.PointLight;

  private startAt = 0;
  private outgoing = false;
  private top = 2;
  private emitDebt = 0;
  private beeSide = 1;

  constructor(kit: EffectKit) {
    const low = kit.tier === 'low';
    this.counts = low
      ? { fireball: 28, smoke: 12, sparks: 160, debris: 10 }
      : { fireball: 44, smoke: 18, sparks: 300, debris: 18 };
    this.fuseRate = low ? 45 : 75;
    [this.fuseLight, this.blastLight] = kit.lights;

    // Screen: dim before the blast, flash at it.
    this.dim = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screenMaterial('#0c0a09', 0.45));
    this.dim.frustumCulled = false;
    this.dim.renderOrder = -10;
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), screenMaterial('#fff6dc', 0));
    this.flash.frustumCulled = false;
    this.flash.renderOrder = 50;
    this.root.add(this.dim, this.flash);

    // The bomb, glossy black like a vinyl toy, with BombMark's face.
    const sphere = new THREE.SphereGeometry(R, 56, 40);
    const position = sphere.getAttribute('position');
    const uv = sphere.getAttribute('uv');
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, 0.5 + position.getX(i) / (2 * R), 0.5 + position.getY(i) / (2 * R));
    }
    this.body = new THREE.MeshPhysicalMaterial({
      map: faceTexture(),
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
      emissive: '#ff3b0f',
      emissiveIntensity: 0,
    });
    this.bomb.add(new THREE.Mesh(sphere, this.body));

    const capDirection = new THREE.Vector3(0.68, 0.7, 0.18).normalize();
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.165, 0.16, 32),
      new THREE.MeshPhysicalMaterial({ color: '#fbbf24', roughness: 0.32, metalness: 0.35, clearcoat: 0.6 }),
    );
    cap.position.copy(capDirection).multiplyScalar(R + 0.03);
    cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), capDirection);
    this.bomb.add(cap);

    // The fuse curls up and right out of the cap, like BombMark's.
    this.fuseCurve = new THREE.CatmullRomCurve3(
      [
        capDirection.clone().multiplyScalar(R + 0.1),
        new THREE.Vector3(0.53, 0.51, 0.1),
        new THREE.Vector3(0.64, 0.59, 0.09),
        new THREE.Vector3(0.7, 0.7, 0.07),
        new THREE.Vector3(0.67, 0.8, 0.05),
      ],
      false,
      'centripetal',
    );
    this.fuse = new THREE.Mesh(
      new THREE.TubeGeometry(this.fuseCurve, 40, 0.026, 8, false),
      new THREE.MeshStandardMaterial({ color: '#a47148', roughness: 0.9 }),
    );
    this.ember = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 8), new THREE.MeshBasicMaterial({ color: '#fff1b8', toneMapped: false }));
    this.bomb.add(this.fuse, this.ember);
    this.bomb.scale.setScalar(BOMB_SCALE);
    this.root.add(this.bomb);

    this.spark = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), glowMaterial('#ffb02e', 1));
    this.spark.renderOrder = 7;
    this.fuseSparks = new SparkPool(low ? 56 : 80, glowPointMaterial(kit.scale, '#fff4c2', '#ff8a1f', 0.6));
    this.fuseSparks.points.renderOrder = 6;
    this.root.add(this.spark, this.fuseSparks.points);

    // The blast, centred where the bomb sits.
    this.blast.position.y = REST_Y;
    this.root.add(this.blast);

    this.heat = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), glowMaterial('#ff7a1a'));
    this.heat.renderOrder = 3;

    this.smoke = new THREE.Mesh(instancedQuads(this.counts.smoke, { aVelocity: 3, aParams: 4, aSpin: 1 }), puffMaterial(kit.atlas));
    this.smoke.material.uniforms.uDrag.value = 1.6;
    this.smoke.material.uniforms.uGravity.value.set(0, 0.34, 0);
    this.smoke.material.uniforms.uGrow.value = 0.85;
    this.smoke.material.uniforms.uHeat.value = 0.32;
    this.smoke.material.uniforms.uCool.value = 0.55;
    this.smoke.material.uniforms.uHotAlpha.value = 0.5;
    this.smoke.material.uniforms.uOpacity.value = 0.82;
    this.smoke.renderOrder = 1;

    this.fireball = new THREE.Mesh(instancedQuads(this.counts.fireball, { aVelocity: 3, aParams: 4, aSpin: 1 }), puffMaterial(kit.atlas));
    this.fireball.material.uniforms.uDrag.value = 3.2;
    this.fireball.material.uniforms.uGravity.value.set(0, 0.25, 0);
    this.fireball.renderOrder = 2;

    this.sparks = new THREE.Mesh(instancedQuads(this.counts.sparks, { aVelocity: 3, aParams: 4 }), streakMaterial());
    this.sparks.renderOrder = 4;
    this.sparks.material.uniforms.uGravity.value.set(0, -2.4, 0);

    this.rings = ['#fff1d6', '#ff922b'].map((color) => {
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 4.8), ringMaterial(color));
      ring.position.z = -0.05;
      ring.renderOrder = 5;
      return ring;
    });

    for (const mesh of [this.smoke, this.fireball, this.sparks]) mesh.frustumCulled = false;

    this.debris = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2, flatShading: true, emissive: '#ff5a14', emissiveIntensity: 0 }),
      this.counts.debris,
    );
    this.debris.frustumCulled = false;
    const shell = new THREE.Color('#2b2f38');
    const brass = new THREE.Color('#fbbf24');
    for (let i = 0; i < this.counts.debris; i++) this.debris.setColorAt(i, i % 4 === 0 ? brass : shell);
    const n = this.counts.debris;
    this.shards = {
      position: new Float32Array(n * 3),
      velocity: new Float32Array(n * 3),
      axis: new Float32Array(n * 3),
      spin: new Float32Array(n),
      size: new Float32Array(n * 3),
    };

    this.bee = createBeeModel(0.35);
    this.bee.head.rotation.y = BEE_LAYOUT.headYaw;
    this.bee.root.scale.setScalar(BEE_SIZE);

    this.blast.add(this.heat, this.smoke, this.fireball, this.sparks, ...this.rings, this.debris, this.bee.root);
    this.root.visible = false;
  }

  start(options: EffectOptions, view: EffectView) {
    const scale = effectScale(view);
    this.root.scale.setScalar(scale);
    this.top = view.halfH / scale + 0.9;
    for (const mesh of [this.dim, this.flash]) mesh.material.uniforms.uAspect.value = view.halfW / view.halfH;
    this.startAt = options.start;
    this.outgoing = options.outgoing;
    this.emitDebt = 0;
    this.fuseSparks.clear();
    this.fillFireball();
    this.fillSmoke();
    this.fillSparks();
    this.fillShards();
    this.beeSide = Math.random() < 0.5 ? -1 : 1;
    this.beeVelocity.set(this.beeSide * random(1.4, 1.8), random(2.5, 2.9), 1.8);
    this.prepare();
  }

  prepare() {
    this.root.traverse((object) => {
      object.visible = true;
    });
  }

  stop() {
    this.root.visible = false;
    this.fuseSparks.clear();
    this.fuseLight.intensity = 0;
    this.blastLight.intensity = 0;
    this.trauma = 0;
  }

  update(now: number, dt: number): boolean {
    const t = (now - this.startAt) / 1000;
    if (t > FUSE + AFTER) return false;
    const e = t - FUSE;
    this.updateScreen(t, e);
    this.updateBomb(t, dt);
    this.updateBlast(t, e, dt);
    return true;
  }

  /* ------------------------------------------------------------------ */

  private updateScreen(t: number, e: number) {
    this.dim.material.uniforms.uAlpha.value = e < 0
      ? 0.3 * smooth(0, 0.35, t) + 0.14 * smooth(0.5, FUSE, t)
      : 0.5 * (1 - smooth(0.85, AFTER - 0.05, e));
    const flash = e < 0 ? 0 : e < 0.03 ? e / 0.03 : Math.exp(-(e - 0.03) * 16);
    this.flash.material.uniforms.uAlpha.value = flash * (this.outgoing ? 0.5 : 0.7);
    this.flash.visible = flash > 0.002;
  }

  private updateBomb(t: number, dt: number) {
    const lit = t < FUSE;
    this.bomb.visible = lit;
    this.spark.visible = lit;
    this.fuseLight.intensity = 0;
    if (lit) {
      // Drop and bounce (squashing on impact, about its bottom), like the old CSS keyframes.
      let y = REST_Y;
      let roll = 0;
      let sx = 1;
      let sy = 1;
      if (t < 0.33) {
        const k = t / 0.33;
        y = this.top + (REST_Y - this.top) * k * k;
        roll = -0.61 + 0.71 * k;
        if (k > 0.85) {
          const squash = (k - 0.85) / 0.15;
          sx = 1 + 0.14 * squash;
          sy = 1 - 0.16 * squash;
        }
      } else if (t < 0.45) {
        const k = (t - 0.33) / 0.12;
        y = REST_Y + 0.16 * (1 - (1 - k) * (1 - k));
        roll = 0.1 - 0.15 * k;
        sx = 1.14 - 0.18 * k;
        sy = 0.84 + 0.21 * k;
      } else if (t < 0.56) {
        const k = (t - 0.45) / 0.11;
        y = REST_Y + 0.16 * (1 - k * k);
        roll = -0.05 + 0.07 * k;
        sx = 0.96 + 0.09 * k;
        sy = 1.05 - 0.1 * k;
      } else if (t < 0.68) {
        const k = smooth(0.56, 0.68, t);
        roll = 0.02 * (1 - k);
        sx = 1.05 - 0.05 * k;
        sy = 0.95 + 0.05 * k;
      }

      // Burning down: trembling, swelling and glowing hotter, then a last gulp of air.
      const heat = smooth(0.55, FUSE, t);
      const tremble = t > 0.6 ? Math.sin(t * 48) * 0.07 * (0.4 + heat) : 0;
      const pulse = 1 + 0.035 * Math.sin(t * 70) * heat;
      const gulp = t > FUSE - 0.07 ? 1 + 0.35 * ((t - (FUSE - 0.07)) / 0.07) ** 2 : 1;
      const swell = (1 + 0.16 * heat * heat) * gulp * BOMB_SCALE;
      this.bomb.position.set(Math.sin(t * 61) * 0.012 * heat, y - R * BOMB_SCALE * (1 - sy), 0);
      this.bomb.rotation.set(0, Math.sin(t * 2.3) * 0.16 - 0.12, roll + tremble);
      this.bomb.scale.set(sx * swell * pulse, sy * swell * pulse, swell);
      // Just a hint of red heat pulsing in: the face stays readable.
      this.body.emissiveIntensity = heat ** 3 * (0.16 + 0.08 * Math.sin(t * 38));

      // The fuse burns from its tip towards the cap.
      const left = 1 - 0.78 * clamp01(t / FUSE);
      const segments = this.fuse.geometry.parameters.tubularSegments;
      const radial = this.fuse.geometry.parameters.radialSegments;
      this.fuse.geometry.setDrawRange(0, Math.max(1, Math.floor(segments * left)) * radial * 6);
      this.fuseCurve.getPointAt(left, this.ember.position);

      this.root.updateMatrixWorld(true);
      const tip = this.root.worldToLocal(this.ember.getWorldPosition(scratch));
      this.spark.position.copy(tip);
      this.spark.position.z += 0.02;
      this.spark.scale.setScalar(1 + 0.25 * Math.sin(t * 93) + 0.15 * Math.sin(t * 57));
      this.spark.material.uniforms.uAngle.value = t * 9;
      this.spark.material.uniforms.uIntensity.value = 1.1 + heat * 0.5;

      const tipX = tip.x;
      const tipY = tip.y;
      const tipZ = tip.z;
      this.fuseLight.position.copy(this.root.localToWorld(scratch.set(tipX, tipY, tipZ + 0.25)));
      this.fuseLight.intensity = (0.55 + 0.25 * Math.sin(t * 71) + 0.15 * Math.sin(t * 43)) * (1 + heat);

      // Sparks fly off the tip, mostly outwards and up.
      this.emitDebt += dt * this.fuseRate;
      const outX = tipX - this.bomb.position.x;
      const outY = tipY - this.bomb.position.y;
      const outLength = Math.hypot(outX, outY) || 1;
      scratch.set(tipX, tipY, tipZ);
      while (this.emitDebt >= 1) {
        this.emitDebt -= 1;
        randomDirection(axis, 1);
        const speed = random(0.5, 1.3);
        const vx = (outX / outLength) * 0.6 + axis.x * 0.9;
        const vy = (outY / outLength) * 0.6 + axis.y * 0.9 + 0.45;
        const vz = axis.z * 0.9;
        const length = Math.hypot(vx, vy, vz) || 1;
        this.fuseSparks.emit(scratch, (vx / length) * speed, (vy / length) * speed, (vz / length) * speed, random(0.2, 0.42), random(0.03, 0.055));
      }
    }
    this.fuseSparks.update(dt, -2.2, 1.4);
  }

  private updateBlast(t: number, e: number, dt: number) {
    const blasting = e >= 0;
    const heat = smooth(0.55, FUSE, t);
    this.heat.material.uniforms.uIntensity.value = blasting ? 1.6 * Math.exp(-e * 2.4) : 0.5 * heat * heat;
    this.heat.scale.setScalar(blasting ? 1 + e * 0.6 : 0.35 + 0.25 * heat);

    for (const mesh of [this.fireball, this.smoke, this.sparks]) {
      mesh.visible = blasting;
      mesh.material.uniforms.uTime.value = e;
    }

    this.rings.forEach((ring, i) => {
      const k = e - i * 0.08;
      ring.visible = k >= 0 && k < 0.85;
      if (!ring.visible) return;
      const u = ring.material.uniforms;
      u.uRadius.value = 0.8 * (1 - Math.exp(-k * 4.2));
      u.uWidth.value = 0.03 * (1 - k * 0.6);
      u.uFill.value = i === 0 ? 0.12 : 0;
      u.uAlpha.value = (1 - smooth(0, 0.85, k)) * (i === 0 ? 0.9 : 0.6);
    });

    this.blastLight.intensity = blasting ? 10 * Math.exp(-e * 3.2) * (0.85 + 0.15 * Math.sin(e * 60)) : 0;
    if (blasting) this.blastLight.position.copy(this.root.localToWorld(scratch.set(0, REST_Y, 0.7)));

    this.debris.visible = blasting;
    this.debris.material.emissiveIntensity = blasting ? 1.3 * Math.exp(-e * 2.2) : 0;
    if (blasting) this.updateShards(e, dt);
    this.updateBee(e);

    const rumble = 0.12 * smooth(FUSE - 0.45, FUSE, t);
    const kick = blasting ? Math.max(0, 1 - e / 0.75) ** 2 : 0;
    this.trauma = Math.max(blasting ? 0 : rumble, kick) * (this.outgoing ? 0.5 : 1);
  }

  private updateShards(e: number, dt: number) {
    const { position, velocity, size, spin } = this.shards;
    const shrink = 1 - smooth(1.2, 1.7, e);
    const drag = Math.exp(-0.5 * dt);
    for (let i = 0; i < this.counts.debris; i++) {
      const v = i * 3;
      velocity[v + 1] -= 4.2 * dt;
      for (let c = 0; c < 3; c++) {
        velocity[v + c] *= drag;
        position[v + c] += velocity[v + c] * dt;
      }
      axis.fromArray(this.shards.axis, v);
      dummy.position.fromArray(position, v);
      dummy.quaternion.setFromAxisAngle(axis, spin[i] * e);
      dummy.scale.set(size[v] * shrink, size[v + 1] * shrink, size[v + 2] * shrink);
      dummy.updateMatrix();
      this.debris.setMatrixAt(i, dummy.matrix);
    }
    this.debris.instanceMatrix.needsUpdate = true;
  }

  private updateBee(e: number) {
    const b = e - 0.04;
    const root = this.bee.root;
    root.visible = b >= 0 && b < 1.35;
    if (!root.visible) return;
    root.position.set(this.beeVelocity.x * b, 0.05 + this.beeVelocity.y * b - 1.7 * b * b, 0.15 + this.beeVelocity.z * b);
    const grow = Math.min(1, b / 0.12);
    root.scale.setScalar(BEE_SIZE * (1 + 0.3 * Math.sin(grow * Math.PI)) * grow);
    // Spinning like a thrown frisbee, mostly in the screen plane, so it still reads as the bee.
    root.rotation.set(b * 0.6, b * 2.5 * this.beeSide, -this.beeSide * 9 * b);
    flapWings(this.bee.wings, e, 100, 0.38);
    for (const eye of this.bee.eyes) eye.scale.set(1.35, 1.35, 1);
  }

  /* ------------------------------------------------------------------ */

  private fillFireball() {
    const geometry = this.fireball.geometry;
    const velocity = geometry.getAttribute('aVelocity') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const spin = geometry.getAttribute('aSpin') as THREE.InstancedBufferAttribute;
    const drag = this.fireball.material.uniforms.uDrag.value;
    for (let i = 0; i < this.counts.fireball; i++) {
      randomDirection(scratch, 0.6);
      const distance = 0.1 + 0.7 * Math.pow(Math.random(), 0.75);
      velocity.setXYZ(i, scratch.x * distance * drag, scratch.y * distance * drag * 0.9, scratch.z * distance * drag);
      params.setXYZW(i, Math.random() * 0.04 + distance * 0.05, random(0.75, 1.2), random(0.42, 0.85) * (1.2 - distance * 0.35), Math.random());
      spin.setX(i, random(-1.2, 1.2));
    }
    velocity.needsUpdate = true;
    params.needsUpdate = true;
    spin.needsUpdate = true;
  }

  private fillSmoke() {
    const geometry = this.smoke.geometry;
    const velocity = geometry.getAttribute('aVelocity') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const spin = geometry.getAttribute('aSpin') as THREE.InstancedBufferAttribute;
    const drag = this.smoke.material.uniforms.uDrag.value;
    for (let i = 0; i < this.counts.smoke; i++) {
      randomDirection(scratch, 0.5);
      const distance = random(0.25, 0.9);
      velocity.setXYZ(i, scratch.x * distance * drag, scratch.y * distance * drag * 0.8, scratch.z * distance * drag);
      const delay = random(0.14, 0.4);
      params.setXYZW(i, delay, Math.min(random(1.15, 1.5), AFTER - delay), random(0.7, 1.15), Math.random());
      spin.setX(i, random(-0.6, 0.6));
    }
    velocity.needsUpdate = true;
    params.needsUpdate = true;
    spin.needsUpdate = true;
  }

  private fillSparks() {
    const geometry = this.sparks.geometry;
    const velocity = geometry.getAttribute('aVelocity') as THREE.InstancedBufferAttribute;
    const params = geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < this.counts.sparks; i++) {
      randomDirection(scratch, 0.5);
      const speed = 2.2 + 5 * Math.pow(Math.random(), 1.5);
      velocity.setXYZ(i, scratch.x * speed, scratch.y * speed + 0.6, scratch.z * speed);
      params.setXYZW(i, Math.random() * 0.04, random(0.45, 1.2), random(0.012, 0.032), Math.random());
    }
    velocity.needsUpdate = true;
    params.needsUpdate = true;
  }

  private fillShards() {
    const { position, velocity, axis: axes, spin, size } = this.shards;
    for (let i = 0; i < this.counts.debris; i++) {
      const v = i * 3;
      randomDirection(scratch, 0.6);
      const speed = random(1.5, 3.2);
      position[v] = scratch.x * 0.15;
      position[v + 1] = scratch.y * 0.15;
      position[v + 2] = scratch.z * 0.15;
      velocity[v] = scratch.x * speed;
      velocity[v + 1] = scratch.y * speed + 0.8;
      velocity[v + 2] = scratch.z * speed;
      randomDirection(axis, 1).normalize();
      axis.toArray(axes, v);
      spin[i] = random(6, 14) * (Math.random() < 0.5 ? -1 : 1);
      const s = random(0.035, 0.085);
      size[v] = s;
      size[v + 1] = s * random(0.45, 0.8);
      size[v + 2] = s * random(0.25, 0.5);
    }
  }
}
