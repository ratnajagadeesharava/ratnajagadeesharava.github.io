import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, checkPiece, pieceFootprints } from '../src/fit/fit';
import type { Piece } from '../src/layout/types';

const world = buildFitWorld(UNIT8);

const box = (o: Partial<Piece> = {}): Piece => ({
  id: 'p', name: 'Box', shape: 'box', w: 2000, d: 900, h: 800, color: '#888',
  x: 5029, z: 4865, rot: 0, elevation: 0, locked: false, ...o,
});

describe('fit engine', () => {
  it('a box centred in the living room is ok with all clearances > 75', () => {
    const r = checkPiece(box(), [], world);
    expect(r.state).toBe('ok');
    expect(r.reason).toBeNull();
    expect(r.clearances).toHaveLength(4);
    for (const c of r.clearances) expect(c.mm).toBeGreaterThan(75);
  });

  it('is tight 40 mm from the wall, and reports that clearance', () => {
    // bottom living wall face is at z = 6465; bottom edge at 6425
    const r = checkPiece(box({ x: 2000, z: 6425 - 450 }), [], world);
    expect(r.state).toBe('tight');
    const front = r.clearances.find((c) => c.dir === 'front')!;
    expect(front.mm).toBeGreaterThan(39);
    expect(front.mm).toBeLessThan(41);
  });

  it('hits the wall when overlapping by 10 mm', () => {
    const r = checkPiece(box({ x: 2000, z: 6475 - 450 }), [], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('hits wall');
  });

  it('a rotated corner crossing a wall is a hit where the unrotated box fits', () => {
    const flat = box({ x: 2000, z: 5800 });
    expect(checkPiece(flat, [], world).state).toBe('ok');
    const r = checkPiece({ ...flat, rot: 30 }, [], world);
    expect(r.state).toBe('hit');
  });

  it('a box in the master bedroom door swing hits it', () => {
    const r = checkPiece(box({ w: 400, d: 400, x: 3900, z: 7000 }), [], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toContain('door swing');
    expect(r.reason).toContain('Master bedroom');
  });

  it('respects height: coffee table under a TV unit', () => {
    const table = box({ id: 't', name: 'Coffee table', h: 450 });
    const tvHigh = box({ id: 'tv', name: 'TV unit', h: 600, elevation: 1200 });
    expect(checkPiece(table, [tvHigh], world).state).toBe('ok');
    const tvLow = { ...tvHigh, elevation: 300 };
    const r = checkPiece(table, [tvLow], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('hits TV unit');
  });

  it('a box in the corridor is outside the flat', () => {
    const r = checkPiece(box({ x: -1230, z: 750, w: 600, d: 600 }), [], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('outside the flat');
  });

  it('an L-shape arm overlapping another piece hits it', () => {
    const sofa = box({ id: 's', name: 'Sofa', shape: 'lshape', w: 2400, d: 1600, arm: { w: 900, d: 1000 } });
    const feet = pieceFootprints(sofa);
    expect(feet).toHaveLength(2);
    // sits at the front-left of the sofa (local), i.e. world x<centre, z>centre at rot 0
    const stool = box({ id: 'st', name: 'Stool', w: 300, d: 300, x: 5029 - 1200 + 450, z: 4865 + 800 - 500 });
    const r = checkPiece(sofa, [stool], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('hits Stool');
    // the same stool beside the short back bar's free corner does not collide
    const clear = { ...stool, x: 5029 + 1000, z: 4865 + 700 };
    expect(checkPiece(sofa, [clear], world).state).not.toBe('hit');
  });

  it('a cylinder is a 24-gon', () => {
    expect(pieceFootprints(box({ shape: 'cylinder', w: 600, d: 600 }))[0]).toHaveLength(24);
  });

  it('names a kitchen counter hit', () => {
    const c = UNIT8.obstacles.find((o) => o.kind === 'counter')!;
    const cx = c.poly.reduce((s, v) => s + v.x, 0) / c.poly.length;
    const cz = c.poly.reduce((s, v) => s + v.z, 0) / c.poly.length;
    const r = checkPiece(box({ w: 300, d: 300, x: cx, z: cz }), [], world);
    expect(r.reason).toBe('hits kitchen counter');
  });

  it('a ray that reaches nothing reports no tight state', () => {
    const r = checkPiece(box(), [], world);
    expect(r.clearances.every((c) => c.mm > 0)).toBe(true);
  });
});
