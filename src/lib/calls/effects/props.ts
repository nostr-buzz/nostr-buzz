import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BEE_COLORS, bakeStudio, createBeeModel, disposeTree, flapWings } from '@/components/brand/beeModel';
import type { FaceFilter } from '../videoEffects';
import type { HeadPose } from './faceTracker';

/**
 * Things to wear on a call, as 3D models on the head MediaPipe finds. Everything is in centimeters in its
 * face space: x to the picture's right, y up, z out of the face; the eyes are near (±3.1, 2.6, 4),
 * the nose tip near (0, -1.1, 7.5) and the top of the head near y = 13.
 * An invisible head hides what is behind it, so glasses reach back to the ears and hats sit around the head.
 */

interface Prop {
  root: THREE.Object3D;
  /** Moves the parts that live on their own. */
  move?: (seconds: number, sway: THREE.Vector2) => void;
}

/** MediaPipe's own camera: it places the head as seen through this field of view. */
const FIELD_OF_VIEW = 63;
const SKULL = { center: new THREE.Vector3(0, 3.7, -3.5), radius: new THREE.Vector3(7.8, 10.5, 9.3) };
const JAW = { center: new THREE.Vector3(0, -3.2, -0.6), radius: new THREE.Vector3(6.2, 6.6, 5.4) };
const TAU = Math.PI * 2;

/** The same "random" numbers every time, so a model looks the same in every call. */
function dice(seed: number) {
  let state = seed;
  return (from = 0, to = 1) => {
    state = (state * 16807) % 2147483647;
    return from + (state / 2147483647) * (to - from);
  };
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const place = (position: THREE.Vector3, rotation = new THREE.Euler(), scale = v(1, 1, 1)) =>
  new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromEuler(rotation), scale);
const physical = (parameters: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(parameters);

/** Collects colored shapes into one mesh, so a whole wreath is a single draw. */
class Pile {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, at: THREE.Matrix4) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    part.deleteAttribute('uv');
    part.applyMatrix4(at);
    const { r, g, b } = new THREE.Color(color);
    const count = part.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([r, g, b], i * 3);
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(part);
  }

  mesh(material: THREE.MeshPhysicalMaterialParameters) {
    const merged = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    return new THREE.Mesh(merged, physical({ ...material, vertexColors: true }));
  }
}

function surface(positions: number[], index: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A band over the head from ear to ear. */
function headband(thickness: number, z: number, color: string, roughness = 0.45) {
  const curve = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => {
    const angle = 0.1 + (i / 24) * (Math.PI - 0.2);
    return v(Math.cos(angle) * 8.2, 3.7 + Math.sin(angle) * 11, z);
  }));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, 64, thickness, 12), physical({ color, roughness, clearcoat: 0.3 }));
}

// ---- Glasses ----

type Outline = THREE.Vector2[];

/** One lens opening around (0, 0), counterclockwise. */
function wayfarer(width: number, height: number): Outline {
  const soft = (n: number) => Math.sign(n) * Math.abs(n) ** 0.62;
  return Array.from({ length: 72 }, (_, i) => {
    const angle = (i / 72) * TAU;
    const y = soft(Math.sin(angle));
    // Wider at the brow than at the cheek.
    return new THREE.Vector2(soft(Math.cos(angle)) * width * (1 + 0.09 * y), y * height);
  });
}

function heart(size: number): Outline {
  return Array.from({ length: 96 }, (_, i) => {
    const angle = TAU - (i / 96) * TAU;
    return new THREE.Vector2(
      Math.sin(angle) ** 3 * size,
      (13 * Math.cos(angle) - 5 * Math.cos(2 * angle) - 2 * Math.cos(3 * angle) - Math.cos(4 * angle) + 2) * size / 16,
    );
  });
}

/** Pushes an outline outwards by an even distance. */
function grow(outline: Outline, by: number): Outline {
  const count = outline.length;
  return outline.map((point, i) => {
    const along = outline[(i + 2) % count].clone().sub(outline[(i - 2 + count) % count]).normalize();
    return new THREE.Vector2(point.x + along.y * by, point.y - along.x * by);
  });
}

/** Glasses curve around the face. */
const wrap = (x: number) => -0.03 * x * x;

