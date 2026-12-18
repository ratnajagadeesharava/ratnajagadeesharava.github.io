/**
 * Walk-mode collision, in plan millimetres: the walker is a circle that may not overlap a
 * solid (wall footprints, fixed obstacles) and must stay inside the flat's outline. A blocked
 * move slides along whatever it hits. Pure, so it is unit-tested; only walk.ts imports it.
 */
import { pointInPolygon } from '../fit/geometry';
import type { Plan, Vec2 } from '../plan/types';

/** The walker's radius (mm). */
export const WALK_RADIUS = 250;
/** Longest sub-step (mm): well under the thinnest wall (115 mm), so a step cannot tunnel. */
const MAX_STEP = 50;
const ITERATIONS = 4;
/** Overlap below this (mm) is accepted as touching. */
const SLOP = 0.5;

interface Solid {
  poly: Vec2[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WalkWorld {
  solids: Solid[];
  outline: Vec2[];
}

export function walkWorld(solids: Vec2[][], outline: Vec2[]): WalkWorld {
  return {
    solids: solids.map((poly) => ({
      poly,
      minX: Math.min(...poly.map((p) => p.x)),
      maxX: Math.max(...poly.map((p) => p.x)),
      minZ: Math.min(...poly.map((p) => p.z)),
      maxZ: Math.max(...poly.map((p) => p.z)),
    })),
    outline,
  };
}

/** The same world plus more solids (closed door leaves); the base world is not changed. */
export function withSolids(w: WalkWorld, extra: Vec2[][]): WalkWorld {
  if (!extra.length) return w;
  return { solids: [...w.solids, ...walkWorld(extra, w.outline).solids], outline: w.outline };
}

/** Closest point to p on the polygon's boundary, and its distance. */
function closestOnBoundary(p: Vec2, poly: Vec2[]): { c: Vec2; d: number } {
  let best = { c: poly[0]!, d: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len2 = ex * ex + ez * ez;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.z - a.z) * ez) / len2));
    const c = { x: a.x + ex * t, z: a.z + ez * t };
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    if (d < best.d) best = { c, d };
  }
  return best;
}

/** Pushes p out of one solid; returns the corrected point (p itself when clear). */
function pushOut(p: Vec2, s: Solid, r: number): Vec2 {
  if (p.x < s.minX - r || p.x > s.maxX + r || p.z < s.minZ - r || p.z > s.maxZ + r) return p;
  const { c, d } = closestOnBoundary(p, s.poly);
  if (pointInPolygon(p, s.poly)) {
    if (d === 0) return p; // on the boundary exactly: let the next iteration decide
    // centre inside: move through the nearest edge and out by r
    return { x: c.x + ((c.x - p.x) / d) * r, z: c.z + ((c.z - p.z) / d) * r };
  }
  if (d >= r || d === 0) return p;
  return { x: c.x + ((p.x - c.x) / d) * r, z: c.z + ((p.z - c.z) / d) * r };
}

/** Keeps the circle inside the outline (the outline's edges push inwards). */
function keepInside(p: Vec2, outline: Vec2[], r: number): Vec2 {
  const { c, d } = closestOnBoundary(p, outline);
  if (d >= r || d === 0) return p;
  return { x: c.x + ((p.x - c.x) / d) * r, z: c.z + ((p.z - c.z) / d) * r };
}

/** Does a circle at p overlap anything or poke out of the outline? */
export function blocked(p: Vec2, w: WalkWorld, r = WALK_RADIUS): boolean {
  if (w.outline.length && (!pointInPolygon(p, w.outline) || closestOnBoundary(p, w.outline).d < r - SLOP)) return true;
  for (const s of w.solids) {
    if (p.x < s.minX - r || p.x > s.maxX + r || p.z < s.minZ - r || p.z > s.maxZ + r) continue;
    if (pointInPolygon(p, s.poly) || closestOnBoundary(p, s.poly).d < r - SLOP) return true;
  }
  return false;
}

/**
 * Moves a circle from `pos` by `delta`, sliding along what it hits. Long moves are split into
 * short sub-steps; a sub-step that cannot be made clear is dropped, so the walker never ends
 * inside a solid or outside the outline (assuming it started clear).
 */
export function resolveMove(pos: Vec2, delta: Vec2, w: WalkWorld, r = WALK_RADIUS): Vec2 {
  const len = Math.hypot(delta.x, delta.z);
  const n = Math.max(1, Math.ceil(len / MAX_STEP));
  let cur = pos;
  for (let i = 0; i < n; i++) {
    let next = { x: cur.x + delta.x / n, z: cur.z + delta.z / n };
    for (let k = 0; k < ITERATIONS; k++) {
      for (const s of w.solids) next = pushOut(next, s, r);
      if (w.outline.length) next = keepInside(next, w.outline, r);
    }
    if (blocked(next, w, r)) break;
    cur = next;
  }
  return cur;
}

/** Where Walk starts: in the living room, at eye height, facing the balcony. Yaw is radians about +y. */
export function walkStart(plan: Plan): { pos: Vec2; yaw: number } {
  const room = (id: string) => plan.rooms.find((r) => r.id === id);
  const living = room('living');
  const balcony = room('balcony');
  const xs = living ? living.poly.map((p) => p.x) : [0];
  const bz = balcony ? balcony.poly.map((p) => p.z) : living ? living.poly.map((p) => p.z) : [0];
  const bx = balcony ? balcony.poly.map((p) => p.x) : xs;
  const pos = { x: Math.min(...xs) + 1500, z: (Math.min(...bz) + Math.max(...bz)) / 2 };
  const target = { x: (Math.min(...bx) + Math.max(...bx)) / 2, z: pos.z };
  // a camera looks down -z; yaw turns that towards the target
  const yaw = Math.atan2(-(target.x - pos.x), -(target.z - pos.z));
  return { pos, yaw };
}

/** How far ahead (mm) doorInWay looks along the attempted move. */
const DOOR_PROBE = 30;

/**
 * True when a door leaf is what stops a move: a circle a little further along `delta` from
 * `pos` would overlap one of `leaves`. Walk uses it to say how to open the door.
 */
export function doorInWay(pos: Vec2, delta: Vec2, leaves: Vec2[][], r = WALK_RADIUS): boolean {
  const len = Math.hypot(delta.x, delta.z);
  if (!leaves.length || len < 1e-6) return false;
  const probe = { x: pos.x + (delta.x / len) * DOOR_PROBE, z: pos.z + (delta.z / len) * DOOR_PROBE };
  return blocked(probe, walkWorld(leaves, []), r);
}
