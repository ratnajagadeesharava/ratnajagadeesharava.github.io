/**
 * The retired context shell's floor (once src/context/floor.ts), kept as a test fixture only:
 * floorFlats.test.ts checks the placed flats against its walls.
 *
 * Calibrated from the brochure's typical-floor plan by the flat's method: the brochure's walls are read
 * off the image at 16 px per foot (19.05 mm per px), the same scale the flat was calibrated at,
 * and the image's frame is tied to the flat's plan frame by its interior top-left corner, which
 * is image pixel (919.5, 2132.5). The drawn walls are thinner than real ones, so centre lines are
 * read from the image and real thicknesses (230 outer, 115 inner) put around them. The corridor
 * face is snapped to the flat's main-door wall (x = -230) along its whole length.
 *
 * - The four flats of the flat's own type are copies of its walls (translated: the brochure
 *   draws them unmirrored). The two on the far side of the corridor have the living row's
 *   balcony and entry swapped, as drawn.
 * - The four smaller flats share one template measured off the nearest of them.
 * - The core: corridor, two voids, two stairwells, the lift lobby with its lift and fire
 *   shaft, and a bank of three lifts. Two lifts get cars (LIFT_CAR, assumed): the lobby lift
 *   (first: Moving day starts there) and the lowest of the bank. The other shafts are closed.
 * - Doors are gaps (no leaves); windows are solid; other flats' balconies are left out.
 * - Areas name where a point is (another flat, the corridor, a stairwell, the lift lobby, a
 *   lift); flats carry a key, and only a local, git-ignored file maps keys to numbers.
 */
import { CEILING, DOOR_H, DOOR_MAIN, EXT_WALL, INT_WALL } from '../../src/plan/constants';
import type { Opening, Vec2, Wall } from '../../src/plan/types';
import { UNIT8 } from '../../src/plan/unit8';
import { LIFT_CAR, LIFT_DOOR_H, LIFT_DOOR_W } from '../../src/play/constants';

/** A named part of the floor (the retired where-am-I areas). */
interface ContextArea {
  kind: 'flat' | 'corridor' | 'lobby' | 'stair' | 'lift';
  key?: string;
  poly: Vec2[];
}

interface ContextShell {
  marker: 'FLOOR_CONTEXT_V1';
  walls: Wall[];
  openings: Opening[];
  floors: Vec2[][];
  areas: ContextArea[];
  lifts: { id: string; car: Vec2[]; door: { a: Vec2; b: Vec2 } }[];
  lobby: Vec2;
  mainDoorOutside: Vec2;
}

const K = 19.05;
const OX = 919.5;
const OZ = 2132.5;
/** Image px to plan mm. */
const X = (px: number) => (px - OX) * K;
const Z = (py: number) => (py - OZ) * K;
/** The corridor face: the flat's main-door wall's outer face; walls on it are centred here. */
const FACE_C = -EXT_WALL / 2;

const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];

const walls: Wall[] = [];
const openings: Opening[] = [];
const floors: Vec2[][] = [];
const areas: ContextArea[] = [];

function wall(id: string, a: Vec2, b: Vec2, thickness = INT_WALL): Wall {
  const w: Wall = { id, a, b, thickness, height: CEILING, exterior: thickness >= EXT_WALL };
  walls.push(w);
  return w;
}
/** A doorway (a gap, no leaf) centred `at` mm along the wall from a. */
function door(w: Wall, at: number, width: number, height = DOOR_H): void {
  openings.push({ id: `${w.id}#door${openings.length}`, wallId: w.id, kind: 'door', offset: at, width, height, sill: 0 });
}
/** Distance along a wall from a to the point's projection. */
const along = (w: Wall, p: Vec2) => {
  const dx = w.b.x - w.a.x;
  const dz = w.b.z - w.a.z;
  const l = Math.hypot(dx, dz);
  return ((p.x - w.a.x) * dx + (p.z - w.a.z) * dz) / l;
};

