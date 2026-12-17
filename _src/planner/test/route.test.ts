import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, type Solid } from '../src/fit/fit';
import type { Vec2 } from '../src/plan/types';
import { driveWorld, moveBody, type Body, type DriveWorld, type Pose } from '../src/play/sweep';
import { ARRIVE, BODY_PRESETS, GRID_CELL } from '../src/play/constants';
import { rasterize, type Grid } from '../src/play/grid';
import { edt } from '../src/play/edt';
import { findRoute, solveRoute, type RouteResult } from '../src/play/route';

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];
const solid = (name: string, poly: Vec2[], lo = 0, hi = 2000): Solid => ({ name, kind: 'piece', polys: [poly], lo, hi });
const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
const wheelchair: Body = { key: 'wheelchair', ...BODY_PRESETS.wheelchair, label: 'Wheelchair' };
const custom = (w: number, d: number, h = 1700): Body => ({ key: 'custom', w, d, h, label: 'Custom' });

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function route(w: DriveWorld, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, from: Vec2, to: Vec2, body: Body): RouteResult {
  const { grid, names } = rasterize(w, [0, body.h], bounds);
  return findRoute(grid, names, edt(grid), from, to, body);
}

describe('edt', () => {
  it('equals brute force on random 40x40 grids', () => {
    for (const seed of [1, 2, 3]) {
      const r = rng(seed);
      const nx = 40;
      const nz = 40;
      const owner = new Int32Array(nx * nz).fill(-1);
      for (let i = 0; i < owner.length; i++) if (r() < 0.04 + seed * 0.02) owner[i] = Math.floor(r() * 5);
      const g: Grid = { x0: 0, z0: 0, cell: GRID_CELL, nx, nz, owner };
      const { dist, nearest } = edt(g);
      for (let i = 0; i < owner.length; i++) {
        const ix = i % nx;
        const iz = Math.floor(i / nx);
        let best = Infinity;
        const at = new Set<number>();
        for (let j = 0; j < owner.length; j++) {
          if (owner[j]! < 0) continue;
          const d = Math.hypot((j % nx) - ix, Math.floor(j / nx) - iz) * GRID_CELL;
          if (d < best - 1e-9) { best = d; at.clear(); }
          if (Math.abs(d - best) <= 1e-9) at.add(owner[j]!);
        }
        expect(Math.abs(dist[i]! - best)).toBeLessThan(1e-3);
        expect(at.has(nearest[i]!)).toBe(true);
      }
    }
  });
});

