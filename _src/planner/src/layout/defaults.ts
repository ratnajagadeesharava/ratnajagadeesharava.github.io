import type { FloorFinish } from '../plan/types';
import { wallFaces } from '../plan/derive';
import { FLOOR } from '../plan/floor';
import type { Layout } from './types';

export const DEFAULT_WALL = '#f4f1ea';
export const DEFAULT_CEILING = '#ffffff';

export const FLOOR_TINT: Record<FloorFinish, string> = {
  tile: '#d8d4cc',
  wood: '#b98a5e',
  marble: '#e6e2da',
  cement: '#9b9a96',
};

/** Every wall face of the floor (the owner's flat keeps its ids, so older layouts still apply). */
export const FACE_IDS: ReadonlySet<string> = new Set(wallFaces(FLOOR).map((f) => f.id));

export function defaultLayout(name = 'Plan A'): Layout {
  const wallColors: Record<string, string> = {};
  for (const id of FACE_IDS) wallColors[id] = DEFAULT_WALL;
  const floors: Layout['floors'] = {};
  for (const r of FLOOR.rooms) floors[r.id] = { finish: r.floor, tint: FLOOR_TINT[r.floor] };
  return { version: 2, name, pieces: [], wallColors, ceilingColor: DEFAULT_CEILING, floors, sunAngle: 135, units: 'imperial', routes: [] };
}
