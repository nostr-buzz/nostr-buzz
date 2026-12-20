import * as THREE from 'three';

import { BoardStage, glow, label, slab, wood, compact } from './stage';

const FILES = 'abcdefgh';
/** Pieces are a little smaller than their own drawing, so tall ones don't hide the row behind. On a phone the board is seen from higher up, which leaves room for bigger ones. */
const SCALE = compact() ? 0.86 : 0.74;
const TOP = 0.001;

export interface ChessView {
  /** Piece codes (wk, bq, ...) by square. */
  pieces: Map<string, string>;
  /** Black sits at the near side. */
  flipped: boolean;
  selected?: string;
  /** Squares the chosen piece may go to. */
  targets: string[];
  lastMove?: { from: string; to: string };
  /** The square of a king in check. */
  check?: string;
  /** The square the keyboard is on. */
  focus?: string;
}

function at(square: string, y = 0): THREE.Vector3 {
  return new THREE.Vector3(FILES.indexOf(square[0]) - 3.5, y, 3.5 - (Number(square[1]) - 1));
}

/** A shape turned on a lathe from (radius, height) pairs. */
function turned(profile: [number, number][]): THREE.LatheGeometry {
  return new THREE.LatheGeometry(profile.map(([radius, height]) => new THREE.Vector2(radius, height)), 40);
}

const FOOT: [number, number][] = [[0, 0], [0.37, 0], [0.39, 0.04], [0.37, 0.09], [0.31, 0.12], [0.29, 0.17], [0.23, 0.21]];
const WIDE_FOOT: [number, number][] = [[0, 0], [0.41, 0], [0.43, 0.05], [0.41, 0.1], [0.34, 0.13], [0.32, 0.19], [0.25, 0.24]];

function ball(radius: number, y: number, stretch = 1): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(radius, 28, 20);
  geometry.scale(1, stretch, 1);
  geometry.translate(0, y, 0);
  return geometry;
}

function box(width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return geometry;
}

/** The knight's head from the side, pushed out to both sides and rounded. */
function horse(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.24, 0);
  shape.lineTo(0.26, 0);
  shape.quadraticCurveTo(0.27, 0.16, 0.12, 0.36);
  shape.quadraticCurveTo(0.08, 0.46, 0.2, 0.47);
  shape.lineTo(0.37, 0.42);
  shape.quadraticCurveTo(0.45, 0.46, 0.42, 0.56);
  shape.quadraticCurveTo(0.34, 0.74, 0.16, 0.86);
  shape.lineTo(0.14, 1);
  shape.lineTo(0.04, 0.9);
  shape.quadraticCurveTo(-0.2, 0.84, -0.28, 0.5);
  shape.quadraticCurveTo(-0.32, 0.2, -0.24, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.07, bevelSegments: 4, curveSegments: 14 });
  geometry.translate(0, 0, -0.1);
  // Drawn looking along +x: turn it to look along -z, towards the other side of the board.
  geometry.rotateY(Math.PI / 2);
  geometry.scale(0.9, 0.9, 0.9);
  geometry.translate(0, 0.22, 0);
  return geometry;
}

/** The parts of each piece, by its letter. */
const SHAPES: Record<string, () => THREE.BufferGeometry[]> = {
  p: () => [turned([...FOOT, [0.19, 0.27], [0.12, 0.5], [0.11, 0.6], [0.2, 0.62], [0.2, 0.66], [0, 0.68]]), ball(0.18, 0.82)],
  r: () => [
    turned([...FOOT, [0.24, 0.26], [0.2, 0.74], [0.29, 0.78], [0.29, 0.98], [0.21, 0.98], [0.21, 0.9], [0, 0.9]]),
    ...[0, 1, 2, 3, 4, 5].map((index) => {
      const geometry = box(0.13, 0.1, 0.09, 0, 1.03, 0.25);
      geometry.rotateY((index * Math.PI) / 3);
      return geometry;
    }),
  ],
  n: () => [turned([...FOOT, [0.25, 0.24], [0, 0.26]]), horse()],
  b: () => [
    turned([...FOOT, [0.2, 0.27], [0.11, 0.6], [0.1, 0.74], [0.21, 0.76], [0.21, 0.8], [0.1, 0.83], [0, 0.84]]),
    ball(0.18, 1.03, 1.35),
    ball(0.055, 1.3),
  ],
  q: () => [
    turned([...WIDE_FOOT, [0.21, 0.31], [0.12, 0.75], [0.11, 0.98], [0.22, 1], [0.22, 1.04], [0.12, 1.07], [0.13, 1.12], [0.26, 1.36], [0.2, 1.36], [0.1, 1.26], [0, 1.26]]),
    ball(0.13, 1.3),
    ball(0.06, 1.47),
    ...Array.from({ length: 8 }, (_, index) => {
      const geometry = ball(0.045, 1.38);
      geometry.translate(0.235, 0, 0);
      geometry.rotateY((index * Math.PI) / 4);
      return geometry;
    }),
  ],
  k: () => [
    turned([...WIDE_FOOT, [0.22, 0.32], [0.13, 0.8], [0.12, 1.06], [0.23, 1.08], [0.23, 1.12], [0.13, 1.15], [0.14, 1.2], [0.24, 1.42], [0.2, 1.46], [0, 1.48]]),
    box(0.075, 0.34, 0.075, 0, 1.62, 0),
    box(0.24, 0.075, 0.075, 0, 1.66, 0),
  ],
};

