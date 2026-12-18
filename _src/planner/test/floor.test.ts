import { describe, expect, it } from 'vitest';
import type { Plan, Vec2 } from '../src/plan/types';
import { UNIT8 } from '../src/plan/unit8';
import { flatOutline, pointInPolygon, wallFaces } from '../src/plan/derive';
import { buildFitWorld } from '../src/fit/fit';
import { FLOOR, buildFloor } from '../src/plan/floor';
import { LOBBY_LIFT, liftOf, lobbyPoint, mainDoorOutside } from '../src/plan/floor/core';
import { LIFT_CAR, LIFT_DOOR_W } from '../src/play/constants';

const K = 19.05;
const X = (px: number) => (px - 919.5) * K;
const Z = (py: number) => (py - 2132.5) * K;
const bbox = (poly: Vec2[]) => {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
};
const centre = (poly: Vec2[]) => {
  const b = bbox(poly);
  return { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
};
const dupes = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);
/** Which flat a wall belongs to, by its id: 'f1'…'f7', 'core', or 'own' (unprefixed). */
const ownerOfWall = (id: string) => /^(f\d)-/.exec(id)?.[1] ?? (id.startsWith('core-') ? 'core' : 'own');

/** Median of 3 timed runs after one warm-up (ruling R3). */
function medianMs(f: () => unknown): number {
  f();
  const t: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    t.push(performance.now() - t0);
  }
  return t.sort((a, b) => a - b)[1]!;
}

