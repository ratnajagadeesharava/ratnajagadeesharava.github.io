/**
 * The corridor and the building core as a plan fragment: shared rooms (corridor, lift lobby,
 * staircases, the two lift cars), the core's walls and doorways, and the core objects (lifts,
 * staircases, shafts, voids) with their brochure names.
 *
 * Read off reference/floor-plan.jpg at 19.05 mm per px, image origin px (919.5, 2132.5), the
 * owner's flat's interior top-left corner (test/fixtures/brochure-floor.ts keeps the earlier
 * hand measurement of most centre lines). Where the core meets a flat, the flat's own wall is the core's wall
 * (the flats are traced first, see large.ts and small.ts), so no wall is drawn twice: the
 * core's walls stop at, or stand beside, the flats' outer faces, read from the flats' walls.
 *
 * Where the drawing differs from that earlier measurement: the bank of three lifts is drawn between px 647 and
 * 777 (2300 x 2300 inside, as printed), not 628 and 745, which ran into flat 3; its door wall,
 * and so the bank's lift car, follows. The void over the lifts is closed by the bank's top
 * wall all the way to the corridor. The fire shaft beside the far void, and the electrical
 * shaft, EB panel and communication shaft behind the corridor face (between flats 5 and 6,
 * and between flats 7 and 8), are added as drawn.
 *
 * Doorways are gaps (no leaves). Lifts with a car (the lobby lift, first, where Moving day
 * starts, and the lowest of the bank) have a doorway; the other two lifts of the bank are
 * closed, their doors drawn on the corridor face. Every lift, staircase and shaft has a `door`:
 * its entry side (lifts: the door line; staircases: the doorway; shafts: the poly edge on the
 * corridor side).
 */
import { CEILING, DOOR_H, EXT_WALL, INT_WALL } from '../constants';
import { pointInPolygon } from '../derive';
import { stairFlights } from '../stairs';
import type { CoreObject, Opening, Plan, Room, Vec2, Wall } from '../types';
import { LIFT_CAR, LIFT_DOOR_H, LIFT_DOOR_W } from '../../play/constants';

const K = 19.05;
/** Image px to plan mm. */
const X = (px: number) => (px - 919.5) * K;
const Z = (py: number) => (py - 2132.5) * K;
const h = INT_WALL / 2;
const e = EXT_WALL / 2;
/** The corridor face of the flats on its east side (their entry walls' outer face). */
const EAST_FACE = -EXT_WALL;

const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];

/** The lobby lift (Moving day starts in it). */
export const LOBBY_LIFT = 'core-lift-a';

/** The flats' outer faces the core meets, read from their walls. */
export interface FlatFaces {
  /** Corridor-side (east) outer faces of the flats across the corridor. */
  w1: number;
  w2: number;
  w3: number;
  /** Flat 4's, by its living row, and lower down (its utility). */
  w4: number;
  w4low: number;
  /** Bottom and top outer faces along the core. */
  f1Top: number;
  f2Top: number;
  f2Bot: number;
  f3Top: number;
  f3Bot: number;
  f4Bot: number;
  f5Bot: number;
  f6Top: number;
  f6Bot: number;
  f7Top: number;
  f7Bot: number;
  ownTop: number;
}

/** Reads the faces off the placed flats (UNIT8 and FLAT1…FLAT7). */
export function flatFaces(flats: Plan[]): FlatFaces {
  const walls = new Map(flats.flatMap((f) => f.walls).map((w) => [w.id, w]));
  const w = (id: string) => {
    const x = walls.get(id);
    if (!x) throw new Error(`core: no wall ${id}`);
    return x;
  };
  const east = (id: string) => w(id).a.x + w(id).thickness / 2;
  const top = (id: string) => w(id).a.z - w(id).thickness / 2;
  const bot = (id: string) => w(id).a.z + w(id).thickness / 2;
  return {
    w1: east('f1-left-living'),
    w2: east('f2-right-living'),
    w3: east('f3-right-living'),
    w4: east('f4-left-living'),
    w4low: east('f4-right-utility'),
    f1Top: top('f1-top-bed2'),
    f2Top: top('f2-top-bed2'),
    f2Bot: bot('f2-bot-utility'),
    f3Top: top('f3-top-bed2'),
    f3Bot: bot('f3-bot-utility'),
    f4Bot: bot('f4-bot-utility'),
    f5Bot: bot('f5-bot-master'),
    f6Top: top('f6-top-bed1'),
    f6Bot: bot('f6-bot-master'),
    f7Top: top('f7-top-bed1'),
    f7Bot: bot('f7-bot-master'),
    ownTop: top('top-bed1'),
  };
}

