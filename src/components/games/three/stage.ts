import * as THREE from 'three';

import { bakeStudio, disposeTree } from '@/components/brand/beeModel';

/** Few cores or little memory: a lower resolution and smaller shadows. */
function lowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return (nav.hardwareConcurrency || 4) <= 3 || (nav.deviceMemory ?? 8) <= 3 || nav.connection?.saveData === true;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

interface Running {
  start: number;
  ms: number;
  step: (t: number) => void;
  done?: () => void;
}

export interface StageView {
  /** Field of view of the camera, in degrees, at the canvas's own shape. */
  fov: number;
  position: [number, number, number];
  target: [number, number, number];
  /** Width over height of the picture the camera was set up for. */
  aspect: number;
  /** How far the light's shadow has to reach from the middle of the board. */
  reach: number;
  /**
   * The box to keep in the picture: its width, depth and how high things stand on it. The
   * camera keeps its angle and moves along it until that box just fills the frame.
   */
  fit?: [width: number, depth: number, height: number];
}

/** A phone-sized window: boards are then seen from higher up and fill the screen's width. */
export const compact = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;

/**
 * A game board in 3D: one canvas, a studio-lit scene with soft shadows, and the few things every
 * board needs: moving pieces, glowing marks, and finding what was tapped. It draws only when
 * something changes or moves.
 */
