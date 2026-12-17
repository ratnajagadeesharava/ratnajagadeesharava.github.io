/** The complete floor around the flat (local only; the geometry itself is never committed). Types only. */
import type { Solid } from '../fit/fit';
import type { Opening, Vec2, Wall } from '../plan/types';

export interface ContextShell {
  marker: 'FLOOR_CONTEXT_V1';
  walls: Wall[];
  openings: Opening[];
  floors: Vec2[][];
  lifts: { id: string; car: Vec2[]; door: { a: Vec2; b: Vec2 } }[];
  lobby: Vec2;
  mainDoorOutside: Vec2;
}

export interface ContextWorld {
  shell: ContextShell;
  solids: Solid[];
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** No outline test on the full floor: the car may leave the flat through its main door. */
  outline: null;
}
