import * as THREE from 'three';

import { BoardStage, compact, glow, label, slab, wood } from './stage';

export interface HokmSeat {
  color: string;
  /** The player's number, as shown on their chip. */
  number: number;
  turn: boolean;
  /** The card lying in front of this seat. */
  card?: string;
  /** The card belongs to the trick before, shown until the next one starts. */
  old: boolean;
  /** This seat took that trick. */
  won: boolean;
}

export interface HokmView {
  /** The four seats as the viewer sees them: near, left, far, right. */
  seats: HokmSeat[];
  /** Tricks taken, like "7 : 2", and what the two numbers are. */
  score: string;
  caption: string;
  trump?: string;
  /** The viewer's own cards, in order. */
  hand: string[];
  /** The ones that may be played now. */
  playable: string[];
  /** It is the viewer's turn: cards that may not be played are greyed. */
  choosing: boolean;
  /** The card the keyboard is on. */
  focus?: string;
}

const SYMBOLS: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const FONT = 'Inter, system-ui, "Segoe UI Symbol", sans-serif';
const red = (suit: string) => suit === 'H' || suit === 'D';
/** Width and height of a card. */
const CARD: [number, number] = [1, 1.45];
/** How much larger a card on the table is. */
const PLAYED = compact() ? 1.5 : 1.3;
/** How round a card's corners are, in the dots of its picture. */
const CORNER = 24;
/** The middle of the table, from front to back. */
const MIDDLE = -1.4;
/** Where each seat's card lies, where it comes from, how it is turned, and where the seat's chip is. */
const SPOTS: [number, number][] = [[0, MIDDLE + 1.8], [-2.7, MIDDLE], [0, MIDDLE - 1.8], [2.7, MIDDLE]];
const DOORS: [number, number][] = [[0, MIDDLE + 5], [-6.4, MIDDLE], [0, MIDDLE - 5], [6.4, MIDDLE]];
const TURNS = [0.05, 0.24, -0.07, -0.2];
const CHIPS: [number, number][] = [[0, MIDDLE + 3.25], [-4.15, MIDDLE], [0, MIDDLE - 3.25], [4.15, MIDDLE]];

function sheet(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void, round = 0): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context) {
    if (round) {
      context.beginPath();
      context.roundRect(0, 0, width, height, round);
      context.clip();
    }
    draw(context);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A flat card-shaped piece, `margin` larger than a card of that `scale` all round. */
function outline(scale: number, margin: number): THREE.ShapeGeometry {
  const [w, h] = [(CARD[0] * scale) / 2 + margin, (CARD[1] * scale) / 2 + margin];
  const r = (CORNER / 256) * CARD[0] * scale + margin;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r);
  shape.quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h);
  shape.quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r);
  shape.quadraticCurveTo(-w, -h, -w + r, -h);
  return new THREE.ShapeGeometry(shape, 6);
}

/** The face of a card: rank and suit in two corners, the suit large in the middle. */
function faceOf(card: string): THREE.CanvasTexture {
  const [rank, suit] = [card[0] === 'T' ? '10' : card[0], card[1]];
  const sign = SYMBOLS[suit] + '\uFE0E';
  return sheet(256, 372, (context) => {
    context.fillStyle = '#fdfbf5';
    context.fillRect(0, 0, 256, 372);
    context.strokeStyle = '#cfc8b8';
    context.lineWidth = 6;
    context.beginPath();
    context.roundRect(3, 3, 250, 366, CORNER - 3);
    context.stroke();
    context.fillStyle = red(suit) ? '#d11f2a' : '#1b1917';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const corner = () => {
      context.font = `800 ${rank.length > 1 ? 62 : 74}px ${FONT}`;
      context.fillText(rank, 46, 52);
      context.font = `400 58px ${FONT}`;
      context.fillText(sign, 46, 116);
    };
    corner();
    context.save();
    context.translate(256, 372);
    context.rotate(Math.PI);
    corner();
    context.restore();
    context.font = `400 ${rank === 'A' ? 190 : 150}px ${FONT}`;
    context.fillText(sign, 128, 196);
  }, CORNER);
}

