import * as THREE from 'three';

import { BoardStage, Dice, glow, label, slab, wood, compact } from './stage';

const WIDTH = 15;
const DEPTH = 12;
const RADIUS = 0.45;
const THICK = 0.2;
const STEP = 0.9;
/** How high the walls and the bar stand over the field. */
const WALL = 0.3;
/** Just over the field's floor, where checkers and marks lie. */
const FLOOR = 0.03;
/** The bar and the tray, as places a checker can be: the same numbers the rules use. */
const BAR = 25;
const OFF = 0;

export interface BackgammonView {
  /** Checkers on each point (1 to 24) as the viewer counts them: how many, and whose (0: the viewer). */
  points: { count: number; owner: number }[];
  /** Checkers on the bar and taken off, the viewer's first. */
  bar: [number, number];
  off: [number, number];
  /** The two players' colours, the viewer's first. */
  colors: [string, string];
  /** Places a checker may be picked up from, and where the picked one may go. */
  sources: number[];
  targets: number[];
  selected?: number;
  /** The place the keyboard is on. */
  focus?: number;
  dice?: number[];
  /** Changes with every roll. */
  step: string;
}

/** Where a point is across the board, and whether it is on the far row. */
function slot(point: number): { x: number; far: boolean } {
  const far = point >= 13;
  const index = far ? point - 13 : 12 - point;
  return { x: 0.3 + (index < 6 ? index : index + 1) * 0.99 + 0.5 - WIDTH / 2, far };
}

const unseen = () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

/** A backgammon board in walnut and leather, with stacked checkers and dice that roll. */
export class BackgammonScene {
  readonly stage: BoardStage;
  /** A point, the bar (25) or the tray (0) was tapped. */
  onPoint?: (point: number) => void;

  private readonly checkers: [Map<string, THREE.Mesh>, Map<string, THREE.Mesh>] = [new Map(), new Map()];
  private readonly looks: THREE.MeshPhysicalMaterial[] = [];
  private readonly marks = new Map<number, THREE.Mesh>();
  private readonly targetLook = glow('#38bdf8', 0.55);
  private readonly sourceLook = glow('#7dd3fc', 0.18);
  private readonly selectedLook = glow('#38bdf8', 0.8);
  private readonly focusLook = glow('#ffffff', 0.5);
  private readonly shape: THREE.LatheGeometry;
  private readonly dice: Dice;
  private stopPulse?: () => void;

