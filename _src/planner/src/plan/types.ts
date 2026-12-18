/**
 * Plan coordinates are millimetres in the floor plane.
 * x runs right and z runs down, as in the brochure image.
 * The origin is the interior top-left corner of Bedroom-I.
 */
export type Vec2 = { x: number; z: number };

/** Room ids are free-form strings (the whole floor has many flats). */
export type RoomId = string;

export type FloorFinish = 'tile' | 'wood' | 'marble' | 'cement';

export interface Room {
  id: RoomId;
  name: string;
  /** Brochure interior size in mm; null for areas with no printed size. */
  label: { a: number; b: number } | null;
  /** Interior floor polygon (rectangle or L), axis-aligned. */
  poly: Vec2[];
  floor: FloorFinish;
  /** Id of the flat this room belongs to, or null for a shared area. */
  flat: string | null;
}

/** A straight wall: centre line a→b, full thickness either side of it split evenly. */
export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  thickness: number;
  height: number;
  exterior: boolean;
}

export interface Opening {
  id: string;
  wallId: string;
  kind: 'door' | 'window' | 'french' | 'ventilator';
  /** Distance along a→b from wall.a to the opening's centre. */
  offset: number;
  width: number;
  height: number;
  sill: number;
  /** Hinge at the jamb nearer wall.a ('start') or wall.b ('end'); the leaf swings into `into`. */
  swing?: { hinge: 'start' | 'end'; into: RoomId };
}

export interface Obstacle {
  id: string;
  kind: 'counter' | 'sink' | 'wc' | 'basin' | 'shower' | 'column';
  room: RoomId;
  /** Convex footprint. */
  poly: Vec2[];
  height: number;
}

export interface Slab {
  id: string;
  kind: 'balcony' | 'ledge';
  poly: Vec2[];
}

export interface FlatInfo {
  id: string;
  number: number;
  poly: Vec2[];
  /** Main-door opening id. */
  entry: string;
  /** What a page showing this flat alone calls it ("F006"); otherwise it is "Flat <number>". */
  label?: string;
}

export interface CoreObject {
  id: string;
  kind: 'lift' | 'stair' | 'shaft-fire' | 'shaft-ele' | 'eb-panel' | 'shaft-com' | 'void';
  name: string;
  poly: Vec2[];
  door?: { a: Vec2; b: Vec2 };
}

export interface Plan {
  rooms: Room[];
  walls: Wall[];
  openings: Opening[];
  obstacles: Obstacle[];
  slabs: Slab[];
  /** Neighbouring massing (corridor, lift lobby, next flat), for orientation only. */
  context: Vec2[][];
  ceiling: number;
  flats: FlatInfo[];
  core: CoreObject[];
}
