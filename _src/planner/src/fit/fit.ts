import type { Obstacle, Plan, RoomId, Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import { doorSwings, flatOutline, wallFootprints } from '../plan/derive';
import { DOOR_H, TIGHT } from '../plan/constants';
import { convexOverlap, pointInPolygon, rayPolygon } from './geometry';
import { frontZones } from './fronts';

export type FitState = 'ok' | 'tight' | 'hit';

export interface Clearance {
  dir: 'front' | 'back' | 'left' | 'right';
  mm: number;
  from: Vec2;
  to: Vec2;
}

export interface FitWorld {
  plan: Plan;
  walls: { id: string; poly: Vec2[] }[];
  swings: { id: string; room: RoomId; poly: Vec2[] }[];
  obstacles: Obstacle[];
  outline: Vec2[];
}

const RAY_MAX = 20000;
const CIRCLE_SEGMENTS = 24;
const WALL_TOP = 1e9;
/** Scale that makes the 24-gon circumscribe the circle (never under-sizes it). */
const CIRCUM = Math.cos(Math.PI / CIRCLE_SEGMENTS);
/** Zero-height things (floor zones, rugs) occupy this much height. */
const THIN = 1;
/** Pieces this low (rugs, mats) are floor coverings: furniture stands on them. */
export const FLOOR_COVERING_MAX_H = 10;
const isCovering = (q: Piece) => q.h <= FLOOR_COVERING_MAX_H;

export function buildFitWorld(plan: Plan): FitWorld {
  return {
    plan,
    walls: wallFootprints(plan),
    swings: doorSwings(plan),
    obstacles: plan.obstacles,
    outline: flatOutline(plan),
  };
}

/** Local frame: +x is the piece's right, +z its front. rot turns +x towards +z. */
function toWorld(p: Piece, lx: number, lz: number): Vec2 {
  const r = (p.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x + lx * c - lz * s, z: p.z + lx * s + lz * c };
}

const localRect = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

/** Convex footprint polygons in plan coordinates. An L-shape gives two; everything else one. */
export function pieceFootprints(p: Piece): Vec2[][] {
  const hw = p.w / 2;
  const hd = p.d / 2;
  let parts: [number, number][][];
  if (p.shape === 'cylinder') {
    parts = [
      Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
        const t = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
        return [(hw * Math.cos(t)) / CIRCUM, (hd * Math.sin(t)) / CIRCUM] as [number, number];
      }),
    ];
  } else if (p.shape === 'lshape' && p.arm) {
    const armW = Math.min(p.arm.w, p.w);
    const armD = Math.min(p.arm.d, p.d);
    parts = [
      localRect(-hw, -hd, hw, hd - armD), // back bar, full width
      localRect(-hw, hd - armD, -hw + armW, hd), // front-left leg
    ];
  } else {
    parts = [localRect(-hw, -hd, hw, hd)];
  }
  return parts.map((part) => part.map(([lx, lz]) => toWorld(p, lx, lz)));
}

const OBSTACLE_NAME: Record<Obstacle['kind'], string> = {
  counter: 'kitchen counter',
  sink: 'sink',
  wc: 'WC',
  basin: 'basin',
  shower: 'shower area',
  column: 'column',
};

export interface Solid {
  name: string;
  kind: 'wall' | 'obstacle' | 'piece' | 'swing' | 'front' | 'leaf';
  polys: Vec2[][];
  lo: number;
  hi: number;
}

/**
 * Everything a body can bump into, as height-banded solids. Floor coverings are left out.
 * Door swings are listed only with `swings: true` (they block furniture, not bodies).
 */
export function collectSolids(world: FitWorld, pieces: Piece[], opts: { exclude?: string; swings?: boolean; openFronts?: Set<string> } = {}): Solid[] {
  const out: Solid[] = [];
  for (const w of world.walls) out.push({ name: 'wall', kind: 'wall', polys: [w.poly], lo: -WALL_TOP, hi: WALL_TOP });
  for (const o of world.obstacles)
    out.push({ name: OBSTACLE_NAME[o.kind], kind: 'obstacle', polys: [o.poly], lo: 0, hi: Math.max(o.height, THIN) });
  if (opts.swings)
    for (const s of world.swings) {
      const roomName = world.plan.rooms.find((r) => r.id === s.room)?.name ?? 'a';
      out.push({ name: `${roomName} door swing`, kind: 'swing', polys: [s.poly], lo: 0, hi: DOOR_H });
    }
  for (const q of pieces) {
    if (q.id === opts.exclude || isCovering(q)) continue;
    out.push({ name: q.name, kind: 'piece', polys: pieceFootprints(q), lo: q.elevation, hi: q.elevation + Math.max(q.h, THIN) });
    if (opts.openFronts?.has(q.id)) {
      const polys = frontZones(q);
      if (polys.length) out.push({ name: frontName(q), kind: 'front', polys, lo: q.elevation, hi: q.elevation + Math.max(q.h, THIN) });
    }
  }
  return out;
}

