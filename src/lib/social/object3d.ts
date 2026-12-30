import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

/**
 * Small 3D objects written as JSON inside one event ("Simple Nostr Objects", kind 33331). This reads
 * them; `objectScene` draws them. Everything here comes from strangers: an object is either whole or
 * not read at all, since a face past the end of its points would crash the drawing.
 */
export const OBJECT_3D = 33331;
/** Parts of a unit a position is counted in. */
export const TICKS = 120;
const REACH = 4096 * TICKS;
/** More than any relay takes for one event, and what a phone still draws. */
const MAX_TEXT = 4_000_000;
const MAX_POINTS = 200_000;
const MAX_FACES = 300_000;
const MAX_PARTS = 20_000;
/** Colours in the palette every object has unless it names its own. */
const BUILT_IN = 256;
const HEX64 = /^[0-9a-f]{64}$/;
const ADDRESS = /^33331:[0-9a-f]{64}:/;

export type Triple = [number, number, number];
export type Axis = 'x' | 'y' | 'z';
interface Beat { cycles: number; seconds: number; phase: number }
export type Motion = Beat & (
  | { move: 'turn'; axis: Axis }
  | { move: 'swing' | 'slide' | 'orbit'; axis: Axis; reach: number }
  | { move: 'lift'; axis: Axis; reach: number; dwell: number }
  | { move: 'path'; stops: [number, number, number, number][] }
);
export type ObjectRef = { by: 'address' | 'id'; value: string };
export interface ObjectPart { ref: number; at: Triple; turn: Triple; step: number }

export interface Object3D {
  name: string;
  unit: number;
  mode: 'solid' | 'points' | 'lines';
  /** In whole units, three numbers a point. */
  points: Float64Array;
  faces: Uint32Array;
  /** One palette place a point, or its own colour (0 to 1) in older objects. */
  colors: { indexes: number[] } | { rgb: number[] };
  faceColors?: number[];
  /** The object's own colours (0 to 255), or the event that holds them. */
  palette?: Triple[] | { pointer: string };
  opacity: number;
  pointSize?: number;
  glow?: { kind: 'light' | 'fog'; radius: number; strength: number };
  motions: Motion[];
  refs: ObjectRef[];
  parts: ObjectPart[];
  /** Objects it brings along, by address, not checked yet. */
  carried: Record<string, unknown>;
}

const whole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const triple = (value: unknown, min: number, max: number): value is Triple => Array.isArray(value) && value.length === 3 && value.every((part) => whole(part, min, max));

class Unreadable extends Error {}
function check(good: unknown): asserts good {
  if (!good) throw new Unreadable();
}

function readTicks(value: unknown, count: number): (Triple | undefined)[] {
  if (value === undefined) return [];
  check(Array.isArray(value));
  const ticks: (Triple | undefined)[] = [];
  for (const entry of value as unknown[]) {
    if (triple(entry, 0, TICKS - 1)) ticks.push(entry);
    else {
      // -N stands for N points on whole units.
      check(whole(entry, -count, -1) && ticks.length - entry <= count);
      for (let left = -entry; left > 0; left--) ticks.push(undefined);
    }
  }
  check(ticks.length === count);
  return ticks;
}

function readFaceColors(value: unknown, count: number, colors: number): number[] | undefined {
  if (value === undefined) return undefined;
  check(Array.isArray(value));
  const found: number[] = [];
  for (const entry of value as unknown[]) {
    if (whole(entry, 0, colors - 1)) found.push(entry);
    else {
      // -N repeats the colour before it N times.
      check(found.length && whole(entry, -count, -1) && found.length - entry <= count);
      const last = found[found.length - 1];
      for (let left = -entry; left > 0; left--) found.push(last);
    }
  }
  check(found.length === count);
  return found;
}

