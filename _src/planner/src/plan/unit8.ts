/**
 * The flat, as fixed by the brochure.
 *
 * Room interiors are exactly the brochure labels; walls sit between them at
 * EXT_WALL / INT_WALL. Everything without a printed size (door and window
 * positions, columns, the counter, the passage and lobby) is calibrated against
 * the brochure image at about 16 px per foot (19.05 mm per px).
 *
 * Layout (x right, z down):
 *   row 1: Bedroom-I | Toilet-I | Toilet-II | Bedroom-II, with a passage under the toilets
 *   row 2: Living / Dining (entry on the left), balcony on the right
 *   row 3: Master bedroom | lobby + Master toilet | Kitchen over Store and Utility
 */
import {
  BASIN_D,
  BASIN_H,
  BASIN_W,
  CEILING,
  COLUMN,
  COLUMN_PROJECTION,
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

// ---- brochure labels (mm) -------------------------------------------------
const LIVING = { w: 10058, d: 3200 }; // 33'0" x 10'6"
const MASTER = { w: 4267, d: 3454 }; // 14'0" x 11'4"
const BED1 = { w: 3378, d: 3150 }; // 11'1" x 10'4"
const BED2 = { w: 3327, d: 3150 }; // 10'11" x 10'4"
const KITCHEN = { w: 4369, d: 2311 }; // 14'4" x 7'7"
const TOILET_M = { w: 1803, d: 2413 }; // 5'11" x 7'11"
const TOILET = { w: 1803, d: 1905 }; // 5'11" x 6'3"
const STORE = { w: 1270, d: 1143 }; // 4'2" x 3'9"
const UTILITY = { w: 2997, d: 1041 }; // 9'10" x 3'5"
const BALCONY = { w: 1346, d: 3200 }; // 4'5" x 10'6"

const T = INT_WALL;
const E = EXT_WALL;

// ---- x lines (interior faces) ---------------------------------------------
const BED1_R = BED1.w; // 3378
const T1_L = BED1_R + T; // 3493
const T1_R = T1_L + TOILET.w; // 5296
const T2_L = T1_R + T; // 5411
const T2_R = T2_L + TOILET.w; // 7214
const BED2_L = T2_R + T; // 7329
const BED2_R = BED2_L + BED2.w; // 10656
const MASTER_R = MASTER.w; // 4267; the Bedroom-I door wall is on the same line
const TM_L = MASTER_R + T; // 4382
const TM_R = TM_L + TOILET_M.w; // 6185
const KIT_L = TM_R + T; // 6300
const KIT_R = KIT_L + KITCHEN.w; // 10669
const STORE_R = KIT_L + STORE.w; // 7570
const UTIL_L = STORE_R + T; // 7685
const UTIL_R = UTIL_L + UTILITY.w; // 10682 (13 mm proud of the kitchen: label rounding)
const LIV_R = LIVING.w; // 10058
const BAL_L = LIV_R + E; // 10288
const BAL_R = BAL_L + BALCONY.w; // 11634
/** End of the short wall return over the kitchen's left side (image px 371). */
const STUB_R = 6896;

// ---- z lines (interior faces) ---------------------------------------------
const TOILET_B = TOILET.d; // 1905
const PASSAGE_T = TOILET_B + T; // 2020
const BED_B = BED1.d; // 3150
const LIV_T = BED_B + T; // 3265
const LIV_B = LIV_T + LIVING.d; // 6465
const MASTER_T = LIV_B + T; // 6580
const MASTER_B = MASTER_T + MASTER.d; // 10034
const TM_T = MASTER_B - TOILET_M.d; // 7621
const KIT_B = MASTER_T + KITCHEN.d; // 8891; the store sits directly below, open to the kitchen
const STORE_B = KIT_B + STORE.d; // 10034, flush with the master bedroom
const UTIL_T = KIT_B + T; // 9006
const UTIL_B = UTIL_T + UTILITY.d; // 10047 (13 mm below the store: label rounding)

// ---- wall centre lines ----------------------------------------------------
const cE = E / 2;
const cT = T / 2;
const TOP = -cE; // -115
const LEFT = -cE;
const BOT = MASTER_B + cE; // 10149
const BOT_U = UTIL_B + cE; // 10162
const R_BED2 = BED2_R + cE; // 10771
const R_KIT = KIT_R + cE; // 10784
const R_UTIL = UTIL_R + cE; // 10797
const X_BED1_T1 = BED1_R + cT; // 3435.5
const X_T1_T2 = T1_R + cT; // 5353.5
const X_T2_BED2 = T2_R + cT; // 7271.5
const X_MASTER = MASTER_R + cT; // 4324.5
const X_TM_KIT = TM_R + cT; // 6242.5
const X_STORE_UTIL = STORE_R + cT; // 7627.5
const X_BAL = LIV_R + cE; // 10173
const Z_TB = TOILET_B + cT; // 1962.5
const Z_LIV_T = BED_B + cT; // 3207.5
const Z_LIV_B = LIV_B + cT; // 6522.5
const Z_TM_T = TM_T - cT; // 7563.5
const Z_KIT_UTIL = KIT_B + cT; // 8948.5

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
  flat: 'own',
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
    [v(0, LIV_T), v(LIV_R, LIV_T), v(LIV_R, MASTER_T), v(STUB_R, MASTER_T), v(STUB_R, LIV_B), v(0, LIV_B)],
    'tile',
  ),
  room('master', 'Master bedroom', MASTER, rect(0, MASTER_T, MASTER_R, MASTER_B), 'wood'),
  room(
    'bed1',
    'Bedroom I',
    BED1,
    // the label rectangle, plus the door alcove under Toilet I
    [v(0, 0), v(BED1_R, 0), v(BED1_R, PASSAGE_T), v(MASTER_R, PASSAGE_T), v(MASTER_R, BED_B), v(0, BED_B)],
    'wood',
  ),
  room('bed2', 'Bedroom II', BED2, rect(BED2_L, 0, BED2_R, BED_B), 'wood'),
  room('kitchen', 'Kitchen', KITCHEN, rect(KIT_L, MASTER_T, KIT_R, KIT_B), 'tile'),
  room('toiletM', 'Master toilet', TOILET_M, rect(TM_L, TM_T, TM_R, MASTER_B), 'tile'),
  room('toilet1', 'Toilet (Bedroom I)', TOILET, rect(T1_L, 0, T1_R, TOILET_B), 'tile'),
  room('toilet2', 'Toilet (Bedroom II)', TOILET, rect(T2_L, 0, T2_R, TOILET_B), 'tile'),
  room('store', 'Store', STORE, rect(KIT_L, KIT_B, STORE_R, STORE_B), 'tile'),
  room('utility', 'Utility', UTILITY, rect(UTIL_L, UTIL_T, UTIL_R, UTIL_B), 'cement'),
  room('balcony', 'Balcony', BALCONY, rect(BAL_L, LIV_T, BAL_R, LIV_B), 'wood'),
  // lobby off the living room in front of the master bedroom and master toilet
  room('foyer', 'Lobby', null, rect(TM_L, LIV_B, TM_R, TM_T - T), 'tile'),
  // passage under the two toilets, leading to both bedrooms
  room('passage', 'Passage', null, rect(TM_L, PASSAGE_T, T2_R, LIV_T), 'tile'),
];