const frontName = (q: Piece) => `${q.name} ${q.front?.kind === 'drawers' ? 'drawers' : 'doors'}`;

const rangesOverlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0;

/** Ray origins for a side: midpoint plus both ends inset 1 mm, all cast along the outward normal. */
function raysFor(p: Piece, dir: Clearance['dir']): { from: Vec2; d: Vec2 }[] {
  const hw = p.w / 2;
  const hd = p.d / 2;
  const [nx, nz] = dir === 'front' ? [0, 1] : dir === 'back' ? [0, -1] : dir === 'right' ? [1, 0] : [-1, 0];
  const horizontal = dir === 'front' || dir === 'back';
  const edge = dir === 'front' ? hd : dir === 'back' ? -hd : dir === 'right' ? hw : -hw;
  const half = horizontal ? hw : hd;
  const inset = Math.max(0, half - 1);
  return [0, -inset, inset].map((t) => {
    const lx = horizontal ? t : edge;
    const lz = horizontal ? edge : t;
    const from = toWorld(p, lx, lz);
    const tip = toWorld(p, lx + nx, lz + nz);
    return { from, d: { x: tip.x - from.x, z: tip.z - from.z } };
  });
}

export function checkPiece(
  p: Piece,
  others: Piece[],
  world: FitWorld,
): { state: FitState; reason: string | null; clearances: Clearance[] } {
  const feet = pieceFootprints(p);
  const lo = p.elevation;
  const hi = p.elevation + Math.max(p.h, THIN);

  const covering = isCovering(p);
  const solids = collectSolids(world, covering ? [] : others, { exclude: p.id, swings: true });
  const hits = (s: Solid) => rangesOverlap(lo, hi, s.lo, s.hi) && feet.some((f) => s.polys.some((sp) => convexOverlap(f, sp)));

  let state: FitState = 'ok';
  let reason: string | null = null;
  if (feet.some((f) => f.some((v) => !pointInPolygon(v, world.outline)))) {
    state = 'hit';
    reason = 'outside the flat';
  }
  if (state === 'ok') {
    for (const e of solids) if (e.kind === 'wall' && hits(e)) { state = 'hit'; reason = 'hits wall'; break; }
  }
  if (state === 'ok') {
    for (const e of solids) {
      if (e.kind === 'swing' && hits({ ...e, lo: 0, hi: DOOR_H })) { state = 'hit'; reason = `hits ${e.name}`; break; }
    }
  }
  if (state === 'ok') {
    for (const e of solids) if (e.kind !== 'wall' && e.kind !== 'swing' && hits(e)) { state = 'hit'; reason = `hits ${e.name}`; break; }
  }

  // Open fronts: this piece's own zones, then other pieces' zones reaching this piece.
  if (state === 'ok') {
        const own = frontZones(p);
    if (own.length) {
      const [zl, zh] = [lo, hi];
      const zhit = (s: Solid) => rangesOverlap(zl, zh, s.lo, s.hi) && own.some((z) => s.polys.some((sp) => convexOverlap(z, sp)));
      const blocker = solids.find((s) => (s.kind === 'wall' || s.kind === 'swing' || s.kind === 'obstacle' || s.kind === 'piece') && zhit(s));
      if (blocker) {
        state = 'hit';
        reason = `${frontName(p)} hit ${blocker.name}`;
      }
    }
  }
  if (state === 'ok' && !covering) {
    for (const q of others) {
      if (q.id === p.id || isCovering(q)) continue;
      const zones = frontZones(q);
      const [zl, zh] = [q.elevation, q.elevation + Math.max(q.h, THIN)] as const;
      if (zones.length && rangesOverlap(lo, hi, zl, zh) && zones.some((z) => feet.some((f) => convexOverlap(z, f)))) {
        state = 'hit';
        reason = `hits ${frontName(q)}`;
        break;
      }
    }
  }

  // Rays ignore door swings and anything that does not share the piece's height band.
  const clearances: Clearance[] = (['front', 'back', 'left', 'right'] as const).map((dir) => {
    let best: Clearance | null = null;
    for (const { from, d } of raysFor(p, dir)) {
      let mm = Infinity;
      for (const e of solids) {
        if (e.kind === 'swing' || !rangesOverlap(lo, hi, e.lo, e.hi)) continue;
        for (const poly of e.polys) mm = Math.min(mm, rayPolygon(from, d, poly));
      }
      if (mm > RAY_MAX) mm = Infinity;
      if (!best || mm < best.mm) {
        const reach = Number.isFinite(mm) ? mm : RAY_MAX;
        best = { dir, mm, from, to: { x: from.x + d.x * reach, z: from.z + d.z * reach } };
      }
    }
    return best!;
  });

  if (state === 'ok' && clearances.some((c) => c.mm < TIGHT)) state = 'tight';
  return { state, reason, clearances };
}