/** The corridor and core, fitted to the flats' faces. */
export function buildCore(F: FlatFaces): Plan {
  const walls: Wall[] = [];
  const openings: Opening[] = [];
  const wall = (id: string, a: Vec2, b: Vec2, thickness = INT_WALL): Wall => {
    const w: Wall = { id: `core-${id}`, a, b, thickness, height: CEILING, exterior: thickness >= EXT_WALL };
    walls.push(w);
    return w;
  };
  /** A doorway (a gap, no leaf) centred at p on the wall. */
  const door = (id: string, w: Wall, p: Vec2, width: number, height = DOOR_H): void => {
    const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
    const offset = ((p.x - w.a.x) * (w.b.x - w.a.x) + (p.z - w.a.z) * (w.b.z - w.a.z)) / len;
    openings.push({ id: `core-door-${id}`, wallId: w.id, kind: 'door', offset, width, height, sill: 0 });
  };

  // ---- core column lines (image px, the drawing's) ------------------------------------------
  const xC = X(801); // the core's corridor wall (voids, staircases, lobby)
  const xBankW = X(647);
  const xBankE = X(777);
  const zBank = [Z(1214), Z(1345), Z(1475.5), Z(1606.5)] as const;
  const xFire = X(744.5);
  const zFireN = Z(516.5);
  const xSh = X(978); // the shafts' back wall, behind the corridor face

  // ---- the corridor face between the east flats (shafts and a window behind it) -------------
  const FACE_C = EAST_FACE + e;
  wall('face-1', v(FACE_C, F.f5Bot), v(FACE_C, F.f6Top), EXT_WALL);
  wall('face-2', v(FACE_C, F.f6Bot), v(FACE_C, F.f7Top), EXT_WALL);
  wall('face-3', v(FACE_C, F.f7Bot), v(FACE_C, F.ownTop), EXT_WALL);
  wall('sh1-e', v(xSh, F.f5Bot), v(xSh, F.f6Top));
  wall('sh2-e', v(xSh, F.f7Bot), v(xSh, F.ownTop));
  // ---- the building's two end walls across the corridor ------------------------------------
  wall('end-far', v(F.w4, Z(232)), v(EAST_FACE, Z(232)), EXT_WALL);
  wall('end-near', v(F.w1, Z(2402)), v(EAST_FACE, Z(2402)), EXT_WALL);
  // ---- the far void (open to the sky), its fire shaft, and the far staircase ----------------
  wall('void1-n', v(F.w4, Z(345)), v(xC + h, Z(345)));
  wall('void1-e', v(xC, Z(345)), v(xC, Z(597)));
  wall('fire1-n', v(xFire - h, zFireN), v(xC, zFireN));
  wall('fire1-w', v(xFire, zFireN), v(xFire, Z(597)));
  wall('stair1-n', v(F.w4low, Z(597)), v(xC + h, Z(597)));
  // beside flat 3's wall, from flat 4's corner down
  const xS1W = F.w3 + h;
  wall('stair1-w', v(xS1W, F.f4Bot), v(xS1W, Z(919) + h));
  const s1e = wall('stair1-e', v(xC, Z(597)), v(xC, Z(919)));
  const s1Door = { z: Z(641.5), w: (673 - 610) * K };
  door('stair1', s1e, v(xC, s1Door.z), s1Door.w);
  wall('stair1-s', v(F.w3, Z(919)), v(xC + h, Z(919)));
  // ---- the middle void, closed below by the lift bank's top wall ------------------------------
  wall('void2-n', v(F.w3, Z(1030)), v(xC + h, Z(1030)));
  wall('void2-e', v(xC, Z(1030)), v(xC, zBank[0]));
  // ---- the bank of three lifts --------------------------------------------------------------
  wall('bank-0', v(F.w3, zBank[0]), v(xC + h, zBank[0]));
  wall('bank-1', v(xBankW, zBank[1]), v(xBankE, zBank[1]));
  wall('bank-2', v(xBankW, zBank[2]), v(xBankE, zBank[2]));
  wall('bank-3', v(F.w2, zBank[3]), v(xBankE + h, zBank[3]));
  wall('bank-w', v(xBankW, F.f3Bot), v(xBankW, zBank[3]));
  const bankE = wall('bank-e', v(xBankE, zBank[0]), v(xBankE, zBank[3]));
  // ---- the near staircase, the lift lobby, its lift and fire shaft -------------------------------
  wall('stair2-n', v(F.w2, Z(1722)), v(xC + h, Z(1722)));
  const s2e = wall('stair2-e', v(xC, Z(1722)), v(xC, Z(2030.5)));
  const s2Door = { z: Z(2005), w: 900 };
  door('stair2', s2e, v(xC, s2Door.z), s2Door.w);
  wall('stair2-s', v(X(690), Z(2030.5)), v(xC, Z(2030.5)));
  // the core's outer wall between flats 2 and 1, in line with their entry walls
  wall('w', v(F.w1 - e, F.f2Bot), v(F.w1 - e, F.f1Top), EXT_WALL);
  wall('lobby-e', v(xC, Z(2100)), v(xC, Z(2288) + h));
  const liftN = wall('lift-n', v(F.w1, Z(2163)), v(xC, Z(2163)));
  wall('lift-s', v(F.w1, Z(2288)), v(xC, Z(2288)));
  wall('lift-fire', v(xFire, Z(2163)), v(xFire, Z(2288)));

  // ---- lifts: cars (LIFT_CAR inside, assumed) against their door walls ------------------------
  const xA = X(682);
  const zA = liftN.a.z;
  door('lift-a', liftN, v(xA, zA), LIFT_DOOR_W, LIFT_DOOR_H);
  const inA = zA + h;
  const carA = rect(xA - LIFT_CAR.w / 2, inA, xA + LIFT_CAR.w / 2, inA + LIFT_CAR.d);
  const inB = xBankE - h;
  const bankCar = (zc: number) => rect(inB - LIFT_CAR.d, zc - LIFT_CAR.w / 2, inB, zc + LIFT_CAR.w / 2);
  const zB = Z(1541);
  door('lift-b', bankE, v(xBankE, zB), LIFT_DOOR_W, LIFT_DOOR_H);
  const zMid = (i: number) => (zBank[i]! + zBank[i + 1]!) / 2;
  /** A door on the vertical line x, centred at z. */
  const vDoor = (x: number, z: number, w: number) => ({ a: v(x, z - w / 2), b: v(x, z + w / 2) });

  // ---- rooms ----------------------------------------------------------------------------------
  const xc = xC + h; // the corridor's west edge along the core
  const xb = xBankE + h; // ... along the lift bank
  const zT = Z(232) + e;
  const zEnd = Z(2402) - e;
  const corridor = [
    v(EAST_FACE, zT),
    v(EAST_FACE, zEnd),
    v(F.w1, zEnd),
    v(F.w1, Z(2288) + h),
    v(xc, Z(2288) + h),
    v(xc, Z(1722) - h),
    v(F.w2, Z(1722) - h),
    v(F.w2, zBank[3] + h),
    v(xb, zBank[3] + h),
    v(xb, zBank[0] + h),
    v(xc, zBank[0] + h),
    v(xc, Z(1030) - h),
    v(F.w3, Z(1030) - h),
    v(F.w3, Z(919) + h),
    v(xc, Z(919) + h),
    v(xc, Z(345) - h),
    v(F.w4, Z(345) - h),
    v(F.w4, zT),
  ];
  const room = (id: string, name: string, poly: Vec2[], floor: Room['floor']): Room => ({ id: `core-${id}`, name, label: null, poly, floor, flat: null });
  const stair1 = rect(xS1W + h, Z(597) + h, xC - h, Z(919) - h);
  const stair2 = rect(F.w1, Z(1722) + h, xC - h, Z(2030.5));
  const rooms: Room[] = [
    room('corridor', 'Corridor', corridor, 'marble'),
    room('lobby', 'Lift lobby', rect(F.w1, Z(2030.5), xc, Z(2163) - h), 'marble'),
    room('stair1', 'Staircase', stair1, 'cement'),
    room('stair2', 'Staircase', stair2, 'cement'),
    room('lift-a', 'Lift', carA, 'cement'),
    room('lift-b', 'Lift', bankCar(zB), 'cement'),
  ];

  // ---- core objects ---------------------------------------------------------------------------
  const obj = (id: string, kind: CoreObject['kind'], name: string, poly: Vec2[], d?: { a: Vec2; b: Vec2 }): CoreObject =>
    d ? { id: `core-${id}`, kind, name, poly, door: d } : { id: `core-${id}`, kind, name, poly };
  /** A shaft behind the corridor face: its door edge is the face wall's inside (x = 0). */
  const behindFace = (id: string, kind: CoreObject['kind'], name: string, z0: number, z1: number) =>
    obj(id, kind, name, rect(EAST_FACE + EXT_WALL, z0, xSh - h, z1), { a: v(EAST_FACE + EXT_WALL, z0), b: v(EAST_FACE + EXT_WALL, z1) });
  /** The brochure's three shafts behind one stretch of the corridor face (px rows of the drawing). */
  const shafts = (n: number, z0: number, z1: number, cut1: number, cut2: number) => [
    behindFace(`ele${n}`, 'shaft-ele', 'Electrical shaft', z0, Z(cut1)),
    behindFace(`eb${n}`, 'eb-panel', 'EB panel', Z(cut1), Z(cut2)),
    behindFace(`com${n}`, 'shaft-com', 'Communication shaft', Z(cut2), z1),
  ];
  const fire1 = rect(xFire + h, zFireN + h, xC - h, Z(597) - h);
  const fire2 = rect(xFire + h, Z(2163) + h, xC - h, Z(2288) - h);
  const void1 = [
    v(F.w4, Z(345) + h),
    v(xC - h, Z(345) + h),
    v(xC - h, zFireN - h),
    v(xFire - h, zFireN - h),
    v(xFire - h, Z(597) - h),
    v(F.w4, Z(597) - h),
  ];
  const void2 = rect(F.w3, Z(1030) + h, xC - h, zBank[0] - h);
  const core: CoreObject[] = [
    obj('lift-a', 'lift', 'Lift', carA, { a: v(xA - LIFT_DOOR_W / 2, zA), b: v(xA + LIFT_DOOR_W / 2, zA) }),
    obj('lift-b', 'lift', 'Lift', bankCar(zB), vDoor(xBankE, zB, LIFT_DOOR_W)),
    // closed: the doors on the corridor face
    obj('lift-c', 'lift', 'Lift', bankCar(zMid(1)), vDoor(xb, zMid(1), LIFT_DOOR_W)),
    obj('lift-d', 'lift', 'Lift', bankCar(zMid(0)), vDoor(xb, zMid(0), LIFT_DOOR_W)),
    obj('stair1', 'stair', 'Staircase', stair1, vDoor(xC, s1Door.z, s1Door.w)),
    obj('stair2', 'stair', 'Staircase', stair2, vDoor(xC, s2Door.z, s2Door.w)),
    obj('fire1', 'shaft-fire', 'Fire shaft', fire1, { a: fire1[1]!, b: fire1[2]! }),
    obj('fire2', 'shaft-fire', 'Fire shaft', fire2, { a: fire2[1]!, b: fire2[2]! }),
    ...shafts(1, F.f5Bot, F.f6Top, 660, 735),
    ...shafts(2, F.f7Bot, F.ownTop, 2009, 2084),
    obj('void1', 'void', 'Open to sky', void1),
    obj('void2', 'void', 'Open to sky', void2),
  ];

  return { rooms, walls, openings, obstacles: [], slabs: [], context: [], ceiling: CEILING, flats: [], core };
}