function bend(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setZ(i, position.getZ(i) + wrap(position.getX(i)));
  geometry.computeVertexNormals();
  return geometry;
}

/** A lens with a slight bulge, so light runs over it as the head turns. */
function lens(outline: Outline, centerX: number, centerY: number) {
  const rings = 8;
  const count = outline.length;
  const positions = [centerX, centerY, 0.5];
  const index: number[] = [];
  for (let ring = 1; ring <= rings; ring++) {
    const r = ring / rings;
    for (const point of outline) positions.push(centerX + point.x * r, centerY + point.y * r, 0.5 * (1 - r * r));
  }
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    index.push(0, 1 + i, 1 + next);
    for (let ring = 0; ring < rings - 1; ring++) {
      const a = 1 + ring * count;
      index.push(a + i, a + count + i, a + next, a + next, a + count + i, a + count + next);
    }
  }
  return bend(surface(positions, index));
}

function glasses({ outline, x, y, frame, glass, hinge }: {
  outline: Outline;
  /** Half the distance between the lenses' middles, and their height. */
  x: number;
  y: number;
  frame: THREE.Material;
  glass: THREE.Material;
  /** Where the temples leave the frame. */
  hinge: THREE.Vector2;
}): Prop {
  const root = new THREE.Group();
  const front = new THREE.Group();
  front.position.z = 6.7;
  root.add(front);
  for (const side of [-1, 1]) {
    const own = side < 0 ? outline : outline.map(point => new THREE.Vector2(-point.x, point.y)).reverse();
    const moved = (points: Outline) => points.map(point => new THREE.Vector2(point.x + side * x, point.y + y));
    const shape = new THREE.Shape(moved(grow(own, 0.42)));
    shape.holes.push(new THREE.Path(moved(own).reverse()));
    const rim = new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 4 });
    const pane = new THREE.Mesh(lens(own, side * x, y), glass);
    pane.position.z = 0.1;
    front.add(new THREE.Mesh(bend(rim), frame), pane);
    const temple = new THREE.CatmullRomCurve3([
      v(side * hinge.x, hinge.y, 6.75 + wrap(hinge.x)), v(side * (hinge.x + 0.55), hinge.y, 4), v(side * 8, hinge.y - 0.3, -1), v(side * 7.9, hinge.y - 1.6, -5),
    ]);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(temple, 32, 0.34, 10), frame));
  }
  const bridge = new THREE.CatmullRomCurve3([v(-1.2, y + 0.6, 0.15), v(0, y + 1.05, 0.3), v(1.2, y + 0.6, 0.15)]);
  front.add(new THREE.Mesh(new THREE.TubeGeometry(bridge, 16, 0.38, 10), frame));
  return { root };
}

function shades(): Prop {
  return glasses({
    outline: wayfarer(2.6, 2), x: 3.4, y: 2.25, hinge: new THREE.Vector2(6.4, 3.6),
    frame: physical({ color: '#141416', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }),
    glass: physical({ color: '#0b0d12', roughness: 0.04, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.9, envMapIntensity: 1.5, side: THREE.DoubleSide }),
  });
}

function heartGlasses(): Prop {
  return glasses({
    outline: heart(3.05), x: 3.65, y: 1.9, hinge: new THREE.Vector2(6.7, 3.5),
    frame: physical({ color: '#e4123f', roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 }),
    glass: physical({ color: '#ff3d6e', roughness: 0.05, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.62, envMapIntensity: 1.4, side: THREE.DoubleSide }),
  });
}

// ---- Hats and wreaths ----

