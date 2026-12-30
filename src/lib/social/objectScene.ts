import * as THREE from 'three';

import { type Motion, type Object3D, type ObjectPart, type ObjectRef, readPayload, TICKS, type Triple } from '@/lib/social/object3d';
import { BUILT_IN_PALETTE } from '@/lib/social/objectPalette';

/** Placements multiply from level to level, so both how deep and how many are bounded. */
export const MAX_DEPTH = 4;
const MAX_PLACED = 3000;
const AXES = { x: 0, y: 1, z: 2 } as const;
const UP = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const MISSING = 0xf5a524;

/** What an object names: other objects and palettes, by `refKey` and pointer. */
export interface ObjectLibrary { objects: ReadonlyMap<string, Object3D>; palettes: ReadonlyMap<string, Triple[]> }
export const refKey = (ref: ObjectRef): string => `${ref.by}:${ref.value}`;

/** The objects one brings along. Only those under its author's own name count: anyone could write another's. */
export function carriedObject(root: Object3D, author: string, ref: ObjectRef): Object3D | null | undefined {
  if (ref.by !== 'address' || !ref.value.startsWith(`33331:${author}:`) || !Object.hasOwn(root.carried, ref.value)) return undefined;
  return readPayload(root.carried[ref.value]) ?? null;
}

export interface BuiltObject {
  group: THREE.Group;
  /** Whether anything in it moves by itself. */
  moves: boolean;
  /** Puts every part where it is at a moment, in Unix seconds. */
  pose: (seconds: number) => void;
  /** Whether it is mostly dark, and so needs a light ground. */
  dark: boolean;
  dispose: () => void;
}

const ease = (x: number) => 3 * x * x - 2 * x * x * x;
const part = (x: number) => x - Math.floor(x);

function offsetOnPath(stops: [number, number, number, number][], share: number, out: THREE.Vector3) {
  const total = stops.reduce((sum, stop) => sum + stop[3], 0);
  let left = share * total;
  for (let index = 0; index < stops.length; index++) {
    const to = stops[index];
    const from = stops[(index + stops.length - 1) % stops.length];
    if (left <= to[3] || index === stops.length - 1) {
      const along = Math.min(1, left / to[3]);
      return out.set(from[0] + (to[0] - from[0]) * along, from[1] + (to[1] - from[1]) * along, from[2] + (to[2] - from[2]) * along).divideScalar(TICKS);
    }
    left -= to[3];
  }
  return out;
}

const step = new THREE.Matrix4();
const vector = new THREE.Vector3();
function applyMotion(motion: Motion, seconds: number, into: THREE.Matrix4) {
  const share = part(motion.cycles * (seconds % motion.seconds) / motion.seconds + motion.phase / 360);
  const angle = share * Math.PI * 2;
  if (motion.move === 'path') {
    offsetOnPath(motion.stops, share, vector);
    step.makeTranslation(vector);
  } else {
    const axis = AXES[motion.axis];
    if (motion.move === 'turn') step.makeRotationAxis(UP[axis], angle);
    else if (motion.move === 'swing') step.makeRotationAxis(UP[axis], THREE.MathUtils.degToRad(motion.reach * Math.sin(angle)));
    else if (motion.move === 'orbit') step.makeTranslation(vector.copy(UP[(axis + 1) % 3]).multiplyScalar(motion.reach / TICKS).applyAxisAngle(UP[axis], angle));
    else {
      let along = Math.sin(angle);
      if (motion.move === 'lift') {
        const rest = motion.dwell / 100;
        const half = share < 0.5 ? share : share - 0.5;
        const gone = half < rest ? 0 : ease((half - rest) / (0.5 - rest));
        along = share < 0.5 ? gone : 1 - gone;
      }
      step.makeTranslation(vector.copy(UP[axis]).multiplyScalar(motion.reach / TICKS * along));
    }
  }
  // The first motion written is the innermost.
  into.premultiply(step);
}

function place({ at, turn, step: scale }: ObjectPart, parentUnit: number, unit: number): THREE.Matrix4 {
  const [x, y, z] = turn.map(THREE.MathUtils.degToRad);
  // About X, then Y, then Z, all of the parent.
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'ZYX'));
  const size = 2 ** (unit + scale - parentUnit);
  return new THREE.Matrix4().compose(new THREE.Vector3(...at).divideScalar(TICKS), rotation, new THREE.Vector3(size, size, size));
}

