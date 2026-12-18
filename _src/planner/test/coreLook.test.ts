import { describe, expect, it } from 'vitest';
import { Box3, type Mesh } from 'three/webgpu';
import { CEILING } from '../src/plan/constants';
import type { CoreObject, Plan, Vec2 } from '../src/plan/types';
import { accessEdge, buildCore, stairFlights } from '../src/render/core';

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
];

/** A small synthetic core: two lifts with doors, a stair, a void and four shafts. */
const CORE: CoreObject[] = [
  { id: 'lift-1', kind: 'lift', name: 'Lift 1', poly: rect(0, 0, 2300, 2300), door: { a: { x: 2300, z: 600 }, b: { x: 2300, z: 1700 } } },
  { id: 'lift-2', kind: 'lift', name: 'Lift 2', poly: rect(0, 2500, 2300, 4800), door: { a: { x: 2300, z: 3100 }, b: { x: 2300, z: 4200 } } },
  { id: 'stair-1', kind: 'stair', name: 'Staircase', poly: rect(0, 5000, 3300, 10700) },
  { id: 'void-1', kind: 'void', name: 'Open to sky', poly: rect(0, -6000, 3000, -1000) },
  { id: 'fire', kind: 'shaft-fire', name: 'Fire shaft', poly: rect(2400, 0, 3000, 900) },
  { id: 'ele', kind: 'shaft-ele', name: 'ELE-SH', poly: rect(4000, 0, 4600, 800) },
  { id: 'eb', kind: 'eb-panel', name: 'EB panel', poly: rect(4000, 800, 4600, 2000) },
  { id: 'com', kind: 'shaft-com', name: 'COM-SH', poly: rect(4000, 2000, 4600, 2800) },
];

function corePlan(core: CoreObject[] = CORE): Plan {
  return {
    rooms: [],
    walls: [],
    openings: [],
    obstacles: [],
    slabs: [],
    context: [],
    ceiling: CEILING,
    flats: [
      { id: 'f1', number: 1, poly: rect(-12000, 0, -1000, 9000), entry: 'd1' },
      { id: 'f2', number: 2, poly: rect(6000, 0, 17000, 9000), entry: 'd2' },
    ],
    core,
  };
}

const meshes = (root: { traverse(fn: (o: unknown) => void): void }): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
};

describe('stair flights', () => {
  const stair = CORE.find((c) => c.kind === 'stair')!;

  it('two flights, each rising half the ceiling height', () => {
    const s = stairFlights(stair.poly, CEILING);
    expect(s.flights).toHaveLength(2);
    for (const f of s.flights) {
      expect(Math.abs(f.risers * f.rise - CEILING / 2)).toBeLessThanOrEqual(150);
      // nominal 150 mm risers: the count of risers times 150 is about half the height
      expect(Math.abs(f.risers * 150 - CEILING / 2)).toBeLessThanOrEqual(150);
      expect(f.tread).toBe(280);
      expect(f.treads).toHaveLength(f.risers - 1);
    }
    expect(s.landing.y).toBeCloseTo(CEILING / 2, 6);
  });

  it('every tread and the landing lie inside the well', () => {
    const s = stairFlights(stair.poly, CEILING);
    const inside = (r: { x0: number; x1: number; z0: number; z1: number }) =>
      r.x0 >= -1e-6 && r.x1 <= 3300 + 1e-6 && r.z0 >= 5000 - 1e-6 && r.z1 <= 10700 + 1e-6 && r.x1 > r.x0 && r.z1 > r.z0;
    for (const f of s.flights) for (const t of f.treads) expect(inside(t)).toBe(true);
    expect(inside(s.landing)).toBe(true);
  });

  it('a short well fits fewer, steeper steps that still reach the landing', () => {
    const s = stairFlights(rect(0, 0, 2400, 3000), CEILING);
    for (const f of s.flights) {
      expect(f.risers).toBeGreaterThanOrEqual(2);
      expect(f.risers * f.rise).toBeCloseTo(CEILING / 2, 6);
    }
  });

  it('the long axis runs along x when the well is wider than deep', () => {
    const s = stairFlights(rect(0, 0, 5700, 3300), CEILING);
    const t = s.flights[0]!.treads[0]!;
    expect(t.x1 - t.x0).toBeCloseTo(280, 6);
  });
});

