/**
 * F006: flat 6 on the brochure's typical floor, traced from its own drawing
 * (right column, third from the top, entered from the corridor on its left).
 *
 * Built like UNIT8: room interiors are the brochure labels, walls sit between
 * them at EXT_WALL / INT_WALL, and everything without a printed size (door,
 * window and fitting positions, the kitchen opening, the ledges) was measured
 * on the drawing at 19.05 mm per image px. The origin is the interior top-left
 * corner of Bedroom-I; x runs right and z runs down, as in the drawing.
 *
 * Layout (x right, z down):
 *   row 1: Bedroom-I | Toilet over a passage | Bedroom-II (its door in its bottom wall)
 *   row 2: Living / Dining (main door on the left), balcony on the right
 *   row 3: Master bedroom | lobby over Master toilet | Kitchen over Utility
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
  SHOWER,
  SHOWER_H,
  SINK_H,
  VENT_H,
  VENT_SILL,
  VENT_W,
  WC_D,
  WC_H,
  WC_W,
  WINDOW_H,
  WINDOW_SILL,
} from './constants';
import { flatOutline } from './derive';
import type { Obstacle, Opening, Plan, Room, RoomId, Slab, Vec2, Wall } from './types';

const FLAT = 'f006';

// ---- brochure labels (mm) -------------------------------------------------
const LIVING = { w: 9017, d: 3048 }; // 29'7" x 10'0"
const MASTER = { w: 4267, d: 3150 }; // 14'0" x 10'4"
const BED1 = { w: 3912, d: 3048 }; // 12'10" x 10'0"
const BED2 = { w: 3581, d: 3048 }; // 11'9" x 10'0"
const KITCHEN = { w: 3200, d: 2007 }; // 10'6" x 6'7"
const TOILET_M = { w: 1803, d: 2108 }; // 5'11" x 6'11"
const TOILET = { w: 1803, d: 2032 }; // 5'11" x 6'8"
const UTILITY = { w: 3200, d: 1041 }; // 10'6" x 3'5"
const BALCONY = { w: 1194, d: 3048 }; // 3'11" x 10'0"

const T = INT_WALL;
const E = EXT_WALL;

// ---- x lines (interior faces) ---------------------------------------------
const BED1_R = BED1.w; // 3912
const T_L = BED1_R + T; // 4027
const T_R = T_L + TOILET.w; // 5830
const BED2_L = T_R + T; // 5945
const BED2_R = BED2_L + BED2.w; // 9526
const MASTER_R = MASTER.w; // 4267
const TM_L = MASTER_R + T; // 4382
const TM_R = TM_L + TOILET_M.w; // 6185
const KIT_L = TM_R + T; // 6300
/**
 * The kitchen and utility share the straight right wall with Bedroom-II, as drawn,
 * so they are 3226 wide (printed 10'-6" = 3200; drawn 168 px = 3200; within tolerance).
 */
const KIT_R = BED2_R; // 9526
const LIV_R = LIVING.w; // 9017
const BAL_L = LIV_R + E; // 9247
const BAL_R = BAL_L + BALCONY.w; // 10441
/** End of the short wall return over the kitchen's left side (drawn 600 past its face). */
const STUB_R = KIT_L + 600; // 6900
/** Left end of the wall over the kitchen's right side (image px 1386). */
const KIT_OPEN_R = KIT_R - 591; // 8935

// ---- z lines (interior faces) ---------------------------------------------
const TOILET_B = TOILET.d; // 2032
const PASSAGE_T = TOILET_B + T; // 2147
const BED_B = BED1.d; // 3048
const LIV_T = BED_B + T; // 3163
const LIV_B = LIV_T + LIVING.d; // 6211
const MASTER_T = LIV_B + T; // 6326
const MASTER_B = MASTER_T + MASTER.d; // 9476
const TM_T = MASTER_B - TOILET_M.d; // 7368
const KIT_B = MASTER_T + KITCHEN.d; // 8333
const UTIL_T = KIT_B + T; // 8448
/** Utility ends flush with the master bedroom: 1028 deep (printed 3'-5" = 1041; drawn 54 px = 1029). */
const UTIL_B = MASTER_B; // 9476