/** The back of every card: honey diamonds on deep green. */
function backOf(): THREE.CanvasTexture {
  return sheet(256, 372, (context) => {
    context.fillStyle = '#14402f';
    context.fillRect(0, 0, 256, 372);
    context.strokeStyle = '#e0a526';
    context.lineWidth = 3;
    for (let line = -372; line < 628; line += 34) {
      context.beginPath();
      context.moveTo(line, 0);
      context.lineTo(line + 372, 372);
      context.moveTo(line + 372, 0);
      context.lineTo(line, 372);
      context.stroke();
    }
    context.strokeStyle = '#f7f1e3';
    context.lineWidth = 30;
    context.beginPath();
    context.roundRect(0, 0, 256, 372, CORNER);
    context.stroke();
  }, CORNER);
}

/** Hokm at a card table: felt, the trick in the middle, and the viewer's hand fanned along the near edge. */
export class HokmScene {
  readonly stage: BoardStage;
  /** One of the viewer's playable cards was tapped. */
  onCard?: (card: string) => void;

  private readonly shape = new THREE.BoxGeometry(CARD[0], 0.014, CARD[1]);
  private readonly edge = new THREE.MeshBasicMaterial({ visible: false });
  private readonly back = new THREE.MeshStandardMaterial({ map: backOf(), roughness: 0.55, alphaTest: 0.5 });
  private readonly faces = new Map<string, THREE.MeshStandardMaterial>();
  private readonly table = new Map<string, THREE.Mesh>();
  private readonly hand = new Map<string, THREE.Mesh>();
  private readonly rings: THREE.Mesh[] = [];
  private readonly chips: THREE.Mesh[] = [];
  private readonly ringLook = glow('#fbbf24', 0.9);
  private readonly wonMark: THREE.Mesh;
  private readonly focusMark: THREE.Mesh;
  private readonly plaque: THREE.Mesh;
  private readonly lean: number;
  private readonly small: boolean;
  private readonly size: number;
  /** Where the lower edge of the viewer's hand is. */
  private readonly near: number;
  private stopPulse?: () => void;
  private written = '';
  private trump?: string;
  private emblem?: THREE.Group;
  private numbered = false;
  private first = true;

