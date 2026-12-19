import * as THREE from 'three';

import { BoardStage, compact, glow, label, slab, wood } from './stage';

/** The honeycomb as the flat board lays it out: cell middles, each wall's two ends, the corners. */
export interface CombsShape {
  centers: [number, number][];
  walls: [[number, number], [number, number]][];
  corners: [number, number][];
  /** The drawing's bounds: left, top, width, height. */
  box: [number, number, number, number];
}

export interface CombsView {
  /** Who owns each cell, -1 for nobody. */
  owner: number[];
  /** Who drew each wall, -1 for nobody. */
  drawnBy: number[];
  colors: string[];
  /** The wall drawn last. */
  last?: number;
  /** The wall the viewer tapped once (a second tap draws it). */
  selected?: number;
  /** The viewer's colour. */
  mine: string;
  canPlay: boolean;
  /** The wall the keyboard is on. */
  focus?: number;
}

/** One hexagon of the flat board is ten units across its corner; here it is one. */
const UNIT = 0.1;
const LOW = 0.05;
const HIGH = 0.36;
const wax = (color: string) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.3 });

/** Combs as a slab of honeycomb: wax cells, walls that rise when drawn, cells that fill when won. */
export class CombsScene {
  readonly stage: BoardStage;
  /** A wall that can be drawn was tapped. */
  onWall?: (wall: number) => void;