// ---- wall centre lines ----------------------------------------------------
const cE = E / 2;
const cT = T / 2;
const TOP = -cE; // -115
const LEFT = -cE;
const BOT = MASTER_B + cE; // 9591
const RIGHT = BED2_R + cE; // 9641
const X_BED1_T = BED1_R + cT; // 3969.5
const X_T_BED2 = T_R + cT; // 5887.5
const X_MASTER = MASTER_R + cT; // 4324.5
const X_TM_KIT = TM_R + cT; // 6242.5
const X_BAL = LIV_R + cE; // 9132
const Z_TB = TOILET_B + cT; // 2089.5
const Z_LIV_T = BED_B + cT; // 3105.5
const Z_LIV_B = LIV_B + cT; // 6268.5
const Z_TM_T = TM_T - cT; // 7310.5
const Z_KIT_UTIL = KIT_B + cT; // 8390.5

// ---- helpers ----------------------------------------------------------------
const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];
const wall = (id: string, a: Vec2, b: Vec2, exterior: boolean, thickness = exterior ? E : T): Wall => ({
  id,
  a,
  b,
  thickness,
  height: CEILING,
  exterior,
});
const room = (id: RoomId, name: string, label: { w: number; d: number } | null, poly: Vec2[], floor: Room['floor']): Room => ({
  id,
  name,
  label: label ? { a: label.w, b: label.d } : null,
  poly,
  floor,
  flat: FLAT,
});
const win = (id: string, wallId: string, offset: number, width: number): Opening => ({
  id,
  wallId,
  kind: 'window',
  offset,
  width,
  height: WINDOW_H,
  sill: WINDOW_SILL,
});
const vent = (id: string, wallId: string, offset: number): Opening => ({
  id,
  wallId,
  kind: 'ventilator',
  offset,
  width: VENT_W,
  height: VENT_H,
  sill: VENT_SILL,
});
const door = (id: string, wallId: string, offset: number, width: number, hinge: 'start' | 'end', into: RoomId): Opening => ({
  id,
  wallId,
  kind: 'door',
  offset,
  width,
  height: DOOR_H,
  sill: 0,
  swing: { hinge, into },
});
const ob = (id: string, kind: Obstacle['kind'], r: RoomId, poly: Vec2[], height: number): Obstacle => ({
  id,
  kind,
  room: r,
  poly,
  height,
});

// ---- rooms ----------------------------------------------------------------
const rooms: Room[] = [
  room(
    'living',
    'Living / Dining',
    LIVING,
    // the label rectangle, plus the 115 mm threshold where the open kitchen meets it
    [
      v(0, LIV_T),
      v(LIV_R, LIV_T),
      v(LIV_R, LIV_B),
      v(KIT_OPEN_R, LIV_B),
      v(KIT_OPEN_R, MASTER_T),
      v(STUB_R, MASTER_T),
      v(STUB_R, LIV_B),
      v(0, LIV_B),
    ],
    'tile',
  ),
  room('master', 'Master bedroom', MASTER, rect(0, MASTER_T, MASTER_R, MASTER_B), 'wood'),
  room('bed1', 'Bedroom I', BED1, rect(0, 0, BED1_R, BED_B), 'wood'),
  room('bed2', 'Bedroom II', BED2, rect(BED2_L, 0, BED2_R, BED_B), 'wood'),
  room('kitchen', 'Kitchen', KITCHEN, rect(KIT_L, MASTER_T, KIT_R, KIT_B), 'tile'),
  room('toiletM', 'Master toilet', TOILET_M, rect(TM_L, TM_T, TM_R, MASTER_B), 'tile'),
  room('toilet1', 'Toilet', TOILET, rect(T_L, 0, T_R, TOILET_B), 'tile'),
  room('utility', 'Utility', UTILITY, rect(KIT_L, UTIL_T, KIT_R, UTIL_B), 'cement'),
  room('balcony', 'Balcony', BALCONY, rect(BAL_L, LIV_T, BAL_R, LIV_B), 'wood'),
  // lobby off the living room in front of the master bedroom door and the master toilet
  room('foyer', 'Lobby', null, rect(TM_L, LIV_B, TM_R, TM_T - T), 'tile'),
  // passage under the toilet, open to the living room, leading to Bedroom-I
  room('passage', 'Passage', null, rect(T_L, PASSAGE_T, T_R, LIV_T), 'tile'),
];

