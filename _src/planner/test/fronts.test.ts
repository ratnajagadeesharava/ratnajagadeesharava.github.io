import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { doorSwings, polygonArea } from '../src/plan/derive';
import { buildFitWorld, checkPiece, collectSolids } from '../src/fit/fit';
import { doorHinge, frontZones, leafPoly, leafStop } from '../src/fit/fronts';
import type { Piece } from '../src/layout/types';

const world = buildFitWorld(UNIT8);

const box = (o: Partial<Piece> = {}): Piece => ({
  id: 'p', name: 'Box', shape: 'box', w: 900, d: 500, h: 2000, color: '#888',
  x: 5029, z: 4865, rot: 0, elevation: 0, locked: false, ...o,
});
const area = (poly: { x: number; z: number }[]) => Math.abs(polygonArea(poly));
const centroid = (poly: { x: number; z: number }[]) => ({
  x: poly.reduce((s, v) => s + v.x, 0) / poly.length,
  z: poly.reduce((s, v) => s + v.z, 0) / poly.length,
});

describe('frontZones', () => {
  it('1 hinged leaf is a circumscribed quarter disc on the +z face, hinged left', () => {
    const z = frontZones(box({ front: { kind: 'hinged', leaves: 1 }, x: 0, z: 0 }));
    expect(z).toHaveLength(1);
    expect(area(z[0]!)).toBeGreaterThanOrEqual((Math.PI * 900 * 900) / 4);
    expect(area(z[0]!)).toBeLessThan(((Math.PI * 900 * 900) / 4) * 1.01);
    const c = centroid(z[0]!.slice(1));
    expect(c.x).toBeGreaterThan(-450); // sweeps towards +x from the hinge at x = -450
    expect(c.z).toBeGreaterThan(250); // in front of the +z face (z = 250)
  });

  it('2 leaves on 1200 are two discs of radius 600, hinged on the outer edges', () => {
    const z = frontZones(box({ w: 1200, front: { kind: 'hinged', leaves: 2 }, x: 0, z: 0 }));
    expect(z).toHaveLength(2);
    for (const q of z) expect(area(q)).toBeGreaterThanOrEqual((Math.PI * 600 * 600) / 4);
    expect(z[0]![0]).toEqual({ x: -600, z: 250 });
    expect(z[1]![0]).toEqual({ x: 600, z: 250 });
    expect(centroid(z[0]!).x).toBeGreaterThan(-600);
    expect(centroid(z[1]!).x).toBeLessThan(600);
  });

  it('3 leaves: an outward pair plus a single leaf hinged on the right; 4 leaves: two pairs', () => {
    const z3 = frontZones(box({ w: 1200, front: { kind: 'hinged', leaves: 3 }, x: 0, z: 0 }));
    expect(z3.map((q) => q[0]!.x)).toEqual([-600, 200, 600]);
    const z4 = frontZones(box({ w: 1200, front: { kind: 'hinged', leaves: 4 }, x: 0, z: 0 }));
    expect(z4.map((q) => q[0]!.x)).toEqual([-600, 0, 0, 600]);
  });

  it('drawers are a w x (d - 50) rectangle by default, or w x depth', () => {
    const z = frontZones(box({ front: { kind: 'drawers' } }));
    expect(z).toHaveLength(1);
    expect(area(z[0]!)).toBeCloseTo(900 * 450, 3);
    const z2 = frontZones(box({ front: { kind: 'drawers', depth: 300 } }));
    expect(area(z2[0]!)).toBeCloseTo(900 * 300, 3);
  });

  it('sliding, no front, and shapes that cannot carry one give no zone', () => {
    expect(frontZones(box({ front: { kind: 'sliding' } }))).toEqual([]);
    expect(frontZones(box())).toEqual([]);
    expect(frontZones(box({ shape: 'cylinder', front: { kind: 'hinged', leaves: 1 } }))).toEqual([]);
    expect(frontZones(box({ shape: 'bed', front: { kind: 'hinged', leaves: 1 } }))).toEqual([]);
    expect(frontZones(box({ shape: 'bed', front: { kind: 'drawers' } }))).toHaveLength(1);
  });

  it('rotating 90 deg turns the zone (front +z becomes -x)', () => {
    const z0 = frontZones(box({ front: { kind: 'drawers' }, x: 0, z: 0 }));
    const z1 = frontZones(box({ front: { kind: 'drawers' }, x: 0, z: 0, rot: 90 }));
    expect(centroid(z0[0]!).z).toBeGreaterThan(0);
    expect(centroid(z1[0]!).x).toBeLessThan(0);
    expect(Math.abs(centroid(z1[0]!).z)).toBeLessThan(1e-6);
  });
});