// ---- helpers replacing the context shell's lifts, lobby and mainDoorOutside -------------------

export interface Lift {
  id: string;
  /** The car's floor (the lift's poly). */
  car: Vec2[];
  door: { a: Vec2; b: Vec2 };
}

/** A lift by its core object id, with its car and door line; null if there is none (or no door). */
export function liftOf(plan: Plan, id: string): Lift | null {
  const o = plan.core.find((x) => x.id === id && x.kind === 'lift');
  if (!o || !o.door) return null;
  return { id: o.id, car: o.poly, door: o.door };
}

/** A closed core space: nobody walks, drives or puts a piece in it. */
export interface ClosedSpace {
  id: string;
  /** As a solid's name (what the car is stuck at). */
  name: 'open-to-sky void' | 'shaft' | 'stairs';
  /** The fit check's reason for a piece placed in it. */
  reason: 'over the open-to-sky void' | 'inside a shaft' | 'on the stairs';
  poly: Vec2[];
}

/**
 * The core spaces that are closed: the voids (open to the sky), the shafts and EB panels, and
 * the lifts without a car (no room of their own). The plan's outline fills them, so they must
 * be solids. A staircase is closed but for the floor at its door (its flights and mid landing are
 * solid, see stairFlights' `solid`); the lift cars stay open.
 */
