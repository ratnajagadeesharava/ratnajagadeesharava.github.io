export type Shape = 'box' | 'rounded' | 'cylinder' | 'lshape' | 'bed';

export interface Piece {
  id: string;
  name: string;
  shape: Shape;
  /** Width (local x), depth (local z) and height, in mm. */
  w: number;
  d: number;
  h: number;
  /** 'lshape' only: the chaise leg, sitting at the front-left of the w x d bounding box. */
  arm?: { w: number; d: number };
  color: string;
  /** Centre of the footprint in plan mm. */
  x: number;
  z: number;
  /** Degrees, turning from +x towards +z (clockwise on the plan). */
  rot: number;
  /** Height of the underside above the floor, mm. */
  elevation: number;
  locked: boolean;
}

import type { FloorFinish, RoomId } from '../plan/types';
import type { Units } from '../units/length';

export interface Layout {
  version: 1;
  name: string;
  pieces: Piece[];
  /** WallFace.id to #rrggbb. */
  wallColors: Record<string, string>;
  ceilingColor: string;
  floors: Partial<Record<RoomId, { finish: FloorFinish; tint: string }>>;
  /** Degrees, 0 to 360. */
  sunAngle: number;
  units: Units;
}
