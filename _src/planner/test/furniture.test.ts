import { describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { Vector3 } from 'three/webgpu';
import { createFurniture } from '../src/render/furniture';
import { pieceFootprints } from '../src/fit/fit';
import { pointInPolygon } from '../src/plan/derive';
import type { Viewer } from '../src/render/renderer';
import type { Layout, Piece } from '../src/layout/types';
import { defaultLayout } from '../src/layout/defaults';

const viewer = { requestRender() {} } as unknown as Viewer;

const piece = (o: Partial<Piece>): Piece => ({
  id: 'p', name: 'P', shape: 'box', w: 2000, d: 900, h: 800, color: '#888',
  x: 3000, z: 5000, rot: 0, elevation: 0, locked: false, ...o,
});

/** Plan-mm XZ positions of every mesh vertex, plus the mesh's height range. */
function meshPoints(layout: Layout, id: string) {
  const f = createFurniture(viewer);
  f.syncFurniture(layout);
  f.root.updateMatrixWorld(true);
  const m = f.root.children.find((c) => c.userData.pieceId === id) as unknown as {
    geometry: { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } };
    matrixWorld: import('three/webgpu').Matrix4;
  };
  const pos = m.geometry.getAttribute('position');
  const pts: { x: number; y: number; z: number }[] = [];
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m.matrixWorld);
    pts.push({ x: v.x * 1000, y: v.y * 1000, z: v.z * 1000 });
  }
  return pts;
}

/** Grows a convex polygon by eps mm about its centroid, to absorb float error. */
function grow(poly: { x: number; z: number }[], eps: number) {
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cz = poly.reduce((s, p) => s + p.z, 0) / poly.length;
  return poly.map((p) => {
    const l = Math.hypot(p.x - cx, p.z - cz) || 1;
    return { x: p.x + ((p.x - cx) / l) * eps, z: p.z + ((p.z - cz) / l) * eps };
  });
}

const cases: [string, Partial<Piece>][] = [
  ['box', { rot: 0 }],
  ['box rotated 30°', { rot: 30 }],
  ['rounded at 75°', { shape: 'rounded', rot: 75 }],
  ['bed at 90°', { shape: 'bed', w: 1800, d: 2100, h: 1000, rot: 90 }],
  ['L-shape at 0°', { shape: 'lshape', w: 2700, d: 1600, arm: { w: 900, d: 700 } }],
  ['L-shape at 120°', { shape: 'lshape', w: 2700, d: 1600, arm: { w: 900, d: 700 }, rot: 120 }],
  ['cylinder', { shape: 'cylinder', w: 1000, d: 1000, h: 750 }],
  ['wall-mounted at 15°', { h: 600, elevation: 1200, rot: 15 }],
];

describe('furniture meshes match the fit footprints', () => {
  for (const [name, o] of cases) {
    it(name, () => {
      const p = piece(o);
      const pts = meshPoints({ ...defaultLayout('Plan A', FLOOR), pieces: [p] }, p.id);
      const feet = pieceFootprints(p).map((f) => grow(f, 0.5));
      // every vertex lies inside the footprint (so the L's notch stays empty)...
      for (const q of pts) expect(feet.some((f) => pointInPolygon(q, f))).toBe(true);
      // ...and the mesh spans the full height band
      expect(Math.min(...pts.map((q) => q.y))).toBeCloseTo(p.elevation, 3);
      expect(Math.max(...pts.map((q) => q.y))).toBeCloseTo(p.elevation + p.h, 3);
      if (p.shape === 'cylinder' || p.shape === 'rounded') return;
      // box-like shapes fill their footprint: every footprint corner is a mesh vertex (a box's
      // 6 mm bevel rounds its corner off by under 3 mm)
      const tol = p.shape === 'box' ? 3 : 0.5;
      for (const f of pieceFootprints(p))
        for (const c of f) expect(pts.some((q) => Math.hypot(q.x - c.x, q.z - c.z) < tol)).toBe(true);
    });
  }
});

describe('surfaces and open fronts', () => {
  it('default surface by shape, unless the piece has its own', async () => {
    const { materialOf } = await import('../src/render/furniture');
    expect(materialOf(piece({ shape: 'bed' }))).toBe('fabric');
    expect(materialOf(piece({ shape: 'lshape' }))).toBe('fabric');
    expect(materialOf(piece({ shape: 'rounded' }))).toBe('fabric');
    expect(materialOf(piece({ shape: 'cylinder' }))).toBe('wood');
    expect(materialOf(piece({ shape: 'box' }))).toBe('plain');
    expect(materialOf(piece({ shape: 'box', material: 'metal' }))).toBe('metal');
  });

  it('fully open hinged panels stand in front of the +z face, inside the front zones', async () => {
    const { frontGeometry } = await import('../src/render/furniture');
    const { frontZones } = await import('../src/fit/fronts');
    const p = piece({ x: 0, z: 0, w: 1200, d: 600, front: { kind: 'hinged', leaves: 2 } });
    expect(frontGeometry(p, 0)).toBeNull();
    const g = frontGeometry(p, 1)!;
    const pos = g.getAttribute('position');
    const zones = frontZones(p).map((f) => grow(f, 1));
    for (let i = 0; i < pos.count; i++) {
      const q = { x: pos.getX(i) * 1000, z: pos.getZ(i) * 1000 };
      expect(q.z).toBeGreaterThanOrEqual(300 - 0.01);
      expect(zones.some((z) => pointInPolygon(q, z))).toBe(true);
    }
  });

  it('drawers pull out by their depth; sliding fronts and beds with doors show nothing', async () => {
    const { frontGeometry } = await import('../src/render/furniture');
    const p = piece({ x: 0, z: 0, w: 1000, d: 600, front: { kind: 'drawers', depth: 400 } });
    const g = frontGeometry(p, 1)!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z * 1000).toBeCloseTo(300 + 400 + 1, 3);
    expect(frontGeometry(piece({ front: { kind: 'sliding' } }), 1)).toBeNull();
    expect(frontGeometry(piece({ shape: 'bed', front: { kind: 'hinged', leaves: 2 } }), 1)).toBeNull();
  });
});