let softDot: THREE.DataTexture | undefined;
let roundDot: THREE.DataTexture | undefined;
/** A white dot, sharp for a point and fading for its glow. */
function dot(soft: boolean): THREE.DataTexture {
  const kept = soft ? softDot : roundDot;
  if (kept) return kept;
  const size = 64;
  const pixels = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const far = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
    pixels[(y * size + x) * 4 + 3] = Math.round(255 * (soft ? Math.max(0, 1 - far) ** 2 : Math.min(1, Math.max(0, (1 - far) * 16))));
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  if (soft) softDot = texture; else roundDot = texture;
  return texture;
}

interface Shape { parts: { geometry: THREE.BufferGeometry; material: THREE.Material; kind: 'mesh' | 'lines' | 'line' | 'points'; order: number; glow?: boolean }[]; light: number; weight: number }

/** The drawing of one object by itself, shared by every place it stands in. */
function shapeOf(object: Object3D, library: ObjectLibrary): Shape {
  const count = object.points.length / 3;
  const palette = Array.isArray(object.palette) ? object.palette : object.palette && library.palettes.get(object.palette.pointer) || BUILT_IN_PALETTE;
  const color = new THREE.Color();
  let light = 0;
  let weight = 0;
  // Counted from the colours as written; drawn in the light's own measure.
  const put = (target: Float32Array, at: number, rgb: readonly number[], scale: number) => {
    light += (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) / scale;
    weight += 1;
    color.setRGB(rgb[0] / scale, rgb[1] / scale, rgb[2] / scale, THREE.SRGBColorSpace).toArray(target, at * 3);
  };
  const dress = (target: Float32Array, at: number, point: number) => {
    if ('rgb' in object.colors) put(target, at, object.colors.rgb.slice(point * 3, point * 3 + 3), 1);
    // A palette from elsewhere may be shorter than the places named in it.
    else put(target, at, palette[object.colors.indexes[point]] ?? BUILT_IN_PALETTE[object.colors.indexes[point]], 255);
  };
  /** Points by number, each with its place and colour. */
  const geometry = (order: ArrayLike<number>, flat?: number[]) => {
    const places = new Float32Array(order.length * 3);
    const colors = new Float32Array(order.length * 3);
    for (let index = 0; index < order.length; index++) {
      const point = order[index];
      for (let axis = 0; axis < 3; axis++) places[index * 3 + axis] = object.points[point * 3 + axis];
      if (flat) put(colors, index, palette[flat[Math.floor(index / 3)]] ?? BUILT_IN_PALETTE[flat[Math.floor(index / 3)]], 255);
      else dress(colors, index, point);
    }
    const built = new THREE.BufferGeometry();
    built.setAttribute('position', new THREE.BufferAttribute(places, 3));
    built.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return built;
  };
  const all = Uint32Array.from({ length: count }, (_, index) => index);
  const clear = object.opacity < 1;
  const look = { vertexColors: true, transparent: clear, opacity: object.opacity, depthWrite: !clear };
  const parts: Shape['parts'] = [];
  const dots = (size: number | undefined) => parts.push({
    kind: 'points', order: 1, geometry: geometry(all),
    // Without a size of its own a point keeps one size on the screen.
    material: size === undefined
      ? new THREE.PointsMaterial({ ...look, size: 4, sizeAttenuation: false, map: dot(false), transparent: true, alphaTest: 0.05 })
      : new THREE.PointsMaterial({ ...look, size, map: dot(false), transparent: true, alphaTest: 0.05 }),
  });

  if (object.opacity > 0 && count) {
    if (object.mode === 'lines') {
      if (object.faces.length) {
        const seen = new Set<number>();
        const ends: number[] = [];
        for (let index = 0; index < object.faces.length; index++) {
          const from = object.faces[index];
          const to = object.faces[index % 3 === 2 ? index - 2 : index + 1];
          const key = Math.min(from, to) * count + Math.max(from, to);
          if (!seen.has(key)) { seen.add(key); ends.push(from, to); }
        }
        parts.push({ kind: 'lines', order: 0, geometry: geometry(ends), material: new THREE.LineBasicMaterial(look) });
      } else parts.push({ kind: 'line', order: 0, geometry: geometry(all), material: new THREE.LineBasicMaterial(look) });
    } else if (object.mode === 'solid' && object.faces.length) {
      const built = geometry(object.faces, object.faceColors);
      built.computeVertexNormals();
      // Faceted, and seen from both sides: many of these are open shells.
      parts.push({ kind: 'mesh', order: 0, geometry: built, material: new THREE.MeshLambertMaterial({ ...look, side: THREE.DoubleSide, forceSinglePass: true }) });
    } else if (object.mode === 'solid') dots(undefined);
    else if (object.pointSize !== 0) dots(object.pointSize === undefined ? undefined : object.pointSize / TICKS);
  }
  if (object.mode === 'points' && object.glow && count) {
    parts.push({ kind: 'points', order: 0, glow: true, geometry: geometry(all), material: new THREE.PointsMaterial({
      vertexColors: true, size: object.glow.radius * 2 / TICKS, map: dot(true), transparent: true, opacity: object.glow.strength, depthWrite: false,
      blending: object.glow.kind === 'light' ? THREE.AdditiveBlending : THREE.NormalBlending,
    }) });
  }
  return { parts, light, weight };
}

