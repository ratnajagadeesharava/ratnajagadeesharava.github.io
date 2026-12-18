/**
 * Flats 2, 3, 6 and 7: the smaller flats, each as its own drawing shows it.
 *
 * Traced off reference/floor-plan.jpg at 19.05 mm per px, from the wall centre lines that
 * `TB` in test/fixtures/brochure-floor.ts measured (checked against the drawing: within 1 px). Real wall
 * thicknesses (230 outer, 115 inner) go around those centre lines, as for flat 8.
 *
 * The four share one set of wall lines; the drawing is not mirrored between the columns:
 *   row 1: Bedroom-I | Toilet over a passage | Bedroom-II
 *   row 2: Living / Dining, the balcony beyond a recess on the far side, the entry on the corridor
 *   row 3: Master bedroom | lobby over the master toilet | Kitchen over Utility
 * - Flats 6 and 7 (corridor on their left) are the same flat, one above the other: Bedroom-I
 *   opens off the passage, Bedroom-II off the living room, and the kitchen is open to the living
 *   room.
 * - Flats 2 and 3 (corridor on their right) have the balcony on the left; Bedroom-I opens off
 *   the living room, Bedroom-II off the passage, and the kitchen is closed to the living room
 *   and opens off the lobby. Their windows differ from 6 and 7 (Bedroom-I and the master bedroom
 *   on the left wall, Bedroom-II's on the top wall). Flat 3 is flat 2 moved, plus a living-room
 *   window on the corridor wall (flat 2's corridor wall backs onto the staircase).
 *
 * Each fragment is traced in its own frame (left outer wall centre x = -115, top outer wall
 * centre z = -115, as flat 8) and then prefixed and moved with `placeFlat` (no options) to where
 * test/fixtures/brochure-floor.ts puts it. Values below are image px relative to the flat's left and top
 * outer wall centre lines.
 */
import {
  BASIN_D,
  BASIN_H,
  BASIN_W,
  CEILING,
  COUNTER_DEPTH,
  COUNTER_H,
  DOOR_BED,
  DOOR_H,
  DOOR_MAIN,
  DOOR_TOILET,
  DOOR_UTILITY,
  EXT_WALL,
  INT_WALL,
  SINK_H,
  VENT_H,
  VENT_SILL,
  VENT_W,
  WC_D,
  WC_H,
  WC_W,
  WINDOW_H,
  WINDOW_SILL,
} from '../constants';
import type { Obstacle, Opening, Plan, Room, RoomId, Slab, Vec2, Wall } from '../types';
import { placeFlat } from './place';

const K = 19.05;
const E = EXT_WALL;
const T = INT_WALL;
const cE = E / 2;
const cT = T / 2;
/** Image px (relative to the flat's outer wall centre lines) to the fragment's mm. */
const px = (r: number) => r * K - cE;

// ---- printed sizes (mm) -------------------------------------------------------------------
const ft = (f: number, i: number) => Math.round((f * 12 + i) * 25.4);
const label = (a: number, b: number) => ({ w: a, d: b });
const BED1 = label(ft(12, 10), ft(10, 0));
const BED2 = label(ft(11, 9), ft(10, 0));
const TOILET = label(ft(5, 11), ft(6, 8));
const LIVING = label(ft(29, 7), ft(10, 0));
const MASTER = label(ft(14, 0), ft(10, 4));
const TOILET_M = label(ft(5, 11), ft(6, 11));
const KITCHEN = label(ft(10, 6), ft(6, 7));
const UTILITY = label(ft(10, 6), ft(3, 5));
const BALCONY = label(ft(3, 11), ft(10, 0));

// ---- wall centre lines (TB in test/fixtures/brochure-floor.ts, relative px) -------------------------------
const xL = px(0); // left outer wall
const xA = px(211.5); // Bedroom-I | toilet
const xB = px(311); // toilet | Bedroom-II
const xR = px(504.5); // right outer wall
const xM = px(230); // master bedroom | lobby and master toilet
const xK = px(329.5); // lobby and master toilet | kitchen and utility
const RECESS = 23.5; // the balcony wall stands this far in from the outer wall line
const zT = px(0); // top outer wall
const zTB = px(113.5); // toilet | passage
const zLT = px(168.5); // living room top
const zLB = px(336.5); // living room bottom
const zTM = px(392.5); // lobby | master toilet
const zKU = px(448.5); // kitchen | utility
const zB = px(509.5); // bottom outer wall