// ---- walls ----------------------------------------------------------------
// Walls are split wherever the room on either face changes, so each face sees one room.
const walls: Wall[] = [
  // exterior, top (left to right)
  wall('top-bed1', v(-E, TOP), v(X_BED1_T1, TOP), true),
  wall('top-t1', v(X_BED1_T1, TOP), v(X_T1_T2, TOP), true),
  wall('top-t2', v(X_T1_T2, TOP), v(X_T2_BED2, TOP), true),
  wall('top-bed2', v(X_T2_BED2, TOP), v(BED2_R + E, TOP), true),
  // exterior, left (top to bottom)
  wall('left-bed1', v(LEFT, TOP), v(LEFT, Z_LIV_T), true),
  wall('left-living', v(LEFT, Z_LIV_T), v(LEFT, Z_LIV_B), true),
  wall('left-master', v(LEFT, Z_LIV_B), v(LEFT, BOT), true),
  // exterior, bottom (left to right)
  wall('bot-master', v(-E, BOT), v(X_MASTER, BOT), true),
  wall('bot-toiletM', v(X_MASTER, BOT), v(X_TM_KIT, BOT), true),
  wall('bot-store', v(X_TM_KIT, BOT), v(X_STORE_UTIL, BOT), true),
  wall('bot-utility', v(X_STORE_UTIL, BOT_U), v(R_UTIL, BOT_U), true),
  // exterior, right (top to bottom)
  wall('right-bed2', v(R_BED2, TOP), v(R_BED2, LIV_T), true),
  wall('right-kitchen', v(R_KIT, LIV_B), v(R_KIT, Z_KIT_UTIL), true),
  wall('right-utility', v(R_UTIL, Z_KIT_UTIL), v(R_UTIL, UTIL_B + E), true),
  // around the balcony
  wall('balc', v(X_BAL, Z_LIV_T), v(X_BAL, Z_LIV_B), true),
  wall('bed2-bot-balc', v(X_BAL, Z_LIV_T), v(R_BED2, Z_LIV_T), true, T),
  wall('kit-top-balc', v(LIV_R, Z_LIV_B), v(R_KIT, Z_LIV_B), true, T),
  // living room top and bottom
  wall('liv-top-w', v(LEFT, Z_LIV_T), v(TM_L, Z_LIV_T), false),
  wall('liv-top-e', v(T2_R, Z_LIV_T), v(X_BAL, Z_LIV_T), false),
  wall('liv-bot-w', v(LEFT, Z_LIV_B), v(TM_L, Z_LIV_B), false),
  wall('stub', v(TM_R, Z_LIV_B), v(STUB_R, Z_LIV_B), false),
  // top row partitions
  wall('bed1-t1', v(X_BED1_T1, TOP), v(X_BED1_T1, Z_TB), false),
  wall('t1-t2', v(X_T1_T2, TOP), v(X_T1_T2, Z_TB), false),
  wall('t2-bed2', v(X_T2_BED2, TOP), v(X_T2_BED2, Z_TB), false),
  wall('bed2-door-wall', v(X_T2_BED2, Z_TB), v(X_T2_BED2, Z_LIV_T), false),
  wall('tb-bed1', v(BED1_R, Z_TB), v(X_MASTER, Z_TB), false),
  wall('tb-t1', v(X_MASTER, Z_TB), v(X_T1_T2, Z_TB), false),
  wall('tb-t2', v(X_T1_T2, Z_TB), v(X_T2_BED2, Z_TB), false),
  wall('bed1-door-wall', v(X_MASTER, Z_TB), v(X_MASTER, Z_LIV_T), false),
  // bottom row partitions
  wall('mbr-door-wall', v(X_MASTER, Z_LIV_B), v(X_MASTER, Z_TM_T), false),
  wall('mbr-tm', v(X_MASTER, Z_TM_T), v(X_MASTER, BOT), false),
  wall('tm-top', v(X_MASTER, Z_TM_T), v(X_TM_KIT, Z_TM_T), false),
  wall('tm-foyer-kit', v(X_TM_KIT, Z_LIV_B), v(X_TM_KIT, Z_TM_T), false),
  wall('tm-kit', v(X_TM_KIT, Z_TM_T), v(X_TM_KIT, KIT_B), false),
  wall('tm-store', v(X_TM_KIT, KIT_B), v(X_TM_KIT, BOT), false),
  wall('kit-util', v(STORE_R, Z_KIT_UTIL), v(R_KIT, Z_KIT_UTIL), false),
  wall('store-util', v(X_STORE_UTIL, Z_KIT_UTIL), v(X_STORE_UTIL, BOT_U), false),
];

