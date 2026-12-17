/**
 * The complete floor as a collision world, and the Moving day checks. The shell's geometry
 * comes from loadContext() (local builds only); nothing here holds any of it.
 */
import type { Solid } from '../fit/fit';
import { flatOutline, pointInPolygon, wallFootprints } from '../plan/derive';
import { DOOR_H } from '../plan/constants';
import type { Plan, Vec2 } from '../plan/types';
import { LIFT_CAR, LIFT_DOOR_H, LIFT_DOOR_W } from '../play/constants';
import type { Body, Pose } from '../play/sweep';
import type { ContextShell, ContextWorld } from './types';

/** Same as fit's wall band: walls stop everything at every height. */
const WALL_TOP = 1e9;
const DEG = 180 / Math.PI;
/** Angle step (degrees) of the turned-in-the-car search. */
const TURN_STEP = 0.1;
/** A rail along an open edge of the flat (the balcony's), this thick, just outside it. */
const RAIL_T = 50;
const PROBE = 10;

export const HEIGHT_FLAG = 'Taller than the lift door / main door — must be tilted (not modelled)';
/** Its short side is wider than the lift door: upright it cannot go through (tilting is not modelled). */
export const WIDE_FLAG = 'Wider than the lift door — must be tilted (not modelled)';
export const CAR_FLAG = "Doesn't fit inside the lift car";
/** The car is only ever placed square in the lift car, so a diagonal-only fit is not driven. */
export const DIAGONAL_FLAG = 'Fits the lift car only on the diagonal — not modelled';

/**
 * The shell's walls (split at their doors) become wall solids; the flat's own walls stay in its
 * FitWorld. The outline is null, so the car can leave the flat into the corridor.
 */
export function contextWorld(s: ContextShell, plan: Plan): ContextWorld {
  const feet = wallFootprints({ ...plan, walls: s.walls, openings: s.openings });
  const solids: Solid[] = feet.map((f) => ({ name: 'wall', kind: 'wall', polys: [f.poly], lo: -WALL_TOP, hi: WALL_TOP }));
  solids.push(...openEdgeRails(plan));
  const pts: Vec2[] = [...flatOutline(plan), ...feet.flatMap((f) => f.poly), ...s.floors.flat(), ...s.lifts.flatMap((l) => l.car)];
  const xs = pts.map((p) => p.x);
  const zs = pts.map((p) => p.z);
  return {
    shell: s,
    solids,
    bounds: { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) },
    outline: null,
  };
}

/**
 * Without the outline the car could leave the flat over an open edge (the balcony's outer
 * side). Each outline edge with no wall just inside it gets a rail just outside it.
 */
function openEdgeRails(plan: Plan): Solid[] {
  const ol = flatOutline(plan);
  const whole = wallFootprints({ ...plan, openings: [] }).map((f) => f.poly);
  const out: Solid[] = [];
  for (let i = 0; i < ol.length; i++) {
    const a = ol[i]!;
    const b = ol[(i + 1) % ol.length]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len === 0) continue;
    const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    let n = { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
    // n points into the flat
    if (!pointInPolygon({ x: m.x + n.x * PROBE, z: m.z + n.z * PROBE }, ol)) n = { x: -n.x, z: -n.z };
    const inner = { x: m.x + n.x * PROBE, z: m.z + n.z * PROBE };
    if (whole.some((w) => pointInPolygon(inner, w))) continue;
    const o = { x: -n.x * RAIL_T, z: -n.z * RAIL_T };
    out.push({ name: 'balcony edge', kind: 'wall', polys: [[a, b, { x: b.x + o.x, z: b.z + o.z }, { x: a.x + o.x, z: a.z + o.z }]], lo: -WALL_TOP, hi: WALL_TOP });
  }
  return out;
}

/**
 * Whether a W x D footprint fits inside LIFT_CAR: 'straight' (either way round), 'rotated'
 * (only turned at an angle in plan), or false.
 */
export function fitsLiftCar(w: number, d: number): 'straight' | 'rotated' | false {
  const L = Math.max(w, d);
  const t = Math.min(w, d);
  const W = Math.min(LIFT_CAR.w, LIFT_CAR.d);
  const D = Math.max(LIFT_CAR.w, LIFT_CAR.d);
  if (L <= D && t <= W) return 'straight';
  for (let a = TURN_STEP; a < 90; a += TURN_STEP) {
    const c = Math.cos(a / DEG);
    const s = Math.sin(a / DEG);
    if (L * c + t * s <= D && L * s + t * c <= W) return 'rotated';
  }
  return false;
}

/**
 * The Moving day flags for a carried piece (footprint and height only; tilting is not modelled).
 * CAR_FLAG and DIAGONAL_FLAG mean it is not driven.
 */
export function liftFlags(p: { w: number; d: number; h: number }): string[] {
  const out: string[] = [];
  if (p.h > LIFT_DOOR_H || p.h > DOOR_H) out.push(HEIGHT_FLAG);
  if (Math.min(p.w, p.d) > LIFT_DOOR_W) out.push(WIDE_FLAG);
  const fit = fitsLiftCar(p.w, p.d);
  if (!fit) out.push(CAR_FLAG);
  else if (fit === 'rotated') out.push(DIAGONAL_FLAG);
  return out;
}

/**
 * Where the car starts in a lift car: its centre, facing the lift door, turned a quarter if
 * that is the only way the body's footprint fits the car. Null if it fits neither way.
 */
export function liftPose(lift: ContextShell['lifts'][number], body: Pick<Body, 'w' | 'd'>): Pose | null {
  const n = lift.car.length;
  const c = { x: lift.car.reduce((a, p) => a + p.x, 0) / n, z: lift.car.reduce((a, p) => a + p.z, 0) / n };
  const ux = lift.door.b.x - lift.door.a.x;
  const uz = lift.door.b.z - lift.door.a.z;
  const ul = Math.hypot(ux, uz) || 1;
  const u = { x: ux / ul, z: uz / ul };
  const mid = { x: (lift.door.a.x + lift.door.b.x) / 2, z: (lift.door.a.z + lift.door.b.z) / 2 };
  // the normal towards the door
  let nn = { x: -u.z, z: u.x };
  if (nn.x * (mid.x - c.x) + nn.z * (mid.z - c.z) < 0) nn = { x: -nn.x, z: -nn.z };
  const ext = (dir: Vec2) => {
    const proj = lift.car.map((p) => p.x * dir.x + p.z * dir.z);
    return Math.max(...proj) - Math.min(...proj);
  };
  const across = ext(u);
  const deep = ext(nn);
  const yaw = Math.atan2(-nn.x, nn.z) * DEG;
  if (body.w <= across && body.d <= deep) return { x: c.x, z: c.z, yaw };
  if (body.d <= across && body.w <= deep) return { x: c.x, z: c.z, yaw: yaw + 90 };
  return null;
}
