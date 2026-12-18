import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { flatOutline, pointInPolygon, wallFootprints } from '../src/plan/derive';
import { blocked, doorWalkedInto, resolveMove, walkStart, walkBump, walkWorld, WALK_RADIUS, withSolids } from '../src/views/walkCollision';
import { doorHinge } from '../src/fit/fronts';
import { leafSolid } from '../src/play/doorState';
import type { Vec2 } from '../src/plan/types';

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
];

// a 115 mm wall along z = 0..115, inside a big room
const toy = walkWorld([rect(-3000, 0, 3000, 115)], rect(-5000, -5000, 5000, 5000));

describe('walk collision (toy wall)', () => {
  it('a 250 mm circle walking into a wall stops touching it', () => {
    const p = resolveMove({ x: 0, z: -1000 }, { x: 0, z: 3000 }, toy);
    expect(p.z).toBeLessThan(0);
    expect(p.z).toBeCloseTo(-WALK_RADIUS, 0);
    expect(blocked(p, toy)).toBe(false);
  });

  it('cannot pass through the wall even in one huge step', () => {
    const p = resolveMove({ x: 0, z: -400 }, { x: 0, z: 100000 }, toy);
    expect(p.z).toBeLessThan(0);
  });

  it('slides along the wall when walking into it at an angle', () => {
    const p = resolveMove({ x: 0, z: -400 }, { x: 1000, z: 1000 }, toy);
    expect(p.z).toBeCloseTo(-WALK_RADIUS, 0);
    expect(p.x).toBeGreaterThan(900);
  });

  it('walks round the wall end', () => {
    // from above the wall's left end, heading down past it
    const p = resolveMove({ x: -3400, z: -600 }, { x: 0, z: 1500 }, toy);
    expect(p.z).toBeGreaterThan(800);
    expect(blocked(p, toy)).toBe(false);
  });

  it('stays inside the outline', () => {
    const p = resolveMove({ x: 4000, z: -2000 }, { x: 5000, z: 0 }, toy);
    expect(p.x).toBeCloseTo(5000 - WALK_RADIUS, 0);
  });
});

describe('walk collision (the flat)', () => {
  const world = walkWorld(
    [...wallFootprints(UNIT8).map((w) => w.poly), ...UNIT8.obstacles.filter((o) => o.height > 0).map((o) => o.poly)],
    flatOutline(UNIT8),
  );
  const living = UNIT8.rooms.find((r) => r.id === 'living')!;
  const balcony = UNIT8.rooms.find((r) => r.id === 'balcony')!;
  const start = walkStart(UNIT8);

  it('starts in the living room, clear of everything, facing the balcony', () => {
    expect(pointInPolygon(start.pos, living.poly)).toBe(true);
    expect(blocked(start.pos, world)).toBe(false);
    // the camera's forward (-sin yaw, -cos yaw) points at +x, towards the balcony
    expect(-Math.sin(start.yaw)).toBeCloseTo(1);
    const bx = Math.min(...balcony.poly.map((p) => p.x));
    expect(bx).toBeGreaterThan(start.pos.x);
  });

  it('cannot walk through the living room walls', () => {
    for (const d of [{ x: 0, z: 8000 }, { x: 0, z: -8000 }, { x: -8000, z: 300 }]) {
      const p = resolveMove(start.pos, d, world);
      expect(pointInPolygon(p, living.poly)).toBe(true);
    }
  });

  it('walks out through the French door onto the balcony and no further', () => {
    const p = resolveMove(start.pos, { x: 30000, z: 0 }, world);
    expect(pointInPolygon(p, balcony.poly)).toBe(true);
    expect(blocked(p, world)).toBe(false);
    const bx1 = Math.max(...balcony.poly.map((q) => q.x));
    expect(p.x).toBeLessThanOrEqual(bx1 - WALK_RADIUS + 1);
  });
});

describe('walking into a closed door', () => {
  const ids = UNIT8.openings.filter((o) => o.swing).map((o) => o.id);
  const leaves = ids.map((id) => ({ id, poly: leafSolid(UNIT8, id, 0)!.polys[0]! }));
  const base = walkWorld(
    [...wallFootprints(UNIT8).map((w) => w.poly), ...UNIT8.obstacles.filter((o) => o.height > 0).map((o) => o.poly)],
    flatOutline(UNIT8),
  );
  const world = withSolids(base, leaves.map((l) => l.poly));
  const h = doorHinge(UNIT8, 'door-bed1')!;
  // in the passage, 600 mm in front of the closed bedroom door's middle
  const mid = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
  const front = { x: mid.x + h.open.x * 600, z: mid.z + h.open.z * 600 };
  const toward = { x: -h.open.x * 1000, z: -h.open.z * 1000 };

  it('stops at the leaf and names the door it walked into', () => {
    const p = resolveMove(front, toward, world);
    expect(walkBump(p, toward, leaves)).toBe('door-bed1');
  });

  it('says nothing when a wall, not a door, is in the way', () => {
    const p = resolveMove(walkStart(UNIT8).pos, { x: 0, z: 8000 }, world);
    expect(walkBump(p, { x: 0, z: 8000 }, leaves)).toBeNull();
  });

  it('says nothing while walking freely', () => {
    expect(walkBump(front, { x: h.closed.x * 100, z: h.closed.z * 100 }, leaves)).toBeNull();
  });
  /**
   * Held-key moves of 23 mm (1.4 m/s at 60 fps) along `dir` from `from`: the step a door is
   * reported on, and the first step a solid deflected (null when none).
   */
  const holdKey = (from: Vec2, dir: Vec2, steps = 200) => {
    let p = resolveMove(from, { x: 0, z: 0 }, world);
    let touched: number | null = null;
    for (let i = 0; i < steps; i++) {
      const delta = { x: dir.x * 23, z: dir.z * 23 };
      const next = resolveMove(p, delta, world);
      if (touched === null && Math.hypot(next.x - p.x - delta.x, next.z - p.z - delta.z) > 1) touched = i;
      const id = doorWalkedInto(p, delta, next, leaves);
      if (id) return { id, at: i, touched };
      p = next;
    }
    return { id: null, at: -1, touched };
  };
  /** A unit direction `deg` off the wall line, into the door, heading along the wall by `side`. */
  const oblique = (deg: number, side: 1 | -1): Vec2 => {
    const a = (deg * Math.PI) / 180;
    return { x: -h.open.x * Math.sin(a) + side * h.closed.x * Math.cos(a), z: -h.open.z * Math.sin(a) + side * h.closed.z * Math.cos(a) };
  };

  for (const deg of [50, 60, 65, 70]) {
    for (const side of [1, -1] as const) {
      it(`an oblique approach (${deg}° to the wall, ${side > 0 ? 'one way' : 'the other'}) opens it on contact`, () => {
        const dir = oblique(deg, side);
        const r = holdKey({ x: mid.x - dir.x * 700, z: mid.z - dir.z * 700 }, dir);
        expect(r.id).toBe('door-bed1');
        // at the first deflected step or the next, not after sliding along the leaf
        expect(r.at - r.touched!).toBeLessThanOrEqual(1);
      });
    }
  }
});
