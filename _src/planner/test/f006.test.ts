import { describe, expect, it } from 'vitest';
import type { Room, Vec2 } from '../src/plan/types';
import { F006 } from '../src/plan/f006';
import { doorSwings, flatOutline, pointInPolygon, polygonArea, wallFaces, wallFootprints } from '../src/plan/derive';
import { buildFitWorld } from '../src/fit/fit';

const plan = F006;
const FT = 304.8;
const ftIn = (ft: number, inch: number) => (ft + inch / 12) * FT;

/** Distance from p to segment ab. */
function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

function insideOrNear(p: Vec2, poly: Vec2[], tol = 1): boolean {
  if (pointInPolygon(p, poly)) return true;
  for (let i = 0; i < poly.length; i++) if (segDist(p, poly[i]!, poly[(i + 1) % poly.length]!) <= tol) return true;
  return false;
}

/** Sutherland–Hodgman: clip any simple polygon by a convex one; returns the intersection area. */
function intersectionArea(subject: Vec2[], convexClip: Vec2[]): number {
  const clip = polygonArea(convexClip) < 0 ? [...convexClip].reverse() : convexClip;
  const cross = (a: Vec2, b: Vec2, p: Vec2) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const cp = cross(a, b, p);
      const cq = cross(a, b, q);
      if (cp >= 0) out.push(p);
      if (cp >= 0 !== cq >= 0) {
        const t = cp / (cp - cq);
        out.push({ x: p.x + t * (q.x - p.x), z: p.z + t * (q.z - p.z) });
      }
    }
  }
  return out.length < 3 ? 0 : Math.abs(polygonArea(out));
}

const roomById = (id: string): Room => {
  const r = plan.rooms.find((room) => room.id === id);
  if (!r) throw new Error(`no room ${id}`);
  return r;
};

const bbox = (poly: Vec2[]) => {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
};