function flowers(): Prop {
  const random = dice(7);
  const petals = new Pile();
  const petal = new THREE.SphereGeometry(1, 10, 8);
  const colors = ['#ff8fb1', '#fff6ee', '#ffb35c', '#f45d7e', '#ffd9e4', '#c9a2f2'];
  const count = 19;
  // Low on the brow, higher at the back, like a real wreath.
  const ring = (angle: number, reach: number, lift: number) =>
    v(Math.cos(angle) * (7.7 + reach), 9.4 - Math.sin(angle) * 0.9 + lift, -2.9 + Math.sin(angle) * (8.1 + reach));
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU + Math.PI / 2;
    const turn = new THREE.Quaternion().setFromUnitVectors(v(0, 0, 1), v(Math.cos(angle), 0.42, Math.sin(angle)).normalize());
    const big = i % 2 === 0;
    const size = big ? random(1.95, 2.25) : random(1.35, 1.55);
    const base = new THREE.Matrix4().compose(ring(angle, 0, random(-0.25, 0.25)), turn, v(size, size, size));
    const layers = big ? 2 : 1;
    for (let layer = 0; layer < layers; layer++) {
      const around = big ? 6 : 5;
      const reach = layer ? 0.42 : 0.68;
      const tint = new THREE.Color(colors[i % colors.length]).lerp(new THREE.Color('#ffffff'), layer ? 0.3 : 0);
      for (let k = 0; k < around; k++) {
        const spin = (k / around) * TAU + layer * 0.5 + i;
        petals.add(petal, tint, base.clone().multiply(place(v(Math.cos(spin) * reach, Math.sin(spin) * reach, layer * 0.28),
          new THREE.Euler(-Math.sin(spin) * 0.45, Math.cos(spin) * 0.45, spin), v(layer ? 0.4 : 0.56, layer ? 0.32 : 0.42, 0.14))));
      }
    }
    petals.add(petal, '#f7b924', base.clone().multiply(place(v(0, 0, layers * 0.24), undefined, v(0.3, 0.3, 0.22))));
    for (const side of [-1, 1]) {
      const leaf = turn.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, side * random(0.5, 1.1))));
      petals.add(petal, random() > 0.5 ? '#4f9a4a' : '#76b85a',
        new THREE.Matrix4().compose(ring(angle + side * 0.17, -0.2, side * random(1, 1.7) - 0.1), leaf, v(1.6, 0.6, 0.14)));
    }
  }
  return { root: petals.mesh({ roughness: 0.62, sheen: 0.4, sheenRoughness: 0.6 }) };
}

function crown(): Prop {
  const root = new THREE.Group();
  const points = 9;
  const segments = points * 16;
  const gold = physical({ color: '#ffc23d', metalness: 1, roughness: 0.2, envMapIntensity: 1.35, side: THREE.DoubleSide });
  const wall = (radius: number) => {
    const positions: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= segments; i++) {
      // Tall at each point, the first over the nose, and low between two.
      const angle = (i / segments) * TAU;
      const toPoint = Math.abs(((i / 16) % 1) - 0.5) * 2;
      const height = 2.1 + 3.1 * toPoint ** 1.5;
      for (let k = 0; k <= 4; k++) {
        const flare = 1 + (k / 4) * (height / 5.2) * 0.13;
        positions.push(Math.sin(angle) * radius * flare, (k / 4) * height, Math.cos(angle) * radius * flare);
        if (i < segments && k < 4) {
          const a = i * 5 + k;
          index.push(a, a + 5, a + 1, a + 1, a + 5, a + 6);
        }
      }
    }
    return new THREE.Mesh(surface(positions, index), gold);
  };
  root.add(wall(7), wall(6.75));
  for (const [y, thickness] of [[0.1, 0.3], [1.75, 0.2]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(7.05 + y * 0.03, thickness, 12, 96), gold);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    root.add(ring);
  }
  const gems = new Pile();
  const pearls = new Pile();
  const jewel = new THREE.IcosahedronGeometry(1, 1);
  const pearl = new THREE.SphereGeometry(1, 20, 14);
  const colors = ['#e01438', '#1c5fe0', '#0fa968'];
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * TAU;
    const between = angle + Math.PI / points;
    const tip = 7 * 1.13;
    pearls.add(pearl, '#ffffff', place(v(Math.sin(angle) * tip, 5.45, Math.cos(angle) * tip), undefined, v(0.55, 0.55, 0.55)));
    pearls.add(pearl, '#ffffff', place(v(Math.sin(between) * 7.1, 0.95, Math.cos(between) * 7.1), undefined, v(0.3, 0.3, 0.3)));
    gems.add(jewel, colors[i % 3], place(v(Math.sin(angle) * 7.15, 0.95, Math.cos(angle) * 7.15), new THREE.Euler(0, angle, 0), v(0.62, 0.55, 0.32)));
  }
  root.add(gems.mesh({ roughness: 0.05, clearcoat: 1, envMapIntensity: 1.8, flatShading: true }), pearls.mesh({ roughness: 0.18, clearcoat: 1, sheen: 0.5 }));
  root.position.set(0, 9.9, -2.9);
  root.rotation.x = -0.1;
  root.scale.set(1, 1, 1.12);
  return { root };
}

