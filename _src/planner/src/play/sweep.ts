import type { Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import { collectSolids, type FitWorld, type Solid } from '../fit/fit';
import { convexOverlap, pointInPolygon, rayPolygon } from '../fit/geometry';
import { SUBSTEP } from './constants';

export interface Body {
  key: 'person' | 'tray' | 'wheelchair' | 'vacuum' | 'custom' | 'carry';
  w: number;
  d: number;
  h: number;
  label: string;
}
/** yaw in degrees, same convention as Piece.rot (turns +x towards +z). */
export interface Pose {
  x: number;
  z: number;
  yaw: number;
}
export interface DriveWorld {
  solids: Solid[];
  /** null = no outline test (full floor). */
  outline: Vec2[] | null;
}

const RAY_MAX = 20000;
/** Rotation per substep, degrees. */
const YAW_STEP = 5;

const OUTSIDE: Solid = { name: 'outside the flat', kind: 'wall', polys: [], lo: -1e9, hi: 1e9 };

export function driveWorld(
  world: FitWorld,
  pieces: Piece[],
  extra: Solid[],
  opts: { exclude?: string; outline?: Vec2[] | null } = {},
): DriveWorld {
  return {
    solids: [...collectSolids(world, pieces, { exclude: opts.exclude }), ...extra],
    outline: opts.outline === undefined ? world.outline : opts.outline,
  };
}

export function bodyPoly(b: Body, p: Pose): Vec2[] {
  const r = (p.yaw * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const hw = b.w / 2;
  const hd = b.d / 2;
  return (
    [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ] as const
  ).map(([lx, lz]) => ({ x: p.x + lx * c - lz * s, z: p.z + lx * s + lz * c }));
}

const inBand = (s: Solid, h: number) => Math.min(h, s.hi) - Math.max(0, s.lo) > 0;

/** The first solid the body overlaps at this pose (band [0, b.h]), or null. */
export function collides(b: Body, p: Pose, w: DriveWorld): Solid | null {
  const poly = bodyPoly(b, p);
  if (w.outline && poly.some((v) => !pointInPolygon(v, w.outline!))) return OUTSIDE;
  for (const s of w.solids) {
    if (!inBand(s, b.h)) continue;
    if (s.polys.some((sp) => convexOverlap(poly, sp))) return s;
  }
  return null;
}

const shortestTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/**
 * Move in substeps so a fast frame cannot tunnel. A blocked step retries with only
 * its x part, then only its z part. The returned pose never overlaps a solid.
 */
export function moveBody(b: Body, from: Pose, to: Pose, w: DriveWorld): { pose: Pose; hit: Solid | null } {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const dyaw = shortestTurn(from.yaw, to.yaw);
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SUBSTEP), Math.ceil(Math.abs(dyaw) / YAW_STEP));
  const sx = dx / steps;
  const sz = dz / steps;
  const sy = dyaw / steps;
  let pose = { ...from };
  let hit: Solid | null = null;
  for (let i = 0; i < steps; i++) {
    const yaw = pose.yaw + sy;
    // New yaw first, then the same translations keeping the old yaw (turning must not pin the body to a wall).
    const tries: Pose[] = [];
    for (const y of sy === 0 ? [yaw] : [yaw, pose.yaw])
      tries.push({ x: pose.x + sx, z: pose.z + sz, yaw: y }, { x: pose.x + sx, z: pose.z, yaw: y }, { x: pose.x, z: pose.z + sz, yaw: y });
    let moved = false;
    for (let k = 0; k < tries.length; k++) {
      const t = tries[k]!;
      if (k % 3 === 1 && sx === 0) continue;
      if (k % 3 === 2 && sz === 0) continue;
      const blocker = collides(b, t, w);
      if (!blocker) {
        pose = t;
        moved = true;
        break;
      }
      if (k === 0) hit ??= blocker;
    }
    if (!moved) break;
  }
  return { pose, hit };
}

/** Passage width at a pose: body width plus the free run to each side, measured from the side midpoints. */
export function sideGaps(b: Body, p: Pose, w: DriveWorld): { width: number; left: string; right: string } {
  const r = (p.yaw * Math.PI) / 180;
  const rx = Math.cos(r);
  const rz = Math.sin(r);
  const reach = (sign: 1 | -1) => {
    const from = { x: p.x + sign * rx * (b.w / 2), z: p.z + sign * rz * (b.w / 2) };
    const dir = { x: sign * rx, z: sign * rz };
    let best = RAY_MAX;
    let name = '';
    for (const s of w.solids) {
      if (!inBand(s, b.h)) continue;
      for (const poly of s.polys) {
        const t = rayPolygon(from, dir, poly);
        if (t < best) {
          best = t;
          name = s.name;
        }
      }
    }
    return { mm: best, name };
  };
  const right = reach(1);
  const left = reach(-1);
  return { width: b.w + left.mm + right.mm, left: left.name, right: right.name };
}

/** Every solid the body overlaps at this pose (band [0, b.h]), and whether it pokes outside the outline. */
export function overlapping(b: Body, p: Pose, w: DriveWorld): { solids: Solid[]; outside: boolean } {
  const poly = bodyPoly(b, p);
  const outside = !!w.outline && poly.some((v) => !pointInPolygon(v, w.outline!));
  const solids = w.solids.filter((s) => inBand(s, b.h) && s.polys.some((sp) => convexOverlap(poly, sp)));
  return { solids, outside };
}

const signedArea = (poly: Vec2[]) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
};

/** Area of `subject` (any simple polygon) inside the convex polygon `clip` (Sutherland–Hodgman). */
export function clipArea(subject: Vec2[], clip: Vec2[]): number {
  const s = Math.sign(signedArea(clip)) || 1;
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (p: Vec2) => s * ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x));
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const cur = input[k]!;
      const prev = input[(k + input.length - 1) % input.length]!;
      const dc = side(cur);
      const dp = side(prev);
      if (dc >= 0 !== dp >= 0) {
        const t = dp / (dp - dc);
        out.push({ x: prev.x + (cur.x - prev.x) * t, z: prev.z + (cur.z - prev.z) * t });
      }
      if (dc >= 0) out.push(cur);
    }
  }
  return out.length < 3 ? 0 : Math.abs(signedArea(out));
}

/**
 * How deep the body sits in the given overlap set (mm²): `fixed` for walls, obstacles, pieces,
 * fronts and the part outside the outline; `leaf` for door leaves (which move onto the car).
 */
export function overlapArea(b: Body, p: Pose, w: DriveWorld, set: { solids: Solid[]; outside: boolean }): { fixed: number; leaf: number } {
  const poly = bodyPoly(b, p);
  let fixed = 0;
  let leaf = 0;
  for (const s of set.solids) {
    const a = s.polys.reduce((sum, sp) => sum + clipArea(sp, poly), 0);
    if (s.kind === 'leaf') leaf += a;
    else fixed += a;
  }
  if (set.outside && w.outline) fixed += Math.max(0, b.w * b.d - clipArea(w.outline, poly));
  return { fixed, leaf };
}