describe('fronts in checkPiece and collectSolids', () => {
  const wardrobe = box({ id: 'w', name: 'Wardrobe', w: 1000, d: 600, x: 3000, z: 4400, front: { kind: 'hinged', leaves: 2 } });
  // wardrobe front face at z = 4700; bed starts 400 mm further
  const bed = box({ id: 'b', name: 'Bed', shape: 'bed', w: 1600, d: 1000, h: 500, x: 3000, z: 4700 + 400 + 500 });

  it('own doors hitting a piece, and that piece hit by the doors', () => {
    const r = checkPiece(wardrobe, [bed], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('Wardrobe doors hit Bed');
    const r2 = checkPiece(bed, [wardrobe], world);
    expect(r2.state).toBe('hit');
    expect(r2.reason).toBe('hits Wardrobe doors');
  });

  it('drawers say drawers', () => {
    const w = { ...wardrobe, front: { kind: 'drawers' as const } };
    expect(checkPiece(w, [bed], world).reason).toBe('Wardrobe drawers hit Bed');
    expect(checkPiece(bed, [w], world).reason).toBe('hits Wardrobe drawers');
  });

  it('two facing wardrobes whose doors reach each other both hit', () => {
    const a = { ...wardrobe, id: 'a', name: 'Left wardrobe' };
    // front faces 700 mm apart, 600 mm doors each
    const b = { ...wardrobe, id: 'b', name: 'Right wardrobe', rot: 180, z: 4700 + 700 + 300 };
    const ra = checkPiece(a, [b], world);
    const rb = checkPiece(b, [a], world);
    expect(ra.state).toBe('hit');
    expect(ra.reason).toBe('Left wardrobe doors hit Right wardrobe doors');
    expect(rb.state).toBe('hit');
    expect(rb.reason).toBe('Right wardrobe doors hit Left wardrobe doors');
    const dr = { ...a, front: { kind: 'drawers' as const } };
    expect(checkPiece(dr, [b], world).reason).toBe('Left wardrobe drawers hit Right wardrobe doors');
    // 1300 apart: doors clear
    expect(checkPiece(a, [{ ...b, z: b.z + 600 }], world).state).not.toBe('hit');
  });

  it('sliding fronts are harmless, and a far bed is fine', () => {
    const s = { ...wardrobe, front: { kind: 'sliding' as const } };
    expect(checkPiece(s, [bed], world).state).not.toBe('hit');
    const far = { ...bed, z: bed.z + 1500 };
    expect(checkPiece(wardrobe, [far], world).state).not.toBe('hit');
  });

  it('doors are bounded by the piece band', () => {
    const low = { ...bed, h: 500, elevation: 0 };
    const high = { ...wardrobe, h: 500, elevation: 1000 };
    expect(checkPiece(high, [low], world).state).not.toBe('hit');
  });

  it('collectSolids lists fronts only for open ones', () => {
    expect(collectSolids(world, [wardrobe]).some((s) => s.kind === 'front')).toBe(false);
    expect(collectSolids(world, [wardrobe], { openFronts: new Set() }).some((s) => s.kind === 'front')).toBe(false);
    const open = collectSolids(world, [wardrobe], { openFronts: new Set(['w']) }).filter((s) => s.kind === 'front');
    expect(open).toHaveLength(1);
    expect(open[0]!.polys).toHaveLength(2);
    expect([open[0]!.lo, open[0]!.hi]).toEqual([0, 2000]);
    expect(collectSolids(world, [wardrobe], { openFronts: new Set(['w']), exclude: 'w' }).some((s) => s.kind === 'front')).toBe(false);
  });
});

describe('door leaf stops', () => {
  it('doorHinge: null without a swing, unit vectors otherwise', () => {
    expect(doorHinge(UNIT8, 'nope')).toBeNull();
    const h = doorHinge(UNIT8, 'door-master')!;
    expect(h.into).toBe('master');
    expect(Math.hypot(h.closed.x, h.closed.z)).toBeCloseTo(1, 9);
    expect(h.closed.x * h.open.x + h.closed.z * h.open.z).toBeCloseTo(0, 9);
    expect(h.width).toBeGreaterThan(0);
  });

  it('leafPoly is a width x LEAF_THICK rectangle that turns from closed to open', () => {
    const h = doorHinge(UNIT8, 'door-master')!;
    const p0 = leafPoly(h, 0);
    const p90 = leafPoly(h, 90);
    expect(p0).toHaveLength(4);
    expect(area(p0)).toBeCloseTo(h.width * 40, 3);
    const mid = (p: { x: number; z: number }[]) => centroid(p);
    const c0 = mid(p0);
    const c90 = mid(p90);
    expect((c0.x - h.hinge.x) * h.closed.x + (c0.z - h.hinge.z) * h.closed.z).toBeCloseTo(h.width / 2, 3);
    expect((c90.x - h.hinge.x) * h.open.x + (c90.z - h.hinge.z) * h.open.z).toBeCloseTo(h.width / 2, 3);
  });

  it('leafStop is 90 when clear, and stops short of a box in the swing', () => {
    expect(leafStop(UNIT8, 'door-master', [])).toBe(90);
    const h = doorHinge(UNIT8, 'door-master')!;
    const k = 500 / Math.SQRT2;
    const blocker = box({
      id: 'k', name: 'Box', w: 600, d: 600, h: 800,
      x: h.hinge.x + (h.closed.x + h.open.x) * k,
      z: h.hinge.z + (h.closed.z + h.open.z) * k,
    });
    const s = leafStop(UNIT8, 'door-master', [blocker]);
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(90);
    // a rug does not stop it; a high shelf does not either
    expect(leafStop(UNIT8, 'door-master', [{ ...blocker, h: 5 }])).toBe(90);
    expect(leafStop(UNIT8, 'door-master', [{ ...blocker, elevation: 2200 }])).toBe(90);
  });
});

describe('doorSwings', () => {
  it('output is unchanged by the doorHinge refactor', () => {
    expect(doorSwings(UNIT8)).toMatchSnapshot();
  });
});
