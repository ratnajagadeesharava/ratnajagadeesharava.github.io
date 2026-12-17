import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, checkPiece, pieceFootprints } from '../src/fit/fit';
import { snapToWall } from '../src/fit/snap';
import type { Piece } from '../src/layout/types';

const world = buildFitWorld(UNIT8);
/** The living room's bottom wall face (see fit.test.ts). */
const WALL_Z = 6465;

const box = (o: Partial<Piece> = {}): Piece => ({
  id: 'p', name: 'Box', shape: 'box', w: 2000, d: 900, h: 800, color: '#888',
  x: 2000, z: 5000, rot: 0, elevation: 0, locked: false, ...o,
});

/** A piece at `rot` whose lowest corner sits `gap` mm from the living room's bottom wall. */
function nearWall(gap: number, rot: number): Piece {
  const p = box({ rot });
  const maxZ = Math.max(...pieceFootprints(p).flat().map((v) => v.z));
  return { ...p, z: p.z + (WALL_Z - gap - maxZ) };
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

describe('snapToWall', () => {
  it('moves a box 100 mm from a living-room wall at 10° flush and parallel', () => {
    const p = nearWall(100, 10);
    const s = snapToWall(p, world);
    // parallel: a multiple of 90° from the wall's (axis-aligned) angle
    expect(Math.min(mod(s.rot, 90), 90 - mod(s.rot, 90))).toBeLessThan(1e-6);
    const maxZ = Math.max(...pieceFootprints(s).flat().map((v) => v.z));
    expect(Math.abs(WALL_Z - maxZ)).toBeLessThanOrEqual(1);
    const r = checkPiece(s, [], world);
    expect(r.state).not.toBe('hit');
    const toWall = Math.min(...r.clearances.map((c) => c.mm));
    expect(toWall).toBeGreaterThanOrEqual(0);
    expect(toWall).toBeLessThanOrEqual(1);
    // it slides only towards the wall, not along it
    expect(s.x).toBeCloseTo(p.x, 6);
  });

  it('leaves a box 400 mm away unchanged', () => {
    const p = nearWall(400, 10);
    expect(snapToWall(p, world)).toEqual(p);
  });
});