/** Builds an object with everything placed in it. `library` holds what was fetched for it. */
export function buildObject(root: Object3D, author: string, library: ObjectLibrary): BuiltObject {
  const shapes = new Map<Object3D, Shape>();
  const carried = new Map<string, Object3D | null | undefined>();
  const moving: { group: THREE.Group; motions: Motion[] }[] = [];
  const sizes: { material: THREE.PointsMaterial; size: number }[] = [];
  let missing: { geometry: THREE.BufferGeometry; material: THREE.Material } | undefined;
  let placed = 0;

  const find = (ref: ObjectRef) => {
    const key = refKey(ref);
    if (!carried.has(key)) carried.set(key, carriedObject(root, author, ref));
    const own = carried.get(key);
    return own === undefined ? library.objects.get(key) : own ?? undefined;
  };
  const build = (object: Object3D, depth: number, above: readonly string[]): THREE.Group => {
    const group = new THREE.Group();
    let shape = shapes.get(object);
    if (!shape) shapes.set(object, shape = shapeOf(object, library));
    for (const { geometry, material, kind, order, glow } of shape.parts) {
      const drawn = kind === 'mesh' ? new THREE.Mesh(geometry, material) : kind === 'lines' ? new THREE.LineSegments(geometry, material)
        : kind === 'line' ? new THREE.Line(geometry, material) : new THREE.Points(geometry, material);
      drawn.renderOrder = order;
      drawn.userData.glow = glow;
      group.add(drawn);
    }
    if (object.motions.length) {
      group.matrixAutoUpdate = false;
      group.userData.moves = true;
      moving.push({ group, motions: object.motions });
    }
    for (const item of object.parts) {
      if (++placed > MAX_PLACED) break;
      const ref = object.refs[item.ref];
      const key = refKey(ref);
      const found = depth < MAX_DEPTH && !above.includes(key) ? find(ref) : undefined;
      const stand = new THREE.Group();
      stand.matrixAutoUpdate = false;
      stand.matrix.copy(place(item, object.unit, found?.unit ?? object.unit));
      if (found) stand.add(build(found, depth + 1, [...above, key]));
      else {
        missing ??= { geometry: new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), material: new THREE.LineBasicMaterial({ color: MISSING }) };
        stand.add(new THREE.LineSegments(missing.geometry, missing.material));
      }
      group.add(stand);
    }
    return group;
  };

  const group = build(root, 0, []);
  const pose = (seconds: number) => {
    for (const item of moving) {
      item.group.matrix.identity();
      for (const motion of item.motions) applyMotion(motion, seconds, item.group.matrix);
      item.group.matrixWorldNeedsUpdate = true;
    }
  };
  for (const { parts } of shapes.values()) for (const { material } of parts) if (material instanceof THREE.PointsMaterial && material.sizeAttenuation) sizes.push({ material, size: material.size });
  group.userData.sizes = sizes;
  let light = 0;
  let weight = 0;
  for (const shape of shapes.values()) { light += shape.light; weight += shape.weight; }
  return {
    group, moves: moving.length > 0, pose, dark: weight > 0 && light / weight < 0.3,
    dispose: () => {
      for (const { parts } of shapes.values()) for (const { geometry, material } of parts) { geometry.dispose(); material.dispose(); }
      missing?.geometry.dispose();
      missing?.material.dispose();
    },
  };
}

/** The room an object takes, wherever its motions carry it. */
export function boundsOf(built: BuiltObject): THREE.Sphere {
  const box = new THREE.Box3();
  if (!built.moves) box.setFromObject(built.group);
  // Uneven steps, so that no loop is caught at the same place each time.
  else for (let index = 0; index < 24; index++) { built.pose(index * 1.37 + index * index * 0.11); box.expandByObject(built.group); }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  return box.isEmpty() || !Number.isFinite(sphere.radius) || sphere.radius <= 0 ? new THREE.Sphere(new THREE.Vector3(), 1) : sphere;
}

/** The object as a file other 3D programs open. */
export async function objectFile(built: BuiltObject): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const copy = built.group.clone(true);
  const lights: THREE.Object3D[] = [];
  copy.traverse((item) => { if (item.userData.glow) lights.push(item); item.userData = {}; });
  for (const item of lights) item.removeFromParent();
  const data = await new GLTFExporter().parseAsync(copy, { binary: true });
  return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
}
