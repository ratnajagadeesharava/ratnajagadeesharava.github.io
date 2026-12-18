import { describe, expect, it } from 'vitest';
import { buildFitWorld, checkPiece } from '../src/fit/fit';
import { doorHinge } from '../src/fit/fronts';
import type { Piece } from '../src/layout/types';
import { FLOOR } from '../src/plan/floor';
import { mainDoorOutside } from '../src/plan/floor/core';
import { flatOutline, pointInPolygon } from '../src/plan/derive';
import type { Vec2 } from '../src/plan/types';
import { BODY_PRESETS } from '../src/play/constants';
import { leafSolid } from '../src/play/doorState';
import { collides, driveWorld, type Body } from '../src/play/sweep';
import { stairFlights } from '../src/render/core';
import { blocked, doorWalkedInto, resolveMove, walkBase, walkStart, WALK_RADIUS, withSolids, type WalkWorld } from '../src/views/walkCollision';

const base = walkBase(FLOOR);
const outline = flatOutline(FLOOR);
const swing = FLOOR.openings.filter((o) => o.swing && doorHinge(FLOOR, o.id)).map((o) => o.id);
const doorMid = (id: string): Vec2 => {
  const h = doorHinge(FLOOR, id)!;
  return { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
};
/** 700 mm inside a flat's main door (straight through from the point outside it). */
const inside = (flatId: string): Vec2 => {
  const f = FLOOR.flats.find((x) => x.id === flatId)!;
  const m = doorMid(f.entry);
  const o = mainDoorOutside(FLOOR, flatId);
  const l = Math.hypot(m.x - o.x, m.z - o.z);
  return { x: m.x + ((m.x - o.x) / l) * 700, z: m.z + ((m.z - o.z) / l) * 700 };
};
const centre = (poly: Vec2[]): Vec2 => ({
  x: (Math.min(...poly.map((p) => p.x)) + Math.max(...poly.map((p) => p.x))) / 2,
  z: (Math.min(...poly.map((p) => p.z)) + Math.max(...poly.map((p) => p.z))) / 2,
});
/** The corridor's middle line, between the flats on its two sides. */
const CORRIDOR_X = -1230;

/**
 * Every door starts closed. Walks towards each waypoint in turn, in small moves as held keys
 * would (Walk's rule, doorWalkedInto); a move that a closed leaf stops or deflects calls onDoor with that leaf's id, which opens it (90°).
 */
function walkTrip(points: Vec2[]): { at: Vec2; opened: string[]; left: boolean } {
  const angles = new Map(swing.map((id) => [id, 0]));
  const leaves = () => swing.map((id) => ({ id, poly: leafSolid(FLOOR, id, angles.get(id)!)!.polys[0]! }));
  let all = leaves();
  let world: WalkWorld = withSolids(base, all.map((l) => l.poly));
  const opened: string[] = [];
  const onDoor = (id: string) => {
    opened.push(id);
    angles.set(id, 90);
    all = leaves();
    world = withSolids(base, all.map((l) => l.poly));
  };
  let p = points[0]!;
  let left = false;
  for (const t of points.slice(1)) {
    for (let i = 0; i < 3000; i++) {
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < 5) break;
      const s = Math.min(40, d);
      const delta = { x: ((t.x - p.x) / d) * s, z: ((t.z - p.z) / d) * s };
      const next = resolveMove(p, delta, world);
      const id = doorWalkedInto(p, delta, next, all.filter((l) => angles.get(l.id) === 0));
      if (id) onDoor(id);
      p = next;
      if (!pointInPolygon(p, outline)) left = true;
    }
  }
  return { at: p, opened, left };
}