describe('F006 plan data', () => {
  it('is flat 6 alone, entered by door-main, with no core or context', () => {
    expect(plan.flats).toHaveLength(1);
    expect(plan.flats[0]!.id).toBe('f006');
    expect(plan.flats[0]!.number).toBe(6);
    expect(plan.flats[0]!.entry).toBe('door-main');
    // its page names it F006 (where am I, the header)
    expect(plan.flats[0]!.label).toBe('F006');
    expect(plan.core).toEqual([]);
    expect(plan.context).toEqual([]);
    expect(plan.ceiling).toBe(2750);
    for (const r of plan.rooms) expect(r.flat, r.id).toBe('f006');
  });

  it('rectangular rooms match the printed sizes (±100 mm, either orientation)', () => {
    const printed: [string, string, number, number][] = [
      ['bed1', 'Bedroom I', ftIn(12, 10), ftIn(10, 0)],
      ['bed2', 'Bedroom II', ftIn(11, 9), ftIn(10, 0)],
      ['toilet1', 'Toilet', ftIn(5, 11), ftIn(6, 8)],
      ['master', 'Master bedroom', ftIn(14, 0), ftIn(10, 4)],
      ['toiletM', 'Master toilet', ftIn(5, 11), ftIn(6, 11)],
      ['kitchen', 'Kitchen', ftIn(10, 6), ftIn(6, 7)],
      ['utility', 'Utility', ftIn(10, 6), ftIn(3, 5)],
      ['balcony', 'Balcony', ftIn(3, 11), ftIn(10, 0)],
    ];
    for (const [id, name, a, b] of printed) {
      const r = roomById(id);
      expect(r.name).toBe(name);
      expect(r.poly.length, id).toBe(4);
      const got = bbox(r.poly).sort((p, q) => p - q);
      const want = [a, b].sort((p, q) => p - q);
      expect(Math.abs(got[0]! - want[0]!), `${id} short ${got[0]} vs ${want[0]}`).toBeLessThanOrEqual(100);
      expect(Math.abs(got[1]! - want[1]!), `${id} long ${got[1]} vs ${want[1]}`).toBeLessThanOrEqual(100);
    }
  });

  it('living / dining body is the printed 29\'-7" x 10\'-0" (±100 mm)', () => {
    const r = roomById('living');
    expect(r.name).toBe('Living / Dining');
    const xs = r.poly.map((p) => p.x);
    const width = Math.max(...xs) - Math.min(...xs);
    const top = Math.min(...r.poly.map((p) => p.z));
    // the body depth: from the top face to the first bottom edge (the kitchen threshold hangs below)
    const bottom = Math.min(...r.poly.map((p) => p.z).filter((z) => z > top));
    expect(Math.abs(width - ftIn(29, 7))).toBeLessThanOrEqual(100);
    expect(Math.abs(bottom - top - ftIn(10, 0))).toBeLessThanOrEqual(100);
  });

  it('ids are unique', () => {
    for (const ids of [
      plan.rooms.map((r) => r.id),
      plan.walls.map((w) => w.id),
      plan.openings.map((o) => o.id),
      plan.obstacles.map((o) => o.id),
      plan.slabs.map((s) => s.id),
    ])
      expect(new Set(ids).size).toBe(ids.length);
  });

  it('door, window, French door and ventilator counts are as drawn', () => {
    const count = (k: string) => plan.openings.filter((o) => o.kind === k).length;
    expect(count('door')).toBe(7);
    expect(count('window')).toBe(6);
    expect(count('french')).toBe(1);
    expect(count('ventilator')).toBe(2);
  });

  it('door widths: main 1050, bedrooms 900, toilets and utility 750', () => {
    const w = (id: string) => plan.openings.find((o) => o.id === id)!.width;
    expect(w('door-main')).toBe(1050);
    for (const id of ['door-bed1', 'door-bed2', 'door-master']) expect(w(id), id).toBe(900);
    for (const id of ['door-toilet', 'door-toiletM', 'door-utility']) expect(w(id), id).toBe(750);
  });

  it('every opening sits on an existing wall and fits in it', () => {
    for (const o of plan.openings) {
      const wall = plan.walls.find((w) => w.id === o.wallId);
      expect(wall, `${o.id} wall ${o.wallId}`).toBeDefined();
      const len = Math.hypot(wall!.b.x - wall!.a.x, wall!.b.z - wall!.a.z);
      expect(o.offset - o.width / 2, o.id).toBeGreaterThanOrEqual(0);
      expect(o.offset + o.width / 2, o.id).toBeLessThanOrEqual(len);
    }
  });

  it('openings in one wall do not overlap', () => {
    for (const w of plan.walls) {
      const spans = plan.openings
        .filter((o) => o.wallId === w.id)
        .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2] as const)
        .sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < spans.length; i++) expect(spans[i]![0], w.id).toBeGreaterThanOrEqual(spans[i - 1]![1]);
    }
  });

  it('the main door is on the corridor (left) side of the flat', () => {
    const door = plan.openings.find((o) => o.id === 'door-main')!;
    const wall = plan.walls.find((w) => w.id === door.wallId)!;
    expect(wall.exterior).toBe(true);
    expect(wall.a.x).toBe(wall.b.x);
    const minX = Math.min(...flatOutline(plan).map((p) => p.x));
    expect(wall.a.x - wall.thickness / 2).toBeCloseTo(minX, 6);
    expect(door.swing?.into).toBe('living');
  });

  it('every door swing lies inside its room', () => {
    const swings = doorSwings(plan);
    expect(swings.length).toBe(plan.openings.filter((o) => o.swing).length);
    for (const s of swings) {
      const room = roomById(s.room);
      for (const p of s.poly) expect(insideOrNear(p, room.poly), `${s.id} (${p.x},${p.z}) in ${s.room}`).toBe(true);
    }
  });

  it('fittings lie inside their rooms and keep clear of door swings', () => {
    const kinds = plan.obstacles.map((o) => o.kind);
    for (const k of ['counter', 'sink', 'wc', 'basin'] as const) expect(kinds, k).toContain(k);
    expect(plan.obstacles.filter((o) => o.kind === 'wc').map((o) => o.room).sort()).toEqual(['toilet1', 'toiletM']);
    expect(plan.obstacles.filter((o) => o.kind === 'basin').map((o) => o.room).sort()).toEqual(['toilet1', 'toiletM']);
    for (const o of plan.obstacles) {
      const room = roomById(o.room);
      for (const p of o.poly) expect(insideOrNear(p, room.poly), `${o.id} in ${o.room}`).toBe(true);
    }
  });

  it('has the balcony slab and the two service ledges', () => {
    expect(plan.slabs.filter((s) => s.kind === 'balcony')).toHaveLength(1);
    expect(plan.slabs.filter((s) => s.kind === 'ledge')).toHaveLength(2);
  });

  it('buildFitWorld builds', () => {
    const world = buildFitWorld(plan);
    expect(world.walls.length).toBeGreaterThan(0);
    expect(world.swings.length).toBe(7);
    expect(world.outline.length).toBeGreaterThanOrEqual(4);
  });

  it('wall face ids are unique', () => {
    const ids = wallFaces(plan).map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(plan.walls.length * 2);
  });

  it('wall faces look into the expected rooms', () => {
    const room = (id: string) => wallFaces(plan).find((f) => f.id === id)?.room;
    expect(room('top-bed1:R')).toBe('bed1');
    expect(room('top-bed1:L')).toBeNull();
    expect(room('balc:L')).toBe('balcony');
    expect(room('balc:R')).toBe('living');
  });

  it('rooms do not overlap walls', () => {
    const feet = wallFootprints(plan);
    for (const r of plan.rooms)
      for (const f of feet) expect(intersectionArea(r.poly, f.poly), `${r.id} vs ${f.id}`).toBeLessThanOrEqual(1);
  });

  it('solid fittings do not block a door swing', () => {
    const swings = doorSwings(plan);
    for (const o of plan.obstacles) {
      if (o.height === 0) continue;
      for (const s of swings) expect(intersectionArea(o.poly, s.poly), `${o.id} vs ${s.id}`).toBeLessThanOrEqual(1);
    }
  });

  it('every room lies inside the flat outline', () => {
    const outline = flatOutline(plan);
    expect(plan.flats[0]!.poly).toEqual(outline);
    for (const r of plan.rooms) for (const p of r.poly) expect(insideOrNear(p, outline), r.id).toBe(true);
  });
});