// ---- walls ----------------------------------------------------------------
// Walls are split wherever the room on either face changes, so each face sees one room.
const walls: Wall[] = [
  // exterior, top (left to right)
  wall('top-bed1', v(-E, TOP), v(X_BED1_T, TOP), true),
  wall('top-toilet', v(X_BED1_T, TOP), v(X_T_BED2, TOP), true),
  wall('top-bed2', v(X_T_BED2, TOP), v(BED2_R + E, TOP), true),
  // exterior, left: the corridor side (top to bottom)
  wall('left-bed1', v(LEFT, TOP), v(LEFT, Z_LIV_T), true),
  wall('left-living', v(LEFT, Z_LIV_T), v(LEFT, Z_LIV_B), true),
  wall('left-master', v(LEFT, Z_LIV_B), v(LEFT, BOT), true),
  // exterior, bottom (left to right)
  wall('bot-master', v(-E, BOT), v(X_MASTER, BOT), true),
  wall('bot-toiletM', v(X_MASTER, BOT), v(X_TM_KIT, BOT), true),
  wall('bot-utility', v(X_TM_KIT, BOT), v(BED2_R + E, BOT), true),
  // exterior, right (top to bottom)
  wall('right-bed2', v(RIGHT, TOP), v(RIGHT, LIV_T), true),
  wall('right-kitchen', v(RIGHT, LIV_B), v(RIGHT, Z_KIT_UTIL), true),
  wall('right-utility', v(RIGHT, Z_KIT_UTIL), v(RIGHT, BOT), true),
  // around the balcony
  wall('balc', v(X_BAL, Z_LIV_T), v(X_BAL, Z_LIV_B), true),
  wall('bed2-bot-balc', v(X_BAL, Z_LIV_T), v(RIGHT, Z_LIV_T), true, T),
  wall('kit-top-balc', v(LIV_R, Z_LIV_B), v(RIGHT, Z_LIV_B), true, T),
  // living room top and bottom
  wall('liv-top-w', v(LEFT, Z_LIV_T), v(T_L, Z_LIV_T), false),
  wall('bed2-bot', v(T_R, Z_LIV_T), v(X_BAL, Z_LIV_T), false),
  wall('liv-bot-w', v(LEFT, Z_LIV_B), v(TM_L, Z_LIV_B), false),
  wall('stub', v(TM_R, Z_LIV_B), v(STUB_R, Z_LIV_B), false),
  wall('kit-top-e', v(KIT_OPEN_R, Z_LIV_B), v(LIV_R, Z_LIV_B), false),
  // top row partitions
  wall('bed1-toilet', v(X_BED1_T, TOP), v(X_BED1_T, Z_TB), false),
  wall('bed1-door-wall', v(X_BED1_T, Z_TB), v(X_BED1_T, Z_LIV_T), false),
  wall('toilet-bed2', v(X_T_BED2, TOP), v(X_T_BED2, Z_TB), false),
  wall('passage-bed2', v(X_T_BED2, Z_TB), v(X_T_BED2, Z_LIV_T), false),
  wall('tb-toilet', v(X_BED1_T, Z_TB), v(X_T_BED2, Z_TB), false),
  // bottom row partitions
  wall('mbr-door-wall', v(X_MASTER, Z_LIV_B), v(X_MASTER, Z_TM_T), false),
  wall('mbr-tm', v(X_MASTER, Z_TM_T), v(X_MASTER, BOT), false),
  wall('tm-top', v(X_MASTER, Z_TM_T), v(X_TM_KIT, Z_TM_T), false),
  wall('foyer-kit', v(X_TM_KIT, Z_LIV_B), v(X_TM_KIT, Z_TM_T), false),
  wall('tm-kit', v(X_TM_KIT, Z_TM_T), v(X_TM_KIT, Z_KIT_UTIL), false),
  wall('tm-util', v(X_TM_KIT, Z_KIT_UTIL), v(X_TM_KIT, BOT), false),
  wall('kit-util', v(KIT_L, Z_KIT_UTIL), v(RIGHT, Z_KIT_UTIL), false),
];