function topHat(): Prop {
  const root = new THREE.Group();
  const felt = physical({ color: '#17171a', roughness: 0.55, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color('#5b5b66'), side: THREE.DoubleSide });
  const points = (list: number[][]) => list.map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.SplineCurve(points([[7.4, 10.6], [6.95, 6], [6.9, 0.7], [7.3, 0.2], [9, 0.05], [10.3, 0.5], [10.7, 1.05], [10.6, 1.15], [10.1, 0.75], [9, 0.3]]));
  root.add(new THREE.Mesh(new THREE.LatheGeometry(body.getPoints(90), 72), felt));
  root.add(new THREE.Mesh(new THREE.LatheGeometry(points([[0, 11.2], [6.6, 11.2], [7.25, 11], [7.4, 10.6]]), 72), felt));
  const ribbon = physical({ color: '#f6b10a', roughness: 0.32, sheen: 1, sheenColor: new THREE.Color('#fff0c0'), side: THREE.DoubleSide });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(7.08, 7.02, 2, 72, 1, true), ribbon);
  band.position.y = 2;
  // The ribbon's bow, at the side.
  const bow = new THREE.Group();
  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), ribbon);
    loop.scale.set(1.25, 0.8, 0.35);
    loop.position.x = side * 1.15;
    loop.rotation.z = side * 0.25;
    bow.add(loop);
  }
  bow.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), ribbon));
  bow.position.set(4.6, 2, 5.6);
  bow.rotation.y = 0.69;
  root.add(band, bow);
  root.position.set(0.3, 9.1, -3.1);
  root.rotation.set(0.07, 0, -0.07);
  root.scale.set(1.06, 1, 1.2);
  return { root };
}

/** A picture drawn with canvas, as a texture. */
function drawn(width: number, height: number, draw: (context: OffscreenCanvasRenderingContext2D) => void) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (context) draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const partyPaper = () => drawn(512, 256, context => {
  context.fillStyle = '#7c4dff';
  context.fillRect(0, 0, 512, 256);
  const colors = ['#ffd23f', '#ff5c8a', '#3ddc97', '#ffffff'];
  for (let row = 0; row < 6; row++) {
    for (let i = 0; i < 12; i++) {
      context.fillStyle = colors[(i + row) % colors.length];
      context.beginPath();
      // Dots get wider towards the tip of the cone, where the paper is narrow.
      context.ellipse((i + (row % 2) / 2) * (512 / 12) + 12, 236 - row * 42, 8 + row * 2, 10, 0, 0, TAU);
      context.fill();
    }
  }
});