function readPalette(value: unknown): Object3D['palette'] {
  if (value === undefined || value === 'cyberspace-neon-256') return undefined;
  if (typeof value === 'string') {
    try {
      const { type } = nip19.decode(value);
      check(type === 'nevent' || type === 'naddr');
      return { pointer: value };
    } catch {
      throw new Unreadable();
    }
  }
  check(Array.isArray(value) && value.length >= 2 && value.length <= 256 && value.every((color) => triple(color, 0, 255)));
  return value as Triple[];
}

/** Motion is an extra: what can't be read stands still, and the object is drawn all the same. */
function readMotion(entry: unknown): Motion | undefined {
  if (!Array.isArray(entry)) return undefined;
  const [move, ...rest] = entry as unknown[];
  const beat = (cycles: unknown, seconds: unknown, phase: unknown): Beat | undefined =>
    whole(seconds, 1, 31_536_000) && whole(cycles, -2 * seconds, 2 * seconds) && cycles !== 0 && whole(phase, 0, 359) ? { cycles, seconds, phase } : undefined;
  if (move === 'path') {
    const [cycles, seconds, phase, ...stops] = rest;
    const time = beat(cycles, seconds, phase);
    const fits = stops.length >= 2 && stops.length <= 32 && stops.every((stop) => Array.isArray(stop) && stop.length === 4 && stop.slice(0, 3).every((part) => whole(part, -REACH, REACH)) && whole(stop[3], 1, 1000));
    return time && fits ? { move, ...time, stops: stops as [number, number, number, number][] } : undefined;
  }
  const [axis, ...numbers] = rest;
  if (axis !== 'x' && axis !== 'y' && axis !== 'z') return undefined;
  if (move === 'turn') {
    const time = numbers.length === 3 && beat(numbers[0], numbers[1], numbers[2]);
    return time ? { move, axis, ...time } : undefined;
  }
  if (move === 'lift') {
    const [reach, dwell] = numbers;
    const time = numbers.length === 5 && beat(numbers[2], numbers[3], numbers[4]);
    return time && whole(reach, -REACH, REACH) && reach !== 0 && whole(dwell, 0, 49) ? { move, axis, reach, dwell, ...time } : undefined;
  }
  if (move === 'swing' || move === 'slide' || move === 'orbit') {
    const [reach] = numbers;
    const time = numbers.length === 4 && beat(numbers[1], numbers[2], numbers[3]);
    return time && whole(reach, 1, move === 'swing' ? 180 : REACH) ? { move, axis, reach, ...time } : undefined;
  }
  return undefined;
}

function readRefs(value: unknown): ObjectRef[] {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.length <= MAX_PARTS);
  return (value as unknown[]).map((entry) => {
    check(Array.isArray(entry) && typeof entry[1] === 'string');
    const [name, target] = entry as [unknown, string];
    check(name === 'a' ? ADDRESS.test(target) : name === 'e' && HEX64.test(target));
    return { by: name === 'a' ? 'address' : 'id', value: target };
  });
}

function readParts(value: unknown, refs: number): ObjectPart[] {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.length <= MAX_PARTS);
  return (value as unknown[]).map((entry) => {
    check(Array.isArray(entry) && entry.length === 8);
    const [ref, x, y, z, a, b, c, step] = entry as unknown[];
    const at = [x, y, z];
    const turn = [a, b, c];
    check(whole(ref, 0, refs - 1) && triple(at, -REACH, REACH) && triple(turn, 0, 359) && whole(step, -84, 84));
    return { ref, at, turn, step };
  });
}

