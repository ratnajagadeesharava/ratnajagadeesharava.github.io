import type { FloorFinish, RoomId } from '../plan/types';
import { UNIT8 } from '../plan/unit8';
import { DEFAULT_CEILING, FACE_IDS, defaultLayout } from './defaults';
import type { Layout, Piece, Shape } from './types';

const SHAPES: Shape[] = ['box', 'rounded', 'cylinder', 'lshape', 'bed'];
const FINISHES: FloorFinish[] = ['tile', 'wood', 'marble', 'cement'];
const ROOM_IDS = new Set<string>(UNIT8.rooms.map((r) => r.id));
const HEX = /^#[0-9a-fA-F]{6}$/;
const MAX_DIM = 12000;
const MAX_POS = 100000;
const MAX_ELEV = 5000;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hex = (x: unknown): string | null => (typeof x === 'string' && HEX.test(x) ? x.toLowerCase() : null);

function validatePiece(x: unknown): Piece | null {
  if (!isObj(x)) return null;
  const { id, name, shape } = x;
  if (typeof id !== 'string' || !id || typeof name !== 'string') return null;
  if (typeof shape !== 'string' || !SHAPES.includes(shape as Shape)) return null;
  const w = num(x.w);
  const d = num(x.d);
  const h = num(x.h);
  const px = num(x.x);
  const pz = num(x.z);
  if (w === null || d === null || h === null || px === null || pz === null) return null;
  if (w <= 0 || d <= 0 || h < 0) return null;
  const color = x.color === undefined ? '#888888' : hex(x.color);
  if (color === null) return null;
  const rot = x.rot === undefined ? 0 : num(x.rot);
  const elevation = x.elevation === undefined ? 0 : num(x.elevation);
  if (rot === null || elevation === null) return null;
  if (x.locked !== undefined && typeof x.locked !== 'boolean') return null;
  const p: Piece = {
    id,
    name,
    shape: shape as Shape,
    w: clamp(w, 1, MAX_DIM),
    d: clamp(d, 1, MAX_DIM),
    h: clamp(h, 0, MAX_ELEV),
    color,
    x: clamp(px, -MAX_POS, MAX_POS),
    z: clamp(pz, -MAX_POS, MAX_POS),
    rot: ((rot % 360) + 360) % 360,
    elevation: clamp(elevation, 0, MAX_ELEV),
    locked: x.locked === true,
  };
  if (x.arm !== undefined) {
    if (!isObj(x.arm)) return null;
    const aw = num(x.arm.w);
    const ad = num(x.arm.d);
    if (aw === null || ad === null || aw <= 0 || ad <= 0) return null;
    p.arm = { w: clamp(aw, 1, MAX_DIM), d: clamp(ad, 1, MAX_DIM) };
  }
  return p;
}

/** Shape-checks every field; clamps numbers; drops unknown face ids; migrates version-less input to version 1. */
export function validateLayout(x: unknown): Layout | null {
  if (!isObj(x)) return null;
  if (x.version !== undefined && x.version !== 1) return null;
  const base = defaultLayout(typeof x.name === 'string' && x.name ? x.name : 'Plan A');
  if (x.name !== undefined && typeof x.name !== 'string') return null;

  if (!Array.isArray(x.pieces)) return null;
  const pieces: Piece[] = [];
  const seen = new Set<string>();
  for (const raw of x.pieces) {
    const p = validatePiece(raw);
    if (!p || seen.has(p.id)) return null;
    seen.add(p.id);
    pieces.push(p);
  }

  const wallColors = { ...base.wallColors };
  if (x.wallColors !== undefined) {
    if (!isObj(x.wallColors)) return null;
    for (const [k, v] of Object.entries(x.wallColors)) {
      if (!FACE_IDS.has(k)) continue;
      const c = hex(v);
      if (c === null) return null;
      wallColors[k] = c;
    }
  }

  let ceilingColor = DEFAULT_CEILING;
  if (x.ceilingColor !== undefined) {
    const c = hex(x.ceilingColor);
    if (c === null) return null;
    ceilingColor = c;
  }

  const floors = { ...base.floors };
  if (x.floors !== undefined) {
    if (!isObj(x.floors)) return null;
    for (const [k, v] of Object.entries(x.floors)) {
      if (!ROOM_IDS.has(k)) continue;
      if (!isObj(v)) return null;
      const tint = hex(v.tint);
      if (typeof v.finish !== 'string' || !FINISHES.includes(v.finish as FloorFinish) || tint === null) return null;
      floors[k as RoomId] = { finish: v.finish as FloorFinish, tint };
    }
  }

  let sunAngle = base.sunAngle;
  if (x.sunAngle !== undefined) {
    const s = num(x.sunAngle);
    if (s === null) return null;
    sunAngle = ((s % 360) + 360) % 360;
  }
  if (x.units !== undefined && x.units !== 'imperial' && x.units !== 'metric') return null;

  return { version: 1, name: base.name, pieces, wallColors, ceilingColor, floors, sunAngle, units: x.units ?? 'imperial' };
}

export function exportLayout(l: Layout): Blob {
  return new Blob([JSON.stringify(l, null, 2)], { type: 'application/json' });
}

export function importLayout(text: string): Layout | null {
  try {
    return validateLayout(JSON.parse(text));
  } catch {
    return null;
  }
}

export interface Library {
  active: string;
  layouts: Record<string, Layout>;
}

const KEY = 'planner.v1';

function fresh(): Library {
  const l = defaultLayout();
  return { active: l.name, layouts: { [l.name]: l } };
}

export function loadLibrary(storage: Storage): { lib: Library; warning: string | null } {
  let raw: string | null;
  try {
    raw = storage.getItem(KEY);
  } catch {
    return { lib: fresh(), warning: 'Saved plans could not be read, so a fresh plan was started.' };
  }
  if (raw === null) return { lib: fresh(), warning: null };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { lib: fresh(), warning: 'Saved plans were unreadable, so a fresh plan was started.' };
  }
  if (!isObj(data) || !isObj(data.layouts)) {
    return { lib: fresh(), warning: 'Saved plans were not in the expected format, so a fresh plan was started.' };
  }
  const layouts: Record<string, Layout> = {};
  let dropped = 0;
  for (const [key, v] of Object.entries(data.layouts)) {
    const l = validateLayout(v);
    if (l) layouts[key] = l;
    else dropped++;
  }
  const keys = Object.keys(layouts);
  if (keys.length === 0) return { lib: fresh(), warning: 'No saved plan was valid, so a fresh plan was started.' };
  const active = typeof data.active === 'string' && data.active in layouts ? data.active : keys[0]!;
  return {
    lib: { active, layouts },
    warning: dropped ? `${dropped} saved plan${dropped > 1 ? 's were' : ' was'} invalid and dropped.` : null,
  };
}

export function saveLibrary(storage: Storage, lib: Library): void {
  storage.setItem(KEY, JSON.stringify({ active: lib.active, layouts: lib.layouts }));
}