function partyHat(): Prop {
  const root = new THREE.Group();
  const hat = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 4.9, 12, 56, 1, true), physical({ map: partyPaper(), roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide }));
  cone.position.y = 6;
  const random = dice(21);
  const fluff = new Pile();
  const strand = new THREE.ConeGeometry(0.16, 1.7, 5);
  const tuft = (center: THREE.Vector3, amount: number, size: number, colors: string[]) => {
    for (let i = 0; i < amount; i++) {
      const direction = v(random(-1, 1), random(-1, 1), random(-1, 1)).normalize();
      fluff.add(strand, colors[i % colors.length], new THREE.Matrix4().compose(
        center.clone().addScaledVector(direction, size * 0.6), new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), direction), v(size, size, size)));
    }
  };
  tuft(v(0, 12.2, 0), 130, 1.15, ['#ffd23f', '#ffe58a', '#ffb300']);
  for (let i = 0; i < 26; i++) {
    const angle = (i / 26) * TAU;
    tuft(v(Math.cos(angle) * 4.9, 0.1, Math.sin(angle) * 4.9), 14, 0.6, ['#ffd23f', '#ff5c8a', '#ffffff']);
  }
  hat.add(cone, fluff.mesh({ roughness: 0.8 }));
  hat.position.set(1.4, 12.2, -1.6);
  hat.rotation.set(-0.1, 0, -0.16);

  // Confetti that keeps falling around the head.
  const count = 46;
  const paper = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.85, 0.5), new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide }), count);
  paper.frustumCulled = false;
  const colors = ['#ffd23f', '#ff5c8a', '#3ddc97', '#4da3ff', '#b388ff'];
  const pieces = Array.from({ length: count }, (_, i) => {
    paper.setColorAt(i, new THREE.Color(colors[i % colors.length]));
    return { x: random(-17, 17), z: random(-9, 9), from: random(), speed: random(0.13, 0.22), spin: random(2, 5), sway: random(0, TAU) };
  });
  root.add(hat, paper);
  return {
    root,
    move: seconds => {
      pieces.forEach((piece, i) => {
        const fallen = (piece.from + seconds * piece.speed) % 1;
        const size = Math.min(1, fallen * 8, (1 - fallen) * 6);
        paper.setMatrixAt(i, place(v(piece.x + Math.sin(seconds * 1.6 + piece.sway) * 1.4, 24 - fallen * 42, piece.z),
          new THREE.Euler(seconds * piece.spin, seconds * piece.spin * 0.7 + i, i), v(size, size, size)));
      });
      paper.instanceMatrix.needsUpdate = true;
    },
  };
}

// ---- Animals ----

/** A soft triangular ear with a hollow front, its tip bent a little back. */
function catEar(color: string, inside: string) {
  const shell = (width: number, height: number, hollow: number) => {
    const across = 24;
    const high = 20;
    const positions: number[] = [];
    const index: number[] = [];
    for (let j = 0; j <= high; j++) {
      const t = j / high;
      const half = width * (1 - t) ** 0.8 * (1 - 0.12 * Math.sin(t * Math.PI));
      for (let i = 0; i <= across; i++) {
        const s = (i / across) * 2 - 1;
        positions.push(half * s, height * t, -hollow * (1 - t * 0.6) * (1 - s * s) - 0.9 * t * t);
        if (j < high && i < across) {
          const a = j * (across + 1) + i;
          index.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1);
        }
      }
    }
    return surface(positions, index);
  };
  const ear = new THREE.Group();
  const fur = physical({ color, roughness: 0.75, sheen: 1, sheenRoughness: 0.45, sheenColor: new THREE.Color('#8a8594'), side: THREE.DoubleSide });
  const inner = new THREE.Mesh(shell(2.05, 4.7, 0.5), physical({ color: inside, roughness: 0.7, side: THREE.DoubleSide }));
  inner.position.set(0, 0.35, 0.14);
  ear.add(new THREE.Mesh(shell(2.9, 6, 1.5), fur), new THREE.Mesh(shell(2.9, 6, 0.7), fur), inner);
  return ear;
}

/** A small animal nose on the tip of the person's own. */
function nose(color: string, size: number) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), physical({ color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15 }));
  const position = mesh.geometry.getAttribute('position');
  // Narrower towards the lip.
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) * (1 + 0.35 * position.getY(i)));
  mesh.geometry.computeVertexNormals();
  mesh.scale.set(size * 1.15, size * 0.8, size * 0.65);
  mesh.position.set(0, -0.7, 7.5);
  return mesh;
}

function whiskers(color: string) {
  const group = new THREE.Group();
  const material = physical({ color, roughness: 0.4 });
  for (const side of [-1, 1]) {
    for (const [lift, from] of [[1.3, -1.6], [0, -2.3], [-1.3, -3]]) {
      const curve = new THREE.QuadraticBezierCurve3(v(side * 2.6, from, 5.9), v(side * 6, from + lift * 0.7 + 0.5, 6.6), v(side * 10, from + lift * 1.5 - 0.2, 4.6));
      const tube = new THREE.TubeGeometry(curve, 20, 0.1, 6);
      // Thin out towards the end.
      const position = tube.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const along = Math.floor(i / 7) / 20;
        const point = new THREE.Vector3().fromBufferAttribute(position, i).lerp(curve.getPointAt(along), along * 0.8);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      group.add(new THREE.Mesh(tube, material));
    }
  }
  return group;
}