describe('FLOOR', () => {
  it('is buildFloor(), deterministic', () => {
    expect(buildFloor()).toEqual(FLOOR);
  });

  it('holds UNIT8 unchanged: same rooms, walls, openings, obstacles and slabs', () => {
    for (const k of ['rooms', 'walls', 'openings', 'obstacles', 'slabs'] as const)
      for (const x of UNIT8[k]) expect(FLOOR[k].find((y) => y.id === x.id)).toEqual(x);
  });

  it('has unique ids across rooms, walls, openings, obstacles, slabs and wall faces', () => {
    expect(dupes(FLOOR.rooms.map((r) => r.id))).toEqual([]);
    expect(dupes(FLOOR.walls.map((w) => w.id))).toEqual([]);
    expect(dupes(FLOOR.openings.map((o) => o.id))).toEqual([]);
    expect(dupes(FLOOR.obstacles.map((o) => o.id))).toEqual([]);
    expect(dupes(FLOOR.slabs.map((s) => s.id))).toEqual([]);
    expect(dupes(wallFaces(FLOOR).map((f) => f.id))).toEqual([]);
    expect(dupes(FLOOR.core.map((o) => o.id))).toEqual([]);
  });

  it('resolves every reference', () => {
    const rooms = new Set(FLOOR.rooms.map((r) => r.id));
    const walls = new Set(FLOOR.walls.map((w) => w.id));
    for (const o of FLOOR.openings) {
      expect(walls.has(o.wallId), o.id).toBe(true);
      if (o.swing) expect(rooms.has(o.swing.into), o.id).toBe(true);
    }
    for (const o of FLOOR.obstacles) expect(rooms.has(o.room), o.id).toBe(true);
    const openings = new Set(FLOOR.openings.map((o) => o.id));
    for (const f of FLOOR.flats) expect(openings.has(f.entry), f.id).toBe(true);
  });

  it('has 8 flats numbered 1–8, the owner as flat 8', () => {
    expect(FLOOR.flats.map((f) => f.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(FLOOR.flats.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'own']);
  });

  it('puts every room in exactly its own flat (by its centre), or in none for the corridor and core', () => {
    for (const r of FLOOR.rooms) {
      const c = centre(r.poly);
      const holders = FLOOR.flats.filter((f) => pointInPolygon(c, f.poly)).map((f) => f.id);
      expect(holders, r.id).toEqual(r.flat === null ? [] : [r.flat]);
    }
  });

  it('has the corridor, lift lobby, staircases and lift cars as shared rooms', () => {
    const shared = FLOOR.rooms.filter((r) => r.flat === null).map((r) => [r.id, r.name, r.floor]);
    expect(shared).toEqual([
      ['core-corridor', 'Corridor', 'marble'],
      ['core-lobby', 'Lift lobby', 'marble'],
      ['core-stair1', 'Staircase', 'cement'],
      ['core-stair2', 'Staircase', 'cement'],
      ['core-lift-a', 'Lift', 'cement'],
      ['core-lift-b', 'Lift', 'cement'],
    ]);
  });

  it('names every core object as the brochure does', () => {
    const names = new Set(['Lift', 'Staircase', 'Fire shaft', 'Electrical shaft', 'EB panel', 'Communication shaft', 'Open to sky']);
    for (const o of FLOOR.core) expect(names.has(o.name), o.id).toBe(true);
    const count = (kind: string) => FLOOR.core.filter((o) => o.kind === kind).length;
    expect(count('lift')).toBe(4);
    expect(count('stair')).toBe(2);
    expect(count('void')).toBe(2);
    expect(count('shaft-fire')).toBe(2);
    expect(count('shaft-ele')).toBe(2);
    expect(count('eb-panel')).toBe(2);
    expect(count('shaft-com')).toBe(2);
    const byKind: Record<string, string> = {
      lift: 'Lift', stair: 'Staircase', 'shaft-fire': 'Fire shaft', 'shaft-ele': 'Electrical shaft',
      'eb-panel': 'EB panel', 'shaft-com': 'Communication shaft', void: 'Open to sky',
    };
    for (const o of FLOOR.core) expect(o.name).toBe(byKind[o.kind]);
  });

  it('gives every lift, stair and shaft a door on its poly edge facing the corridor or lobby', () => {
    const corridor = FLOOR.rooms.find((r) => r.id === 'core-corridor')!;
    const lobby = FLOOR.rooms.find((r) => r.id === 'core-lobby')!;
    const open = (p: Vec2) => pointInPolygon(p, corridor.poly) || pointInPolygon(p, lobby.poly);
    for (const o of FLOOR.core) {
      if (o.kind === 'void') {
        expect(o.door, o.id).toBeUndefined();
        continue;
      }
      expect(o.door, o.id).toBeDefined();
      const d = o.door!;
      const m = { x: (d.a.x + d.b.x) / 2, z: (d.a.z + d.b.z) / 2 };
      // a door is axis-aligned; its outward side (away from the object's centre) is open floor
      // past the wall (at most an outer wall's thickness, plus a little)
      const c = centre(o.poly);
      const horizontal = Math.abs(d.a.z - d.b.z) < 1;
      const dir = horizontal ? { x: 0, z: Math.sign(m.z - c.z) } : { x: Math.sign(m.x - c.x), z: 0 };
      const probe = { x: m.x + dir.x * 400, z: m.z + dir.z * 400 };
      expect(open(probe), `${o.id} opens onto the corridor or lobby`).toBe(true);
    }
  });

  it('lifts: the lobby lift and the lowest of the bank have cars, doors and wall openings', () => {
    const a = liftOf(FLOOR, LOBBY_LIFT)!;
    expect(a.id).toBe('core-lift-a');
    expect(FLOOR.core.filter((o) => o.kind === 'lift')[0]!.id).toBe(LOBBY_LIFT);
    // the context shell's lobby lift: car against the lift's north wall at image px x 682
    const zN = Z(2163);
    expect(a.door.a.z).toBeCloseTo(zN, 6);
    expect(a.door.b.z).toBeCloseTo(zN, 6);
    expect(Math.abs(a.door.b.x - a.door.a.x)).toBeCloseTo(LIFT_DOOR_W, 6);
    const ab = bbox(a.car);
    expect(ab.x1 - ab.x0).toBeCloseTo(LIFT_CAR.w, 6);
    expect(ab.z1 - ab.z0).toBeCloseTo(LIFT_CAR.d, 6);
    expect((ab.x0 + ab.x1) / 2).toBeCloseTo(X(682), 6);
    const b = liftOf(FLOOR, 'core-lift-b')!;
    const bb = bbox(b.car);
    expect(bb.x1 - bb.x0).toBeCloseTo(LIFT_CAR.d, 6);
    expect((bb.z0 + bb.z1) / 2).toBeCloseTo(Z(1541), 6);
    expect(liftOf(FLOOR, 'nope')).toBeNull();
    // both are rooms, the same polygon as the car
    for (const l of [a, b]) expect(FLOOR.rooms.find((r) => r.id === l.id)!.poly).toEqual(l.car);
    // their doors are gaps in a wall
    for (const l of [a, b]) {
      const m = { x: (l.door.a.x + l.door.b.x) / 2, z: (l.door.a.z + l.door.b.z) / 2 };
      const hole = FLOOR.openings.some((o) => {
        const w = FLOOR.walls.find((x) => x.id === o.wallId)!;
        const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
        const p = { x: w.a.x + ((w.b.x - w.a.x) * o.offset) / len, z: w.a.z + ((w.b.z - w.a.z) * o.offset) / len };
        return o.kind === 'door' && Math.hypot(p.x - m.x, p.z - m.z) < 1 && Math.abs(o.width - LIFT_DOOR_W) < 1;
      });
      expect(hole, l.id).toBe(true);
    }
  });

  it('the lobby point is in the lift lobby; outside the main door is in the corridor, 600 past the wall', () => {
    const lobby = FLOOR.rooms.find((r) => r.id === 'core-lobby')!;
    const corridor = FLOOR.rooms.find((r) => r.id === 'core-corridor')!;
    expect(pointInPolygon(lobbyPoint(FLOOR), lobby.poly)).toBe(true);
    const m = mainDoorOutside(FLOOR);
    // as the context shell had it: (-EXT_WALL - 600, the main door's centre)
    expect(m.x).toBeCloseTo(-830, 6);
    expect(m.z).toBeCloseTo(3840, 6);
    expect(pointInPolygon(m, corridor.poly)).toBe(true);
    for (const f of FLOOR.flats) expect(pointInPolygon(mainDoorOutside(FLOOR, f.id), corridor.poly), f.id).toBe(true);
  });

  it('every room and the core lie inside the building outline', () => {
    const ol = flatOutline(FLOOR);
    for (const r of FLOOR.rooms) expect(pointInPolygon(centre(r.poly), ol), r.id).toBe(true);
    for (const o of FLOOR.core) expect(pointInPolygon(centre(o.poly), ol), o.id).toBe(true);
  });

  it('has no wall through a shared room', () => {
    // a wall's centre line may not cross the interior of the corridor, lobby, stairs or lift cars
    for (const r of FLOOR.rooms.filter((x) => x.flat === null)) {
      const b = bbox(r.poly);
      for (const w of FLOOR.walls) {
        const n = 9;
        for (let i = 1; i < n; i++) {
          const p = { x: w.a.x + ((w.b.x - w.a.x) * i) / n, z: w.a.z + ((w.b.z - w.a.z) * i) / n };
          const inside = p.x > b.x0 + 1 && p.x < b.x1 - 1 && p.z > b.z0 + 1 && p.z < b.z1 - 1 && pointInPolygon(p, r.poly);
          // the inset test: a point well inside, not on an edge
          const deep = [
            { x: p.x + 60, z: p.z }, { x: p.x - 60, z: p.z }, { x: p.x, z: p.z + 60 }, { x: p.x, z: p.z - 60 },
          ].every((q) => pointInPolygon(q, r.poly));
          if (inside && deep) throw new Error(`${w.id} runs through ${r.id}`);
        }
      }
    }
  });

  it('flatOutline(FLOOR) and buildFitWorld(FLOOR) each take < 50 ms (median of 3)', () => {
    expect(medianMs(() => flatOutline(FLOOR))).toBeLessThan(50);
    expect(medianMs(() => buildFitWorld(FLOOR))).toBeLessThan(50);
  });
});

describe('neighbouring walls (Review Focus 3)', () => {
  const faces = wallFaces(FLOOR);
  const roomFlat = new Map(FLOOR.rooms.map((r) => [r.id, r.flat]));

  it('no wall face of one flat (or the core) looks into another flat’s room', () => {
    for (const f of faces) {
      if (f.room === null) continue;
      const flat = roomFlat.get(f.room);
      if (flat === null) continue; // a flat's corridor side looks into the corridor
      expect(ownerOfWall(f.wallId), f.id).toBe(flat);
    }
  });

  it('flats that abut (and flats beside the core) keep one face id per side: painting one face changes one face', () => {
    // which flats touch: outlines within 1 mm of each other
    const near = (a: Plan['flats'][number], b: Plan['flats'][number]) => {
      const p = bbox(a.poly);
      const q = bbox(b.poly);
      return p.x0 <= q.x1 + 1 && q.x0 <= p.x1 + 1 && p.z0 <= q.z1 + 1 && q.z0 <= p.z1 + 1;
    };
    const pairs: [string, string][] = [];
    for (const a of FLOOR.flats) for (const b of FLOOR.flats) if (a.id < b.id && near(a, b)) pairs.push([a.id, b.id]);
    // the core separates every pair on this floor: 7/8, 1/2, 2/3, 3/4, 5/6 and 6/7 are all apart
    expect(pairs).toEqual([]);
    const paint = (key: string) => faces.filter((f) => f.id === key).length;
    for (const f of faces) expect(paint(f.id)).toBe(1);
    // the owner's Bedroom-I top wall, flat 7's master bedroom bottom wall and the shaft face between them
    for (const key of ['top-bed1:L', 'top-bed1:R', 'f7-bot-master:L', 'f7-bot-master:R', 'core-face-3:L', 'core-face-3:R', 'f1-top-bed2:L', 'f2-bot-utility:R', 'core-w:L', 'core-w:R'])
      expect(paint(key), key).toBe(1);
  });
});