// ---- openings -------------------------------------------------------------
// Offsets are from wall.a to the opening centre; centres were read off the image.
const openings: Opening[] = [
  // exterior
  win('win-bed1', 'top-bed1', 2075 + E, 1500),
  vent('vent-toilet1', 'top-t1', 3964 - X_BED1_T1),
  vent('vent-toilet2', 'top-t2', 6743 - X_T1_T2),
  door('door-main', 'left-living', 3840 - Z_LIV_T, DOOR_MAIN, 'start', 'living'),
  win('win-living', 'left-living', 5847.5 - Z_LIV_T, 900),
  win('win-master', 'bot-master', 3500 + E, 1500),
  vent('vent-toiletM', 'bot-toiletM', 5760 - X_MASTER),
  win('win-store', 'bot-store', 6880 - X_TM_KIT, 900),
  win('win-utility', 'bot-utility', 8885 - X_STORE_UTIL, 2400),
  win('win-bed2', 'right-bed2', 1581 - TOP, 1500),
  win('win-kitchen', 'right-kitchen', 7496 - LIV_B, 1200),
  {
    id: 'french-balcony',
    wallId: 'balc',
    kind: 'french',
    offset: (LIV_T + LIV_B) / 2 - Z_LIV_T,
    width: 2400,
    height: DOOR_H,
    sill: 0,
  },
  // interior
  door('door-toilet1', 'bed1-t1', 1515 - TOP, DOOR_TOILET, 'end', 'toilet1'),
  door('door-toilet2', 't2-bed2', 1515 - TOP, DOOR_TOILET, 'end', 'toilet2'),
  door('door-bed1', 'bed1-door-wall', BED_B - DOOR_BED / 2 - Z_TB, DOOR_BED, 'end', 'bed1'),
  door('door-bed2', 'bed2-door-wall', BED_B - DOOR_BED / 2 - Z_TB, DOOR_BED, 'end', 'bed2'),
  door('door-master', 'mbr-door-wall', 7043 - Z_LIV_B, DOOR_BED, 'start', 'master'),
  door('door-toiletM', 'mbr-tm', 8982 - Z_TM_T, DOOR_TOILET, 'start', 'toiletM'),
  door('door-utility', 'kit-util', 8079 - STORE_R, DOOR_UTILITY, 'start', 'utility'),
  win('win-kitchen-utility', 'kit-util', 9609 - STORE_R, 900),
];