// ---- interior faces ------------------------------------------------------------------------
const IN_L = xL + cE; // 0
const IN_T = zT + cE; // 0
const IN_R = xR - cE;
const IN_B = zB - cE;

// ---- helpers -------------------------------------------------------------------------------
const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];
const len = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);

type Side = 'east' | 'west';

function trace(side: Side): Plan {
  const east = side === 'east';
  /** The balcony wall, in from the outer wall on the far side (right for 6 and 7, left for 2 and 3). */
  const xBal = east ? px(504.5 - RECESS) : px(RECESS);

  const rooms: Room[] = [];
  const walls: Wall[] = [];
  const openings: Opening[] = [];
  const obstacles: Obstacle[] = [];
  const slabs: Slab[] = [];

  const room = (id: RoomId, name: string, l: { w: number; d: number } | null, poly: Vec2[], floor: Room['floor']) =>
    rooms.push({ id, name, label: l ? { a: l.w, b: l.d } : null, poly, floor, flat: null });
  const wall = (id: string, a: Vec2, b: Vec2, exterior: boolean, thickness = exterior ? E : T): Wall => {
    const w: Wall = { id, a, b, thickness, height: CEILING, exterior };
    walls.push(w);
    return w;
  };
  /** Offset along w of a point on it (by x for a horizontal wall, z for a vertical one). */
  const along = (w: Wall, at: number) =>
    Math.abs(w.a.z - w.b.z) < 1 ? Math.abs(at - w.a.x) : Math.abs(at - w.a.z);
  /** Keeps an opening clear of the walls at its wall's ends. */
  const clamp = (w: Wall, offset: number, width: number, inset = cT) =>
    Math.min(Math.max(offset, inset + width / 2), len(w) - inset - width / 2);
  const add = (o: Opening) => openings.push(o);
  /** Openings are placed by their centre in relative px across the wall (x on a horizontal wall, z on a vertical one). */
  const win = (id: string, w: Wall, at: number, width: number) =>
    add({ id, wallId: w.id, kind: 'window', offset: clamp(w, along(w, px(at)), width), width, height: WINDOW_H, sill: WINDOW_SILL });
  const vent = (id: string, w: Wall, at: number) =>
    add({ id, wallId: w.id, kind: 'ventilator', offset: clamp(w, along(w, px(at)), VENT_W), width: VENT_W, height: VENT_H, sill: VENT_SILL });
  const door = (id: string, w: Wall, at: number, width: number, hinge: 'start' | 'end', into: RoomId) =>
    add({ id, wallId: w.id, kind: 'door', offset: clamp(w, along(w, px(at)), width), width, height: DOOR_H, sill: 0, swing: { hinge, into } });
  const ob = (id: string, kind: Obstacle['kind'], r: RoomId, poly: Vec2[], height: number) =>
    obstacles.push({ id, kind, room: r, poly, height });

  // ---- rooms -------------------------------------------------------------------------------
  const livX0 = east ? IN_L : xBal + cE;
  const livX1 = east ? xBal - cE : IN_R;
  const balX0 = east ? xBal + cE : xBal - cE - BALCONY.w;
  const balX1 = east ? xBal + cE + BALCONY.w : xBal - cE;
  room('living', 'Living / Dining', LIVING, rect(livX0, zLT + cT, livX1, zLB - cT), 'tile');
  room('master', 'Master bedroom', MASTER, rect(IN_L, zLB + cT, xM - cT, IN_B), 'wood');
  room('bed1', 'Bedroom I', BED1, rect(IN_L, IN_T, xA - cT, zLT - cT), 'wood');
  room('bed2', 'Bedroom II', BED2, rect(xB + cT, IN_T, IN_R, zLT - cT), 'wood');
  room('kitchen', 'Kitchen', KITCHEN, rect(xK + cT, zLB + cT, IN_R, zKU - cT), 'tile');
  room('toiletM', 'Master toilet', TOILET_M, rect(xM + cT, zTM + cT, xK - cT, IN_B), 'tile');
  // the one toilet between the bedrooms, off the passage (the drawing's name)
  room('toilet1', 'Toilet', TOILET, rect(xA + cT, IN_T, xB - cT, zTB - cT), 'tile');
  room('utility', 'Utility', UTILITY, rect(xK + cT, zKU + cT, IN_R, IN_B), 'cement');
  room('balcony', 'Balcony', BALCONY, rect(balX0, zLT + cT, balX1, zLB - cT), 'wood');
  // the lobby in front of the master bedroom and master toilet, open to the living room
  room('foyer', 'Lobby', null, rect(xM + cT, zLB + cT, xK - cT, zTM - cT), 'tile');
  // the passage under the toilet, open to the living room, leading to a bedroom and the toilet
  room('passage', 'Passage', null, rect(xA + cT, zTB + cT, xB - cT, zLT - cT), 'tile');

  // ---- walls -------------------------------------------------------------------------------
  // Split wherever the room on either face changes, so each face sees one room.
  // exterior, top and bottom (they run to the outer corners)
  const topBed1 = wall('top-bed1', v(xL - cE, zT), v(xA, zT), true);
  const topT1 = wall('top-t1', v(xA, zT), v(xB, zT), true);
  const topBed2 = wall('top-bed2', v(xB, zT), v(xR + cE, zT), true);
  const botMaster = wall('bot-master', v(xL - cE, zB), v(xM, zB), true);
  const botToiletM = wall('bot-toiletM', v(xM, zB), v(xK, zB), true);
  const botUtility = wall('bot-utility', v(xK, zB), v(xR + cE, zB), true);
  // exterior, left and right; the living row's entry wall is on the corridor side
  const leftBed1 = wall('left-bed1', v(xL, zT), v(xL, zLT), true);
  const leftMaster = wall('left-master', v(xL, zLB), v(xL, zB), true);
  const rightBed2 = wall('right-bed2', v(xR, zT), v(xR, zLT), true);
  wall('right-kitchen', v(xR, zLB), v(xR, zKU), true);
  wall('right-utility', v(xR, zKU), v(xR, zB), true);
  const entry = east
    ? wall('left-living', v(xL, zLT), v(xL, zLB), true)
    : wall('right-living', v(xR, zLT), v(xR, zLB), true);
  // the balcony wall and the recess's caps
  const balc = wall('balc', v(xBal, zLT), v(xBal, zLB), true);
  if (east) {
    wall('bed2-bot-balc', v(xBal, zLT), v(xR, zLT), true, T);
    wall('kit-top-balc', v(xBal, zLB), v(xR, zLB), true, T);
  } else {
    wall('bed1-bot-balc', v(xL, zLT), v(xBal, zLT), true, T);
    wall('master-top-balc', v(xL, zLB), v(xBal, zLB), true, T);
  }
  // living room top: Bedroom-I | open to the passage | Bedroom-II
  const livTopW = wall('liv-top-w', v(east ? xL : xBal, zLT), v(xA, zLT), false);
  const livTopE = wall('liv-top-e', v(xB, zLT), v(east ? xBal : xR, zLT), false);
  // living room bottom: master bedroom | open to the lobby | kitchen (open in 6 and 7, from px 363 to 469)
  wall('liv-bot-w', v(east ? xL : xBal, zLB), v(xM, zLB), false);
  if (east) {
    wall('kit-top-w', v(xK, zLB), v(px(363), zLB), false);
    wall('stub', v(px(469), zLB), v(xBal, zLB), false);
  } else {
    wall('kit-top', v(xK, zLB), v(xR, zLB), false);
  }
  // top row partitions
  wall('bed1-t1', v(xA, zT), v(xA, zTB), false);
  const bed1DoorWall = wall('bed1-door-wall', v(xA, zTB), v(xA, zLT), false);
  wall('t1-bed2', v(xB, zT), v(xB, zTB), false);
  const bed2DoorWall = wall('bed2-door-wall', v(xB, zTB), v(xB, zLT), false);
  const tbT1 = wall('tb-t1', v(xA, zTB), v(xB, zTB), false);
  // bottom row partitions
  const mbrDoorWall = wall('mbr-door-wall', v(xM, zLB), v(xM, zTM), false);
  const mbrTm = wall('mbr-tm', v(xM, zTM), v(xM, zB), false);
  wall('tm-top', v(xM, zTM), v(xK, zTM), false);
  // lobby | kitchen: a wall in 6 and 7; in 2 and 3 the kitchen opens off the lobby here
  if (east) wall('foyer-kit', v(xK, zLB), v(xK, zTM), false);
  wall('tm-kit', v(xK, zTM), v(xK, zKU), false);
  wall('tm-util', v(xK, zKU), v(xK, zB), false);
  const kitUtil = wall('kit-util', v(xK, zKU), v(xR, zKU), false);

  // ---- openings (centres read off the drawing, relative px) ----------------------------------
  door('door-main', entry, 201, DOOR_MAIN, 'start', 'living');
  add({
    id: 'french-balcony',
    wallId: balc.id,
    kind: 'french',
    offset: clamp(balc, along(balc, px(252.5)), 2000),
    width: 2000,
    height: DOOR_H,
    sill: 0,
  });
  door('door-toilet1', tbT1, east ? 234 : 287, DOOR_TOILET, east ? 'start' : 'end', 'toilet1');
  door('door-master', mbrDoorWall, 365, DOOR_BED, 'start', 'master');
  door('door-toiletM', mbrTm, 415, DOOR_TOILET, 'start', 'toiletM');
  door('door-utility', kitUtil, 386.5, DOOR_UTILITY, 'start', 'utility');
  win('win-kitchen-utility', kitUtil, 450, 900);
  // the drawn gap runs from the kitchen/utility wall's face (px 332.5 with a real wall) to px 469: 2600
  win('win-utility', botUtility, 400.75, 2600);
  if (east) {
    door('door-bed1', bed1DoorWall, 139.5, DOOR_BED, 'end', 'bed1');
    door('door-bed2', livTopE, 338, DOOR_BED, 'start', 'bed2');
    win('win-bed1', topBed1, 113, 1500);
    win('win-bed2', rightBed2, 84.5, 1500);
    win('win-living', entry, 299.5, 900);
    win('win-master', botMaster, 187, 1500);
    vent('vent-toilet1', topT1, 238);
    vent('vent-toiletM', botToiletM, 257);
  } else {
    door('door-bed1', livTopW, 184, DOOR_BED, 'end', 'bed1');
    door('door-bed2', bed2DoorWall, 140, DOOR_BED, 'end', 'bed2');
    win('win-bed1', leftBed1, 84.5, 1500);
    win('win-bed2', topBed2, 394, 1500);
    win('win-master-side', leftMaster, 384.5, 1200);
    win('win-master', botMaster, 203, 900);
    vent('vent-toilet1', topT1, 283.5);
    vent('vent-toiletM', botToiletM, 254);
  }

  // ---- fittings --------------------------------------------------------------------------------
  // the toilet: WC against the top wall under the ventilator, basin on the wall away from the door
  const t1x0 = xA + cT;
  const t1x1 = xB - cT;
  const t1b = zTB - cT;
  const wc1 = east ? px(238) : px(283.5);
  ob('wc-toilet1', 'wc', 'toilet1', rect(wc1 - WC_W / 2, IN_T, wc1 + WC_W / 2, IN_T + WC_D), WC_H);
  const bz = t1b / 2;
  ob(
    'basin-toilet1',
    'basin',
    'toilet1',
    east ? rect(t1x1 - BASIN_D, bz - BASIN_W / 2, t1x1, bz + BASIN_W / 2) : rect(t1x0, bz - BASIN_W / 2, t1x0 + BASIN_D, bz + BASIN_W / 2),
    BASIN_H,
  );
  // the master toilet: WC against the bottom wall under the ventilator, basin on the kitchen-side wall
  const wcM = east ? px(257) : px(254);
  ob('wc-toiletM', 'wc', 'toiletM', rect(wcM - WC_W / 2, IN_B - WC_D, wcM + WC_W / 2, IN_B), WC_H);
  const bzM = (zTM + cT + IN_B) / 2;
  ob('basin-toiletM', 'basin', 'toiletM', rect(xK - cT - BASIN_D, bzM - BASIN_W / 2, xK - cT, bzM + BASIN_W / 2), BASIN_H);
  // the kitchen: an L-counter along the outer wall and the utility wall, the sink at the L's far end
  const kb = zKU - cT;
  const kt = zLB + cT;
  ob('counter-side', 'counter', 'kitchen', rect(IN_R - COUNTER_DEPTH, kt, IN_R, kb), COUNTER_H);
  ob('counter-back', 'counter', 'kitchen', rect(px(448), kb - COUNTER_DEPTH, IN_R - COUNTER_DEPTH, kb), COUNTER_H);
  ob('sink-kitchen', 'sink', 'kitchen', rect(px(410), kb - COUNTER_DEPTH, px(448), kb), SINK_H);

  // ---- slabs -----------------------------------------------------------------------------------
  slabs.push({ id: 'balcony', kind: 'balcony', poly: rect(balX0, zLT + cT, balX1, zLB - cT) });
  // the ledges' drawn outlines (px, relative): the bottom one is the same in both columns
  const ledgeT = east ? [62, 312] : [209, 446.5];
  const ledgeB = [103, 332];
  slabs.push({ id: 'ledge-top', kind: 'ledge', poly: rect(px(ledgeT[0]!), px(-39.5), px(ledgeT[1]!), zT - cE) });
  slabs.push({ id: 'ledge-bottom', kind: 'ledge', poly: rect(px(ledgeB[0]!), zB + cE, px(ledgeB[1]!), px(548.5)) });

  return { rooms, walls, openings, obstacles, slabs, context: [], ceiling: CEILING, flats: [], core: [] };
}

