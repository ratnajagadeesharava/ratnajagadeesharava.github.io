import type { FloorFinish, Plan, RoomId } from '../plan/types';
import { FLOOR } from '../plan/floor';
import { DEFAULT_CEILING, defaultLayout, faceIds } from './defaults';
import { FRONT_SHAPES, MAX_ROUTES, MAX_ROUTE_NAME } from './types';
import type { Front, Layout, Material, Piece, Route, Shape } from './types';
import { MAX_HEIGHT_MM, MAX_LENGTH_MM } from '../units/length';

const SHAPES: Shape[] = ['box', 'rounded', 'cylinder', 'lshape', 'bed'];
const FINISHES: FloorFinish[] = ['tile', 'wood', 'marble', 'cement'];
const MATERIALS: Material[] = ['fabric', 'wood', 'metal', 'plain'];
const KINDS: Front['kind'][] = ['hinged', 'sliding', 'drawers'];
const HEX = /^#[0-9a-fA-F]{6}$/;
/** The same limits the piece form enforces, so nothing the form accepts is changed on load. */
const MAX_DIM = MAX_LENGTH_MM;
const MAX_POS = 100000;
const MAX_ELEV = MAX_HEIGHT_MM;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hex = (x: unknown): string | null => (typeof x === 'string' && HEX.test(x) ? x.toLowerCase() : null);

/** Collects what a repair pass had to change, for the load warning. */
interface Notes { repaired: string[] }

function validateFront(x: unknown, shape: Shape): Front | undefined {
  if (!isObj(x) || !FRONT_SHAPES.has(shape)) return undefined;
  if (typeof x.kind !== 'string' || !KINDS.includes(x.kind as Front['kind'])) return undefined;
  // a bed only has drawers underneath
  const kind = shape === 'bed' ? 'drawers' : (x.kind as Front['kind']);
  const f: Front = { kind };
  const leaves = num(x.leaves);
  if (kind === 'hinged' && leaves !== null) f.leaves = clamp(Math.round(leaves), 1, 4) as Front['leaves'];
  const depth = num(x.depth);
  if (kind === 'drawers' && depth !== null && depth > 0) f.depth = clamp(depth, 50, MAX_DIM);
  return f;
}

function validateRoute(x: unknown): Route | null {
  if (!isObj(x) || typeof x.id !== 'string' || !x.id || !isObj(x.from) || !isObj(x.to)) return null;
  const fx = num(x.from.x);
  const fz = num(x.from.z);
  const tx = num(x.to.x);
  const tz = num(x.to.z);
  if (fx === null || fz === null || tx === null || tz === null) return null;
  // the same bounds as piece positions; names as long as the panel's rename field allows
  const p = (v: number) => clamp(v, -MAX_POS, MAX_POS);
  const name = typeof x.name === 'string' && x.name ? x.name.slice(0, MAX_ROUTE_NAME) : 'Route';
  return { id: x.id, name, from: { x: p(fx), z: p(fz) }, to: { x: p(tx), z: p(tz) } };
}