export class BoardStage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** Everything of the board: turn this to seat the viewer on another side. */
  readonly root = new THREE.Group();
  /** Called with the `pick` of what was tapped (see `pickable`), or undefined for nothing. */
  onPick?: (pick: string | undefined) => void;
  /** The browser took the GPU back. */
  onLost?: () => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly studio: ReturnType<typeof bakeStudio>;
  private readonly canvas: HTMLCanvasElement;
  private readonly observer: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pickables: THREE.Object3D[] = [];
  private readonly running: Running[] = [];
  private readonly pulses = new Set<THREE.Material>();
  private readonly still = reducedMotion();
  private readonly view: StageView;
  private frame = 0;
  private disposed = false;
  private down?: { x: number; y: number };

  constructor(canvas: HTMLCanvasElement, view: StageView) {
    this.canvas = canvas;
    this.view = view;
    const dpr = window.devicePixelRatio || 1;
    const low = lowEnd();
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, stencil: false, powerPreference: 'default' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(dpr, low ? 1.25 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.studio = bakeStudio(this.renderer);
    this.scene.environment = this.studio.target.texture;
    this.scene.environmentIntensity = 0.45;
    this.scene.add(this.root);

    this.camera = new THREE.PerspectiveCamera(view.fov, view.aspect, 0.1, 100);
    this.camera.position.set(...view.position);
    this.camera.lookAt(...view.target);
    if (view.fit) this.fitBox(view.fit);

    const key = new THREE.DirectionalLight('#fff4e0', 2.1);
    key.position.set(-view.reach * 0.7, view.reach * 1.9, view.reach * 0.9);
    key.castShadow = true;
    key.shadow.mapSize.setScalar(low ? 1024 : 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -view.reach;
    key.shadow.camera.right = key.shadow.camera.top = view.reach;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = view.reach * 5;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 5;
    this.scene.add(key, new THREE.HemisphereLight('#ffffff', '#3b2a1a', 0.55));
    const fill = new THREE.DirectionalLight('#bcd4ff', 0.5);
    fill.position.set(view.reach, view.reach, -view.reach);
    this.scene.add(fill);

    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  /** Marks `object` as something a tap can choose; `pick` comes back through `onPick`. */
  pickable(object: THREE.Object3D, pick: string) {
    object.userData.pick = pick;
    if (!this.pickables.includes(object)) this.pickables.push(object);
  }

  unpickable(object: THREE.Object3D) {
    const index = this.pickables.indexOf(object);
    if (index !== -1) this.pickables.splice(index, 1);
  }

  /** Draws the scene on the next frame. */

  /** Moves the camera along its line of sight, and up or down, until the box just fills the picture. */
  private fitBox([width, depth, height]: [number, number, number]): void {
    const { camera } = this;
    const target = new THREE.Vector3(...this.view.target);
    const line = camera.position.clone().sub(target).normalize();
    const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [-0.5, height].map((y) => new THREE.Vector3(x * width / 2, y, z * depth / 2))));
    const seen = new THREE.Vector3();
    const bounds = (distance: number) => {
      camera.position.copy(target).addScaledVector(line, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      let across = 0, low = Infinity, high = -Infinity;
      for (const corner of corners) {
        seen.copy(corner).project(camera);
        across = Math.max(across, Math.abs(seen.x));
        low = Math.min(low, seen.y);
        high = Math.max(high, seen.y);
      }
      return { across, low, high };
    };
    let distance = camera.position.distanceTo(target);
    for (let round = 0; round < 3; round++) {
      let near = 2, far = 80;
      for (let step = 0; step < 24; step++) {
        const middle = (near + far) / 2;
        const { across, low, high } = bounds(middle);
        if (Math.max(across, (high - low) / 2) > 0.97) near = middle; else far = middle;
      }
      distance = far;
      // Slide the point it looks at so the box sits in the middle, top to bottom.
      const { low, high } = bounds(distance);
      const lift = (low + high) / 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      target.addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion), lift);
    }
    bounds(distance);
  }

  invalidate() {
    if (this.disposed || this.frame) return;
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Runs `step` with 0 to 1 over `ms` (at once when the user asked for less motion). */
  animate(ms: number, step: (t: number) => void, done?: () => void) {
    if (this.still || ms <= 0) {
      step(1);
      done?.();
      this.invalidate();
      return;
    }
    this.running.push({ start: performance.now(), ms, step, done });
    this.invalidate();
  }

  /** Slides `object` to a place, lifting it by `lift` on the way. */
  move(object: THREE.Object3D, to: THREE.Vector3, ms = 420, lift = 0.5, done?: () => void) {
    const from = object.position.clone();
    if (from.distanceToSquared(to) < 1e-6) return done?.();
    this.animate(ms, (t) => {
      const k = ease(t);
      object.position.lerpVectors(from, to, k);
      object.position.y += Math.sin(Math.PI * k) * lift;
    }, done);
  }

  /** Makes a see-through material breathe, to draw the eye. Returns how to stop it. */
  pulse(material: THREE.Material): () => void {
    material.userData.opacity = material.opacity;
    this.pulses.add(material);
    this.invalidate();
    return () => {
      this.pulses.delete(material);
      material.opacity = material.userData.opacity as number;
      this.invalidate();
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    disposeTree(this.scene);
    this.studio.target.dispose();
    this.studio.pmrem.dispose();
    this.renderer.dispose();
  }

  private readonly tick = (now: number) => {
    this.frame = 0;
    if (this.disposed) return;
    for (let i = this.running.length - 1; i >= 0; i--) {
      const run = this.running[i];
      const t = Math.min(1, Math.max(0, (now - run.start) / run.ms));
      run.step(t);
      if (t === 1) {
        this.running.splice(i, 1);
        run.done?.();
      }
    }
    if (this.pulses.size && !this.still) {
      const wave = 0.75 + 0.25 * Math.sin(now / 260);
      for (const material of this.pulses) material.opacity = (material.userData.opacity as number) * wave;
    }
    this.renderer.render(this.scene, this.camera);
    if (this.running.length || (this.pulses.size && !this.still)) this.invalidate();
  };

  private resize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    this.camera.aspect = aspect;
    // A narrower canvas than planned: widen the view so the whole board still fits.
    this.camera.fov = aspect >= this.view.aspect ? this.view.fov
      : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.view.fov) / 2) * this.view.aspect / aspect));
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private hit(event: PointerEvent): string | undefined {
    const box = this.canvas.getBoundingClientRect();
    const point = new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    this.raycaster.setFromCamera(point, this.camera);
    for (const found of this.raycaster.intersectObjects(this.pickables, true)) {
      for (let object: THREE.Object3D | null = found.object; object; object = object.parent) {
        if (typeof object.userData.pick === 'string') return object.userData.pick;
      }
    }
    return undefined;
  }

  private readonly onDown = (event: PointerEvent) => {
    this.down = { x: event.clientX, y: event.clientY };
  };

  private readonly onUp = (event: PointerEvent) => {
    const down = this.down;
    this.down = undefined;
    // A drag (a scroll of the window on a phone) is not a tap.
    if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 12) return;
    this.onPick?.(this.hit(event));
  };

  private readonly onMove = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    this.canvas.style.cursor = this.hit(event) ? 'pointer' : '';
  };

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.onLost?.();
  };
}

/* -------------------------------- materials -------------------------------- */

/** Random numbers that are the same every time, so a board looks the same on every visit. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** A wood grain picture: `base` with darker streaks along one side. */
export function woodTexture(base: string, grain: string, seed = 1): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    const random = seeded(seed);
    context.fillStyle = base;
    context.fillRect(0, 0, 256, 256);
    context.strokeStyle = grain;
    for (let i = 0; i < 70; i++) {
      const y = random() * 256;
      const bend = (random() - 0.5) * 26;
      context.globalAlpha = 0.05 + random() * 0.16;
      context.lineWidth = 0.6 + random() * 2.2;
      context.beginPath();
      context.moveTo(0, y);
      context.bezierCurveTo(85, y + bend, 170, y - bend, 256, y + (random() - 0.5) * 8);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

export function wood(base: string, grain: string, seed = 1, options: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ map: woodTexture(base, grain, seed), roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.3, ...options });
}

/** A flat, see-through mark lying on the board (a chosen square, a place to go). */
export function glow(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
}

