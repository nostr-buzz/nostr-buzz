import * as THREE from 'three';

import { BoardStage, Dice, pawn, slab, wood, compact } from './stage';

export interface SnakesView {
  /** Each player's square (0: not on the board yet). */
  positions: number[];
  colors: string[];
  /** Where a square sends a piece. */
  jumps: Record<number, number>;
  /** The last roll: who, and the squares it went through. */
  roll?: { by: number; dice: number[]; landed?: number; to?: number };
  /** Changes with every move. */
  step: string;
}

/** The middle of a square (1 to 100): rows run back and forth from the near left. */
function centre(square: number): [number, number] {
  const row = Math.floor((square - 1) / 10);
  const column = (square - 1) % 10;
  return [(row % 2 === 0 ? column : 9 - column) - 4.5, 4.5 - row];
}

const SHIFTS: [number, number][] = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];
const SNAKE_COLORS = ['#2f9e44', '#c2255c', '#1c7ed6', '#e8590c', '#7048e8'];

/** The squares, painted once: warm tiles with their numbers. */
function squares(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1280;
  const context = canvas.getContext('2d');
  if (context) {
    for (let square = 1; square <= 100; square++) {
      const [x, z] = centre(square);
      const [left, top] = [(x + 4.5) * 128, (z + 4.5) * 128];
      const row = Math.floor((square - 1) / 10);
      const tint = (row + square) % 2 === 0;
      const fill = context.createLinearGradient(left, top, left + 128, top + 128);
      fill.addColorStop(0, tint ? '#fdf0c8' : '#f6d98a');
      fill.addColorStop(1, tint ? '#f7e3a6' : '#eec566');
      context.fillStyle = square === 100 ? '#f59e0b' : fill;
      context.fillRect(left, top, 128, 128);
      context.strokeStyle = 'rgba(120, 70, 10, 0.28)';
      context.lineWidth = 3;
      context.strokeRect(left + 1.5, top + 1.5, 125, 125);
      context.fillStyle = 'rgba(92, 51, 8, 0.78)';
      context.font = '700 34px Inter, system-ui, sans-serif';
      context.textBaseline = 'top';
      context.fillText(String(square), left + 12, top + 10);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function stripes(color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 16;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = color;
    context.fillRect(0, 0, 64, 16);
    context.fillStyle = 'rgba(255, 236, 153, 0.9)';
    context.fillRect(0, 0, 14, 16);
    context.fillStyle = 'rgba(0, 0, 0, 0.25)';
    context.fillRect(32, 0, 10, 16);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Snakes and Ladders on a wooden board: winding snakes, real ladders, and pawns that walk their rolls. */
export class SnakesScene {
  readonly stage: BoardStage;
  private readonly pawns: THREE.Mesh[] = [];
  private readonly dice: Dice;
  private places: number[] = [];
  private built = false;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new BoardStage(canvas, { fov: 34, position: compact() ? [0, 19.6, 5] : [0, 19.6, 12.1], target: [0, 0, 0.45], aspect: compact() ? 1.04 : 1.25, reach: 8, fit: [11.7, 11.7, 0.9] });
    const { root } = this.stage;
    const frame = slab(11.7, 11.7, 0.5, 0.4, wood('#6b3f1f', '#24120a', 5));
    frame.position.y = -0.02;
    root.add(frame);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshPhysicalMaterial({ map: squares(), roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4 }));
    board.rotation.x = -Math.PI / 2;
    board.receiveShadow = true;
    root.add(board);
    this.dice = new Dice(this.stage, 0.62, 1);
    root.add(this.dice.group);
  }

  update(view: SnakesView) {
    const { stage } = this;
    if (!this.built) {
      this.built = true;
      this.build(view);
    }
    view.positions.forEach((square, index) => {
      const body = this.pawns[index];
      if (!body) return;
      const before = this.places[index];
      if (before === square) return;
      const first = before === undefined;
      this.places[index] = square;
      const to = this.spot(square, index);
      const landed = view.roll?.by === index && view.roll.to === square ? view.roll.landed : undefined;
      if (first) body.position.copy(to);
      // Up a ladder or down a snake: first to the square rolled, then along it.
      else if (landed !== undefined && landed !== square) stage.move(body, this.spot(landed, index), 520, 0.7, () => stage.move(body, to, 700, 0.15));
      else stage.move(body, to, 560, 0.8);
    });
    this.dice.show(view.roll?.dice, [[4.9, 5.42]], view.step);
    stage.invalidate();
  }

  dispose() {
    this.stage.dispose();
  }

  private spot(square: number, index: number): THREE.Vector3 {
    // Before the first roll the pawns wait on the near edge of the frame.
    if (square === 0) return new THREE.Vector3(-4.9 + index * 0.62, 0, 5.42);
    const [x, z] = centre(square);
    return new THREE.Vector3(x + SHIFTS[index][0], 0, z + SHIFTS[index][1]);
  }

  private build(view: SnakesView) {
    const { root } = this.stage;
    const rail = wood('#a0662b', '#4a2a0e', 9, { roughness: 0.5 });
    let snakes = 0;
    for (const [key, to] of Object.entries(view.jumps)) {
      const from = Number(key);
      const [x1, z1] = centre(from);
      const [x2, z2] = centre(to);
      const along = new THREE.Vector3(x2 - x1, 0, z2 - z1);
      const length = along.length();
      const side = new THREE.Vector3(-along.z, 0, along.x).normalize();
      if (to > from) {
        // A ladder: two rails and its rungs, lying just above the squares.
        const ladder = new THREE.Group();
        for (const offset of [-0.2, 0.2]) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, length, 10), rail);
          bar.rotation.z = Math.PI / 2;
          bar.position.set(0, 0, offset);
          bar.castShadow = true;
          ladder.add(bar);
        }
        const rungs = Math.max(2, Math.round(length / 0.55));
        for (let i = 0; i < rungs; i++) {
          const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.4, 8), rail);
          rung.rotation.x = Math.PI / 2;
          rung.position.set(((i + 0.5) / rungs - 0.5) * length, 0, 0);
          rung.castShadow = true;
          ladder.add(rung);
        }
        ladder.position.set((x1 + x2) / 2, 0.09, (z1 + z2) / 2);
        ladder.rotation.y = -Math.atan2(along.z, along.x);
        root.add(ladder);
      } else {
        // A snake: its head on the higher square, winding down to its tail.
        const color = SNAKE_COLORS[snakes++ % SNAKE_COLORS.length];
        const points = Array.from({ length: 9 }, (_, i) => {
          const t = i / 8;
          const sway = Math.sin(t * Math.PI * 2.5) * 0.42 * Math.sin(t * Math.PI);
          return new THREE.Vector3(x1 + along.x * t + side.x * sway, 0.11 + Math.sin(t * Math.PI) * 0.05, z1 + along.z * t + side.z * sway);
        });
        const curve = new THREE.CatmullRomCurve3(points);
        const skin = stripes(color);
        skin.repeat.set(Math.round(length * 2.2), 1);
        const body = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.13, 12), new THREE.MeshPhysicalMaterial({ map: skin, roughness: 0.4, clearcoat: 0.6 }));
        body.castShadow = true;
        root.add(body);
        const flesh = new THREE.MeshPhysicalMaterial({ color, roughness: 0.4, clearcoat: 0.6 });
        const tail = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), flesh);
        tail.position.copy(points[8]);
        const head = new THREE.Group();
        const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 24, 18), flesh);
        skull.scale.set(1.25, 0.8, 1);
        skull.castShadow = true;
        head.add(skull);
        for (const eye of [-0.1, 0.1]) {
          const white = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 }));
          white.position.set(-0.08, 0.12, eye);
          const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshStandardMaterial({ color: '#111111', roughness: 0.2 }));
          pupil.position.set(-0.11, 0.155, eye);
          head.add(white, pupil);
        }
        const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.035), new THREE.MeshStandardMaterial({ color: '#e03131' }));
        tongue.position.set(-0.32, -0.02, 0);
        head.add(tongue);
        head.position.copy(points[0]).setY(0.16);
        // The head looks back up the board, away from its own body.
        const back = curve.getTangent(0);
        head.rotation.y = -Math.atan2(back.z, back.x);
        root.add(tail, head);
      }
    }

    const shape = pawn(0.25, 0.68);
    view.positions.forEach((_, index) => {
      const body = new THREE.Mesh(shape, new THREE.MeshPhysicalMaterial({ color: view.colors[index], roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }));
      body.castShadow = true;
      this.pawns.push(body);
      root.add(body);
    });
  }
}