function validatePiece(x: unknown): Piece | null {
  if (!isObj(x)) return null;
  const { shape } = x;
  if (typeof shape !== 'string' || !SHAPES.includes(shape as Shape)) return null;
  const w = num(x.w);
  const d = num(x.d);
  const h = num(x.h);
  const px = num(x.x);
  const pz = num(x.z);
  if (w === null || d === null || h === null || px === null || pz === null) return null;
  if (w <= 0 || d <= 0 || h < 0) return null;
  const rot = num(x.rot) ?? 0;
  const p: Piece = {
    id: typeof x.id === 'string' && x.id ? x.id : '',
    name: typeof x.name === 'string' ? x.name : 'Piece',
    shape: shape as Shape,
    w: clamp(w, 1, MAX_DIM),
    d: clamp(d, 1, MAX_DIM),
    h: clamp(h, 0, MAX_ELEV),
    color: hex(x.color) ?? '#888888',
    x: clamp(px, -MAX_POS, MAX_POS),
    z: clamp(pz, -MAX_POS, MAX_POS),
    rot: ((rot % 360) + 360) % 360,
    elevation: clamp(num(x.elevation) ?? 0, 0, MAX_ELEV),
    locked: x.locked === true,
  };
  if (isObj(x.arm)) {
    const aw = num(x.arm.w);
    const ad = num(x.arm.d);
    if (aw !== null && ad !== null && aw > 0 && ad > 0) p.arm = { w: clamp(aw, 1, MAX_DIM), d: clamp(ad, 1, MAX_DIM) };
  }
  const front = validateFront(x.front, p.shape);
  if (front) p.front = front;
  if (x.glow === true) p.glow = true;
  if (typeof x.material === 'string' && MATERIALS.includes(x.material as Material)) p.material = x.material as Material;
  return p;
}

function repairLayout(x: unknown, notes: Notes, plan: Plan): Layout | null {
  if (!isObj(x)) return null;
  const fix = (what: string) => notes.repaired.push(what);
  const base = defaultLayout(typeof x.name === 'string' && x.name ? x.name : 'Plan A', plan);
  const faces = faceIds(plan);
  const roomIds = new Set<string>(plan.rooms.map((r) => r.id));
  if (x.name !== undefined && typeof x.name !== 'string') fix('name');
  if (x.version !== undefined && x.version !== 1 && x.version !== 2) fix('version');

  const pieces: Piece[] = [];
  const seen = new Set<string>();
  if (x.pieces !== undefined && !Array.isArray(x.pieces)) fix('pieces');
  for (const raw of Array.isArray(x.pieces) ? x.pieces : []) {
    const p = validatePiece(raw);
    if (!p) {
      fix('a piece was dropped');
      continue;
    }
    if (!p.id || seen.has(p.id)) {
      const stem = p.id || 'piece';
      let n = 2;
      while (seen.has(`${stem}-${n}`)) n++;
      p.id = `${stem}-${n}`;
      fix('a piece id was reassigned');
    }
    seen.add(p.id);
    pieces.push(p);
  }

  const wallColors = { ...base.wallColors };
  if (x.wallColors !== undefined && !isObj(x.wallColors)) fix('wall colours');
  if (isObj(x.wallColors)) {
    for (const [k, v] of Object.entries(x.wallColors)) {
      if (!faces.has(k)) continue;
      const c = hex(v);
      if (c === null) fix('a wall colour');
      else wallColors[k] = c;
    }
  }

  let ceilingColor = DEFAULT_CEILING;
  if (x.ceilingColor !== undefined) {
    const c = hex(x.ceilingColor);
    if (c === null) fix('ceiling colour');
    else ceilingColor = c;
  }

  const floors = { ...base.floors };
  if (x.floors !== undefined && !isObj(x.floors)) fix('floors');
  if (isObj(x.floors)) {
    for (const [k, v] of Object.entries(x.floors)) {
      if (!roomIds.has(k)) continue;
      const tint = isObj(v) ? hex(v.tint) : null;
      if (!isObj(v) || typeof v.finish !== 'string' || !FINISHES.includes(v.finish as FloorFinish) || tint === null) {
        fix('a floor');
        continue;
      }
      floors[k as RoomId] = { finish: v.finish as FloorFinish, tint };
    }
  }

  let sunAngle = base.sunAngle;
  if (x.sunAngle !== undefined) {
    const s = num(x.sunAngle);
    if (s === null) fix('sun angle');
    else sunAngle = ((s % 360) + 360) % 360;
  }
  let units: Layout['units'] = 'imperial';
  if (x.units === 'imperial' || x.units === 'metric') units = x.units;
  else if (x.units !== undefined) fix('units');

  const routes: Route[] = [];
  const routeIds = new Set<string>();
  if (x.routes !== undefined && !Array.isArray(x.routes)) fix('routes');
  for (const raw of Array.isArray(x.routes) ? x.routes : []) {
    const r = validateRoute(raw);
    if (!r || routeIds.has(r.id) || routes.length >= MAX_ROUTES) {
      fix('a route was dropped');
      continue;
    }
    routeIds.add(r.id);
    routes.push(r);
  }

  return { version: 2, name: base.name, pieces, wallColors, ceilingColor, floors, sunAngle, units, routes };
}

