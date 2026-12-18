import { describe, expect, it } from 'vitest';
import FLOOR from '../src/context/floor';
import { contextWorld } from '../src/context/world';
import { doorHinge } from '../src/fit/fronts';
import { flatOutline, pointInPolygon, wallFootprints } from '../src/plan/derive';
import { UNIT8 } from '../src/plan/unit8';
import { leafSolid } from '../src/play/doorState';
import { blocked, resolveMove, walkStart, walkWorld, withSolids } from '../src/views/walkCollision';
import type { Vec2 } from '../src/plan/types';

// the walk world createWalk builds once the complete floor has loaded
const ctx = contextWorld(FLOOR, UNIT8);
const own = [...wallFootprints(UNIT8).map((w) => w.poly), ...UNIT8.obstacles.filter((o) => o.height > 0).map((o) => o.poly)];
const base = walkWorld([...own, ...ctx.solids.flatMap((s) => s.polys)], []);
const ids = UNIT8.openings.filter((o) => o.swing).map((o) => o.id);
const worldWith = (mainOpen: boolean) =>
  withSolids(base, ids.map((id) => leafSolid(UNIT8, id, id === 'door-main' && mainOpen ? 90 : 0)!.polys[0]!));

/** Walks towards each waypoint in turn, in small moves, as held keys would. */
function walkTo(from: Vec2, points: Vec2[], w: ReturnType<typeof worldWith>): Vec2 {
  let p = from;
  for (const t of points) {
    for (let i = 0; i < 400; i++) {
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < 5) break;
      const s = Math.min(40, d);
      p = resolveMove(p, { x: ((t.x - p.x) / d) * s, z: ((t.z - p.z) / d) * s }, w);
    }
  }
  return p;
}

const h = doorHinge(UNIT8, 'door-main')!;
const doorMid = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
const inside = { x: doorMid.x + h.open.x * 1200, z: doorMid.z + h.open.z * 1200 };
const corridor = FLOOR.mainDoorOutside;
const outline = flatOutline(UNIT8);

describe('Walk on the complete floor', () => {
  it('the closed main door still stops the walker', () => {
    const p = walkTo(inside, [corridor], worldWith(false));
    expect(pointInPolygon(p, outline)).toBe(true);
  });

  it('through the open main door into the corridor', () => {
    const p = walkTo(inside, [corridor], worldWith(true));
    expect(Math.hypot(p.x - corridor.x, p.z - corridor.z)).toBeLessThan(10);
    expect(blocked(p, worldWith(true))).toBe(false);
  });

  it('along the corridor and into the flat across it (its doorway is open)', () => {
    const other = FLOOR.areas.find((a) => a.kind === 'flat' && a.key === 'sw')!;
    const xs = other.poly.map((q) => q.x);
    // the flat across the corridor: straight across from the main door, then on into it
    const target = { x: Math.max(...xs) - 1200, z: corridor.z };
    const p = walkTo(inside, [corridor, target], worldWith(true));
    expect(pointInPolygon(p, other.poly)).toBe(true);
  });

  it('never leaves the building, wherever it walks', () => {
    const w = worldWith(true);
    const { minX, minZ, maxX, maxZ } = ctx.bounds;
    let p = walkStart(UNIT8).pos;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 4000; i++) {
      const a = rnd() * Math.PI * 2;
      p = resolveMove(p, { x: Math.cos(a) * 900, z: Math.sin(a) * 900 }, w);
      expect(p.x).toBeGreaterThan(minX);
      expect(p.x).toBeLessThan(maxX);
      expect(p.z).toBeGreaterThan(minZ);
      expect(p.z).toBeLessThan(maxZ);
    }
  });
});