function cat(): Prop {
  const root = new THREE.Group();
  root.add(headband(0.42, -3, '#2b2930', 0.7), nose('#f0849b', 0.95), whiskers('#f7f4f0'));
  const ears = [-1, 1].map(side => {
    const ear = catEar('#2b2930', '#f6a5b6');
    ear.position.set(side * 5, 11.6, -2.8);
    ear.scale.setScalar(1.25);
    ear.rotation.set(-0.05, side * -0.25, side * -0.38);
    root.add(ear);
    return { ear, side };
  });
  return {
    root,
    // Now and then an ear twitches.
    move: (seconds, sway) => {
      for (const { ear, side } of ears) {
        const beat = (seconds + (side > 0 ? 1.3 : 0)) % 4.2;
        const twitch = beat < 0.35 ? Math.sin((beat / 0.35) * TAU) * 0.13 : 0;
        ear.rotation.z = side * -0.38 + twitch - sway.x * 0.4;
      }
    },
  };
}

function bunny(): Prop {
  const root = new THREE.Group();
  root.add(headband(0.5, -3, '#f6f1ec', 0.8), nose('#f58ba4', 0.85), whiskers('#ffffff'));
  const fur = physical({ color: '#fbf7f3', roughness: 0.85, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff') });
  const pink = physical({ color: '#f9b4c3', roughness: 0.8 });
  const shape = (width: number, height: number, depth: number, lean: number) => {
    const geometry = new THREE.SphereGeometry(1, 28, 28);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const t = (position.getY(i) + 1) / 2;
      // Widest above the middle, and bent softly forwards at the tip.
      position.setXYZ(i, position.getX(i) * width * (0.72 + 0.4 * Math.sin(t * 2.4)), t * height, position.getZ(i) * depth + lean * t * t);
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  const ears = [-1, 1].map(side => {
    const ear = new THREE.Group();
    const inner = new THREE.Mesh(shape(1.15, 9.6, 0.45, 1.2), pink);
    inner.position.set(0, 0.9, 0.62);
    ear.add(new THREE.Mesh(shape(1.85, 11.5, 0.85, 1.4), fur), inner);
    ear.position.set(side * 3.3, 12.8, -2.9);
    root.add(ear);
    return { ear, side };
  });
  return {
    root,
    move: (seconds, sway) => {
      for (const { ear, side } of ears) {
        ear.rotation.z = side * -0.2 - sway.x + Math.sin(seconds * 1.7 + side) * 0.025;
        ear.rotation.x = sway.y + Math.sin(seconds * 1.3 + side * 2) * 0.03;
      }
    },
  };
}

function bee(): Prop {
  const root = new THREE.Group();
  root.add(headband(0.55, -3, BEE_COLORS.black));
  const feelers = [-1, 1].map(side => {
    const feeler = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3([v(0, 0, 0), v(side * 0.3, 2.4, 0.2), v(side * 1.2, 4.6, 0.6), v(side * 2.5, 5.9, 1)]);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1.1, 28, 20), physical({ color: BEE_COLORS.yellow, roughness: 0.3, clearcoat: 0.8 }));
    ball.position.set(side * 2.5, 5.9, 1);
    feeler.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.26, 10), physical({ color: BEE_COLORS.black, roughness: 0.4, clearcoat: 0.5 })), ball);
    feeler.position.set(side * 2.8, 13.8, -3);
    root.add(feeler);
    return { feeler, side };
  });
  // Two of our own bees circle the head.
  const bees = [0, 1].map(i => {
    const model = createBeeModel(0.5);
    const path = new THREE.Group();
    path.scale.setScalar(1.45);
    path.add(model.root);
    root.add(path);
    return { model, path, phase: i * Math.PI + 0.5, height: i ? 9.5 : 4.5, radius: i ? 14 : 13 };
  });
  return {
    root,
    move: (seconds, sway) => {
      for (const { feeler, side } of feelers) {
        feeler.rotation.z = -sway.x * 1.5 + Math.sin(seconds * 3 + side) * 0.05;
        feeler.rotation.x = sway.y * 1.5 + Math.sin(seconds * 2.3 + side) * 0.05;
      }
      for (const { model, path, phase, height, radius } of bees) {
        const angle = seconds * 1.1 + phase;
        path.position.set(Math.cos(angle) * radius, height + Math.sin(seconds * 2.4 + phase) * 1.2, -2 + Math.sin(angle) * radius);
        // The bee looks along +x: turn it to where it's flying.
        path.rotation.y = -angle - Math.PI / 2;
        flapWings(model.wings, seconds + phase, 46, 0.3);
      }
    },
  };
}

