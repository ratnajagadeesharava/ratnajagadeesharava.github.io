/** The complete floor around the flat (its geometry is in floor.ts, loaded lazily). Types only. */
import type { Solid } from '../fit/fit';
import type { Opening, Vec2, Wall } from '../plan/types';

/**
 * A named part of the floor, for the where-am-I label. A flat has a key (its place on the floor);
 * the number shown for it comes only from a local file, never from the public build.
 */
export interface ContextArea {
  kind: 'flat' | 'corridor' | 'lobby' | 'stair' | 'lift';
  key?: string;
  poly: Vec2[];
}

export interface ContextShell {
  marker: 'FLOOR_CONTEXT_V1';
  walls: Wall[];
  openings: Opening[];
  floors: Vec2[][];
  areas: ContextArea[];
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