  private readonly cells: THREE.Mesh[] = [];
  private readonly walls: THREE.Mesh[] = [];
  private readonly reaches: THREE.Mesh[] = [];
  private readonly owner: number[];
  private readonly drawn: number[];
  private readonly lengths: number[] = [];
  private readonly lastMark: THREE.Mesh;
  private readonly lastLook = glow('#ffffff', 0.4);
  private readonly preview: THREE.Mesh;
  private readonly previewLook = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, depthWrite: false });
  private readonly focusMark: THREE.Mesh;
  private readonly rest = new THREE.MeshStandardMaterial({ color: '#7d6a45', roughness: 0.9, transparent: true, opacity: 0.6 });
  private readonly stops: (() => void)[] = [];
  private first = true;

  constructor(canvas: HTMLCanvasElement, shape: CombsShape) {
    const [left, top, width, height] = shape.box;
    const wide = width * UNIT + 0.3;
    const deep = height * UNIT + 0.3;
    const small = compact();
    this.stage = new BoardStage(canvas, {
      fov: 34, position: small ? [0, 20, 5] : [0, 20, 11.5], target: [0, 0, 0],
      aspect: (wide / deep) * (small ? 1.04 : 1.2), reach: Math.max(wide, deep) * 0.75, fit: [wide, deep, 0.5],
    });
    const { root } = this.stage;
    const place = ([x, y]: [number, number], lift = 0) => new THREE.Vector3((x - left - width / 2) * UNIT, lift, (y - top - height / 2) * UNIT);

    const frame = slab(wide, deep, 0.5, 0.7, wood('#5a3a1c', '#1f1206', 31));
    frame.position.y = -0.02;
    const bed = slab(wide - 0.44, deep - 0.44, 0.04, 0.5, new THREE.MeshStandardMaterial({ color: '#2b1c0a', roughness: 0.95 }));
    bed.castShadow = false;
    root.add(frame, bed);

    // A cell: a six-sided block of wax, pointing up and down the board like the flat one.
    const cell = new THREE.CylinderGeometry(0.93, 0.93, 0.14, 6);
    cell.translate(0, 0.07, 0);
    for (const center of shape.centers) {
      const mesh = new THREE.Mesh(cell, wax('#eeb949'));
      mesh.position.copy(place(center));
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.cells.push(mesh);
      root.add(mesh);
    }

    const bar = new THREE.BoxGeometry(1, 1, 1);
    const unseen = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    shape.walls.forEach(([from, to], wall) => {
      const a = place(from);
      const b = place(to);
      const length = a.distanceTo(b);
      const turn = -Math.atan2(b.z - a.z, b.x - a.x);
      const middle = a.clone().add(b).multiplyScalar(0.5);
      this.lengths.push(length);
      const mesh = new THREE.Mesh(bar, this.rest);
      mesh.position.copy(middle).setY(0.14 + LOW / 2);
      mesh.rotation.y = turn;
      mesh.scale.set(length - 0.2, LOW, 0.1);
      mesh.receiveShadow = true;
      this.walls.push(mesh);
      // A wide, unseen box: a wall is thin to hit with a finger. Kept short of the corners.
      const reach = new THREE.Mesh(bar, unseen);
      reach.position.copy(middle).setY(0.3);
      reach.rotation.y = turn;
      reach.scale.set(length - 0.3, 0.5, 0.8);
      reach.userData.wall = wall;
      this.reaches.push(reach);
      root.add(mesh, reach);
    });

    const post = new THREE.CylinderGeometry(0.12, 0.12, 0.3, 24);
    const dark = new THREE.MeshStandardMaterial({ color: '#c9973a', roughness: 0.3, metalness: 0.75 });
    for (const corner of shape.corners) {
      const mesh = new THREE.Mesh(post, dark);
      mesh.position.copy(place(corner, 0.14 + 0.15));
      mesh.castShadow = true;
      root.add(mesh);
    }

    const strip = new THREE.PlaneGeometry(1, 1);
    const mark = (material: THREE.Material) => {
      const mesh = new THREE.Mesh(strip, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      root.add(mesh);
      return mesh;
    };
    this.lastMark = mark(this.lastLook);
    this.focusMark = mark(glow('#ffffff', 0.55));
    this.preview = new THREE.Mesh(bar, this.previewLook);
    this.preview.visible = false;
    root.add(this.preview);

    this.owner = shape.centers.map(() => -1);
    this.drawn = shape.walls.map(() => -1);
    this.stage.onPick = (pick) => pick !== undefined && this.onWall?.(Number(pick));
    this.stops.push(this.stage.pulse(this.lastLook), this.stage.pulse(this.previewLook));
  }

  update(view: CombsView) {
    const { stage } = this;
    const sudden = this.first;
    this.first = false;

    view.owner.forEach((by, index) => {
      if (by === this.owner[index] || by === -1) return;
      this.owner[index] = by;
      const mesh = this.cells[index];
      (mesh.material as THREE.MeshPhysicalMaterial).color.set(view.colors[by]);
      const number = label(String(by + 1), 0.9, '#1c1917');
      number.position.copy(mesh.position).setY(0.14 * 2.4 + 0.012);
      stage.root.add(number);
      if (sudden) mesh.scale.y = 2.4;
      else {
        number.visible = false;
        stage.animate(520, (t) => {
          mesh.scale.y = 1 + 1.4 * t;
        }, () => {
          number.visible = true;
        });
      }
    });

    view.drawnBy.forEach((by, index) => {
      const reach = this.reaches[index];
      if (by === -1 && view.canPlay) stage.pickable(reach, String(index));
      else stage.unpickable(reach);
      if (by === this.drawn[index] || by === -1) return;
      this.drawn[index] = by;
      const mesh = this.walls[index];
      mesh.material = wax(view.colors[by]);
      mesh.castShadow = true;
      const grow = (t: number) => {
        const height = LOW + (HIGH - LOW) * t;
        mesh.scale.set(this.lengths[index] - 0.2, height, 0.1 + 0.08 * t);
        mesh.position.y = 0.14 + height / 2;
      };
      if (sudden) grow(1);
      else stage.animate(380, grow);
    });

    const lie = (mesh: THREE.Mesh, wall: number, across: number) => {
      const from = this.walls[wall];
      mesh.position.copy(from.position).setY(0.152);
      mesh.rotation.z = from.rotation.y;
      mesh.scale.set(this.lengths[wall], across, 1);
      mesh.visible = true;
    };
    this.lastMark.visible = false;
    if (view.last !== undefined && view.drawnBy[view.last] !== -1) {
      this.lastLook.color.set(view.colors[view.drawnBy[view.last]]);
      lie(this.lastMark, view.last, 0.62);
    }
    this.focusMark.visible = false;
    if (view.focus !== undefined && view.drawnBy[view.focus] === -1) lie(this.focusMark, view.focus, 0.5);
    this.preview.visible = false;
    if (view.selected !== undefined && view.drawnBy[view.selected] === -1) {
      const from = this.walls[view.selected];
      this.previewLook.color.set(view.mine);
      this.preview.position.copy(from.position).setY(0.14 + HIGH / 2);
      this.preview.rotation.y = from.rotation.y;
      this.preview.scale.set(this.lengths[view.selected] - 0.2, HIGH, 0.18);
      this.preview.visible = true;
    }
    stage.invalidate();
  }

  dispose() {
    for (const stop of this.stops) stop();
    this.stage.dispose();
  }
}
