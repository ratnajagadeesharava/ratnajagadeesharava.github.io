/**
 * A staircase's layout in its well (pure plan geometry, in mm): the two flights, the mid landing,
 * and the part nobody stands on at floor level (the flights and the mid landing), which the fit
 * check, Walk and Drive treat as solid. The core's look (render/core.ts) draws it.
 */
import type { Vec2 } from './types';

/** Stair dimensions (mm). */
export const RISER = 150;
export const TREAD = 280;
/** Gap between the two flights, where the handrail runs. */
const STAIR_GAP = 100;
/** The floor at the door end is at least this deep (mm): room to stand at the stair door. */
export const STAIR_STAND = 900;

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
export interface Tread extends Rect {
  /** Top of the step (mm). */
  y: number;
}
export interface Flight {
  risers: number;
  /** Actual riser height (mm): half the ceiling over the riser count, ~150. */
  rise: number;
  tread: number;
  /** Risers − 1 treads; the last riser lands on the landing (or the floor above). */
  treads: Tread[];
  /** Plan points of the flight's nosing line start and end (mm), with heights. */
  from: { p: Vec2; y: number };
  to: { p: Vec2; y: number };
}
export interface StairLayout {
  flights: [Flight, Flight];
  landing: Rect & { y: number };
  /**
   * The flights and the mid landing: the whole well but the floor at the door end (from the floor
   * end to the first tread, at least STAIR_STAND deep). Solid to the fit check, Walk and Drive.
   */
  solid: Rect;
}

interface Box2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
function bounds(poly: Vec2[]): Box2 {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/**
 * The stair in a well: the long side of the poly's bounding box is the run. The flights sit
 * side by side across the short side with a 100 mm gap; a floor landing at one end and the mid
 * landing at the other, each as deep as a flight is wide (at most a quarter of the run).
 * The floor landing is at the end nearer the stair's `door` midpoint if it has one, otherwise
 * at the low end (min x or min z).
 */
export function stairFlights(poly: Vec2[], ceiling: number, door?: { a: Vec2; b: Vec2 }): StairLayout {
  const b = bounds(poly);
  const alongX = b.maxX - b.minX > b.maxZ - b.minZ;
  const [uMin, uMax, vMin, vMax] = alongX ? [b.minX, b.maxX, b.minZ, b.maxZ] : [b.minZ, b.maxZ, b.minX, b.maxX];
  const L = uMax - uMin;
  const W = vMax - vMin;
  let dir = 1;
  if (door) {
    const m = { x: (door.a.x + door.b.x) / 2, z: (door.a.z + door.b.z) / 2 };
    const u = alongX ? m.x : m.z;
    if (Math.abs(u - uMax) < Math.abs(u - uMin)) dir = -1;
  }
  const uFloor = dir > 0 ? uMin : uMax;
  /** s = distance along the run from the floor end. */
  const at = (s: number, v: number): Vec2 => {
    const u = uFloor + dir * s;
    return alongX ? { x: u, z: v } : { x: v, z: u };
  };
  const rectOf = (s0: number, s1: number, v0: number, v1: number): Rect => {
    const p = at(s0, v0);
    const q = at(s1, v1);
    return { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), z0: Math.min(p.z, q.z), z1: Math.max(p.z, q.z) };
  };

  const half = ceiling / 2;
  const fw = (W - STAIR_GAP) / 2;
  const D = Math.min(fw, L / 4);
  const target = Math.max(2, Math.round(half / RISER));
  const fit = Math.floor((L - 2 * D) / TREAD) + 1;
  const n = Math.max(2, Math.min(target, fit));
  const rise = half / n;
  const sLand = L - D;
  const s0 = sLand - (n - 1) * TREAD;
  const lane1: [number, number] = [vMin, vMin + fw];
  const lane2: [number, number] = [vMax - fw, vMax];
  const vRail = (vMin + vMax) / 2;

  const up: Tread[] = [];
  const down: Tread[] = [];
  for (let k = 1; k < n; k++) {
    up.push({ ...rectOf(s0 + (k - 1) * TREAD, s0 + k * TREAD, lane1[0], lane1[1]), y: k * rise });
    down.push({ ...rectOf(sLand - k * TREAD, sLand - (k - 1) * TREAD, lane2[0], lane2[1]), y: half + k * rise });
  }
  const f1: Flight = {
    risers: n,
    rise,
    tread: TREAD,
    treads: up,
    from: { p: at(s0, vRail), y: rise },
    to: { p: at(sLand, vRail), y: half },
  };
  const f2: Flight = {
    risers: n,
    rise,
    tread: TREAD,
    treads: down,
    from: { p: at(sLand, vRail), y: half + rise },
    to: { p: at(s0, vRail), y: ceiling },
  };
  const stand = Math.min(L, Math.max(STAIR_STAND, s0));
  return { flights: [f1, f2], landing: { ...rectOf(sLand, L, vMin, vMax), y: half }, solid: rectOf(stand, L, vMin, vMax) };
}