/** Reads an object's JSON, already parsed. Nothing when any part of its shape is wrong. */
export function readPayload(source: unknown): Object3D | undefined {
  try {
    check(isRecord(source));
    const { v, name, unit, mode, vertices, colors, faces } = source;
    check((v === 1 || v === 2) && typeof name === 'string' && whole(unit, 0, 84));
    check(mode === 'solid' || mode === 'points' || mode === 'lines');
    check(Array.isArray(vertices) && Array.isArray(colors) && Array.isArray(faces));
    const count = vertices.length;
    check(colors.length === count && count <= MAX_POINTS && faces.length <= MAX_FACES);

    const ticks = readTicks(source.ticks, count);
    const points = new Float64Array(count * 3);
    vertices.forEach((point: unknown, index) => {
      check(triple(point, -65_536, 65_536));
      for (let axis = 0; axis < 3; axis++) points[index * 3 + axis] = point[axis] + (ticks[index]?.[axis] ?? 0) / TICKS;
      // The first version counted away from the viewer.
      if (v === 1) points[index * 3 + 2] *= -1;
    });

    const palette = readPalette(source.palette);
    const size = Array.isArray(palette) ? palette.length : BUILT_IN;
    // Version 1, and the first weeks of version 2, wrote each colour out.
    const spelled = v === 1 || Array.isArray(colors[0]);
    const read: Object3D['colors'] = spelled
      ? { rgb: colors.flatMap((color: unknown) => {
        check(Array.isArray(color) && color.length === 3 && color.every((part) => typeof part === 'number' && Number.isFinite(part)));
        return (color as number[]).map((part) => Math.min(1, Math.max(0, part)));
      }) }
      : { indexes: colors.map((color: unknown) => { check(whole(color, 0, size - 1)); return color; }) };

    const corners = new Uint32Array(faces.length * 3);
    faces.forEach((face: unknown, index) => {
      check(triple(face, 0, count - 1) && face[0] !== face[1] && face[1] !== face[2] && face[0] !== face[2]);
      corners.set(face, index * 3);
    });

    const refs = readRefs(source.refs);
    const parts = readParts(source.parts, refs.length);
    const { opacity, pointsize, glow, anim, objects } = source;
    const [kind, radius, strength] = Array.isArray(glow) && glow.length === 3 ? glow as unknown[] : [];
    return {
      name: [...name].slice(0, 64).join('').trim(), unit, mode, points, faces: corners, colors: read, palette,
      faceColors: readFaceColors(source.facecolors, faces.length, size),
      opacity: whole(opacity, 0, 100) ? opacity / 100 : 1,
      pointSize: whole(pointsize, 0, REACH) ? pointsize : undefined,
      glow: (kind === 'light' || kind === 'fog') && whole(radius, 1, REACH) && whole(strength, 1, 100) ? { kind, radius, strength: strength / 100 } : undefined,
      motions: Array.isArray(anim) ? anim.slice(0, 4).flatMap((entry) => readMotion(entry) ?? []) : [],
      refs, parts, carried: isRecord(objects) ? objects : {},
    };
  } catch (error) {
    if (error instanceof Unreadable) return undefined;
    throw error;
  }
}

/** Hidden at a place in some game, or sold: its shape is encrypted and only its text can be read. */
export const isSealedObject = (event: Pick<NostrEvent, 'kind' | 'tags'>): boolean => event.kind === OBJECT_3D && event.tags.some(([name]) => name === 'encrypted');

/** By event id, so an event fetched again is still the same object and its drawing goes on. */
const known = new Map<string, Object3D | null>();
const MAX_KNOWN = 600;
export function readObject(event: Pick<NostrEvent, 'id' | 'kind' | 'tags' | 'content'>): Object3D | undefined {
  if (event.kind !== OBJECT_3D || isSealedObject(event) || event.content.length > MAX_TEXT) return undefined;
  let object = known.get(event.id);
  if (object === undefined) {
    let source: unknown;
    try {
      source = JSON.parse(event.content);
    } catch {
      source = undefined;
    }
    if (known.size >= MAX_KNOWN) known.clear();
    known.set(event.id, object = readPayload(source) ?? null);
  }
  return object ?? undefined;
}

/** The colours in an event an object names: one `c` tag each, in order. */
export function paletteOf(event: Pick<NostrEvent, 'tags'>): Triple[] | undefined {
  const values = event.tags.filter(([name]) => name === 'c').map(([, value]) => value ?? '');
  if (values.length < 2 || values.length > 256 || !values.every((value) => /^#[0-9a-f]{6}$/i.test(value))) return undefined;
  return values.map((value) => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as Triple);
}