describe('Walk on the whole floor, every door closed', () => {
  const start = walkStart(FLOOR).pos;
  const own = FLOOR.rooms.find((r) => r.id === 'living')!;
  const ownOut = mainDoorOutside(FLOOR, 'own');

  it("starts in the owner's living room, clear of everything", () => {
    expect(pointInPolygon(start, own.poly)).toBe(true);
    expect(blocked(start, base)).toBe(false);
  });

  for (const n of [1, 2, 3, 4, 5, 6, 7]) {
    it(`opens the doors it walks into and reaches flat ${n}'s living room, never leaving the building`, () => {
      const f = FLOOR.flats.find((x) => x.number === n)!;
      const living = FLOOR.rooms.find((r) => r.flat === f.id && r.id === `${f.id}-living`)!;
      const out = mainDoorOutside(FLOOR, f.id);
      const target = centre(living.poly);
      const trip = walkTrip([
        start,
        inside('own'),
        ownOut,
        { x: CORRIDOR_X, z: ownOut.z },
        { x: CORRIDOR_X, z: out.z },
        out,
        inside(f.id),
        target,
      ]);
      expect(trip.opened).toContain('door-main');
      expect(trip.opened).toContain(f.entry);
      expect(pointInPolygon(trip.at, living.poly)).toBe(true);
      expect(Math.hypot(trip.at.x - target.x, trip.at.z - target.z)).toBeLessThan(5);
      expect(trip.left).toBe(false);
    });
  }

  it('walking along a wall past a closed door (hugging it, not into it) does not open it', () => {
    const leaves = swing.map((id) => ({ id, poly: leafSolid(FLOOR, id, 0)!.polys[0]! }));
    const w = withSolids(base, leaves.map((l) => l.poly));
    // doors with a clear run of wall on their swing side, past both ends of the leaf
    for (const id of ['f2-door-utility', 'f6-door-utility']) {
      const h = doorHinge(FLOOR, id)!;
      const m = doorMid(id);
      const wall = FLOOR.walls.find((x) => x.id === FLOOR.openings.find((o) => o.id === id)!.wallId)!;
      // just clear of the wall's face
      const off = wall.thickness / 2 + WALK_RADIUS + 5;
      const run = h.width / 2 + 300;
      for (const side of [1, -1]) {
        for (const into of [0, 5]) {
          const a = (into * Math.PI) / 180;
          const t = { x: side * h.closed.x, z: side * h.closed.z };
          const dir = { x: t.x * Math.cos(a) - h.open.x * Math.sin(a), z: t.z * Math.cos(a) - h.open.z * Math.sin(a) };
          let p = { x: m.x + h.open.x * off - t.x * run, z: m.z + h.open.z * off - t.z * run };
          const why = `${id}, side ${side}, ${into}° into the wall`;
          expect(blocked(p, w), why).toBe(false);
          let opened: string | null = null;
          for (let i = 0; i < Math.ceil((2 * run) / 23) && !opened; i++) {
            const delta = { x: dir.x * 23, z: dir.z * 23 };
            const next = resolveMove(p, delta, w);
            opened = doorWalkedInto(p, delta, next, leaves);
            p = next;
          }
          expect(opened, why).toBeNull();
          // and it did get past the leaf
          expect((p.x - m.x) * t.x + (p.z - m.z) * t.z, why).toBeGreaterThan(h.width / 2 + WALK_RADIUS);
        }
      }
    }
  });

  it('the closed main door stops the walker until it is opened', () => {
    const angles0 = swing.map((id) => leafSolid(FLOOR, id, 0)!.polys[0]!);
    const w = withSolids(base, angles0);
    let p = inside('own');
    for (let i = 0; i < 200; i++) p = resolveMove(p, { x: (ownOut.x - p.x) / 20, z: (ownOut.z - p.z) / 20 }, w);
    expect(FLOOR.rooms.some((r) => r.flat === 'own' && pointInPolygon(p, r.poly))).toBe(true);
  });
});

describe('closed core spaces (voids, shafts, lifts without a car) are solid', () => {
  const closed = FLOOR.core.filter((c) => c.kind !== 'stair' && !(c.kind === 'lift' && FLOOR.rooms.some((r) => r.id === c.id)));
  const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
  const box = (at: Vec2): Piece => ({ id: 'b', name: 'Box', shape: 'box', w: 300, d: 300, h: 800, color: '#888', x: at.x, z: at.z, rot: 0, elevation: 0, locked: false });
  const fit = buildFitWorld(FLOOR);
  const dw = driveWorld(fit, [], []);

  it('every one of them lies inside the floor outline (so the outline alone would let you in)', () => {
    expect(closed.map((c) => c.id).sort()).toEqual(
      ['core-com1', 'core-com2', 'core-eb1', 'core-eb2', 'core-ele1', 'core-ele2', 'core-fire1', 'core-fire2', 'core-lift-c', 'core-lift-d', 'core-void1', 'core-void2'].sort(),
    );
    for (const c of closed) expect(pointInPolygon(centre(c.poly), outline), c.id).toBe(true);
  });

  it('Walk cannot stand in one; Drive collides with it', () => {
    for (const c of closed) {
      const m = centre(c.poly);
      expect(blocked(m, base), c.id).toBe(true);
      expect(collides(person, { x: m.x, z: m.z, yaw: 0 }, dw), c.id).not.toBeNull();
    }
    const v = centre(FLOOR.core.find((c) => c.id === 'core-void2')!.poly);
    expect(collides(person, { ...v, yaw: 0 }, dw)?.name).toBe('open-to-sky void');
  });

  it('the fit check flags a piece placed in one, saying where', () => {
    for (const c of closed) {
      const r = checkPiece(box(centre(c.poly)), [], fit);
      expect(r.state, c.id).toBe('hit');
      expect(r.reason, c.id).toBe(c.kind === 'void' ? 'over the open-to-sky void' : 'inside a shaft');
    }
    // the lift cars stay open
    for (const id of ['core-lift-a', 'core-lift-b']) {
      const r = checkPiece(box(centre(FLOOR.core.find((c) => c.id === id)!.poly)), [], fit);
      expect(r.reason ?? '', id).not.toMatch(/shaft|void/);
    }
  });
});

