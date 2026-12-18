import { describe, expect, it } from 'vitest';
import type { Room, Vec2 } from '../src/plan/types';
import { UNIT8 } from '../src/plan/unit8';
import {
  doorSwings,
  flatOutline,
  pointInPolygon,
  polygonArea,
  roomArea,
  wallFaces,
  wallFootprints,
} from '../src/plan/derive';

const plan = UNIT8;

/** Distance from p to segment ab. */
function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

function distToBoundary(p: Vec2, poly: Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    d = Math.min(d, segDist(p, poly[i]!, poly[(i + 1) % poly.length]!));
  }
  return d;
}

/** Inside, or within `tol` mm of the boundary. */
function insideOrNear(p: Vec2, poly: Vec2[], tol = 1): boolean {
  return pointInPolygon(p, poly) || distToBoundary(p, poly) <= tol;
}

/** Sutherland–Hodgman: clip any simple polygon by a convex one; returns the intersection area. */
function intersectionArea(subject: Vec2[], convexClip: Vec2[]): number {
  const clip = polygonArea(convexClip) < 0 ? [...convexClip].reverse() : convexClip;
  // with positive shoelace area, "inside" is the left side of each directed edge (cross > 0)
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
      if ((cp >= 0) !== (cq >= 0)) {
        const t = cp / (cp - cq);
        out.push({ x: p.x + t * (q.x - p.x), z: p.z + t * (q.z - p.z) });
      }
    }
  }
  return out.length < 3 ? 0 : Math.abs(polygonArea(out));
}

/**
 * Sides of the largest axis-aligned rectangle inside an orthogonal room polygon.
 * For a rectangular room this is its bounding box; for an L-shaped room it is the
 * main body, which is what a brochure label measures.
 */
function labelledRect(room: Room): [number, number] {
  const xs = [...new Set(room.poly.map((p) => p.x))].sort((a, b) => a - b);
  const zs = [...new Set(room.poly.map((p) => p.z))].sort((a, b) => a - b);
  const cellIn = (i: number, j: number) =>
    pointInPolygon({ x: (xs[i]! + xs[i + 1]!) / 2, z: (zs[j]! + zs[j + 1]!) / 2 }, room.poly);
  let best: [number, number] = [0, 0];
  for (let x0 = 0; x0 < xs.length; x0++)
    for (let x1 = x0 + 1; x1 < xs.length; x1++)
      for (let z0 = 0; z0 < zs.length; z0++)
        for (let z1 = z0 + 1; z1 < zs.length; z1++) {
          let ok = true;
          for (let i = x0; i < x1 && ok; i++) for (let j = z0; j < z1 && ok; j++) ok = cellIn(i, j);
          if (!ok) continue;
          const w = xs[x1]! - xs[x0]!;
          const d = zs[z1]! - zs[z0]!;
          if (w * d > best[0] * best[1]) best = [w, d];
        }
  return best;
}

const roomById = (id: string) => {
  const r = plan.rooms.find((room) => room.id === id);
  if (!r) throw new Error(`no room ${id}`);
  return r;
};

