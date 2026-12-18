import { describe, expect, it } from 'vitest';
import type { Opening, Plan, Room, Vec2, Wall } from '../src/plan/types';
import { UNIT8 } from '../src/plan/unit8';
import { pointInPolygon, wallFaces } from '../src/plan/derive';
import { placeFlat } from '../src/plan/floor/place';
import { FLAT1, FLAT4, FLAT5 } from '../src/plan/floor/large';
import { FLAT2, FLAT3, FLAT6, FLAT7 } from '../src/plan/floor/small';
import FLOOR_CONTEXT from './fixtures/brochure-floor';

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
  it("swapLiving gives exactly typeA(…, 'right')'s wall segments (flat 1's place in test/fixtures/brochure-floor.ts)", () => {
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
  it('stands where test/fixtures/brochure-floor.ts places it', () => {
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

// ---- the smaller flats 2, 3, 6 and 7 -------------------------------------------------------
/** Feet and inches to mm. */
const ft = (f: number, i: number) => Math.round((f * 12 + i) * 25.4);
/** Where test/fixtures/brochure-floor.ts puts each smaller flat: its left outer wall centre and top wall centre (mm). */
const ctxX = (px: number) => (px - 919.5) * K;
const ctxZ = (py: number) => (py - 2132.5) * K;
interface SmallCase {
  plan: Plan;
  id: string;
  number: number;
  /** Left and top outer wall centre lines, mm. */
  left: number;
  top: number;
  /** The corridor (and main door) is on the flat's left (flats 6, 7) or right (2, 3). */
  corridor: 'left' | 'right';
  windows: number;
}
const smallCases: SmallCase[] = [
  { plan: FLAT2, id: 'f2', number: 2, left: ctxX(115), top: ctxZ(1453.5), corridor: 'right', windows: 6 },
  { plan: FLAT3, id: 'f3', number: 3, left: ctxX(141), top: ctxZ(778.5), corridor: 'right', windows: 7 },
  { plan: FLAT6, id: 'f6', number: 6, left: -115, top: ctxZ(778.5), corridor: 'left', windows: 6 },
  { plan: FLAT7, id: 'f7', number: 7, left: -115, top: ctxZ(1453.5), corridor: 'left', windows: 6 },
];
/** Printed sizes (either orientation, within 100 mm); every room here is drawn as a rectangle. */
const printed: [string, string, number, number][] = [
  ['bed1', 'Bedroom I', ft(12, 10), ft(10, 0)],
  ['bed2', 'Bedroom II', ft(11, 9), ft(10, 0)],
  ['toilet1', 'Toilet', ft(5, 11), ft(6, 8)],
  ['master', 'Master bedroom', ft(14, 0), ft(10, 4)],
  ['toiletM', 'Master toilet', ft(5, 11), ft(6, 11)],
  ['kitchen', 'Kitchen', ft(10, 6), ft(6, 7)],
  ['utility', 'Utility', ft(10, 6), ft(3, 5)],
  ['balcony', 'Balcony', ft(3, 11), ft(10, 0)],
];
/** The room a point just off one face of a wall at an opening lies in. */
const roomOff = (p: Plan, o: Opening, side: 1 | -1): string | null => {
  const w = wall(p, o.wallId);
  const c = openingAt(p, o);
  const l = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
  const n = { x: (w.b.z - w.a.z) / l, z: -(w.b.x - w.a.x) / l };
  const q = { x: c.x + n.x * side * (w.thickness / 2 + 30), z: c.z + n.z * side * (w.thickness / 2 + 30) };
  return p.rooms.find((r) => pointInPolygon(q, r.poly))?.id ?? null;
};

describe.each(smallCases)('flat $number (smaller)', (c) => {
  const p = c.plan;
  const P = (s: string) => `${c.id}-${s}`;
  it('is one flat with its number and main door', () => {
    expect(p.flats).toHaveLength(1);
    expect(p.flats[0]).toMatchObject({ id: c.id, number: c.number, entry: P('door-main') });
    expect(opening(p, P('door-main'))).toMatchObject({ kind: 'door', width: 1050 });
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
    for (const ob of p.obstacles) expect(p.rooms.some((r) => r.id === ob.room), ob.id).toBe(true);
    for (const r of p.rooms) expect(r.flat).toBe(c.id);
  });
  it('has the rooms its drawing prints, named as flat 8 names them, at their printed sizes', () => {
    for (const [id, name, a, b] of printed) {
      const r = room(p, P(id));
      expect(r?.name, id).toBe(name);
      expect(r.poly, id).toHaveLength(4);
      const bb = bbox(r.poly);
      const w = bb.x1 - bb.x0;
      const d = bb.z1 - bb.z0;
      const fits = (x: number, y: number) => Math.abs(x - a) <= 100 && Math.abs(y - b) <= 100;
      expect(fits(w, d) || fits(d, w), `${id} ${Math.round(w)} x ${Math.round(d)}`).toBe(true);
    }
    expect(room(p, P('living')).name).toBe('Living / Dining');
    expect(room(p, P('passage')).name).toBe('Passage');
    expect(room(p, P('foyer')).name).toBe('Lobby');
    expect(p.rooms).toHaveLength(printed.length + 3);
  });
  it('has seven swing doors at their sizes, each swinging into a room it opens onto', () => {
    const doors = p.openings.filter((o) => o.kind === 'door');
    expect(doors).toHaveLength(7);
    const widths: Record<string, number> = {
      'door-main': 1050,
      'door-bed1': 900,
      'door-bed2': 900,
      'door-master': 900,
      'door-toilet1': 750,
      'door-toiletM': 750,
      'door-utility': 750,
    };
    for (const [id, wd] of Object.entries(widths)) expect(opening(p, P(id))?.width, id).toBe(wd);
    for (const d of doors) {
      expect(d.swing, d.id).toBeDefined();
      const sides = [roomOff(p, d, 1), roomOff(p, d, -1)];
      expect(sides, d.id).toContain(d.swing!.into);
    }
    for (const id of ['bed1', 'bed2', 'toilet1', 'master', 'toiletM', 'utility']) {
      expect(doors.some((d) => d.swing!.into === P(id)), id).toBe(true);
    }
  });
  it('has the windows, the balcony French door and the toilet ventilators drawn', () => {
    expect(count(p, 'window')).toBe(c.windows);
    expect(count(p, 'french')).toBe(1);
    expect(count(p, 'ventilator')).toBe(2);
    const f = p.openings.find((o) => o.kind === 'french')!;
    expect([roomOff(p, f, 1), roomOff(p, f, -1)].sort()).toEqual([P('balcony'), P('living')].sort());
  });
  it('has a counter and sink in the kitchen, a WC and basin in each toilet; a balcony slab and two service ledges', () => {
    const kinds = (r: string) => p.obstacles.filter((o) => o.room === P(r)).map((o) => o.kind);
    expect(kinds('kitchen')).toContain('counter');
    expect(kinds('kitchen')).toContain('sink');
    for (const t of ['toilet1', 'toiletM']) {
      expect(kinds(t), t).toContain('wc');
      expect(kinds(t), t).toContain('basin');
    }
    for (const ob of p.obstacles) {
      const r = room(p, ob.room);
      for (const q of ob.poly) {
        const b = bbox(r.poly);
        expect(q.x >= b.x0 - 1 && q.x <= b.x1 + 1 && q.z >= b.z0 - 1 && q.z <= b.z1 + 1, ob.id).toBe(true);
      }
    }
    expect(p.slabs.filter((s) => s.kind === 'balcony')).toHaveLength(1);
    expect(p.slabs.filter((s) => s.kind === 'ledge')).toHaveLength(2);
  });
  it('stands where test/fixtures/brochure-floor.ts places it', () => {
    const lefts = p.walls.filter((w) => w.exterior && w.thickness === 230 && Math.abs(w.a.x - w.b.x) < 1).map((w) => w.a.x);
    expect(Math.min(...lefts)).toBeCloseTo(c.left);
    const tops = p.walls.filter((w) => w.exterior && Math.abs(w.a.z - w.b.z) < 1).map((w) => w.a.z);
    expect(Math.min(...tops)).toBeCloseTo(c.top);
    expect(room(p, P('bed1')).poly[0]!.x).toBeCloseTo(c.left + 115);
    expect(room(p, P('bed1')).poly[0]!.z).toBeCloseTo(c.top + 115);
  });
  it('has its main door on the corridor side and its balcony on the far side', () => {
    const liv = centre(room(p, P('living')).poly);
    const door = openingAt(p, opening(p, P('door-main')));
    const bal = centre(room(p, P('balcony')).poly);
    const sign = c.corridor === 'left' ? 1 : -1;
    expect(sign * (liv.x - door.x)).toBeGreaterThan(0);
    expect(sign * (bal.x - liv.x)).toBeGreaterThan(0);
    expect([roomOff(p, opening(p, P('door-main')), 1), roomOff(p, opening(p, P('door-main')), -1)]).toContain(P('living'));
  });
  it('has no wall through a room, and every room and balcony inside its outline', () => {
    for (const w of p.walls) {
      const mid = { x: (w.a.x + w.b.x) / 2, z: (w.a.z + w.b.z) / 2 };
      for (const r of p.rooms) expect(pointInPolygon(mid, r.poly), `${w.id} in ${r.id}`).toBe(false);
    }
    const outline = p.flats[0]!.poly;
    for (const r of p.rooms) expect(pointInPolygon(centre(r.poly), outline), r.id).toBe(true);
  });
});

describe('the smaller flats as drawn', () => {
  it('service ledges and the utility window follow their drawn outlines', () => {
    // mm from Bedroom-I's inner left face, read off the drawing's outlines (px x 19.05 - 115)
    const ledges: Record<string, { top: [number, number] }> = {
      f2: { top: [3866, 8391] },
      f3: { top: [3866, 8391] },
      f6: { top: [1066, 5829] },
      f7: { top: [1066, 5829] },
    };
    for (const p of [FLAT2, FLAT3, FLAT6, FLAT7]) {
      const id = p.flats[0]!.id;
      const x0 = bbox(room(p, `${id}-bed1`).poly).x0;
      const top = bbox(p.slabs.find((s) => s.id === `${id}-ledge-top`)!.poly);
      const bot = bbox(p.slabs.find((s) => s.id === `${id}-ledge-bottom`)!.poly);
      expect(top.x0 - x0, `${id} top`).toBeCloseTo(ledges[id]!.top[0], -2);
      expect(top.x1 - x0, `${id} top`).toBeCloseTo(ledges[id]!.top[1], -2);
      // the bottom ledge starts under the master bedroom at px 103 (not further left) and ends at px 332
      expect(Math.abs(bot.x0 - x0 - 1847), `${id} bottom`).toBeLessThan(40);
      expect(Math.abs(bot.x1 - x0 - 6210), `${id} bottom`).toBeLessThan(40);
      // the utility window: 2600, from the kitchen/utility wall's face to px 469 (drawn about 2630)
      const w = opening(p, `${id}-win-utility`);
      expect(w.width).toBe(2600);
      const u = bbox(room(p, `${id}-utility`).poly);
      const c = openingAt(p, w);
      expect(c.x - w.width / 2).toBeGreaterThanOrEqual(u.x0 - 1);
      expect(Math.abs(c.x + w.width / 2 - x0 - (469 * 19.05 - 115)), `${id} utility window end`).toBeLessThan(40);
    }
  });
  it('flats 6 and 7 are the same flat, one above the other', () => {
    const dz = ctxZ(778.5) - ctxZ(1453.5);
    expect(FLAT6.walls).toHaveLength(FLAT7.walls.length);
    FLAT7.walls.forEach((w, i) => {
      const u = FLAT6.walls[i]!;
      expect(u.id).toBe(w.id.replace(/^f7-/, 'f6-'));
      expect(u.a.x).toBeCloseTo(w.a.x);
      expect(u.a.z).toBeCloseTo(w.a.z + dz);
    });
  });
  it('flats 6 and 7: Bedroom-I opens off the passage, Bedroom-II off the living room; the kitchen is open to the living room', () => {
    for (const [p, id] of [
      [FLAT6, 'f6'],
      [FLAT7, 'f7'],
    ] as const) {
      const bed1 = opening(p, `${id}-door-bed1`);
      expect([roomOff(p, bed1, 1), roomOff(p, bed1, -1)]).toContain(`${id}-passage`);
      const bed2 = opening(p, `${id}-door-bed2`);
      expect([roomOff(p, bed2, 1), roomOff(p, bed2, -1)]).toContain(`${id}-living`);
      // a point on the living room's bottom wall line, over the kitchen, is in no wall
      const k = bbox(room(p, `${id}-kitchen`).poly);
      const liv = bbox(room(p, `${id}-living`).poly);
      const gap = { x: (k.x0 + k.x1) / 2 + 300, z: (liv.z1 + k.z0) / 2 };
      for (const w of p.walls) {
        const hz = Math.abs(w.a.z - w.b.z) < 1;
        const on = hz && Math.abs(w.a.z - gap.z) < w.thickness / 2 && gap.x > Math.min(w.a.x, w.b.x) && gap.x < Math.max(w.a.x, w.b.x);
        expect(on, w.id).toBe(false);
      }
      expect(opening(p, `${id}-win-living`)).toBeDefined();
    }
  });
  it('flats 2 and 3: Bedroom-I opens off the living room, Bedroom-II off the passage; the kitchen opens off the lobby', () => {
    for (const [p, id] of [
      [FLAT2, 'f2'],
      [FLAT3, 'f3'],
    ] as const) {
      const bed1 = opening(p, `${id}-door-bed1`);
      expect([roomOff(p, bed1, 1), roomOff(p, bed1, -1)]).toContain(`${id}-living`);
      const bed2 = opening(p, `${id}-door-bed2`);
      expect([roomOff(p, bed2, 1), roomOff(p, bed2, -1)]).toContain(`${id}-passage`);
      // the living room's bottom wall is closed over the kitchen
      const k = bbox(room(p, `${id}-kitchen`).poly);
      const liv = bbox(room(p, `${id}-living`).poly);
      const z = (liv.z1 + k.z0) / 2;
      for (let x = k.x0 + 50; x < k.x1; x += 100) {
        const hit = p.walls.some(
          (w) => Math.abs(w.a.z - w.b.z) < 1 && Math.abs(w.a.z - z) < w.thickness / 2 && x >= Math.min(w.a.x, w.b.x) && x <= Math.max(w.a.x, w.b.x),
        );
        expect(hit, `x ${x}`).toBe(true);
      }
      // and no wall between the lobby and the kitchen at the lobby's height
      const f = bbox(room(p, `${id}-foyer`).poly);
      const q = { x: (f.x1 + k.x0) / 2, z: (f.z0 + f.z1) / 2 };
      for (const w of p.walls) {
        const vt = Math.abs(w.a.x - w.b.x) < 1;
        const on = vt && Math.abs(w.a.x - q.x) < w.thickness / 2 && q.z > Math.min(w.a.z, w.b.z) && q.z < Math.max(w.a.z, w.b.z);
        expect(on, w.id).toBe(false);
      }
      // Bedroom-I's window is on the left wall, the master bedroom has one there too
      expect(opening(p, `${id}-win-bed1`).wallId).toBe(`${id}-left-bed1`);
      expect(opening(p, `${id}-win-master-side`).wallId).toBe(`${id}-left-master`);
    }
  });
  it('flat 3 has a living-room window on the corridor wall; flat 2 (by the staircase) has none', () => {
    expect(opening(FLAT3, 'f3-win-living').wallId).toBe('f3-right-living');
    expect(opening(FLAT2, 'f2-win-living')).toBeUndefined();
  });
  it('shared walls: no wall face id appears in two flats', () => {
    for (const pair of [
      [FLAT2, FLAT3],
      [FLAT6, FLAT7],
    ]) {
      const merged: Plan = {
        ...pair[0]!,
        rooms: pair.flatMap((p) => p.rooms),
        walls: pair.flatMap((p) => p.walls),
        openings: pair.flatMap((p) => p.openings),
      };
      const ids = wallFaces(merged).map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const all = [FLAT2, FLAT3, FLAT6, FLAT7].flatMap((p) => p.walls.map((w) => w.id));
    expect(new Set(all).size).toBe(all.length);
  });
});