describe('routes', () => {
  // two boxes with a 700 mm gap at x in [0, 700]; cell edges line up with the gap
  const gapWorld: DriveWorld = {
    solids: [solid('Left box', rect(-1500, 0, 0, 600)), solid('Right box', rect(700, 0, 2200, 600))],
    outline: null,
  };
  const gapBounds = { minX: -2000, minZ: -2000, maxX: 2700, maxZ: 2600 };
  const above = { x: 350, z: -1200 };
  const below = { x: 350, z: 1800 };

  it('a person fits a 700 mm gap; narrowest is reported', () => {
    const r = route(gapWorld, gapBounds, above, below, person);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.narrowestMm).toBeGreaterThanOrEqual(650);
    expect(r.narrowestMm).toBeLessThanOrEqual(700);
    expect([...r.between].sort()).toEqual(['Left box', 'Right box']);
    expect(r.at.z).toBeGreaterThanOrEqual(0);
    expect(r.at.z).toBeLessThanOrEqual(600);
    expect(r.path[0]).toEqual(above);
    expect(r.path[r.path.length - 1]).toEqual(below);
  });

  it('a wheelchair and a 750 body do not fit a 700 mm gap', () => {
    for (const b of [wheelchair, custom(750, 450)]) {
      const r = route(gapWorld, gapBounds, above, below, b);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.reason).toBe("Doesn't fit");
      expect(r.blockAt.z).toBeLessThan(600); // stuck on the near side
    }
  });

  it('length along a straight free corridor equals the straight distance within one cell', () => {
    const w: DriveWorld = {
      solids: [solid('North', rect(0, 0, 6000, 200)), solid('South', rect(0, 1400, 6000, 1600))],
      outline: null,
    };
    const from = { x: 600, z: 800 };
    const to = { x: 5400, z: 800 };
    const r = route(w, { minX: 0, minZ: 0, maxX: 6000, maxZ: 1600 }, from, to, person);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.lengthMm - 4800)).toBeLessThanOrEqual(GRID_CELL);
  });

  it('UNIT8 living room to the master bedroom with an empty layout fits a person', () => {
    const fw = buildFitWorld(UNIT8);
    const w = driveWorld(fw, [], []);
    const xs = fw.outline.map((p) => p.x);
    const zs = fw.outline.map((p) => p.z);
    const bounds = { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) };
    const centre = (id: string) => {
      const poly = UNIT8.rooms.find((r) => r.id === id)!.poly;
      const px = poly.map((p) => p.x);
      const pz = poly.map((p) => p.z);
      return { x: (Math.min(...px) + Math.max(...px)) / 2, z: (Math.min(...pz) + Math.max(...pz)) / 2 };
    };
    const living = { x: 2000, z: centre('living').z };
    const r = route(w, bounds, living, centre('master'), person);
    expect(r.ok).toBe(true);
  });

  it('is never more permissive than the sweep (30 random worlds driven by moveBody)', () => {
    const r = rng(42);
    const presets: Body[] = (Object.keys(BODY_PRESETS) as (keyof typeof BODY_PRESETS)[]).map((k) => ({
      key: k, ...BODY_PRESETS[k], label: k,
    }));
    const bounds = { minX: 0, minZ: 0, maxX: 3000, maxZ: 3000 };
    let driven = 0;
    let slots = 0;
    let attempts = 0;
    while (driven < 30 && attempts < 2000) {
      attempts++;
      const box = (name: string, cx: number, cz: number, hw: number, hd: number, a: number, lo = 0, hi = 2000) => {
        const c = Math.cos(a);
        const s = Math.sin(a);
        const poly = ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as const).map(([lx, lz]) => ({
          x: cx + lx * c - lz * s, z: cz + lx * s + lz * c,
        }));
        return solid(name, poly, lo, hi);
      };
      const body = r() < 0.5 ? presets[Math.floor(r() * presets.length)]! : custom(300 + r() * 600, 300 + r() * 900, 100 + r() * 1800);
      const solids: Solid[] = [];
      let from = { x: r() * 3000, z: r() * 3000 };
      let to = { x: r() * 3000, z: r() * 3000 };
      if (attempts % 2 === 0) {
        // a slot barely wider than the body, at a random angle and sub-cell offset
        const a = r() * Math.PI;
        const ux = Math.cos(a);
        const uz = Math.sin(a);
        const cx = 1500 + (r() - 0.5) * 200;
        const cz = 1500 + (r() - 0.5) * 200;
        const gap = body.w + 60 + r() * 120;
        const half = 1400;
        const off = gap / 2 + half;
        const t = 50 + r() * 500;
        solids.push(box('slotA', cx - ux * off, cz - uz * off, half, t, a), box('slotB', cx + ux * off, cz + uz * off, half, t, a));
        const reach = t + 400 + r() * 600;
        from = { x: cx + uz * reach, z: cz - ux * reach };
        to = { x: cx - uz * reach, z: cz + ux * reach };
      } else {
        const n = 3 + Math.floor(r() * 6);
        for (let i = 0; i < n; i++) {
          const overhead = r() < 0.2;
          solids.push(box(`s${i}`, r() * 3000, r() * 3000, 100 + r() * 400, 50 + r() * 400, r() * Math.PI, overhead ? 400 : 0, overhead ? 2000 : 1000 + r() * 1000));
        }
      }
      const outline = r() < 0.4
        ? [{ x: 50, z: 50 }, { x: 2950, z: 50 }, { x: 2950, z: 1700 }, { x: 1600, z: 1700 }, { x: 1600, z: 2950 }, { x: 50, z: 2950 }]
        : null;
      const w: DriveWorld = { solids, outline };
      const res = route(w, bounds, from, to, body);
      if (!res.ok || res.tightTurns.length > 0) continue;
      driven++;
      if (attempts % 2 === 0) slots++;
      let pose: Pose = { x: from.x, z: from.z, yaw: r() * 360 };
      for (let i = 1; i < res.path.length; i++) {
        const p = res.path[i]!;
        const dx = p.x - pose.x;
        const dz = p.z - pose.z;
        if (Math.hypot(dx, dz) < 1e-6) continue;
        // body's local +z is its front: (dx, dz) = (-sin, cos)
        const yaw = (Math.atan2(-dx, dz) * 180) / Math.PI;
        const turn = moveBody(body, pose, { ...pose, yaw }, w);
        expect(turn.hit, `turn at vertex ${i - 1}, attempt ${attempts}`).toBeNull();
        const go = moveBody(body, turn.pose, { x: p.x, z: p.z, yaw: turn.pose.yaw }, w);
        expect(go.hit, `segment ${i - 1}, attempt ${attempts}`).toBeNull();
        pose = go.pose;
      }
      expect(Math.hypot(pose.x - to.x, pose.z - to.z)).toBeLessThanOrEqual(ARRIVE);
    }
    expect(driven).toBe(30);
    expect(slots).toBeGreaterThanOrEqual(10);
  });

  it('routes a 1000x1000 grid quickly', () => {
    const cell = GRID_CELL;
    const size = 1000 * cell;
    const w: DriveWorld = {
      solids: [
        solid('Wall A', rect(5000, 0, 5200, 20000)),
        solid('Wall B', rect(12000, 5000, 12200, size)),
        solid('Wall C', rect(18000, 0, 18200, 19000)),
      ],
      outline: null,
    };
    const bounds = { minX: 0, minZ: 0, maxX: size - 2 * cell, maxZ: size - 2 * cell };
    const t0 = performance.now();
    const { grid, names } = rasterize(w, [0, person.h], bounds);
    const res = findRoute(grid, names, edt(grid), { x: 1000, z: 1000 }, { x: 23000, z: 23000 }, person);
    const ms = performance.now() - t0;
    expect(grid.nx * grid.nz).toBeGreaterThanOrEqual(1000 * 1000);
    expect(res.ok).toBe(true);
    expect(ms).toBeLessThan(500);
  });

  it('solveRoute (the worker body) echoes the revision', () => {
    const reply = solveRoute({ rev: 7, world: gapWorld, band: [0, person.h], bounds: gapBounds, from: above, to: below, body: person });
    expect(reply.rev).toBe(7);
    expect(reply.result.ok).toBe(true);
  });
});