const tile = (material: THREE.Material) => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);

/**
 * A wooden chess board with turned pieces. It is told what the position is and what to mark;
 * pieces slide to their new squares by themselves.
 */
export class ChessScene {
  readonly stage: BoardStage;
  /** A square was tapped. */
  onSquare?: (square: string) => void;

  private readonly geometries = new Map<string, THREE.BufferGeometry[]>();
  private readonly materials = {
    w: new THREE.MeshPhysicalMaterial({ color: '#e4d6b8', roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    b: new THREE.MeshPhysicalMaterial({ color: '#2b211c', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
  };
  private readonly pieces = new Map<string, { code: string; body: THREE.Group }>();
  private readonly marks = {
    from: tile(glow('#bef264', 0.42)),
    to: tile(glow('#bef264', 0.55)),
    selected: tile(glow('#38bdf8', 0.6)),
    check: tile(glow('#ef4444', 0.7)),
    focus: new THREE.Mesh(new THREE.RingGeometry(0.56, 0.66, 4, 1, Math.PI / 4), glow('#ffffff', 0.95)),
  };
  private readonly dots: THREE.Mesh[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private readonly targetLook = glow('#0ea5e9', 0.75);
  private stopPulse?: () => void;
  private seated?: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new BoardStage(canvas, { fov: 34, position: compact() ? [0, 14, 5.2] : [0, 13.9, 9.6], target: [0, 0, compact() ? 0.15 : 0.5], aspect: compact() ? 1 : 1.2, reach: 7, fit: [9.3, 9.3, compact() ? 0.6 : 1.2] });
    const { root } = this.stage;

    const frame = slab(9.3, 9.3, 0.5, 0.35, wood('#5b3520', '#1c0d06', 3, { roughness: 0.45 }));
    frame.position.y = -0.02;
    root.add(frame);
    const inlay = new THREE.Mesh(new THREE.PlaneGeometry(8.16, 8.16), new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.8, roughness: 0.35 }));
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.y = -0.018;
    root.add(inlay);

    const light = wood('#ecd6ab', '#a67c45', 7, { roughness: 0.42 });
    const dark = wood('#8a5530', '#3a1d0c', 11, { roughness: 0.42 });
    const square = new THREE.BoxGeometry(1, 0.04, 1);
    for (let file = 0; file < 8; file++) {
      for (let rank = 1; rank <= 8; rank++) {
        const name = `${FILES[file]}${rank}`;
        const mesh = new THREE.Mesh(square, (file + rank) % 2 === 1 ? dark : light);
        mesh.position.copy(at(name, -0.02));
        mesh.receiveShadow = true;
        this.stage.pickable(mesh, name);
        root.add(mesh);
      }
    }

    for (const mark of Object.values(this.marks)) {
      mark.rotation.x = -Math.PI / 2;
      mark.visible = false;
      root.add(mark);
    }
    const dot = new THREE.CircleGeometry(0.16, 28);
    const ring = new THREE.RingGeometry(0.39, 0.47, 40);
    for (let i = 0; i < 28; i++) {
      for (const [list, geometry] of [[this.dots, dot], [this.rings, ring]] as const) {
        const mesh = new THREE.Mesh(geometry, this.targetLook);
        mesh.rotation.x = -Math.PI / 2;
        mesh.visible = false;
        list.push(mesh);
        root.add(mesh);
      }
    }

    this.stage.onPick = (pick) => pick && this.onSquare?.(pick);
  }

  update(view: ChessView) {
    const { stage } = this;
    if (this.seated !== view.flipped) {
      this.seat(view.flipped);
      this.seated = view.flipped;
    }

    // Pieces that stayed keep their mesh; one that left and one of its kind that appeared is a move.
    const gone = new Map(this.pieces);
    const fresh: [string, string][] = [];
    for (const [square, code] of view.pieces) {
      if (gone.get(square)?.code === code) gone.delete(square);
      else fresh.push([square, code]);
    }
    const first = this.pieces.size === 0;
    for (const [square, code] of fresh) {
      let from: string | undefined;
      for (const [old, piece] of gone) {
        if (piece.code !== code) continue;
        if (from === undefined || at(old).distanceToSquared(at(square)) < at(from).distanceToSquared(at(square))) from = old;
      }
      // Whatever stood here is taken.
      const taken = gone.get(square);
      if (taken && square !== from) {
        gone.delete(square);
        this.pieces.delete(square);
        this.remove(taken.body);
      }
      const mover = from === undefined ? undefined : gone.get(from);
      if (from !== undefined && mover) {
        gone.delete(from);
        this.pieces.delete(from);
        this.pieces.set(square, mover);
        mover.body.userData.pick = square;
        // A knight jumps; the others glide low.
        stage.move(mover.body, at(square, TOP), 460, code[1] === 'n' ? 0.9 : 0.25);
      } else {
        const body = this.build(code);
        body.position.copy(at(square, TOP));
        stage.pickable(body, square);
        stage.root.add(body);
        this.pieces.set(square, { code, body });
        if (!first) stage.animate(300, (t) => body.scale.setScalar(SCALE * Math.max(t, 0.001)));
      }
    }
    for (const [square, piece] of gone) {
      if (this.pieces.get(square) === piece) this.pieces.delete(square);
      this.remove(piece.body);
    }

    const place = (mark: THREE.Mesh, square: string | undefined, y: number) => {
      mark.visible = !!square;
      if (square) mark.position.copy(at(square, y));
    };
    place(this.marks.from, view.lastMove?.from, 0.002);
    place(this.marks.to, view.lastMove?.to, 0.002);
    place(this.marks.check, view.check, 0.003);
    place(this.marks.selected, view.selected, 0.004);
    place(this.marks.focus, view.focus, 0.006);
    let dots = 0;
    let rings = 0;
    for (const mesh of [...this.dots, ...this.rings]) mesh.visible = false;
    for (const square of view.targets) {
      const mesh = view.pieces.has(square) ? this.rings[rings++] : this.dots[dots++];
      if (!mesh) continue;
      mesh.visible = true;
      mesh.position.copy(at(square, 0.005));
    }
    if (view.targets.length && !this.stopPulse) this.stopPulse = stage.pulse(this.targetLook);
    else if (!view.targets.length && this.stopPulse) {
      this.stopPulse();
      this.stopPulse = undefined;
    }
    stage.invalidate();
  }

  dispose() {
    for (const list of this.geometries.values()) for (const geometry of list) geometry.dispose();
    for (const material of Object.values(this.materials)) material.dispose();
    this.stage.dispose();
  }

  private build(code: string): THREE.Group {
    let parts = this.geometries.get(code[1]);
    if (!parts) {
      parts = SHAPES[code[1]]();
      this.geometries.set(code[1], parts);
    }
    const body = new THREE.Group();
    for (const geometry of parts) {
      const mesh = new THREE.Mesh(geometry, this.materials[code[0] === 'w' ? 'w' : 'b']);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      body.add(mesh);
    }
    body.scale.setScalar(SCALE);
    // White looks up the board, black down it.
    // A knight stands a little sideways, so its head shows.
    body.rotation.y = (code[0] === 'b' ? Math.PI : 0) + (code[1] === 'n' ? 0.75 : 0);
    return body;
  }

  private remove(body: THREE.Group) {
    this.stage.unpickable(body);
    this.stage.animate(260, (t) => {
      body.scale.setScalar(SCALE * Math.max(1 - t, 0.001));
      body.position.y = TOP + t * 0.4;
    }, () => body.removeFromParent());
  }

  /** Turns the board to the viewer's side and writes the letters and numbers on the near edges. */
  private seat(flipped: boolean) {
    const { root } = this.stage;
    root.rotation.y = flipped ? Math.PI : 0;
    for (const old of root.children.filter((child) => child.userData.edge)) {
      old.removeFromParent();
      const mesh = old as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
    const side = flipped ? -1 : 1;
    for (let i = 0; i < 8; i++) {
      const letter = label(FILES[i], 0.34, '#e9c77b', 600);
      letter.position.set(i - 3.5, 0.001, side * 4.36);
      const number = label(String(i + 1), 0.34, '#e9c77b', 600);
      number.position.set(-side * 4.36, 0.001, 3.5 - i);
      for (const mesh of [letter, number]) {
        mesh.rotation.z = flipped ? Math.PI : 0;
        mesh.userData.edge = true;
        root.add(mesh);
      }
    }
  }
}