  constructor(canvas: HTMLCanvasElement) {
    // On a phone the board stands on its short side, so it fills the tall screen.
    const upright = compact();
    this.stage = new BoardStage(canvas, upright
      ? { fov: 34, position: [0, 22, 4.6], target: [0, 0, 0.2], aspect: 0.84, reach: 10, fit: [DEPTH + 0.5, WIDTH + 0.5, 0.6] }
      : { fov: 34, position: [0, 21.2, 11.6], target: [0, 0, 0.35], aspect: 1.6, reach: 10, fit: [WIDTH + 0.5, DEPTH + 0.5, 0.6] });
    const { root } = this.stage;
    if (upright) root.rotation.y = -Math.PI / 2;
    const walnut = wood('#5a3420', '#1d0e07', 21);
    root.add(slab(WIDTH + 0.5, DEPTH + 0.5, 0.5, 0.35, walnut));

    const box = (x: number, z: number, width: number, height: number, depth: number, material: THREE.Material, y = height / 2) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(x - WIDTH / 2, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      return mesh;
    };
    // The two halves of the field and the tray, in leather; then the walls around them and the bar.
    const leather = new THREE.MeshStandardMaterial({ color: '#1f4d3a', roughness: 0.95 });
    box(3.225, 0, 5.85, 0.02, DEPTH - 0.6, leather).castShadow = false;
    box(10.175, 0, 6.05, 0.02, DEPTH - 0.6, leather).castShadow = false;
    box(14.1, 0, 1.2, 0.02, DEPTH - 0.6, new THREE.MeshStandardMaterial({ color: '#14241c', roughness: 0.95 })).castShadow = false;
    box(6.65, 0, 1, WALL, DEPTH - 0.6, walnut);
    box(13.35, 0, 0.3, WALL, DEPTH - 0.6, walnut);
    box(0.15, 0, 0.3, WALL, DEPTH, walnut);
    box(WIDTH - 0.15, 0, 0.3, WALL, DEPTH, walnut);
    box(WIDTH / 2, -DEPTH / 2 + 0.15, WIDTH, WALL, 0.3, walnut);
    box(WIDTH / 2, DEPTH / 2 - 0.15, WIDTH, WALL, 0.3, walnut);

    const ivory = new THREE.MeshStandardMaterial({ color: '#ead9b0', roughness: 0.6 });
    const wine = new THREE.MeshStandardMaterial({ color: '#8f2f24', roughness: 0.6 });
    for (let number = 1; number <= 24; number++) {
      const { x, far } = slot(number);
      const base = far ? -DEPTH / 2 + 0.3 : DEPTH / 2 - 0.3;
      const tip = far ? -0.7 : 0.7;
      // Drawn on the floor: a shape's y becomes -z once it is laid flat.
      const triangle = (material: THREE.Material, y: number) => {
        const shape = new THREE.Shape();
        shape.moveTo(x - 0.44, -base);
        shape.lineTo(x + 0.44, -base);
        shape.lineTo(x, -tip);
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = y;
        return mesh;
      };
      const spike = triangle(number % 2 === 0 ? wine : ivory, FLOOR - 0.004);
      spike.receiveShadow = true;
      const mark = triangle(this.sourceLook, FLOOR + 0.004);
      mark.visible = false;
      this.marks.set(number, mark);
      const text = label(String(number), 0.5, 'rgba(255, 244, 214, 0.6)', 600);
      text.position.set(x, FLOOR, far ? -0.33 : 0.33);
      if (upright) text.rotation.z = Math.PI / 2;
      const reach = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.5, DEPTH / 2 - 0.9), unseen());
      reach.position.set(x, 0.25, far ? -DEPTH / 4 - 0.3 : DEPTH / 4 + 0.3);
      this.stage.pickable(reach, String(number));
      root.add(spike, mark, text, reach);
    }
    const area = (place: number, x: number, z: number, width: number, depth: number, y: number) => {
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), this.sourceLook);
      mark.rotation.x = -Math.PI / 2;
      mark.position.set(x - WIDTH / 2, y + 0.004, z);
      mark.visible = false;
      this.marks.set(place, mark);
      const reach = new THREE.Mesh(new THREE.BoxGeometry(width, 0.6, depth), unseen());
      reach.position.set(x - WIDTH / 2, y + 0.3, z);
      this.stage.pickable(reach, String(place));
      root.add(mark, reach);
    };
    area(BAR, 6.65, 1.9, 1, 3.2, WALL);
    area(OFF, 14.1, DEPTH / 4, 1.2, DEPTH / 2 - 0.6, FLOOR);

    // A checker: a disc with a rounded edge and a turned ring on top.
    const profile: [number, number][] = [[0, 0], [RADIUS - 0.03, 0], [RADIUS, 0.03], [RADIUS, THICK - 0.03], [RADIUS - 0.03, THICK], [RADIUS * 0.72, THICK], [RADIUS * 0.68, THICK - 0.035], [RADIUS * 0.3, THICK - 0.035], [RADIUS * 0.26, THICK], [0, THICK]];
    this.shape = new THREE.LatheGeometry(profile.map(([radius, y]) => new THREE.Vector2(radius, y)), 40);
    this.dice = new Dice(this.stage, 0.7, 2);
    this.dice.group.position.y = FLOOR;
    root.add(this.dice.group);
    this.stage.onPick = (pick) => pick !== undefined && this.onPoint?.(Number(pick));
  }

  update(view: BackgammonView) {
    const { stage } = this;
    if (!this.looks.length) {
      for (const color of view.colors) this.looks.push(new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }));
    }

    // Every checker has a seat, "place:index". Those whose seat is still there stay put.
    const seats: [Map<string, THREE.Vector3>, Map<string, THREE.Vector3>] = [new Map(), new Map()];
    view.points.forEach(({ count, owner }, index) => {
      const { x, far } = slot(index + 1);
      const edge = far ? -DEPTH / 2 + 0.3 + RADIUS : DEPTH / 2 - 0.3 - RADIUS;
      for (let i = 0; i < count; i++) {
        // Five lie in a row; more are stacked on top, half a step in.
        const layer = Math.floor(i / 5);
        const along = (i % 5) * STEP + layer * STEP * 0.5;
        seats[owner].set(`${index + 1}:${i}`, new THREE.Vector3(x, FLOOR + layer * THICK, edge + (far ? along : -along)));
      }
    });
    for (const side of [0, 1]) {
      const towards = side === 0 ? 1 : -1;
      for (let i = 0; i < view.bar[side]; i++) {
        seats[side].set(`${BAR}:${i}`, new THREE.Vector3(6.65 - WIDTH / 2, WALL + Math.floor(i / 3) * THICK, towards * (0.8 + (i % 3) * STEP)));
      }
      // Checkers taken off stand on their edge in the tray.
      for (let i = 0; i < view.off[side]; i++) {
        seats[side].set(`${OFF}:${i}`, new THREE.Vector3(14.1 - WIDTH / 2, FLOOR + RADIUS, towards * (DEPTH / 2 - 0.55 - i * (THICK + 0.06))));
      }
    }
    for (const side of [0, 1]) {
      const have = this.checkers[side];
      const want = seats[side];
      const free: THREE.Mesh[] = [];
      for (const [seat, mesh] of [...have]) {
        if (want.has(seat)) continue;
        have.delete(seat);
        free.push(mesh);
      }
      for (const [seat, to] of want) {
        if (have.has(seat)) continue;
        let mesh = free.pop();
        if (!mesh) {
          mesh = new THREE.Mesh(this.shape, this.looks[side]);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.position.copy(to);
          stage.root.add(mesh);
        } else {
          stage.move(mesh, to, 480, 1.1);
        }
        mesh.rotation.x = seat.startsWith(`${OFF}:`) ? Math.PI / 2 : 0;
        have.set(seat, mesh);
      }
      for (const mesh of free) mesh.removeFromParent();
    }

    for (const [place, mark] of this.marks) {
      const target = view.targets.includes(place);
      const chosen = view.selected === place;
      mark.visible = target || chosen || view.sources.includes(place) || view.focus === place;
      mark.material = chosen ? this.selectedLook : target ? this.targetLook : view.focus === place ? this.focusLook : this.sourceLook;
    }
    if (view.targets.length && !this.stopPulse) this.stopPulse = stage.pulse(this.targetLook);
    else if (!view.targets.length && this.stopPulse) {
      this.stopPulse();
      this.stopPulse = undefined;
    }
    this.dice.show(view.dice, [[2.2, 0], [3.5, 0.15]], view.step);
    stage.invalidate();
  }

  dispose() {
    this.shape.dispose();
    for (const look of [...this.looks, this.targetLook, this.sourceLook, this.selectedLook, this.focusLook]) look.dispose();
    this.stage.dispose();
  }
}