export function closedCore(plan: Plan): ClosedSpace[] {
  return plan.core
    .filter((o) => !(o.kind === 'lift' && plan.rooms.some((r) => r.id === o.id)))
    .map((o): ClosedSpace => {
      if (o.kind === 'stair') {
        const s = stairFlights(o.poly, plan.ceiling, o.door).solid;
        const poly = [v(s.x0, s.z0), v(s.x1, s.z0), v(s.x1, s.z1), v(s.x0, s.z1)];
        return { id: o.id, name: 'stairs', reason: 'on the stairs', poly };
      }
      return o.kind === 'void'
        ? { id: o.id, name: 'open-to-sky void', reason: 'over the open-to-sky void', poly: o.poly }
        : { id: o.id, name: 'shaft', reason: 'inside a shaft', poly: o.poly };
    });
}

/** The middle of the lift lobby (the centre of its bounding box). */
export function lobbyPoint(plan: Plan): Vec2 {
  const r = plan.rooms.find((x) => x.id === 'core-lobby');
  if (!r) throw new Error('lobbyPoint: no lift lobby');
  const xs = r.poly.map((p) => p.x);
  const zs = r.poly.map((p) => p.z);
  return v((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2);
}

/** How far outside its main door the point in front of a flat stands, past the wall's face. */
const OUTSIDE = 600;

/** The point 600 mm outside a flat's main door (default: the owner's), facing its centre. */
export function mainDoorOutside(plan: Plan, flatId = 'own'): Vec2 {
  const f = plan.flats.find((x) => x.id === flatId);
  const o = f && plan.openings.find((x) => x.id === f.entry);
  const w = o && plan.walls.find((x) => x.id === o.wallId);
  if (!f || !o || !w) throw new Error(`mainDoorOutside: no main door for ${flatId}`);
  const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
  const u = v((w.b.x - w.a.x) / len, (w.b.z - w.a.z) / len);
  const c = v(w.a.x + u.x * o.offset, w.a.z + u.z * o.offset);
  const d = w.thickness / 2 + OUTSIDE;
  const left = v(c.x + u.z * d, c.z - u.x * d);
  const right = v(c.x - u.z * d, c.z + u.x * d);
  // the side whose probe just past the wall is not in the flat's own rooms
  const probe = (s: number) => v(c.x + s * u.z * (w.thickness / 2 + 20), c.z - s * u.x * (w.thickness / 2 + 20));
  const inFlat = (p: Vec2) => plan.rooms.some((r) => r.flat === flatId && pointInPolygon(p, r.poly));
  return inFlat(probe(1)) ? right : left;
}