  constructor(canvas: HTMLCanvasElement) {
    const small = compact();
    const position: [number, number, number] = small ? [0, 16, 4.6] : [0, 15, 9];
    this.stage = new BoardStage(canvas, { fov: 34, position, target: [0, 0, 0], aspect: small ? 0.83 : 1.42, reach: 9, fit: [12.3, small ? 14.8 : 11.6, 0.5] });
    this.small = small;
    // The hand leans back until it faces the camera.
    this.lean = Math.atan2(position[2], position[1]) + 0.06;
    // On a phone the hand is two rows of big cards under the table.
    this.size = small ? 2.25 : 1.22;
    this.near = small ? 8.3 : 5.3;
    const { root } = this.stage;
    root.position.z = small ? -1.05 : 0.3;

    const rim = slab(12.8, 9.6, 0.6, 1.5, wood('#5b351d', '#1c0e06', 17, { roughness: 0.42 }));
    rim.position.set(0, -0.02, MIDDLE);
    const inlay = slab(11.86, 8.66, 0.05, 1.12, new THREE.MeshStandardMaterial({ color: '#d9a441', roughness: 0.35, metalness: 0.6 }));
    inlay.position.set(0, 0.012, MIDDLE);
    inlay.castShadow = false;
    const felt = slab(11.7, 8.5, 0.06, 1.05, new THREE.MeshStandardMaterial({ color: '#12704a', roughness: 1 }));
    felt.position.set(0, 0.03, MIDDLE);
    felt.castShadow = false;
    root.add(rim, inlay, felt);

    CHIPS.forEach(([x, z]) => {
      const chip = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.12, 40), new THREE.MeshPhysicalMaterial({ color: '#888888', roughness: 0.35, clearcoat: 0.7 }));
      chip.position.set(x, 0.09, z);
      chip.castShadow = true;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.62, 40), this.ringLook);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.036, z);
      ring.visible = false;
      this.chips.push(chip);
      this.rings.push(ring);
      root.add(chip, ring);
    });

    this.wonMark = new THREE.Mesh(outline(PLAYED, 0.12), glow('#fbbf24', 0.85));
    this.wonMark.rotation.order = 'YXZ';
    this.wonMark.rotation.x = -Math.PI / 2;
    this.focusMark = new THREE.Mesh(outline(this.size, 0.09), glow('#38bdf8', 0.95));
    this.focusMark.rotation.x = this.lean - Math.PI / 2;
    this.plaque = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.8), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    this.plaque.rotation.x = -Math.PI / 2;
    this.plaque.position.set(0, 0.05, MIDDLE);
    for (const mark of [this.wonMark, this.focusMark, this.plaque]) {
      mark.visible = false;
      root.add(mark);
    }

    this.stage.onPick = (pick) => pick && this.onCard?.(pick);
  }

  update(view: HokmView) {
    const { stage } = this;
    const { root } = stage;
    const sudden = this.first;
    this.first = false;

    this.write(view.score, view.caption);
    if (view.trump !== this.trump) {
      this.trump = view.trump;
      if (this.emblem) root.remove(this.emblem);
      this.emblem = undefined;
      if (view.trump) {
        // The trump suit, faintly, in the two free corners of the felt.
        this.emblem = new THREE.Group();
        for (const side of [-1, 1]) {
          const sign = label(SYMBOLS[view.trump] + '\uFE0E', 1.5, red(view.trump) ? 'rgba(255, 170, 170, 0.5)' : 'rgba(255, 255, 255, 0.34)', 400);
          sign.position.set(side * 4.6, 0.04, MIDDLE - side * 3.1);
          this.emblem.add(sign);
        }
        root.add(this.emblem);
      }
    }

    // The trick on the table.
    const lying = new Set<string>();
    this.wonMark.visible = false;
    view.seats.forEach((seat, index) => {
      this.rings[index].visible = seat.turn;
      (this.chips[index].material as THREE.MeshPhysicalMaterial).color.set(seat.color);
      if (!this.numbered) {
        const number = label(String(seat.number), 0.5, '#1c1917', 800);
        number.position.copy(this.chips[index].position).setY(0.152);
        root.add(number);
      }
      if (!seat.card) return;
      const key = `${index}:${seat.card}`;
      lying.add(key);
      const [x, z] = SPOTS[index];
      const to = new THREE.Vector3(x, 0.05 + index * 0.004, z);
      if (!this.table.has(key)) {
        // The viewer's own card leaves the hand; anyone else's comes in from their side.
        let mesh = index === 0 ? this.hand.get(seat.card) : undefined;
        if (mesh) {
          this.hand.delete(seat.card);
          stage.unpickable(mesh);
        } else {
          mesh = this.card(seat.card);
          mesh.position.set(DOORS[index][0], 0.6, DOORS[index][1]);
          mesh.scale.setScalar(PLAYED);
          root.add(mesh);
        }
        this.table.set(key, mesh);
        const card = mesh;
        const from = { lean: card.rotation.x, turn: card.rotation.y, size: card.scale.x };
        const settle = (t: number) => {
          card.rotation.x = from.lean * (1 - t);
          card.rotation.y = from.turn + (TURNS[index] - from.turn) * t;
          card.scale.setScalar(from.size + (PLAYED - from.size) * t);
        };
        if (sudden) {
          card.position.copy(to);
          settle(1);
        } else {
          stage.animate(460, settle);
          stage.move(card, to, 460, 0.8);
        }
      }
      this.face(seat.card).color.set(seat.old && !seat.won ? '#9a9a9a' : '#ffffff');
      if (seat.old && seat.won) {
        this.wonMark.position.set(x, 0.044, z);
        this.wonMark.rotation.y = TURNS[index];
        this.wonMark.visible = true;
      }
    });
    this.numbered = true;
    for (const [key, mesh] of this.table) {
      if (lying.has(key)) continue;
      this.table.delete(key);
      root.remove(mesh);
    }

    // The viewer's hand, fanned along the near edge.
    const held = new Set(view.hand);
    for (const [card, mesh] of this.hand) {
      if (held.has(card)) continue;
      this.hand.delete(card);
      stage.unpickable(mesh);
      root.remove(mesh);
    }
    const height = CARD[1] * this.size;
    // On a phone a full hand takes two rows: the first half behind, the rest in front of it.
    const behind = this.small && view.hand.length > 7 ? Math.ceil(view.hand.length / 2) : 0;
    const up = new THREE.Vector3(0, Math.sin(this.lean), -Math.cos(this.lean));
    const out = new THREE.Vector3(0, Math.cos(this.lean), Math.sin(this.lean));
    this.focusMark.visible = false;
    view.hand.forEach((card, index) => {
      const can = view.playable.includes(card);
      const back = index < behind;
      const row = back ? behind : view.hand.length - behind;
      const place = back ? index : index - behind;
      const span = Math.min(10.6, (row - 1) * CARD[0] * this.size * 0.74);
      const x = row > 1 ? -span / 2 + (span * place) / (row - 1) : 0;
      const rise = height / 2 + (back ? height * 0.56 : 0) + (can ? 0.3 : 0) + (view.focus === card ? 0.25 : 0);
      const to = new THREE.Vector3(x, 0.12, this.near).addScaledVector(up, rise).addScaledVector(out, index * 0.014);
      let mesh = this.hand.get(card);
      if (!mesh) {
        mesh = this.card(card);
        mesh.rotation.x = this.lean;
        mesh.scale.setScalar(this.size);
        mesh.position.copy(sudden ? to : new THREE.Vector3(0, 0.4, MIDDLE));
        this.hand.set(card, mesh);
        root.add(mesh);
      }
      stage.move(mesh, to, 380, 0);
      this.face(card).color.set(view.choosing && !can ? '#a3a3a3' : '#ffffff');
      if (can) stage.pickable(mesh, card);
      else stage.unpickable(mesh);
      if (view.focus === card) {
        this.focusMark.position.copy(to).addScaledVector(out, -0.007);
        this.focusMark.visible = true;
      }
    });

    const waiting = view.seats.some((seat) => seat.turn);
    if (waiting && !this.stopPulse) this.stopPulse = stage.pulse(this.ringLook);
    else if (!waiting && this.stopPulse) {
      this.stopPulse();
      this.stopPulse = undefined;
    }
    stage.invalidate();
  }

  dispose() {
    this.stopPulse?.();
    for (const face of this.faces.values()) {
      face.map?.dispose();
      face.dispose();
    }
    this.stage.dispose();
  }

  private face(card: string): THREE.MeshStandardMaterial {
    let face = this.faces.get(card);
    if (!face) {
      face = new THREE.MeshStandardMaterial({ map: faceOf(card), roughness: 0.5, alphaTest: 0.5 });
      this.faces.set(card, face);
    }
    return face;
  }

  private card(card: string): THREE.Mesh {
    const { edge } = this;
    const mesh = new THREE.Mesh(this.shape, [edge, edge, this.face(card), this.back, edge, edge]);
    mesh.castShadow = true;
    return mesh;
  }

  /** The score in the middle of the felt. */
  private write(score: string, caption: string) {
    if (`${score}|${caption}` === this.written) return;
    this.written = `${score}|${caption}`;
    const material = this.plaque.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.map = sheet(512, 256, (context) => {
      context.fillStyle = 'rgba(0, 0, 0, 0.32)';
      context.beginPath();
      context.roundRect(96, 40, 320, 176, 44);
      context.fill();
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#ffffff';
      context.font = `800 84px ${FONT}`;
      context.fillText(score, 256, 112);
      context.fillStyle = 'rgba(255, 255, 255, 0.8)';
      context.font = `500 36px ${FONT}`;
      context.fillText(caption, 256, 178);
    });
    material.needsUpdate = true;
    this.plaque.visible = true;
  }
}
