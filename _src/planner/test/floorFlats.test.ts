import { describe, expect, it } from 'vitest';
import type { Opening, Plan, Room, Vec2, Wall } from '../src/plan/types';
import { UNIT8 } from '../src/plan/unit8';
import { pointInPolygon } from '../src/plan/derive';
import { placeFlat } from '../src/plan/floor/place';
import { FLAT1, FLAT4, FLAT5 } from '../src/plan/floor/large';
import FLOOR_CONTEXT from '../src/context/floor';

const K = 19.05;
const bbox = (poly: Vec2[]) => {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
};
const centre = (poly: Vec2[]) => {
  const b = bbox(poly);
  return { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
};
const count = (p: Plan, kind: Opening['kind']) => p.openings.filter((o) => o.kind === kind).length;
const room = (p: Plan, id: string): Room => p.rooms.find((r) => r.id === id)!;
const wall = (p: Plan, id: string): Wall => p.walls.find((w) => w.id === id)!;
const opening = (p: Plan, id: string): Opening => p.openings.find((o) => o.id === id)!;
/** The point an opening's centre sits at. */
const openingAt = (p: Plan, o: Opening): Vec2 => {
  const w = wall(p, o.wallId);
  const l = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
  return { x: w.a.x + ((w.b.x - w.a.x) * o.offset) / l, z: w.a.z + ((w.b.z - w.a.z) * o.offset) / l };
};

const swingDoors = UNIT8.openings.filter((o) => o.kind === 'door' && o.swing).length;

interface Case {
  plan: Plan;
  id: string;
  number: number;
  dx: number;
  dz: number;
  /** Entry on the corridor to the flat's right (the drawing's swapped living row). */
  swapped: boolean;
  top: boolean;
  windows: number;
  french: number;
  vents: number;
  /** Rooms whose shape differs from flat 8's on this flat's drawing (sizes still the label). */
  reshaped: string[];
}
const cases: Case[] = [
  { plan: FLAT1, id: 'f1', number: 1, dx: (51 - 916) * K, dz: 0, swapped: true, top: false, windows: 7, french: 1, vents: 3, reshaped: ['living', 'foyer'] },
  { plan: FLAT4, id: 'f4', number: 4, dx: (77.5 - 916) * K, dz: (75 - 2129) * K, swapped: true, top: true, windows: 6, french: 2, vents: 3, reshaped: ['living', 'foyer'] },
  { plan: FLAT5, id: 'f5', number: 5, dx: 0, dz: (75 - 2129) * K, swapped: false, top: true, windows: 6, french: 2, vents: 3, reshaped: [] },
];

describe('placeFlat', () => {
  const p = placeFlat(UNIT8, { id: 'x', number: 9, dx: 1000, dz: -2000 });
  it('prefixes every id, moves every point, and names the flat', () => {
    expect(p.rooms.length).toBe(UNIT8.rooms.length);
    expect(p.walls.length).toBe(UNIT8.walls.length);
    expect(p.openings.length).toBe(UNIT8.openings.length);
    expect(p.obstacles.length).toBe(UNIT8.obstacles.length);
    expect(p.slabs.length).toBe(UNIT8.slabs.length);
    UNIT8.walls.forEach((w, i) => {
      expect(p.walls[i]!.id).toBe(`x-${w.id}`);
      expect(p.walls[i]!.a).toEqual({ x: w.a.x + 1000, z: w.a.z - 2000 });
    });
    UNIT8.openings.forEach((o, i) => {
      const q = p.openings[i]!;
      expect(q.wallId).toBe(`x-${o.wallId}`);
      expect(q.offset).toBe(o.offset);
      if (o.swing) expect(q.swing!.into).toBe(`x-${o.swing.into}`);
    });
    for (const r of p.rooms) expect(r.flat).toBe('x');
    for (const ob of p.obstacles) expect(p.rooms.some((r) => r.id === ob.room)).toBe(true);
    expect(p.flats).toHaveLength(1);
    expect(p.flats[0]).toMatchObject({ id: 'x', number: 9, entry: 'x-door-main' });
    expect(p.core).toEqual([]);
    expect(p.context).toEqual([]);
  });
  it('leaves its source untouched', () => {
    placeFlat(UNIT8, { id: 'y', number: 1, dx: 5, dz: 5, swapLiving: true, topBalcony: true });
    expect(UNIT8.walls.find((w) => w.id === 'left-living')!.a.x).toBe(-115);
    expect(UNIT8.rooms).toHaveLength(13);
    expect(UNIT8.flats[0]!.id).toBe('own');
  });
  it('swapLiving puts the entry where typeA(…, "right") does: on the right outer wall, the balcony recess on the left', () => {
    const s = placeFlat(UNIT8, { id: 's', number: 1, dx: 0, dz: 0, swapLiving: true });
    const rb = wall(UNIT8, 'right-bed2').a.x; // 10771
    const left = wall(UNIT8, 'left-living').a.x; // -115
    const recess = wall(UNIT8, 'balc').a.x - rb; // -598
    expect(wall(s, 's-left-living').a.x).toBeCloseTo(rb);
    expect(wall(s, 's-balc').a.x).toBeCloseTo(left - recess);
    // the main door and the French door move with their walls, same offsets and swing
    expect(opening(s, 's-door-main')).toMatchObject({ wallId: 's-left-living', offset: opening(UNIT8, 'door-main').offset });
    expect(opening(s, 's-door-main').swing).toEqual({ hinge: 'start', into: 's-living' });
    expect(opening(s, 's-french-balcony').wallId).toBe('s-balc');
    const liv = bbox(room(s, 's-living').poly);
    expect(liv.x0).toBeCloseTo(left - recess + 115);
    expect(liv.x1).toBeCloseTo(rb - 115);
    const bal = bbox(room(s, 's-balcony').poly);
    expect(bal.x1).toBeCloseTo(left - recess - 115);
    expect(bal.x1 - bal.x0).toBeCloseTo(1346);
    // no wall crosses the living room or the balcony
    for (const w of s.walls) {
      const mid = { x: (w.a.x + w.b.x) / 2, z: (w.a.z + w.b.z) / 2 };
      for (const id of ['s-living', 's-balcony']) expect(pointInPolygon(mid, room(s, id).poly), `${w.id} in ${id}`).toBe(false);
    }
  });
  it("swapLiving gives exactly typeA(…, 'right')'s wall segments (flat 1's place in src/context/floor.ts)", () => {
    const s = placeFlat(UNIT8, { id: 'sw', number: 1, dx: (51 - 916) * K, dz: 0, swapLiving: true });
    const key = (w: Wall) => {
      const [a, b] = [w.a, w.b].map((q) => `${q.x.toFixed(1)},${q.z.toFixed(1)}`).sort();
      return `${a} ${b} ${w.thickness}`;
    };
    const mine = s.walls.map(key).sort();
    const theirs = FLOOR_CONTEXT.walls.filter((w) => w.id.startsWith('sw-')).map(key).sort();
    expect(mine).toEqual(theirs);
    // the kitchen stays open to the living room only where flat 8's is (STUB_R .. LIV_R)
    const liv = room(s, 'sw-living').poly;
    const kitTop = wall(UNIT8, 'kit-top-balc');
    expect(pointInPolygon({ x: kitTop.a.x + 50 + (51 - 916) * K, z: kitTop.a.z }, liv)).toBe(false);
  });
  it('topBalcony adds the balcony over Bedroom-II, with a French door', () => {
    const t = placeFlat(UNIT8, { id: 't', number: 5, dx: 0, dz: 0, topBalcony: true });
    const b = bbox(room(t, 't-balconyTop').poly);
    const bed2 = bbox(room(t, 't-bed2').poly);
    expect(b.x0).toBeCloseTo(bed2.x0);
    expect(b.x1).toBeCloseTo(bed2.x1);
    expect(b.z1).toBeCloseTo(-230);
    expect(b.z1 - b.z0).toBeCloseTo(1194);
    expect(t.slabs.some((sl) => sl.id === 't-balconyTop' && sl.kind === 'balcony')).toBe(true);
    const f = opening(t, 't-french-top');
    expect(f.kind).toBe('french');
    expect(f.wallId).toBe('t-top-bed2');
    expect(openingAt(t, f).x).toBeCloseTo((bed2.x0 + bed2.x1) / 2);
  });
});

describe.each(cases)('flat $number', (c) => {
  const p = c.plan;
  const P = (s: string) => `${c.id}-${s}`;
  it('is one flat with its number and main door', () => {
    expect(p.flats).toHaveLength(1);
    expect(p.flats[0]).toMatchObject({ id: c.id, number: c.number, entry: P('door-main') });
    expect(opening(p, P('door-main')).kind).toBe('door');
    expect(p.core).toEqual([]);
  });
  it('has every id prefixed and unique, and every reference resolved', () => {
    const ids = [...p.rooms, ...p.walls, ...p.openings, ...p.obstacles, ...p.slabs].map((x) => x.id);
    for (const id of ids) expect(id.startsWith(`${c.id}-`), id).toBe(true);
    for (const kind of [p.rooms, p.walls, p.openings, p.obstacles, p.slabs]) {
      const k = kind.map((x) => x.id);
      expect(new Set(k).size).toBe(k.length);
    }
    for (const o of p.openings) expect(p.walls.some((w) => w.id === o.wallId), o.id).toBe(true);
    for (const o of p.openings) if (o.swing) expect(p.rooms.some((r) => r.id === o.swing!.into), o.id).toBe(true);
    for (const ob of p.obstacles) expect(p.rooms.some((r) => r.id === ob.room), ob.id).toBe(true);
    for (const r of p.rooms) expect(r.flat).toBe(c.id);
  });
  it("has flat 8's rooms with flat 8's names (plus the top balcony for 4 and 5)", () => {
    expect(p.rooms).toHaveLength(UNIT8.rooms.length + (c.top ? 1 : 0));
    for (const r of UNIT8.rooms) expect(room(p, P(r.id))?.name, r.id).toBe(r.name);
    if (c.top) expect(room(p, P('balconyTop'))).toMatchObject({ name: 'Balcony', label: { a: 3327, b: 1194 } });
    else expect(room(p, P('balconyTop'))).toBeUndefined();
  });
  it("has every room at flat 8's size (they are copies on the drawing)", () => {
    for (const r of UNIT8.rooms) {
      const q = room(p, P(r.id));
      expect(q.label).toEqual(r.label);
      if (c.reshaped.includes(r.id)) continue;
      const a = bbox(r.poly);
      const b = bbox(q.poly);
      expect(Math.abs(b.x1 - b.x0 - (a.x1 - a.x0)), r.id).toBeLessThan(1);
      expect(Math.abs(b.z1 - b.z0 - (a.z1 - a.z0)), r.id).toBeLessThan(1);
    }
    // the living room is its label rectangle wherever it is reshaped
    if (c.reshaped.includes('living')) {
      const b = bbox(room(p, P('living')).poly);
      expect(b.x1 - b.x0).toBeCloseTo(10058);
      expect(b.z1 - b.z0).toBeCloseTo(3200);
    }
  });
  it("has flat 8's swing doors, and the windows, French doors and ventilators drawn", () => {
    const doors = p.openings.filter((o) => o.kind === 'door');
    expect(doors).toHaveLength(swingDoors);
    for (const d of doors) expect(d.swing, d.id).toBeDefined();
    expect(count(p, 'window')).toBe(c.windows);
    expect(count(p, 'french')).toBe(c.french);
    expect(count(p, 'ventilator')).toBe(c.vents);
  });
  it('stands where src/context/floor.ts places it', () => {
    expect(room(p, P('bed1')).poly[0]!.x).toBeCloseTo(c.dx);
    expect(room(p, P('bed1')).poly[0]!.z).toBeCloseTo(c.dz);
    const entry = wall(p, opening(p, P('door-main')).wallId);
    expect(entry.a.x).toBeCloseTo((c.swapped ? 10771 : -115) + c.dx);
  });
  it('has its main door on the corridor side and its balcony on the far side', () => {
    const liv = centre(room(p, P('living')).poly);
    const door = openingAt(p, opening(p, P('door-main')));
    const bal = centre(room(p, P('balcony')).poly);
    if (c.swapped) {
      expect(door.x).toBeGreaterThan(liv.x);
      expect(bal.x).toBeLessThan(liv.x);
    } else {
      expect(door.x).toBeLessThan(liv.x);
      expect(bal.x).toBeGreaterThan(liv.x);
    }
  });
  it('holds every room and balcony inside its outline', () => {
    const outline = p.flats[0]!.poly;
    for (const r of p.rooms) expect(pointInPolygon(centre(r.poly), outline), r.id).toBe(true);
  });
});

describe('drawn differences from flat 8', () => {
  it('flats 1 and 4: the kitchen is closed off from the living room and opens off the lobby', () => {
    for (const [p, id] of [
      [FLAT1, 'f1'],
      [FLAT4, 'f4'],
    ] as const) {
      const entry = wall(p, `${id}-left-living`);
      // the stub runs on to flat 8's recess cap, which reaches the entry wall: one closed line
      const cap = wall(p, `${id}-kit-top-balc`);
      expect(wall(p, `${id}-stub`).b.x).toBeCloseTo(Math.min(cap.a.x, cap.b.x));
      expect(Math.max(cap.a.x, cap.b.x)).toBeGreaterThanOrEqual(entry.a.x);
      expect(p.walls.some((w) => w.id === `${id}-tm-foyer-kit`)).toBe(false);
      expect(bbox(room(p, `${id}-foyer`).poly).x1).toBeCloseTo(bbox(room(p, `${id}-kitchen`).poly).x0);
    }
  });
  it('flats 1 and 4: Bedroom-I and the master bedroom have windows on the left wall; no store or kitchen window', () => {
    for (const [p, id] of [
      [FLAT1, 'f1'],
      [FLAT4, 'f4'],
    ] as const) {
      expect(opening(p, `${id}-win-bed1`).wallId).toBe(`${id}-left-bed1`);
      expect(opening(p, `${id}-win-master-side`).wallId).toBe(`${id}-left-master`);
      expect(opening(p, `${id}-win-master`).width).toBe(900);
      expect(opening(p, `${id}-win-store`)).toBeUndefined();
      expect(opening(p, `${id}-win-kitchen`)).toBeUndefined();
    }
  });
  it("flat 1: Bedroom-II's window is on the top wall", () => {
    expect(opening(FLAT1, 'f1-win-bed2').wallId).toBe('f1-top-bed2');
  });
  it("flat 4: Bedroom-II has the top balcony's French door and no window", () => {
    expect(opening(FLAT4, 'f4-win-bed2')).toBeUndefined();
    expect(opening(FLAT4, 'f4-french-top').wallId).toBe('f4-top-bed2');
  });
  it("flat 5: Bedroom-I's window sits further left, Bedroom-II's is narrower; no store or kitchen window", () => {
    expect(openingAt(FLAT5, opening(FLAT5, 'f5-win-bed1')).x).toBeCloseTo(1705);
    expect(opening(FLAT5, 'f5-win-bed2').width).toBe(900);
    expect(opening(FLAT5, 'f5-win-store')).toBeUndefined();
    expect(opening(FLAT5, 'f5-win-kitchen')).toBeUndefined();
  });
  it('service ledges sit where each drawing has them', () => {
    const top = (p: Plan, id: string) => bbox(p.slabs.find((s) => s.id === `${id}-ledge-top`)!.poly);
    const bot = (p: Plan, id: string) => bbox(p.slabs.find((s) => s.id === `${id}-ledge-bottom`)!.poly);
    expect(top(FLAT1, 'f1').x1 - FLAT1.rooms[0]!.poly[0]!.x).toBeGreaterThan(9000); // over Bedroom-II too
    expect(top(FLAT5, 'f5').x0).toBeGreaterThan(3000); // over the toilets only
    expect(bot(FLAT5, 'f5').x0).toBeLessThan(2000); // under the master bedroom as well
  });
});