describe('the staircases: the flights are solid, the floor at the door is not', () => {
  const stairs = FLOOR.core.filter((c) => c.kind === 'stair');
  const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
  const box = (at: Vec2): Piece => ({ id: 'b', name: 'Box', shape: 'box', w: 300, d: 300, h: 800, color: '#888', x: at.x, z: at.z, rot: 0, elevation: 0, locked: false });
  const fit = buildFitWorld(FLOOR);
  const dw = driveWorld(fit, [], []);
  /** 400 mm inside the staircase's doorway. */
  const atDoor = (o: (typeof stairs)[number]): Vec2 => {
    const m = { x: (o.door!.a.x + o.door!.b.x) / 2, z: (o.door!.a.z + o.door!.b.z) / 2 };
    const c = centre(o.poly);
    const vertical = Math.abs(o.door!.a.x - o.door!.b.x) < Math.abs(o.door!.a.z - o.door!.b.z);
    const n = vertical ? { x: Math.sign(c.x - m.x), z: 0 } : { x: 0, z: Math.sign(c.z - m.z) };
    return { x: m.x + n.x * 400, z: m.z + n.z * 400 };
  };
  /** The middle of every tread of both flights, as drawn. */
  const treadMids = (o: (typeof stairs)[number]) =>
    stairFlights(o.poly, FLOOR.ceiling, o.door).flights.flatMap((f) => f.treads.map((tr) => ({ x: (tr.x0 + tr.x1) / 2, z: (tr.z0 + tr.z1) / 2 })));

  it('there are two staircases, each with a doorway', () => {
    expect(stairs.map((s) => s.id).sort()).toEqual(['core-stair1', 'core-stair2']);
    for (const s of stairs) expect(s.door, s.id).toBeDefined();
  });

  it('standing at the stair door is fine (Walk, Drive and a piece)', () => {
    for (const s of stairs) {
      const p = atDoor(s);
      expect(pointInPolygon(p, s.poly), s.id).toBe(true);
      expect(blocked(p, base), s.id).toBe(false);
      expect(collides(person, { ...p, yaw: 0 }, dw), s.id).toBeNull();
      expect(checkPiece(box(p), [], fit).state, s.id).not.toBe('hit');
    }
  });

  it('the walker cannot walk up into the flights', () => {
    for (const s of stairs) {
      // towards a tread of the first flight, then towards the middle of the well
      for (const target of [treadMids(s)[3]!, centre(s.poly)]) {
        let q = atDoor(s);
        for (let i = 0; i < 400; i++) {
          const d = Math.hypot(target.x - q.x, target.z - q.z);
          if (d < 5) break;
          const st = Math.min(40, d);
          q = resolveMove(q, { x: ((target.x - q.x) / d) * st, z: ((target.z - q.z) / d) * st }, base);
        }
        for (const m of treadMids(s)) expect(Math.hypot(q.x - m.x, q.z - m.z), s.id).toBeGreaterThan(300);
      }
    }
  });

  it('a piece on the flights is hit, on the stairs; Walk and Drive cannot stand there', () => {
    for (const s of stairs) {
      for (const m of treadMids(s)) {
        const r = checkPiece(box(m), [], fit);
        expect(r.state, s.id).toBe('hit');
        expect(r.reason, s.id).toBe('on the stairs');
        expect(blocked(m, base), s.id).toBe(true);
        expect(collides(person, { ...m, yaw: 0 }, dw), s.id).not.toBeNull();
      }
    }
  });
});