const EAST = trace('east');
const WEST = trace('west');

/** Flat 3's corridor wall has a living-room window (centre 298.5 px down); flat 2's backs onto the staircase. */
const WEST_WINDOWED: Plan = (() => {
  const p = structuredClone(WEST);
  const w = p.walls.find((x) => x.id === 'right-living')!;
  p.openings.push({
    id: 'win-living',
    wallId: w.id,
    kind: 'window',
    offset: px(298.5) - w.a.z,
    width: 900,
    height: WINDOW_H,
    sill: WINDOW_SILL,
  });
  return p;
})();

// ---- placement: as test/fixtures/brochure-floor.ts puts them (image px → mm, origin px (919.5, 2132.5)) -----
const X = (p: number) => (p - 919.5) * K;
const Z = (p: number) => (p - 2132.5) * K;
/** Moves the fragment's outer wall centre lines (-115, -115) onto (left, top). */
const at = (left: number, top: number) => ({ dx: left + cE, dz: top + cE });
/** Flats 6 and 7 stand flush on the corridor face, as flat 8 does (left wall centre -115). */
const FACE_C = -cE;

/** Flat 7 (`e2`): flat 8's column, next up. */
export const FLAT7: Plan = placeFlat(EAST, { id: 'f7', number: 7, ...at(FACE_C, Z(1453.5)) });
/** Flat 6 (`e3`): flat 8's column, above flat 7. */
export const FLAT6: Plan = placeFlat(EAST, { id: 'f6', number: 6, ...at(FACE_C, Z(778.5)) });
/** Flat 2 (`w2`): across the corridor from flat 7, beside the staircase. */
export const FLAT2: Plan = placeFlat(WEST, { id: 'f2', number: 2, ...at(X(115), Z(1453.5)) });
/** Flat 3 (`w3`): across the corridor from flat 6. */
export const FLAT3: Plan = placeFlat(WEST_WINDOWED, { id: 'f3', number: 3, ...at(X(141), Z(778.5)) });