// ---- the four flats of the flat's own type --------------------------------------------
const U = UNIT8.walls;
const uw = (id: string) => U.find((w) => w.id === id)!;
const R_BED2 = uw('right-bed2').a.x;
const LEFT = uw('left-living').a.x;
const Z_LIV_T = uw('left-living').a.z;
const Z_LIV_B = uw('left-living').b.z;
const RECESS = uw('balc').a.x - R_BED2; // the balcony recess of the living row (negative)
const mainDoor = UNIT8.openings.find((o) => o.id === 'door-main')!;
const insideDoors = UNIT8.openings.filter((o) => o.kind === 'door' && o.id !== 'door-main');
const outline = (() => {
  const xs = UNIT8.rooms.flatMap((r) => r.poly.map((p) => p.x));
  const zs = UNIT8.rooms.flatMap((r) => r.poly.map((p) => p.z));
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: R_BED2 - EXT_WALL / 2, z1: Math.max(...zs) };
})();

/** A copy of the flat's walls moved by (dx, dz) mm; entry on the corridor side ('left' as the flat, or 'right'). */
function typeA(name: string, dx: number, dz: number, entry: 'left' | 'right'): void {
  const m = (p: Vec2) => v(p.x + dx, p.z + dz);
  for (const w of U) {
    if (w.id === 'balc' || (entry === 'right' && w.id === 'left-living')) continue;
    const c = wall(`${name}-${w.id}`, m(w.a), m(w.b), w.thickness);
    if (entry === 'left' && w.id === 'left-living') door(c, mainDoor.offset, DOOR_MAIN);
    for (const o of insideDoors.filter((x) => x.wallId === w.id)) door(c, o.offset, o.width);
  }
  if (entry === 'left') {
    // as the flat: the balcony recess on the far side, closed (balconies are left out)
    wall(`${name}-balc`, m(v(R_BED2 + RECESS, Z_LIV_T)), m(v(R_BED2 + RECESS, Z_LIV_B)), EXT_WALL);
  } else {
    // swapped: the recess on the near-the-window side, the entry flush with the bedrooms
    wall(`${name}-living-far`, m(v(LEFT - RECESS, Z_LIV_T)), m(v(LEFT - RECESS, Z_LIV_B)), EXT_WALL);
    const e = wall(`${name}-living-entry`, m(v(R_BED2, Z_LIV_T)), m(v(R_BED2, Z_LIV_B)), EXT_WALL);
    door(e, mainDoor.offset, DOOR_MAIN);
  }
  const f = rect(outline.x0 + dx, outline.z0 + dz, outline.x1 + dx, outline.z1 + dz);
  floors.push(f);
  areas.push({ kind: 'flat', key: name, poly: f });
}
// the same row as the flat, across the corridor (outer wall centre px 51 vs the flat's 916)
typeA('sw', (51 - 916) * K, 0, 'right');
// the far end of the building (top wall centre px 75 vs the flat's 2129)
typeA('ne', 0, (75 - 2129) * K, 'left');
typeA('nw', (77.5 - 916) * K, (75 - 2129) * K, 'right');

// ---- the four smaller flats: one template, measured off the one two rows up -------------
// template in image px of that flat: outer walls 916 / 1420.5 (living row 1397), 1453.5 / 1963
type Seg = { a: [number, number]; b: [number, number]; t?: number; doors?: [number, number][] };
const TB: Seg[] = [
  { a: [913, 1453.5], b: [1424, 1453.5], t: EXT_WALL },
  { a: [916, 1453.5], b: [916, 1622], t: EXT_WALL },
  { a: [916, 1790], b: [916, 1963], t: EXT_WALL },
  { a: [1420.5, 1453.5], b: [1420.5, 1622], t: EXT_WALL },
  { a: [1420.5, 1790], b: [1420.5, 1963], t: EXT_WALL },
  { a: [913, 1963], b: [1424, 1963], t: EXT_WALL },
  // living top, with the opening to the bedrooms' lobby and the second bedroom's door
  { a: [916, 1622], b: [1420.5, 1622], doors: [[1130, 1224], [1230, 1278]] },
  { a: [1127.5, 1453.5], b: [1127.5, 1622], doors: [[1569, 1618]] },
  { a: [1227, 1453.5], b: [1227, 1622] },
  { a: [1127.5, 1567], b: [1227, 1567], doors: [[1130, 1170]] },
  // living bottom, open to the foyer and the kitchen
  { a: [916, 1790], b: [1420.5, 1790], doors: [[1148, 1243], [1279, 1385]] },
  { a: [1146, 1790], b: [1146, 1963], doors: [[1794, 1843], [1848, 1889]] },
  { a: [1146, 1846], b: [1245.5, 1846] },
  { a: [1245.5, 1790], b: [1245.5, 1963] },
  { a: [1245.5, 1902], b: [1420.5, 1902], doors: [[1280, 1326]] },
];
const TB_RECESS = 1420.5 - 1397;
const TB_DOOR = 1654;