// ---- openings -------------------------------------------------------------
// Offsets are from wall.a to the opening centre; centres were read off the drawing
// relative to the nearest room face.
const openings: Opening[] = [
  // exterior
  win('win-bed1', 'top-bed1', 2067 + E, 1500),
  vent('vent-toilet', 'top-toilet', T_L + 467 - X_BED1_T),
  win('win-bed2', 'right-bed2', 1524 - TOP, 1500),
  // the main door's hinge is at its top jamb; the leaf opens into the living room
  door('door-main', 'left-living', LIV_T + 552 - Z_LIV_T, DOOR_MAIN, 'start', 'living'),
  win('win-living', 'left-living', LIV_T + 2438 - Z_LIV_T, 900),
  win('win-master', 'bot-master', 3486 + E, 1500),
  vent('vent-toiletM', 'bot-toiletM', TM_L + 467 - X_MASTER),
  // the utility's wide window runs almost wall to wall (drawn 135 px)
  win('win-utility', 'bot-utility', KIT_L + 1295 - X_TM_KIT, 2550),
  {
    id: 'french-balcony',
    wallId: 'balc',
    kind: 'french',
    offset: (LIV_T + LIV_B) / 2 - Z_LIV_T,
    // drawn 103 px
    width: 1950,
    height: DOOR_H,
    sill: 0,
  },
  // interior
  door('door-bed1', 'bed1-door-wall', BED_B - DOOR_BED / 2 - Z_TB, DOOR_BED, 'end', 'bed1'),
  door('door-bed2', 'bed2-bot', BED2_L + 457 - T_R, DOOR_BED, 'start', 'bed2'),
  door('door-toilet', 'tb-toilet', T_L + 376 - X_BED1_T, DOOR_TOILET, 'start', 'toilet1'),
  door('door-master', 'mbr-door-wall', MASTER_T + 467 - Z_LIV_B, DOOR_BED, 'start', 'master'),
  door('door-toiletM', 'mbr-tm', TM_T + 400 - Z_TM_T, DOOR_TOILET, 'start', 'toiletM'),
  // kit-util starts at the kitchen's left face
  door('door-utility', 'kit-util', 991, DOOR_UTILITY, 'start', 'utility'),
  win('win-kitchen-utility', 'kit-util', KIT_R - 981 - KIT_L, 900),
];

// ---- fixed obstacles ------------------------------------------------------
/** Left end of the counter along the utility wall, where the sink is (image px 1324). */
const COUNTER_BACK_L = KIT_R - 1762; // 7764
/** Right end of the sink bowl (image px 1360). */
const SINK_R = 8410;
const T_BASIN_Z = 1448;
const TM_BASIN_Z = TM_T + 350;
const obstacles: Obstacle[] = [
  // kitchen L-counter, as convex pieces: along the right wall, and along the utility wall with the sink
  ob('counter-side', 'counter', 'kitchen', rect(KIT_R - COUNTER_DEPTH, MASTER_T, KIT_R, KIT_B), COUNTER_H),
  ob('counter-back', 'counter', 'kitchen', rect(SINK_R, KIT_B - COUNTER_DEPTH, KIT_R - COUNTER_DEPTH, KIT_B), COUNTER_H),
  ob('sink-kitchen', 'sink', 'kitchen', rect(COUNTER_BACK_L, KIT_B - COUNTER_DEPTH, SINK_R, KIT_B), SINK_H),
  // Toilet: WC against the top wall at the left, shower top-right, basin on the right wall
  ob('wc-toilet', 'wc', 'toilet1', rect(4450 - WC_W / 2, 0, 4450 + WC_W / 2, WC_D), WC_H),
  ob('shower-toilet', 'shower', 'toilet1', rect(T_R - SHOWER, 0, T_R, SHOWER), SHOWER_H),
  ob('basin-toilet', 'basin', 'toilet1', rect(T_R - BASIN_D, T_BASIN_Z - BASIN_W / 2, T_R, T_BASIN_Z + BASIN_W / 2), BASIN_H),
  // Master toilet: basin on the right wall, WC against the bottom wall, shower bottom-right (drawn 905 x 1000)
  ob('basin-toiletM', 'basin', 'toiletM', rect(TM_R - BASIN_D, TM_BASIN_Z - BASIN_W / 2, TM_R, TM_BASIN_Z + BASIN_W / 2), BASIN_H),
  ob('wc-toiletM', 'wc', 'toiletM', rect(4849 - WC_W / 2, MASTER_B - WC_D, 4849 + WC_W / 2, MASTER_B), WC_H),
  ob('shower-toiletM', 'shower', 'toiletM', rect(TM_R - SHOWER, MASTER_B - 1000, TM_R, MASTER_B), SHOWER_H),
];

// ---- slabs ------------------------------------------------------------------
const slabs: Slab[] = [
  { id: 'balcony', kind: 'balcony', poly: rect(BAL_L, LIV_T, BAL_R, LIV_B) },
  { id: 'ledge-top', kind: 'ledge', poly: rect(1130, -830, 5860, -E) },
  { id: 'ledge-bottom', kind: 'ledge', poly: rect(1860, MASTER_B + E, 6140, 10270) },
];

const base: Plan = { rooms, walls, openings, obstacles, slabs, context: [], ceiling: CEILING, flats: [], core: [] };
export const F006: Plan = {
  ...base,
  flats: [{ id: FLAT, number: 6, poly: flatOutline(base), entry: 'door-main', label: 'F006' }],
};