// ---- Fun ----

function clown(): Prop {
  const root = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1.9, 40, 28), physical({ color: '#e8152c', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 }));
  ball.position.set(0, -0.9, 7.6);
  const random = dice(99);
  const curls = new Pile();
  const curl = new THREE.TorusGeometry(0.8, 0.4, 7, 11);
  const colors = ['#ff3b4e', '#ff8a1f', '#ffd21f', '#33c26b', '#2f8cff', '#9a4dff'];
  for (let i = 0; i < 1500; i++) {
    // All over the head, but not on the face.
    const direction = v(random(-1, 1), random(-0.12, 1), random(-1, 1)).normalize();
    if (direction.z > (direction.y < 0.1 ? -0.15 : 0.18) && direction.y < 0.74 - Math.abs(direction.x) * 0.25) continue;
    const reach = 1.1 + random(0, 0.24) + Math.abs(direction.x) * 0.16;
    const at = direction.clone().multiply(SKULL.radius).multiplyScalar(reach).add(SKULL.center);
    const across = (Math.atan2(direction.y + 0.4, direction.x) + 0.3) / (Math.PI + 0.6);
    const color = colors[Math.max(0, Math.min(colors.length - 1, Math.floor(across * colors.length)))];
    curls.add(curl, new THREE.Color(color).multiplyScalar(random(0.82, 1.1)), place(at, new THREE.Euler(random(0, TAU), random(0, TAU), random(0, TAU))));
  }
  root.add(ball, curls.mesh({ roughness: 0.6, sheen: 0.6, sheenRoughness: 0.5 }));
  return { root };
}

const glowTexture = () => drawn(64, 64, context => {
  const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.25, 'rgba(255,226,140,.55)');
  glow.addColorStop(1, 'rgba(255,200,80,0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, 64, 64);
});

function sparkles(): Prop {
  const root = new THREE.Group();
  const outline = Array.from({ length: 8 }, (_, i) => {
    const reach = i % 2 ? 0.3 : 1;
    return new THREE.Vector2(Math.cos((i / 8) * TAU) * reach, Math.sin((i / 8) * TAU) * reach);
  });
  const star = new THREE.ExtrudeGeometry(new THREE.Shape(outline), { depth: 0.12, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.1, bevelSegments: 2 });
  star.center();
  const gold = physical({ color: '#ffd24a', metalness: 0.7, roughness: 0.18, emissive: '#ffb321', emissiveIntensity: 0.65 });
  const light = new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false });
  const random = dice(5);
  const stars = Array.from({ length: 18 }, (_, i) => {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(star, gold);
    const glow = new THREE.Sprite(light);
    glow.scale.setScalar(4.6);
    group.add(glow, mesh);
    root.add(group);
    return { group, mesh, angle: (i / 18) * TAU, radius: random(11, 14.5), y: 4 + Math.sin(i * 2.4) * 9.5, size: random(0.75, 1.5), phase: random(0, TAU) };
  });
  return {
    root,
    move: seconds => {
      for (const { group, mesh, angle, radius, y, size, phase } of stars) {
        const at = angle + seconds * 0.45;
        group.position.set(Math.cos(at) * radius, y + Math.sin(seconds * 1.4 + phase) * 0.9, -2 + Math.sin(at) * radius * 0.85);
        group.scale.setScalar(size * (0.55 + 0.45 * Math.sin(seconds * 2.6 + phase) ** 2));
        mesh.rotation.set(0, Math.sin(seconds * 1.2 + phase) * 0.9, Math.sin(seconds + phase) * 0.3);
      }
    },
  };
}