/** The template at its flat's place: px offsets (dxp, dzp); entry 'left' (corridor on its left) or 'right'. */
function typeB(name: string, dxp: number, dzp: number, entry: 'left' | 'right'): void {
  // a flat on the corridor's near side stands flush on the corridor face
  const px = (x: number) => (entry === 'left' ? FACE_C + (x - 916) * K : X(x + dxp));
  const pz = (y: number) => Z(y + dzp);
  TB.forEach((s, i) => {
    const w = wall(`${name}-${i}`, v(px(s.a[0]), pz(s.a[1])), v(px(s.b[0]), pz(s.b[1])), s.t ?? INT_WALL);
    for (const [g0, g1] of s.doors ?? []) {
      const horizontal = s.a[1] === s.b[1];
      const mid = horizontal ? v(px((g0 + g1) / 2), w.a.z) : v(w.a.x, pz((g0 + g1) / 2));
      door(w, along(w, mid), Math.abs(g1 - g0) * K);
    }
  });
  const living = (x: number, id: string, withDoor: boolean) => {
    const w = wall(`${name}-${id}`, v(px(x), pz(1622)), v(px(x), pz(1790)), EXT_WALL);
    if (withDoor) door(w, along(w, v(w.a.x, pz(TB_DOOR))), DOOR_MAIN);
  };
  if (entry === 'left') {
    living(916, 'entry', true);
    living(1397, 'balc', false);
    wall(`${name}-balc-t`, v(px(1397), pz(1622)), v(px(1420.5), pz(1622)));
    wall(`${name}-balc-b`, v(px(1397), pz(1790)), v(px(1420.5), pz(1790)));
  } else {
    living(916 + TB_RECESS, 'far', false);
    living(1420.5, 'entry', true);
  }
  const f = rect(px(920), pz(1458), px(1417), pz(1959));
  floors.push(f);
  areas.push({ kind: 'flat', key: name, poly: f });
}
typeB('e2', 0, 0, 'left');
typeB('e3', 0, 778.5 - 1453.5, 'left');
typeB('w2', 115 - 916, 0, 'right');
typeB('w3', 141 - 916, 778.5 - 1453.5, 'right');

