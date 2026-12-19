import * as THREE from 'three';

import { BoardStage, Dice, glow, label, pawn, slab, wood, compact } from './stage';

export interface LudoPiece {
  player: number;
  token: number;
  /** Where it stands, in grid units (column, row) of the 15 by 15 board. */
  at: [number, number];
  /** Still waiting in its base. */
  home: boolean;
  /** The viewer may move it now. */
  movable: boolean;
}

export interface LudoView {
  pieces: LudoPiece[];
  /** The player colour of each of the four seats (grey where nobody sits). */
  seatColors: string[];
  playerColors: string[];
  /** The shared track as [row, column], and the squares on it that are safe. */
  track: [number, number][];
  safe: number[];
  /** Each seat's last stretch as [row, column]. */
  stretches: [number, number][][];
  /** The middle of each seat's base (column, row). */
  bases: [number, number][];
  dice?: number[];
  /** Changes with every move. */
  step: string;
  /** The piece (of the viewer) the keyboard is on. */
  focus?: number;
}

const point = (column: number, row: number, y = 0) => new THREE.Vector3(column - 7.5, y, row - 7.5);
const gloss = (color: string) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.25 });

/** Ludo on a lacquered board: raised bases, a tiled track, and pawns that hop to their squares. */
export class LudoScene {
  readonly stage: BoardStage;
  /** One of the viewer's movable pieces was tapped. */
  onPiece?: (token: number) => void;

  private readonly pawns = new Map<string, THREE.Group>();
  private readonly ringLook = glow('#38bdf8', 0.95);
  private readonly dice: Dice;
  private built = false;
  private stopPulse?: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new BoardStage(canvas, { fov: 34, position: compact() ? [0, 27.6, 7] : [0, 27.6, 16.9], target: [0, 0, 0.5], aspect: compact() ? 1.04 : 1.25, reach: 11, fit: [16.4, 16.4, 1] });
    const frame = slab(16.4, 16.4, 0.6, 0.5, wood('#5d3a22', '#1f0f07', 13));
    frame.position.y = -0.02;
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(15, 15), new THREE.MeshStandardMaterial({ color: '#f5efe2', roughness: 0.9 }));
    felt.rotation.x = -Math.PI / 2;
    felt.receiveShadow = true;
    this.stage.root.add(frame, felt);
    this.dice = new Dice(this.stage, 1, 1);
    this.dice.group.position.y = 0.12;
    this.stage.root.add(this.dice.group);
    this.stage.onPick = (pick) => pick && this.onPiece?.(Number(pick));
  }

  update(view: LudoView) {
    const { stage } = this;
    if (!this.built) {
      this.built = true;
      this.build(view);
    }
    // Pieces sharing a square stand side by side.
    const crowd = new Map<string, number>();
    let pulsing = false;
    for (const piece of view.pieces) {
      const key = `${piece.player}:${piece.token}`;
      const spot = `${piece.at[0]},${piece.at[1]}`;
      const before = crowd.get(spot) ?? 0;
      crowd.set(spot, before + 1);
      const to = point(piece.at[0] + before * 0.3, piece.at[1] - before * 0.12, piece.home ? 0.23 : 0.07);
      let body = this.pawns.get(key);
      if (!body) {
        body = this.piece(view.playerColors[piece.player]);
        body.position.copy(to);
        this.pawns.set(key, body);
        stage.root.add(body);
      } else {
        stage.move(body, to, 520, 0.9);
      }
      body.children[1].visible = piece.movable;
      body.children[2].visible = piece.movable && view.focus === piece.token;
      if (piece.movable) {
        pulsing = true;
        stage.pickable(body, String(piece.token));
      } else {
        stage.unpickable(body);
      }
    }
    if (pulsing && !this.stopPulse) this.stopPulse = stage.pulse(this.ringLook);
    else if (!pulsing && this.stopPulse) {
      this.stopPulse();
      this.stopPulse = undefined;
    }
    this.dice.show(view.dice, [[0, 0]], view.step);
    stage.invalidate();
  }

  dispose() {
    this.stage.dispose();
  }

  private piece(color: string): THREE.Group {
    const body = new THREE.Group();
    const mesh = new THREE.Mesh(pawn(0.34, 0.95), gloss(color));
    mesh.castShadow = true;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.6, 36), this.ringLook);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.012;
    const focus = new THREE.Mesh(new THREE.RingGeometry(0.64, 0.72, 36), glow('#ffffff', 0.95));
    focus.rotation.x = -Math.PI / 2;
    focus.position.y = 0.014;
    // A wider, unseen body: easier to hit with a finger.
    const reach = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.1, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    reach.position.y = 0.55;
    body.add(mesh, ring, focus, reach);
    return body;
  }

  private build(view: LudoView) {
    const { root } = this.stage;
    const white = new THREE.MeshPhysicalMaterial({ color: '#fbf8f1', roughness: 0.4, clearcoat: 0.5 });
    const looks = view.seatColors.map(gloss);
    const tile = new THREE.BoxGeometry(0.94, 0.07, 0.94);
    const cell = (row: number, column: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(tile, material);
      mesh.position.copy(point(column + 0.5, row + 0.5, 0.035));
      mesh.receiveShadow = true;
      root.add(mesh);
    };

    view.track.forEach(([row, column], square) => {
      const startOf = square % 13 === 0 ? square / 13 : -1;
      cell(row, column, startOf === -1 ? white : looks[startOf]);
      if (view.safe.includes(square) && startOf === -1) {
        const star = label('★', 0.7, '#b8b2a7');
        star.position.copy(point(column + 0.5, row + 0.5, 0.072));
        root.add(star);
      }
    });
    view.stretches.forEach((cells, seat) => cells.forEach(([row, column]) => cell(row, column, looks[seat])));

    view.bases.forEach(([x, y], seat) => {
      const base = slab(5.8, 5.8, 0.22, 0.5, looks[seat]);
      base.position.copy(point(x, y, 0.2));
      const pad = slab(4.4, 2.9, 0.06, 0.7, white);
      pad.castShadow = false;
      pad.position.copy(point(x, y, 0.23));
      root.add(base, pad);
    });

    // The middle: four wedges, one in each seat's colour, rising to a low peak.
    const wedges: [number, number, number, number][] = [[6, 6, 6, 9], [6, 6, 9, 6], [9, 6, 9, 9], [6, 9, 9, 9]];
    wedges.forEach(([x1, y1, x2, y2], seat) => {
      const geometry = new THREE.BufferGeometry().setFromPoints([point(x1, y1, 0.07), point(7.5, 7.5, 0.1), point(x2, y2, 0.07)]);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color: view.seatColors[seat], roughness: 0.35, clearcoat: 0.7, side: THREE.DoubleSide }));
      mesh.receiveShadow = true;
      root.add(mesh);
    });
  }
}