// ---- fixed obstacles ------------------------------------------------------
const wcAgainstTop = (id: string, r: RoomId, cx: number) => ob(id, 'wc', r, rect(cx - WC_W / 2, 0, cx + WC_W / 2, WC_D), WC_H);
const obstacles: Obstacle[] = [
  // kitchen L-counter, as two convex pieces: along the right wall, and along the utility wall
  ob('counter-side', 'counter', 'kitchen', rect(KIT_R - COUNTER_DEPTH, MASTER_T, KIT_R, KIT_B), COUNTER_H),
  ob('counter-back', 'counter', 'kitchen', rect(8510, KIT_B - COUNTER_DEPTH, KIT_R - COUNTER_DEPTH, KIT_B), COUNTER_H),
  ob('sink-utility', 'sink', 'utility', rect(UTIL_R - 740, 9100, UTIL_R, 10000), SINK_H),
  // Toilet I: WC top-left, shower top-right, basin on the right wall
  wcAgainstTop('wc-toilet1', 'toilet1', 4017),
  ob('shower-toilet1', 'shower', 'toilet1', rect(T1_R - SHOWER, 0, T1_R, SHOWER), SHOWER_H),
  ob('basin-toilet1', 'basin', 'toilet1', rect(T1_R - BASIN_D, 1467 - BASIN_W / 2, T1_R, 1467 + BASIN_W / 2), BASIN_H),
  // Toilet II mirrors Toilet I
  wcAgainstTop('wc-toilet2', 'toilet2', 6690),
  ob('shower-toilet2', 'shower', 'toilet2', rect(T2_L, 0, T2_L + SHOWER, SHOWER), SHOWER_H),
  ob('basin-toilet2', 'basin', 'toilet2', rect(T2_L, 1467 - BASIN_W / 2, T2_L + BASIN_D, 1467 + BASIN_W / 2), BASIN_H),
  // Master toilet: shower top-right, basin on the right wall, WC against the bottom wall
  ob('shower-toiletM', 'shower', 'toiletM', rect(TM_R - SHOWER, TM_T, TM_R, TM_T + SHOWER), SHOWER_H),
  ob('basin-toiletM', 'basin', 'toiletM', rect(TM_R - BASIN_D, 9087 - BASIN_W / 2, TM_R, 9087 + BASIN_W / 2), BASIN_H),
  ob('wc-toiletM', 'wc', 'toiletM', rect(4906 - WC_W / 2, MASTER_B - WC_D, 4906 + WC_W / 2, MASTER_B), WC_H),
  // columns, standing proud of the wall face
  ob('col-bed2', 'column', 'bed2', rect(BED2_R - COLUMN_PROJECTION, 0, BED2_R, COLUMN.len), CEILING),
  // the left-wall column straddles the living / master partition: one piece on each side
  ob('col-living', 'column', 'living', rect(0, Z_LIV_B - COLUMN.len / 2, COLUMN_PROJECTION, LIV_B), CEILING),
  ob('col-master', 'column', 'master', rect(0, MASTER_T, COLUMN_PROJECTION, Z_LIV_B + COLUMN.len / 2), CEILING),
];

// ---- slabs and context ----------------------------------------------------
const slabs: Slab[] = [
  { id: 'balcony', kind: 'balcony', poly: rect(BAL_L, LIV_T, BAL_R, LIV_B) },
  { id: 'ledge-top', kind: 'ledge', poly: rect(1150, -950, 7280, -E) },
  { id: 'ledge-bottom', kind: 'ledge', poly: rect(MASTER_R, MASTER_B + E, KIT_L, 11180) },
];

const context: Vec2[][] = [
  // the 2.0 m common corridor along the entry side
  rect(-E - 2000, -3500, -E, 5050),
  // lift lobby, lift and fire shaft across the corridor
  rect(-5600, -2000, -E - 2000, 2850),
  // edge of the neighbouring flat above, and the service shafts between the two flats
  rect(-E, -5000, 9400, -3240),
  rect(-E, -3240, 1010, -E),
];

const base: Plan = { rooms, walls, openings, obstacles, slabs, context, ceiling: CEILING, flats: [], core: [] };
export const UNIT8: Plan = {
  ...base,
  flats: [{ id: 'own', number: 8, poly: flatOutline(base), entry: 'door-main' }],
};
