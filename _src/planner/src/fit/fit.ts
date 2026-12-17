import type { Obstacle, Plan, RoomId, Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import { doorSwings, flatOutline, wallFootprints } from '../plan/derive';
import { DOOR_H, TIGHT } from '../plan/constants';
import { convexOverlap, pointInPolygon, rayPolygon } from './geometry';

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
        return [hw * Math.cos(t), hd * Math.sin(t)] as [number, number];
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

interface Solid {
  polys: Vec2[][];
  lo: number;
  hi: number;
}

const rangesOverlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0;

function rayFor(p: Piece, dir: Clearance['dir']): { from: Vec2; d: Vec2 } {
  const hw = p.w / 2;
  const hd = p.d / 2;
  const [lx, lz, nx, nz] =
    dir === 'front' ? [0, hd, 0, 1] : dir === 'back' ? [0, -hd, 0, -1] : dir === 'right' ? [hw, 0, 1, 0] : [-hw, 0, -1, 0];
  const from = toWorld(p, lx, lz);
  const tip = toWorld(p, lx + nx, lz + nz);
  return { from, d: { x: tip.x - from.x, z: tip.z - from.z } };
}

export function checkPiece(
  p: Piece,
  others: Piece[],
  world: FitWorld,
): { state: FitState; reason: string | null; clearances: Clearance[] } {
  const feet = pieceFootprints(p);
  const lo = p.elevation;
  const hi = p.elevation + p.h;

  const solids: { name: string; kind: 'wall' | 'obstacle' | 'piece'; solid: Solid }[] = [];
  for (const w of world.walls) solids.push({ name: 'wall', kind: 'wall', solid: { polys: [w.poly], lo: -WALL_TOP, hi: WALL_TOP } });
  for (const o of world.obstacles)
    solids.push({ name: OBSTACLE_NAME[o.kind], kind: 'obstacle', solid: { polys: [o.poly], lo: 0, hi: o.height } });
  for (const q of others) {
    if (q.id === p.id) continue;
    solids.push({ name: q.name, kind: 'piece', solid: { polys: pieceFootprints(q), lo: q.elevation, hi: q.elevation + q.h } });
  }
  const hits = (s: Solid) => rangesOverlap(lo, hi, s.lo, s.hi) && feet.some((f) => s.polys.some((sp) => convexOverlap(f, sp)));

  let state: FitState = 'ok';
  let reason: string | null = null;
  if (feet.some((f) => f.some((v) => !pointInPolygon(v, world.outline)))) {
    state = 'hit';
    reason = 'outside the flat';
  }
  if (state === 'ok') {
    for (const e of solids.filter((s) => s.kind === 'wall')) if (hits(e.solid)) { state = 'hit'; reason = 'hits wall'; break; }
  }
  if (state === 'ok') {
    for (const s of world.swings) {
      if (hits({ polys: [s.poly], lo: 0, hi: DOOR_H })) {
        const roomName = world.plan.rooms.find((r) => r.id === s.room)?.name ?? 'a';
        state = 'hit';
        reason = `hits ${roomName} door swing`;
        break;
      }
    }
  }
  if (state === 'ok') {
    for (const e of solids.filter((s) => s.kind !== 'wall')) if (hits(e.solid)) { state = 'hit'; reason = `hits ${e.name}`; break; }
  }

  // Rays ignore door swings and anything that does not share the piece's height band.
  const clearances: Clearance[] = (['front', 'back', 'left', 'right'] as const).map((dir) => {
    const { from, d } = rayFor(p, dir);
    let mm = Infinity;
    for (const e of solids) {
      if (!rangesOverlap(lo, hi, e.solid.lo, e.solid.hi)) continue;
      for (const poly of e.solid.polys) mm = Math.min(mm, rayPolygon(from, d, poly));
    }
    if (mm > RAY_MAX) mm = Infinity;
    const reach = Number.isFinite(mm) ? mm : RAY_MAX;
    return { dir, mm, from, to: { x: from.x + d.x * reach, z: from.z + d.z * reach } };
  });

  if (state === 'ok' && clearances.some((c) => c.mm < TIGHT)) state = 'tight';
  return { state, reason, clearances };
}
