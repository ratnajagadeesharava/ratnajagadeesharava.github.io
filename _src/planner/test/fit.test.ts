import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, checkPiece, pieceFootprints } from '../src/fit/fit';
import { FLOOR } from '../src/plan/floor';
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
    expect(r.reason).toBe('hits wall');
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

  it('a ray that reaches nothing reports Infinity and is not tight', () => {
    const empty = { ...world, walls: [], swings: [], obstacles: [] };
    const r = checkPiece(box(), [], empty);
    expect(r.state).toBe('ok');
    for (const c of r.clearances) expect(c.mm).toBe(Infinity);
  });

  it('rays ignore obstacles outside the piece height band', () => {
    const at = { w: 300, d: 300, x: 9300, z: 8291 - 40 - 150, h: 600 };
    expect(checkPiece(box({ ...at, elevation: 0 }), [], world).state).toBe('tight');
    const hung = checkPiece(box({ ...at, elevation: 1200 }), [], world);
    expect(hung.state).toBe('ok');
  });

  it('a cabinet inside a shower zone hits it', () => {
    const s = UNIT8.obstacles.find((o) => o.kind === 'shower')!;
    const cx = (s.poly[0]!.x + s.poly[2]!.x) / 2;
    const cz = (s.poly[0]!.z + s.poly[2]!.z) / 2;
    const r = checkPiece(box({ w: 200, d: 200, h: 800, x: cx, z: cz }), [], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('hits shower area');
  });

  it('a flat rug (h 0) overlapping a wall hits it', () => {
    const r = checkPiece(box({ name: 'Rug', h: 0, x: 2000, z: 6475 - 450 }), [], world);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('hits wall');
  });

  it('a round table 2 mm into a wall hits (polygon circumscribes the circle)', () => {
    const t = box({ shape: 'cylinder', w: 600, d: 600, x: 2000, z: 6465 - 300 + 2, rot: 7.5 });
    expect(checkPiece(t, [], world).reason).toBe('hits wall');
  });

  it('a 30 degree box whose corner is 5 mm from a wall is tight, not ok', () => {
    const cz = 6465 - 5 - (1000 * 0.5 + 450 * Math.cos(Math.PI / 6));
    const r = checkPiece(box({ x: 2000, z: cz, rot: 30 }), [], world);
    expect(r.state).toBe('tight');
    const m = Math.min(...r.clearances.map((c) => c.mm));
    expect(m).toBeLessThan(10);
  });

  it('a chair on the balcony is not outside the flat', () => {
    const r = checkPiece(box({ name: 'Chair', w: 600, d: 600, x: 10961, z: 4865 }), [], world);
    expect(r.reason).not.toBe('outside the flat');
    expect(r.state).not.toBe('hit');
  });

  describe('floor coverings', () => {
    it('a sofa fully over a rug is ok for both', () => {
      const sofa = box({ id: 'sofa', name: 'Sofa' });
      const rug = box({ id: 'rug', name: 'Rug', w: 3000, d: 2000, h: 0 });
      expect(checkPiece(sofa, [rug], world).state).toBe('ok');
      expect(checkPiece(rug, [sofa], world).state).toBe('ok');
    });
    it('a rug overlapping a wall still hits it', () => {
      const rug = box({ id: 'rug', name: 'Rug', h: 0, x: 2000, z: 6475 - 450 });
      const r = checkPiece(rug, [], world);
      expect(r.state).toBe('hit');
      expect(r.reason).toBe('hits wall');
    });
    it('a rug in front of a sofa does not stop its clearance ray', () => {
      const sofa = box({ id: 'sofa', name: 'Sofa' });
      const rug = box({ id: 'rug', name: 'Rug', h: 0, z: 4865 + 450 + 300, d: 400 });
      const bare = checkPiece(sofa, [], world).clearances.find((c) => c.dir === 'front')!;
      const withRug = checkPiece(sofa, [rug], world).clearances.find((c) => c.dir === 'front')!;
      expect(withRug.mm).toBeCloseTo(bare.mm, 3);
    });
  });
});

describe('fit on the whole floor (Review Focus 2)', () => {
  const floor = buildFitWorld(FLOOR);
  const room = (id: string) => FLOOR.rooms.find((r) => r.id === id)!;
  const mid = (id: string) => {
    const p = room(id).poly;
    const xs = p.map((q) => q.x);
    const zs = p.map((q) => q.z);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
  };

  it("a piece in flat 3's Bedroom-I is ok, not outside the flat", () => {
    const c = mid('f3-bed1');
    const r = checkPiece(box({ w: 1500, d: 1000, x: c.x, z: c.z }), [], floor);
    expect(r.state).toBe('ok');
    expect(r.reason).toBeNull();
  });

  it("a piece straddling flat 3's exterior wall is outside the flat", () => {
    const w = FLOOR.walls.find((x) => x.id === 'f3-left-bed1')!;
    const r = checkPiece(box({ w: 600, d: 600, x: w.a.x, z: mid('f3-bed1').z }), [], floor);
    expect(r.state).toBe('hit');
    expect(r.reason).toBe('outside the flat');
  });

  it('a piece in the corridor is ok on the whole floor', () => {
    const r = checkPiece(box({ w: 600, d: 600, x: -1230, z: 750 }), [], floor);
    expect(r.state).toBe('ok');
  });
});