const MODELS: Record<Exclude<FaceFilter, 'none'>, () => Prop> = {
  shades, hearts: heartGlasses, flowers, crown, hat: topHat, cat, bunny, bee, party: partyHat, clown, sparkles,
};

/** Draws what the person wears on a clear canvas the size of the frame, for the effects renderer to lay over it. */
export class FaceProps {
  readonly canvas = new OffscreenCanvas(2, 2);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 5, 1000);
  private readonly head = new THREE.Group();
  private readonly studio: ReturnType<typeof bakeStudio>;
  private filter: FaceFilter = 'none';
  private prop?: Prop;
  private found = -1;
  private last = 0;
  private readonly next = { position: new THREE.Vector3(), turn: new THREE.Quaternion(), size: new THREE.Vector3() };
  /** How far soft parts lag behind the head, and how fast they swing back. */
  private readonly sway = new THREE.Vector2();
  private readonly swing = new THREE.Vector2();

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.studio = bakeStudio(this.renderer);
    this.scene.environment = this.studio.target.texture;
    this.scene.environmentIntensity = 0.75;
    const key = new THREE.DirectionalLight('#fff6ea', 1.7);
    key.position.set(-14, 26, 30);
    for (const { center, radius } of [SKULL, JAW]) {
      const hidden = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshBasicMaterial({ colorWrite: false }));
      hidden.position.copy(center);
      hidden.scale.copy(radius);
      hidden.renderOrder = -1;
      this.head.add(hidden);
    }
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8c8078', 0.9), key, this.head);
  }

  wear(filter: FaceFilter) {
    if (filter === this.filter) return;
    this.filter = filter;
    if (this.prop) {
      this.head.remove(this.prop.root);
      disposeTree(this.prop.root);
    }
    this.prop = filter === 'none' ? undefined : MODELS[filter]();
    if (this.prop) this.head.add(this.prop.root);
  }

  /** Draws this moment; read the canvas before the task ends. */
  draw(pose: HeadPose, width: number, height: number, now: number) {
    const { camera, renderer } = this;
    if (this.canvas.width !== width || this.canvas.height !== height) renderer.setSize(width, height, false);
    const { region } = pose;
    // The head was placed by a camera on `region`: look through the same one, but at the whole frame.
    camera.setViewOffset(region.width, region.height, -region.x, -region.y, width, height);
    this.follow(pose, now);
    this.prop?.move?.(now / 1000, this.sway);
    renderer.render(this.scene, camera);
  }

  dispose() {
    this.wear('none');
    disposeTree(this.scene);
    this.studio.target.dispose();
    this.studio.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Goes to the newest pose: closely when the head moves, steadily when it's still. */
  private follow(pose: HeadPose, now: number) {
    const { head, next, sway, swing } = this;
    const seconds = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    new THREE.Matrix4().fromArray(pose.matrix).decompose(next.position, next.turn, next.size);
    if (pose.found !== this.found) {
      this.found = pose.found;
      head.position.copy(next.position);
      head.quaternion.copy(next.turn);
      head.scale.copy(next.size);
      sway.set(0, 0);
      swing.set(0, 0);
      return;
    }
    const { x: pitch, z: roll } = head.rotation;
    const fromX = head.position.x;
    const moved = head.position.distanceTo(next.position) / 2 + head.quaternion.angleTo(next.turn) * 6;
    const k = 1 - Math.exp(-seconds * (14 + Math.min(1, moved) * 60));
    head.position.lerp(next.position, k);
    head.quaternion.slerp(next.turn, k);
    head.scale.lerp(next.size, k * 0.5);
    // A spring: soft ears stay behind a turning head, then swing past it and settle.
    const push = (amount: number) => Math.max(-0.3, Math.min(0.3, amount)) * 6;
    swing.x += push((head.rotation.z - roll) * -1.2 - (head.position.x - fromX) * 0.05) - (sway.x * 90 + swing.x * 7) * seconds;
    swing.y += push((head.rotation.x - pitch) * -1.2) - (sway.y * 90 + swing.y * 7) * seconds;
    sway.addScaledVector(swing, seconds).clampScalar(-0.5, 0.5);
  }
}