// ---- the core ------------------------------------------------------------------------------
// the corridor face between the near-side flats (shafts and a window behind it)
wall('face-1', v(FACE_C, Z(614)), v(FACE_C, Z(778.5)), EXT_WALL);
wall('face-2', v(FACE_C, Z(1288.5)), v(FACE_C, Z(1453.5)), EXT_WALL);
wall('face-3', v(FACE_C, Z(1963)), v(FACE_C, Z(2129)), EXT_WALL);
// the building's two end walls across the corridor
wall('end-far', v(X(645), Z(232)), v(FACE_C, Z(232)), EXT_WALL);
wall('end-near', v(X(615), Z(2402)), v(FACE_C, Z(2402)), EXT_WALL);
// open-to-sky void and fire shaft at the far end (closed)
wall('void1-n', v(X(648), Z(345)), v(X(801), Z(345)));
wall('void1-e', v(X(801), Z(345)), v(X(801), Z(597)));
wall('void1-w', v(X(648), Z(345)), v(X(648), Z(597)));
// far stairwell, its door on the corridor
wall('stair1-n', v(X(648), Z(597)), v(X(801), Z(597)));
wall('stair1-s', v(X(648), Z(919)), v(X(801), Z(919)));
wall('stair1-w', v(X(648), Z(597)), v(X(648), Z(919)));
const s1e = wall('stair1-e', v(X(801), Z(597)), v(X(801), Z(919)));
door(s1e, along(s1e, v(X(801), Z(641.5))), (673 - 610) * K);
// middle void (closed)
wall('void2-n', v(X(648), Z(1030)), v(X(801), Z(1030)));
wall('void2-e', v(X(801), Z(1030)), v(X(801), Z(1214)));
wall('void2-w', v(X(648), Z(1030)), v(X(648), Z(1214)));
// the bank of three lifts, doors on the corridor; only the lowest has a car
for (const [i, y] of [1214, 1345, 1475.5, 1606.5].entries()) wall(`bank-${i}`, v(X(628), Z(y)), v(X(745), Z(y)));
wall('bank-w', v(X(628), Z(1214)), v(X(628), Z(1606.5)));
const bankE = wall('bank-e', v(X(745), Z(1214)), v(X(745), Z(1606.5)));
const LIFT_B_Z = Z(1541);
door(bankE, along(bankE, v(X(745), LIFT_B_Z)), LIFT_DOOR_W, LIFT_DOOR_H);
// near stairwell, its door on the corridor and open to the lift lobby
wall('stair2-n', v(X(615), Z(1722)), v(X(801), Z(1722)));
const s2e = wall('stair2-e', v(X(801), Z(1722)), v(X(801), Z(2030.5)));
door(s2e, along(s2e, v(X(801), Z(2005))), 900);
wall('stair2-s', v(X(690), Z(2030.5)), v(X(801), Z(2030.5)));
wall('core-w', v(X(618), Z(1722)), v(X(618), Z(2288)));
// lift lobby: open to the corridor above the shafts' east wall
wall('lobby-e', v(X(801), Z(2100)), v(X(801), Z(2288)));
const liftN = wall('lift-n', v(X(618), Z(2163)), v(X(801), Z(2163)));
const LIFT_A_X = X(682);
door(liftN, along(liftN, v(LIFT_A_X, liftN.a.z)), LIFT_DOOR_W, LIFT_DOOR_H);
wall('lift-s', v(X(618), Z(2288)), v(X(801), Z(2288)));
wall('lift-fire', v(X(744.5), Z(2163)), v(X(744.5), Z(2288)));

// circulation floors: corridor, entry areas, stairwells, lobby
floors.push(rect(X(645), Z(232), FACE_C - EXT_WALL / 2, Z(2402)));
floors.push(rect(X(615), Z(1722), X(645), Z(2402)));

// ---- lift cars (LIFT_CAR inside, assumed), each against its door wall ------------------------
const inA = liftN.a.z + INT_WALL / 2;
const carA = rect(LIFT_A_X - LIFT_CAR.w / 2, inA, LIFT_A_X + LIFT_CAR.w / 2, inA + LIFT_CAR.d);
const inB = bankE.a.x - INT_WALL / 2;
const carB = rect(inB - LIFT_CAR.d, LIFT_B_Z - LIFT_CAR.w / 2, inB, LIFT_B_Z + LIFT_CAR.w / 2);
floors.push(carA, carB);

// ---- where-am-I areas of the core (the first that holds a point wins; the corridor is last)
areas.push(
  { kind: 'lift', poly: carA },
  { kind: 'lift', poly: carB },
  { kind: 'stair', poly: rect(X(648), Z(597), X(801), Z(919)) },
  { kind: 'stair', poly: rect(X(618), Z(1722), X(801), Z(2030.5)) },
  { kind: 'lobby', poly: rect(X(618), Z(2030.5), X(801), Z(2163)) },
  { kind: 'corridor', poly: rect(X(615), Z(232), FACE_C - EXT_WALL / 2, Z(2402)) },
);

const FLOOR_CONTEXT: ContextShell = {
  marker: 'FLOOR_CONTEXT_V1',
  walls,
  openings,
  floors,
  areas,
  lifts: [
    { id: 'lift-lobby', car: carA, door: { a: v(LIFT_A_X - LIFT_DOOR_W / 2, liftN.a.z), b: v(LIFT_A_X + LIFT_DOOR_W / 2, liftN.a.z) } },
    { id: 'lift-bank', car: carB, door: { a: v(bankE.a.x, LIFT_B_Z - LIFT_DOOR_W / 2), b: v(bankE.a.x, LIFT_B_Z + LIFT_DOOR_W / 2) } },
  ],
  // the middle of the lift lobby, facing the flat's main door
  lobby: v(X(710), Z(2095)),
  mainDoorOutside: v(-EXT_WALL - 600, mainDoor.offset + Z_LIV_T),
};

export default FLOOR_CONTEXT;
