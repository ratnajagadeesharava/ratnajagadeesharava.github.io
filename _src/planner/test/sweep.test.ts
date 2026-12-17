import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, checkPiece, collectSolids, pieceFootprints, type FitWorld } from '../src/fit/fit';
import type { Piece } from '../src/layout/types';
import type { Vec2 } from '../src/plan/types';
import { bodyPoly, collides, driveWorld, moveBody, sideGaps, type Body } from '../src/play/sweep';
import { BODY_PRESETS, SUBSTEP } from '../src/play/constants';

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];
const synth = (walls: Vec2[][], outline?: Vec2[]): FitWorld =>
  ({
    plan: { rooms: [] },
    walls: walls.map((poly, i) => ({ id: `w${i}`, poly })),
    swings: [],
    obstacles: [],
    outline: outline ?? rect(-1e5, -1e5, 1e5, 1e5),
  }) as unknown as FitWorld;

const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
const vacuum: Body = { key: 'vacuum', ...BODY_PRESETS.vacuum, label: 'Vacuum' };
const box = (o: Partial<Piece> = {}): Piece => ({
  id: 'p', name: 'Box', shape: 'box', w: 800, d: 600, h: 600, color: '#888',
  x: 0, z: 0, rot: 0, elevation: 0, locked: false, ...o,
});

describe('collectSolids', () => {
  const world = buildFitWorld(UNIT8);
  it('excludes coverings and the excluded piece', () => {
    const rug = box({ id: 'rug', name: 'Rug', h: 8 });
    const sofa = box({ id: 'sofa', name: 'Sofa' });
    const names = (s: ReturnType<typeof collectSolids>) => s.filter((x) => x.kind === 'piece').map((x) => x.name);
    expect(names(collectSolids(world, [rug, sofa]))).toEqual(['Sofa']);
    expect(names(collectSolids(world, [rug, sofa], { exclude: 'sofa' }))).toEqual([]);
  });
  it('walls are infinite in height; swings only on request with the door band', () => {
    const s = collectSolids(world, []);
    const walls = s.filter((x) => x.kind === 'wall');
    expect(walls.length).toBeGreaterThan(0);
    for (const w of walls) { expect(w.lo).toBeLessThanOrEqual(-1e9); expect(w.hi).toBeGreaterThanOrEqual(1e9); }
    expect(s.some((x) => x.kind === 'swing')).toBe(false);
    const sw = collectSolids(world, [], { swings: true }).filter((x) => x.kind === 'swing');
    expect(sw.length).toBe(world.swings.length);
    for (const x of sw) { expect(x.lo).toBe(0); expect(x.hi).toBe(2100); }
  });
});

