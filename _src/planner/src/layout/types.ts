import type { Vec2 } from '../plan/types';

export type Shape = 'box' | 'rounded' | 'cylinder' | 'lshape' | 'bed';

export interface Front {
  kind: 'hinged' | 'sliding' | 'drawers';
  leaves?: 1 | 2 | 3 | 4;
  /** 'drawers' only: how far the drawers pull out, mm. */
  depth?: number;
}

export type Material = 'fabric' | 'wood' | 'metal' | 'plain';

/** The surface a piece gets when it has none of its own. */
export const DEFAULT_MATERIAL: Readonly<Record<Shape, Material>> = {
  bed: 'fabric',
  lshape: 'fabric',
  rounded: 'fabric',
  cylinder: 'wood',
  box: 'plain',
};

/** Shapes that can carry a front (a bed takes drawers only). */
export const FRONT_SHAPES: ReadonlySet<Shape> = new Set<Shape>(['box', 'rounded', 'bed']);

/** At most this many routes per layout, with names up to MAX_ROUTE_NAME characters. */
export const MAX_ROUTES = 50;
export const MAX_ROUTE_NAME = 80;

export interface Route {
  id: string;
  name: string;
  from: Vec2;
  to: Vec2;
}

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
  /** On the piece's local +z face. */
  front?: Front;
  glow?: boolean;
  material?: Material;
}

import type { FloorFinish, RoomId } from '../plan/types';
import type { Units } from '../units/length';

export interface Layout {
  version: 2;
  name: string;
  pieces: Piece[];
  /** WallFace.id to #rrggbb. */
  wallColors: Record<string, string>;
  ceilingColor: string;
  floors: Partial<Record<RoomId, { finish: FloorFinish; tint: string }>>;
  /** Degrees, 0 to 360. */
  sunAngle: number;
  units: Units;
  routes: Route[];
}
