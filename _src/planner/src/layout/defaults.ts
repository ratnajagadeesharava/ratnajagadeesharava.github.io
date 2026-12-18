import type { FloorFinish, Plan } from '../plan/types';
import { wallFaces } from '../plan/derive';
import type { Layout } from './types';

export const DEFAULT_WALL = '#f4f1ea';
export const DEFAULT_CEILING = '#ffffff';

export const FLOOR_TINT: Record<FloorFinish, string> = {
  tile: '#d8d4cc',
  wood: '#b98a5e',
  marble: '#e6e2da',
  cement: '#9b9a96',
};

const faceCache = new WeakMap<Plan, ReadonlySet<string>>();

/** Every wall face id of a plan (worked out once per plan). */
export function faceIds(plan: Plan): ReadonlySet<string> {
  let s = faceCache.get(plan);
  if (!s) faceCache.set(plan, (s = new Set(wallFaces(plan).map((f) => f.id))));
  return s;
}

/** A fresh layout for `plan` (the page passes its own plan). */
export function defaultLayout(name: string, plan: Plan): Layout {
  const wallColors: Record<string, string> = {};
  for (const id of faceIds(plan)) wallColors[id] = DEFAULT_WALL;
  const floors: Layout['floors'] = {};
  for (const r of plan.rooms) floors[r.id] = { finish: r.floor, tint: FLOOR_TINT[r.floor] };
  return { version: 2, name, pieces: [], wallColors, ceilingColor: DEFAULT_CEILING, floors, sunAngle: 135, units: 'imperial', routes: [] };
}
