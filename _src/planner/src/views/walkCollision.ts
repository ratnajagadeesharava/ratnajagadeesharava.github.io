/**
 * Walk-mode collision, in plan millimetres: the walker is a circle that may not overlap a
 * solid (wall footprints, fixed obstacles, closed core spaces) and must stay inside the plan's outline. A blocked
 * move slides along whatever it hits. Pure, so it is unit-tested; only walk.ts imports it.
 */
import { pointInPolygon } from '../fit/geometry';
import { flatOutline, wallFootprints } from '../plan/derive';
import { closedCore } from '../plan/floor/core';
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

/**
 * The plan's walk world: its walls, its fixed obstacles that stand up, and its closed core spaces
 * (voids, shafts: the outline fills them), inside the plan's outline. Leaves come on top.
 */
export function walkBase(plan: Plan): WalkWorld {
  const solids = [
    ...wallFootprints(plan).map((w) => w.poly),
    ...plan.obstacles.filter((o) => o.height > 0).map((o) => o.poly),
    ...closedCore(plan).map((c) => c.poly),
  ];
  return walkWorld(solids, flatOutline(plan));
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

/** How far (mm) inside the main door's wall face Walk starts. */
const START_IN = 1500;

const span = (vals: number[]) => ({ min: Math.min(...vals), max: Math.max(...vals), mid: (Math.min(...vals) + Math.max(...vals)) / 2 });

/**
 * Where Walk starts in a flat (default: the owner's, else the plan's first): in its living room,
 * 1.5 m in from the main door's wall, level with the balcony (or the door), facing into the flat
 * towards the balcony. Yaw is radians about +y. A plan without flats starts in room `living`.
 */
export function walkStart(plan: Plan, flatId?: string): { pos: Vec2; yaw: number } {
  const id = flatId ?? (plan.flats.some((f) => f.id === 'own') ? 'own' : plan.flats[0]?.id);
  const flat = plan.flats.find((f) => f.id === id);
  const door = flat && plan.openings.find((o) => o.id === flat.entry);
  const wall = door && plan.walls.find((w) => w.id === door.wallId);
  const own = (r: { id: string; flat: string | null }, name: string) => r.flat === id && (r.id === name || r.id.endsWith(`-${name}`));
  const living = flat && plan.rooms.find((r) => own(r, 'living'));
  if (!flat || !door || !wall || !living) return legacyStart(plan);
  const balcony = plan.rooms.find((r) => own(r, 'balcony'));

  // the wall's axis: `n` across it, `t` along it (axis-aligned walls)
  const vertical = Math.abs(wall.b.x - wall.a.x) < Math.abs(wall.b.z - wall.a.z);
  const n = vertical ? 'x' : 'z';
  const t = vertical ? 'z' : 'x';
  const wallAt = wall.a[n];
  const len = Math.hypot(wall.b.x - wall.a.x, wall.b.z - wall.a.z);
  const doorAt = wall.a[t] + ((wall.b[t] - wall.a[t]) / len) * door.offset;
  // inward: towards the living room's middle
  const lv = span(living.poly.map((p) => p[n]));
  const sign = lv.mid >= wallAt ? 1 : -1;
  const across = wallAt + sign * (wall.thickness / 2 + START_IN);
  // level with the balcony when it lies along the living room, else with the door
  const lt = span(living.poly.map((p) => p[t]));
  const bt = balcony ? span(balcony.poly.map((p) => p[t])) : null;
  const along = bt && bt.mid > lt.min && bt.mid < lt.max ? bt.mid : doorAt;
  const pos = (vertical ? { x: across, z: along } : { x: along, z: across }) as Vec2;
  const far = balcony ? span(balcony.poly.map((p) => p[n])).mid : across + sign * 1000;
  const target = (vertical ? { x: far, z: along } : { x: along, z: far }) as Vec2;
  return { pos, yaw: yawTo(pos, target) };
}

/** A camera looks down -z; the yaw that turns it towards target. */
const yawTo = (pos: Vec2, target: Vec2) => Math.atan2(-(target.x - pos.x), -(target.z - pos.z));

/** The single flat's start before plans named their flats: room `living`, facing `balcony`. */
function legacyStart(plan: Plan): { pos: Vec2; yaw: number } {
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

/** How far ahead (mm) walkBump looks along the attempted move. */
const DOOR_PROBE = 30;

/**
 * The door leaf a move walks into: the id of the first of `leaves` (the closed ones) that a
 * circle a little further along `delta` from `pos` would overlap, or null. Walk opens it.
 */
export function walkBump(pos: Vec2, delta: Vec2, leaves: { id: string; poly: Vec2[] }[], r = WALK_RADIUS): string | null {
  const len = Math.hypot(delta.x, delta.z);
  if (!leaves.length || len < 1e-6) return null;
  const probe = { x: pos.x + (delta.x / len) * DOOR_PROBE, z: pos.z + (delta.z / len) * DOOR_PROBE };
  return leaves.find((l) => blocked(probe, walkWorld([l.poly], []), r))?.id ?? null;
}

/** A move that gets less than this share of its length along its own direction was stopped or deflected. */
const BUMP_PROGRESS = 0.7;

/**
 * The closed leaf one held-key move walked into, or null: the move from `pos` by `delta` ended at
 * `next` (resolveMove). It counts only when the move was stopped or deflected (it got less than
 * 0.7 of its length along its own direction), and then only for the leaf just ahead of it, so an
 * oblique approach opens the door on contact and a walk along the wall past it does not.
 */
export function doorWalkedInto(pos: Vec2, delta: Vec2, next: Vec2, leaves: { id: string; poly: Vec2[] }[], r = WALK_RADIUS): string | null {
  const len = Math.hypot(delta.x, delta.z);
  if (len < 1e-6) return null;
  const progress = ((next.x - pos.x) * delta.x + (next.z - pos.z) * delta.z) / len;
  if (progress >= BUMP_PROGRESS * len) return null;
  return walkBump(next, delta, leaves, r);
}