describe('UNIT8 plan data', () => {
  it('room sizes match brochure', () => {
    const labelled = plan.rooms.filter((r) => r.label);
    expect(labelled.length).toBe(11);
    for (const room of labelled) {
      const want = [room.label!.a, room.label!.b].sort((a, b) => a - b);
      const got = labelledRect(room).sort((a, b) => a - b);
      expect(Math.abs(got[0]! - want[0]!), `${room.id} short side ${got[0]} vs ${want[0]}`).toBeLessThanOrEqual(10);
      expect(Math.abs(got[1]! - want[1]!), `${room.id} long side ${got[1]} vs ${want[1]}`).toBeLessThanOrEqual(10);
    }
  });

  it('rectangular rooms are exactly their label (bounding box)', () => {
    for (const room of plan.rooms) {
      if (!room.label || room.poly.length !== 4) continue;
      const xs = room.poly.map((p) => p.x);
      const zs = room.poly.map((p) => p.z);
      const got = [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)].sort((a, b) => a - b);
      const want = [room.label.a, room.label.b].sort((a, b) => a - b);
      expect(Math.abs(got[0]! - want[0]!), room.id).toBeLessThanOrEqual(10);
      expect(Math.abs(got[1]! - want[1]!), room.id).toBeLessThanOrEqual(10);
    }
  });

  it('only the unlabelled areas lack a label', () => {
    const unlabelled = plan.rooms.filter((r) => !r.label).map((r) => r.id).sort();
    expect(unlabelled).toEqual(['foyer', 'passage']);
  });

  it('room ids are unique', () => {
    const ids = plan.rooms.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('openings fit in their walls', () => {
    expect(plan.openings.length).toBeGreaterThan(0);
    for (const o of plan.openings) {
      const wall = plan.walls.find((w) => w.id === o.wallId);
      expect(wall, `${o.id} wall ${o.wallId}`).toBeDefined();
      const len = Math.hypot(wall!.b.x - wall!.a.x, wall!.b.z - wall!.a.z);
      expect(o.offset - o.width / 2, o.id).toBeGreaterThanOrEqual(0);
      expect(o.offset + o.width / 2, o.id).toBeLessThanOrEqual(len);
    }
  });

  it('opening ids are unique and openings in one wall do not overlap', () => {
    const ids = plan.openings.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const w of plan.walls) {
      const spans = plan.openings
        .filter((o) => o.wallId === w.id)
        .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2] as const)
        .sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1]);
    }
  });

  it('wall face ids are unique and stable', () => {
    const faces = wallFaces(plan);
    const ids = faces.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(faces.length).toBe(plan.walls.length * 2);
    expect([...ids].sort()).toMatchSnapshot();
  });

  it('wall faces look into the expected rooms', () => {
    const room = (id: string) => wallFaces(plan).find((f) => f.id === id)?.room;
    // spot checks: interior faces see their room, exterior faces see nothing
    expect(room('top-bed1:R')).toBe('bed1');
    expect(room('top-bed1:L')).toBeNull();
    expect(room('balc:L')).toBe('balcony');
    expect(room('balc:R')).toBe('living');
    expect(room('mbr-door-wall:L')).toBe('foyer');
    expect(room('mbr-door-wall:R')).toBe('master');
  });

  it('every door swing lies inside its room', () => {
    const swings = doorSwings(plan);
    const swingable = plan.openings.filter((o) => o.swing);
    expect(swings.length).toBe(swingable.length);
    for (const s of swings) {
      expect(s.poly.length).toBe(18); // hinge + 17 arc points (16 segments)
      const room = roomById(s.room);
      for (const p of s.poly) expect(insideOrNear(p, room.poly), `${s.id} (${p.x},${p.z}) in ${s.room}`).toBe(true);
    }
  });

  it('door swing radius is the door width', () => {
    for (const s of doorSwings(plan)) {
      const o = plan.openings.find((op) => op.id === s.id)!;
      const hinge = s.poly[0]!;
      for (const p of s.poly.slice(1)) expect(Math.hypot(p.x - hinge.x, p.z - hinge.z)).toBeCloseTo(o.width, 6);
    }
  });

  it('rooms do not overlap walls', () => {
    const feet = wallFootprints(plan);
    for (const room of plan.rooms) {
      for (const f of feet) {
        expect(intersectionArea(room.poly, f.poly), `${room.id} vs ${f.id}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rooms do not overlap each other', () => {
    for (let i = 0; i < plan.rooms.length; i++)
      for (let j = i + 1; j < plan.rooms.length; j++) {
        const a = plan.rooms[i]!;
        const b = plan.rooms[j]!;
        // every room here is a rectangle or an L; clip by each convex piece of b via its bounding rectangles
        expect(overlapOrthogonal(a.poly, b.poly), `${a.id} vs ${b.id}`).toBeLessThanOrEqual(1);
      }
  });

  it('door openings leave a gap in the wall footprint', () => {
    const feet = wallFootprints(plan);
    const mainDoorWall = feet.filter((f) => f.id.startsWith('left-living#'));
    expect(mainDoorWall.length).toBe(2); // split once at the main door; windows are not passable
  });

  it('obstacles lie inside their rooms', () => {
    expect(plan.obstacles.length).toBeGreaterThan(0);
    for (const o of plan.obstacles) {
      const room = roomById(o.room);
      for (const p of o.poly) expect(insideOrNear(p, room.poly), `${o.id} (${p.x},${p.z}) in ${o.room}`).toBe(true);
    }
  });

  it('obstacles do not block a door swing', () => {
    const swings = doorSwings(plan);
    for (const o of plan.obstacles) {
      if (o.height === 0) continue; // a shower zone is walkable floor
      for (const s of swings) expect(intersectionArea(o.poly, s.poly), `${o.id} vs ${s.id}`).toBeLessThanOrEqual(1);
    }
  });

  it('flat outline encloses every room including the balcony, and excludes the corridor', () => {
    const outline = flatOutline(plan);
    expect(outline.length).toBeGreaterThanOrEqual(4);
    for (const room of plan.rooms) {
      const c = centroidOfBox(room.poly);
      expect(pointInPolygon(c, outline), room.id).toBe(true);
    }
    expect(plan.context.length).toBeGreaterThanOrEqual(2);
    expect(pointInPolygon(centroidOfBox(plan.context[0]!), outline)).toBe(false);
    const xs = outline.map((p) => p.x);
    expect(Math.min(...xs)).toBe(-230);
  });

  it('roomArea is the polygon area in mm²', () => {
    expect(roomArea(roomById('master'))).toBeCloseTo(4267 * 3454, 0);
    const bed1 = roomById('bed1');
    expect(roomArea(bed1)).toBeGreaterThan(3378 * 3150);
  });

  it('ceiling is 2750', () => {
    expect(plan.ceiling).toBe(2750);
  });
});

function centroidOfBox(poly: Vec2[]): Vec2 {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
}

/** Overlap area of two orthogonal polygons, by cells of their combined coordinate grid. */
function overlapOrthogonal(a: Vec2[], b: Vec2[]): number {
  const xs = [...new Set([...a, ...b].map((p) => p.x))].sort((m, n) => m - n);
  const zs = [...new Set([...a, ...b].map((p) => p.z))].sort((m, n) => m - n);
  let area = 0;
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < zs.length; j++) {
      const c = { x: (xs[i]! + xs[i + 1]!) / 2, z: (zs[j]! + zs[j + 1]!) / 2 };
      if (pointInPolygon(c, a) && pointInPolygon(c, b)) area += (xs[i + 1]! - xs[i]!) * (zs[j + 1]! - zs[j]!);
    }
  return area;
}

describe('plan model for many flats', () => {
  it('UNIT8 is one own flat numbered 8, no core objects', () => {
    expect(UNIT8.flats).toHaveLength(1);
    expect(UNIT8.flats[0]).toMatchObject({ id: 'own', number: 8, entry: 'door-main' });
    expect(UNIT8.flats[0]!.poly).toEqual(flatOutline(UNIT8));
    expect(UNIT8.core).toEqual([]);
    expect(UNIT8.rooms.every((r) => r.flat === 'own')).toBe(true);
  });
});
