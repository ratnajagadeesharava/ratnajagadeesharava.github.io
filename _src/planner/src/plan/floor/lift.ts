/**
 * The Moving day checks for the floor's lifts: does a piece fit the lift car and its door, and
 * where the drive car starts in a lift (see liftOf in core.ts).
 */
import { DOOR_H } from '../constants';
import type { Vec2 } from '../types';
import { LIFT_CAR, LIFT_DOOR_H, LIFT_DOOR_W } from '../../play/constants';
import type { Body, Pose } from '../../play/sweep';
import type { Lift } from './core';

const DEG = 180 / Math.PI;
/** Angle step (degrees) of the turned-in-the-car search. */
const TURN_STEP = 0.1;

export const HEIGHT_FLAG = 'Taller than the lift door / main door — must be tilted (not modelled)';
/** Its short side is wider than the lift door: upright it cannot go through (tilting is not modelled). */
export const WIDE_FLAG = 'Wider than the lift door — must be tilted (not modelled)';
export const CAR_FLAG = "Doesn't fit inside the lift car";
/** The car is only ever placed square in the lift car, so a diagonal-only fit is not driven. */
export const DIAGONAL_FLAG = 'Fits the lift car only on the diagonal — not modelled';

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
export function liftPose(lift: Lift, body: Pick<Body, 'w' | 'd'>): Pose | null {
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