describe('shaft access door edge', () => {
  it('is the edge whose midpoint has the largest x (the corridor side as drawn)', () => {
    const e = accessEdge(rect(4000, 0, 4600, 800));
    expect(e.a.x).toBe(4600);
    expect(e.b.x).toBe(4600);
  });
});

describe('buildCore', () => {
  it('merges everything into one mesh per material', () => {
    const core = buildCore(corePlan());
    const ms = meshes(core.root);
    expect(ms.length).toBeGreaterThan(0);
    expect(ms.length).toBeLessThanOrEqual(3);
    const mats = new Set(ms.map((m) => m.material));
    expect(mats.size).toBe(ms.length);
  });

  it('gives every lift two closed door panels', () => {
    const core = buildCore(corePlan());
    const panels = core.root.getObjectByName('core-lift-panels') as Mesh;
    expect(panels).toBeDefined();
    // each panel is one box: 36 vertices when unindexed
    expect(panels.geometry.getAttribute('position').count).toBe(2 * 2 * 36);
    const one = buildCore(corePlan(CORE.filter((c) => c.id !== 'lift-2')));
    const p1 = one.root.getObjectByName('core-lift-panels') as Mesh;
    expect(p1.geometry.getAttribute('position').count).toBe(2 * 36);
  });

  it('door panels stand on the lift door line, closed, up to door height', () => {
    const one = buildCore(corePlan(CORE.filter((c) => c.kind === 'lift' && c.id === 'lift-1')));
    const p = one.root.getObjectByName('core-lift-panels') as Mesh;
    const box = new Box3().setFromObject(p);
    expect(box.min.x).toBeLessThan(2.3);
    expect(box.max.x).toBeGreaterThan(2.3);
    expect(box.min.z).toBeGreaterThanOrEqual(0.6 - 1e-6);
    expect(box.max.z).toBeLessThanOrEqual(1.7 + 1e-6);
    expect(box.max.y).toBeCloseTo(2.1, 3);
  });

  it('puts a 1 m railing around a void', () => {
    const only = buildCore(corePlan(CORE.filter((c) => c.kind === 'void')));
    const ms = meshes(only.root);
    expect(ms).toHaveLength(1);
    const box = new Box3().setFromObject(ms[0]!);
    expect(box.max.y).toBeCloseTo(1.0, 3);
    expect(box.min.x).toBeCloseTo(-0.025, 2);
    expect(box.max.z).toBeCloseTo(-1.0 + 0.025, 2);
  });

  it('puts the stair handrail 900 mm over the steps', () => {
    const only = buildCore(corePlan(CORE.filter((c) => c.kind === 'stair')));
    const steel = only.root.getObjectByName('core-steel') as Mesh;
    const box = new Box3().setFromObject(steel);
    // the upper rail is cut at the ceiling
    expect(box.max.y).toBeLessThanOrEqual(CEILING / 1000 + 1e-6);
    // the landing rail stands 900 mm over the mid landing
    expect(box.max.y).toBeGreaterThanOrEqual(CEILING / 2000 + 0.9 - 1e-6);
  });

  it('draws a steel access door on each shaft', () => {
    const only = buildCore(corePlan(CORE.filter((c) => c.kind.startsWith('shaft') || c.kind === 'eb-panel')));
    const ms = meshes(only.root);
    expect(ms).toHaveLength(1);
    const box = new Box3().setFromObject(ms[0]!);
    expect(box.max.x).toBeGreaterThan(4.6);
    expect(box.max.y).toBeCloseTo(2.1, 3);
  });

  it('builds nothing for an empty core, and dispose releases geometry', () => {
    expect(meshes(buildCore(corePlan([])).root)).toHaveLength(0);
    const core = buildCore(corePlan());
    let disposed = 0;
    for (const m of meshes(core.root)) m.geometry.addEventListener('dispose', () => disposed++);
    core.dispose();
    expect(disposed).toBe(meshes(core.root).length);
  });
});