/** Text on a see-through flat piece, lying on the board and readable from the camera's side. */
export function label(text: string, size: number, color: string, weight = 700): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    context.font = `${weight} ${text.length > 2 ? 58 : text.length > 1 ? 76 : 92}px Inter, system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = color;
    context.fillText(text, 64, 70);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** A box with rounded edges, lying flat: `width` by `depth`, `height` tall, its top at y = 0. */
export function slab(width: number, depth: number, height: number, radius: number, material: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape();
  const [w, d] = [width / 2, depth / 2];
  shape.moveTo(-w + radius, -d);
  shape.lineTo(w - radius, -d);
  shape.quadraticCurveTo(w, -d, w, -d + radius);
  shape.lineTo(w, d - radius);
  shape.quadraticCurveTo(w, d, w - radius, d);
  shape.lineTo(-w + radius, d);
  shape.quadraticCurveTo(-w, d, -w, d - radius);
  shape.lineTo(-w, -d + radius);
  shape.quadraticCurveTo(-w, -d, -w + radius, -d);
  const bevel = Math.min(0.06, height / 3);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8 });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, -bevel, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

/* ----------------------------------- dice ---------------------------------- */

const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

function dieFace(value: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#fbf7ef';
    context.fillRect(0, 0, 128, 128);
    context.fillStyle = value === 1 ? '#c81e1e' : '#1c1917';
    for (const [x, y] of PIPS[value]) {
      context.beginPath();
      context.arc(64 + x * 32, 64 + y * 32, value === 1 ? 17 : 12, 0, Math.PI * 2);
      context.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The value on each side of the cube, in the order three.js numbers a box's sides: +x -x +y -y +z -z. */
const SIDES = [3, 4, 1, 6, 2, 5];
/** How to turn the cube (about x, then z) so that a value looks up. */
const UP: Record<number, [number, number]> = { 1: [0, 0], 6: [Math.PI, 0], 2: [-Math.PI / 2, 0], 5: [Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2] };

/** Dice that tumble onto the board and come to rest showing what was rolled. */
export class Dice {
  readonly group = new THREE.Group();
  private readonly dice: THREE.Mesh[] = [];
  private shown = '';
  private first = true;

  constructor(private readonly stage: BoardStage, private readonly size: number, count: number) {
    const geometry = new THREE.BoxGeometry(size, size, size);
    const faces = SIDES.map((value) => new THREE.MeshPhysicalMaterial({ map: dieFace(value), roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.2 }));
    for (let i = 0; i < count; i++) {
      const die = new THREE.Mesh(geometry, faces);
      // The turn about the upright axis comes last, so it never changes which side looks up.
      die.rotation.order = 'YXZ';
      die.castShadow = true;
      die.visible = false;
      this.dice.push(die);
      this.group.add(die);
    }
  }

  /** Shows `values` at `places` (x, z). A new `key` rolls them in; the same key leaves them be. */
  show(values: number[] | undefined, places: [number, number][], key: string) {
    const id = values ? `${key}:${values.join('')}` : '';
    if (id === this.shown) return;
    // The first picture of a game shows the dice at rest: nothing was just rolled.
    const ms = this.first ? 0 : 650;
    this.first = false;
    this.shown = id;
    this.dice.forEach((die, index) => {
      const value = values?.[index];
      die.visible = value !== undefined;
      if (value === undefined) return;
      const [x, z] = places[index] ?? places[0];
      const [rx, rz] = UP[value];
      const spin = index % 2 === 0 ? 1 : -1;
      const yaw = ((index * 1.3 + value * 0.37) % 1) - 0.5;
      this.stage.animate(ms, (t) => {
        const k = 1 - (1 - t) ** 3;
        die.position.set(x - (1 - k) * this.size * 3 * spin, this.size / 2 + Math.abs(Math.sin(k * Math.PI * 2)) * (1 - k) * this.size * 2.2, z + (1 - k) * this.size * 2);
        die.rotation.set(rx + (1 - k) * Math.PI * 3, yaw + (1 - k) * 4 * spin, rz + (1 - k) * Math.PI * 2 * spin);
      });
    });
    this.stage.invalidate();
  }
}

/** A game pawn turned on a lathe: a skirt, a waist and a round head. Stands on y = 0. */
export function pawn(radius: number, height: number): THREE.LatheGeometry {
  const head = height * 0.21;
  const points: [number, number][] = [
    [0, 0], [radius, 0], [radius * 1.06, height * 0.05], [radius * 0.95, height * 0.11],
    [radius * 0.62, height * 0.2], [radius * 0.4, height * 0.5], [radius * 0.36, height * 0.6],
  ];
  for (let i = 0; i <= 10; i++) {
    const angle = -Math.PI / 3 + (i / 10) * (Math.PI / 2 + Math.PI / 3);
    points.push([Math.cos(angle) * head, height - head + Math.sin(angle) * head]);
  }
  return new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(Math.max(x, 0), y)), 32);
}