describe('car sweep', () => {
  it('does not tunnel through a thin wall at a 100 ms frame', () => {
    const w = driveWorld(synth([rect(350, -2000, 465, 2000)]), [], []);
    const from = { x: 0, z: 0, yaw: 0 };
    const r = moveBody(person, from, { x: 150, z: 0, yaw: 0 }, w);
    expect(collides(person, r.pose, w)).toBeNull();
    expect(r.hit?.kind).toBe('wall');
    expect(r.pose.x).toBeLessThanOrEqual(50.001);
    expect(r.pose.x).toBeGreaterThan(0);
  });

  it('slides along a wall on a 45 degree move', () => {
    const w = driveWorld(synth([rect(-5000, 300, 5000, 415)]), [], []);
    const r = moveBody(person, { x: 0, z: 0, yaw: 0 }, { x: 100, z: 100, yaw: 0 }, w);
    expect(r.pose.x).toBeGreaterThan(0);
    expect(collides(person, r.pose, w)).toBeNull();
  });

  it('keeps sliding along a wall while turning', () => {
    const w = driveWorld(synth([rect(-5000, 300, 5000, 415)]), [], []);
    const start = { x: 0, z: 75, yaw: 0 };
    expect(collides(person, start, w)).toBeNull();
    const r = moveBody(person, start, { x: 100, z: 75, yaw: 30 }, w);
    expect(r.pose.x).toBeGreaterThan(0);
    expect(collides(person, r.pose, w)).toBeNull();
  });

  it('height bands: vacuum passes under a raised piece, person blocked, both pass a rug', () => {
    const shelf = box({ id: 's', elevation: 150, h: 600, w: 1000, d: 1000 });
    const rug = box({ id: 'r', h: 8, w: 1000, d: 1000 });
    const pose = { x: 0, z: 0, yaw: 0 };
    const ws = driveWorld(synth([]), [shelf], []);
    expect(collides(vacuum, pose, ws)).toBeNull();
    expect(collides(person, pose, ws)?.kind).toBe('piece');
    const wr = driveWorld(synth([]), [rug], []);
    expect(collides(vacuum, pose, wr)).toBeNull();
    expect(collides(person, pose, wr)).toBeNull();
  });

  it('blocks leaving the outline', () => {
    const w = driveWorld(synth([]), [], [], { outline: rect(-500, -500, 500, 500) });
    const r = moveBody(person, { x: 0, z: 0, yaw: 0 }, { x: 450, z: 0, yaw: 0 }, w);
    expect(r.hit?.name).toBe('outside the flat');
    expect(collides(person, r.pose, w)).toBeNull();
    expect(r.pose.x).toBeLessThan(450);
  });

  it('sideGaps measures a 900 corridor', () => {
    const w = driveWorld(synth([rect(-1000, -5000, -450, 5000), rect(450, -5000, 1000, 5000)]), [], []);
    const g = sideGaps(person, { x: 0, z: 0, yaw: 0 }, w);
    expect(Math.abs(g.width - 900)).toBeLessThanOrEqual(1);
    expect(g.left).toBe('wall');
    expect(g.right).toBe('wall');
  });

  it('bodyPoly follows the yaw convention of Piece.rot', () => {
    const b = { ...person, w: 200, d: 100 };
    const p = bodyPoly(b, { x: 0, z: 0, yaw: 90 });
    const xs = p.map((v) => v.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(100, 3);
  });

  it('substeps are small enough for the SUBSTEP bound', () => {
    expect(SUBSTEP).toBeLessThanOrEqual(20);
  });

  it('parity with checkPiece away from door swings', () => {
    const world = buildFitWorld(UNIT8);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const xs = world.outline.map((v) => v.x);
    const zs = world.outline.map((v) => v.z);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [z0, z1] = [Math.min(...zs), Math.max(...zs)];
    const others: Piece[] = [
      box({ id: 'a', name: 'A', x: 5000, z: 4800, w: 1200, d: 800 }),
      box({ id: 'b', name: 'B', x: 3000, z: 3000, w: 600, d: 600, elevation: 300, h: 400 }),
      box({ id: 'c', name: 'C', x: 2000, z: 5000, w: 1000, d: 1000, h: 8 }),
    ];
    let compared = 0, hitsSeen = 0, okSeen = 0;
    for (let i = 0; i < 50; i++) {
      const p = box({
        id: 'p', w: 300 + rnd() * 900, d: 300 + rnd() * 900, h: 200 + rnd() * 1500, elevation: rnd() < 0.3 ? 200 : 0,
        x: x0 + rnd() * (x1 - x0), z: z0 + rnd() * (z1 - z0), rot: rnd() * 360,
      });
      const fit = checkPiece(p, others, world);
      if (fit.reason?.includes('door swing')) continue;
      const body: Body = { key: 'carry', w: p.w, d: p.d, h: p.elevation + p.h, label: 'c' };
      // the carry body occupies [0,h]; compare only pieces whose band starts at the floor
      if (p.elevation !== 0) continue;
      const dw = driveWorld(world, [...others, p], [], { exclude: 'p', outline: world.outline });
      const hit = collides(body, { x: p.x, z: p.z, yaw: p.rot }, dw);
      expect(hit !== null).toBe(fit.state === 'hit');
      compared++;
      if (fit.state === 'hit') hitsSeen++; else okSeen++;
    }
    expect(compared).toBeGreaterThan(10);
    expect(hitsSeen).toBeGreaterThan(0);
    expect(okSeen).toBeGreaterThan(0);
    void pieceFootprints;
  });
});