/**
 * Repairs per field; null only when the input is not an object. Migrates version-less and version 1
 * input to version 2. Wall colours and floors are kept for the plan's faces and rooms (the whole floor
 * unless a page runs on another plan).
 */
export function validateLayout(x: unknown, plan: Plan = FLOOR): Layout | null {
  return repairLayout(x, { repaired: [] }, plan);
}

export function exportLayout(l: Layout): Blob {
  return new Blob([JSON.stringify(l, null, 2)], { type: 'application/json' });
}

export function importLayout(text: string, plan: Plan = FLOOR): Layout | null {
  try {
    return validateLayout(JSON.parse(text), plan);
  } catch {
    return null;
  }
}

export interface Library {
  active: string;
  layouts: Record<string, Layout>;
}

/** The floor page's saved layouts; another page keeps its own under its own key (its backup is `<key>.bak`). */
export const LIBRARY_KEY = 'planner.v1';

function fresh(plan: Plan): Library {
  const l = defaultLayout('Plan A', plan);
  return { active: l.name, layouts: { [l.name]: l } };
}

export function loadLibrary(storage: Storage, plan: Plan = FLOOR, key = LIBRARY_KEY): { lib: Library; warning: string | null } {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { lib: fresh(plan), warning: 'Saved plans could not be read, so a fresh plan was started.' };
  }
  if (raw === null) return { lib: fresh(plan), warning: null };

  const backup = () => {
    try {
      storage.setItem(`${key}.bak`, raw!);
    } catch {
      /* best effort */
    }
  };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    backup();
    return { lib: fresh(plan), warning: 'Saved plans were unreadable, so a fresh plan was started. The old data was kept as a backup.' };
  }
  if (!isObj(data) || !isObj(data.layouts)) {
    backup();
    return { lib: fresh(plan), warning: 'Saved plans were not in the expected format, so a fresh plan was started. The old data was kept as a backup.' };
  }
  const layouts: Record<string, Layout> = {};
  const notes: Notes = { repaired: [] };
  let dropped = 0;
  for (const [name, v] of Object.entries(data.layouts)) {
    const l = name === '__proto__' ? null : repairLayout(v, notes, plan);
    if (l) layouts[name] = l;
    else dropped++;
  }
  const keys = Object.keys(layouts);
  const changed = dropped > 0 || notes.repaired.length > 0;
  if (changed) backup();
  const parts: string[] = [];
  if (dropped) parts.push(`${dropped} saved plan${dropped > 1 ? 's were' : ' was'} invalid and dropped`);
  if (notes.repaired.length) parts.push(`some saved values were repaired (${[...new Set(notes.repaired)].join(', ')})`);
  const warning = parts.length ? `${parts.join('; ')}. The old data was kept as a backup.` : null;
  if (keys.length === 0) return { lib: fresh(plan), warning: warning ?? 'No saved plan was found, so a fresh plan was started.' };
  const active = typeof data.active === 'string' && Object.hasOwn(layouts, data.active) ? data.active : keys[0]!;
  return { lib: { active, layouts }, warning };
}

/** Returns an error message, or null on success. Never throws. */
export function saveLibrary(storage: Storage, lib: Library, key = LIBRARY_KEY): string | null {
  try {
    storage.setItem(key, JSON.stringify({ active: lib.active, layouts: lib.layouts }));
    return null;
  } catch (e) {
    return `Could not save: ${e instanceof Error ? e.message : 'storage unavailable'}`;
  }
}
