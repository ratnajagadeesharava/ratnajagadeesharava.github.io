import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld } from '../src/fit/fit';
import { wallFootprints } from '../src/plan/derive';
import { contextWorld, fitsLiftCar, liftFlags, liftPose, CAR_FLAG, DIAGONAL_FLAG, HEIGHT_FLAG, WIDE_FLAG } from '../src/context/world';
import { loadContext, loadFlatLabels } from '../src/context/load';
import { buildContextShell, CONTEXT_CAP, CONTEXT_FLOOR, CONTEXT_WALL } from '../src/context/shell';
import { Color } from 'three/webgpu';
import { driveWorld, collides, type Body } from '../src/play/sweep';
import { solveRoute } from '../src/play/route';
import { BODY_PRESETS } from '../src/play/constants';
import { CONTEXT_FIXTURE, LIFT_CENTRE } from './fixtures/context-fixture';

const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
const living = (() => {
  const poly = UNIT8.rooms.find((r) => r.id === 'living')!.poly;
  return { x: 2000, z: (Math.min(...poly.map((p) => p.z)) + Math.max(...poly.map((p) => p.z))) / 2 };
})();

describe('complete floor (fixture)', () => {
  it('contextWorld makes every shell wall a full-height solid and sets the outline to null', () => {
    const cw = contextWorld(CONTEXT_FIXTURE, UNIT8);
    const feet = wallFootprints({ ...UNIT8, walls: CONTEXT_FIXTURE.walls, openings: CONTEXT_FIXTURE.openings });
    const walls = cw.solids.filter((s) => s.name === 'wall');
    expect(walls).toHaveLength(feet.length);
    // the balcony's open sides get an edge (no outline any more), nothing else does
    const edges = cw.solids.filter((s) => s.name === 'balcony edge');
    expect(edges).toHaveLength(3);
    for (const e of edges) expect(e.polys[0]!.every((p) => p.x >= 10886 - 1e-6 && p.z > 3200 && p.z < 6530)).toBe(true);
    // the lift door is a gap: c-west is split in two
    expect(feet.length).toBe(CONTEXT_FIXTURE.walls.length + 1);
    for (const s of cw.solids) {
      expect(s.kind).toBe('wall');
      expect(s.lo).toBeLessThan(0);
      expect(s.hi).toBeGreaterThan(1e6);
    }
    expect(cw.outline).toBeNull();
    expect(cw.shell).toBe(CONTEXT_FIXTURE);
    // the bounds cover the flat and the shell
    expect(cw.bounds.minX).toBeLessThanOrEqual(-4460);
    expect(cw.bounds.maxX).toBeGreaterThanOrEqual(11634);
    // a car in the corridor is clear (no outline); one in a corridor wall is not
    const w = driveWorld(buildFitWorld(UNIT8), [], cw.solids, { outline: cw.outline });
    expect(w.outline).toBeNull();
    expect(collides(person, { x: -1230, z: 3840, yaw: 0 }, w)).toBeNull();
    expect(collides(person, { x: -1230, z: 1942, yaw: 0 }, w)?.kind).toBe('wall');
    expect(collides(person, { x: 11634 - 200, z: 4865, yaw: 0 }, w)?.name).toBe('balcony edge');
    expect(collides(person, { x: 11634 - 350, z: 4865, yaw: 0 }, w)).toBeNull();
  });

  it('a route from the lift car to the living room is ok for a person', () => {
    const cw = contextWorld(CONTEXT_FIXTURE, UNIT8);
    const w = driveWorld(buildFitWorld(UNIT8), [], cw.solids, { outline: cw.outline });
    const r = solveRoute({ rev: 1, world: w, band: [0, person.h], bounds: cw.bounds, from: LIFT_CENTRE, to: living, body: person }).result;
    expect(r.ok).toBe(true);
    // through the lift door and the main door (both in line with the car): close to the straight distance
    if (r.ok) expect(r.lengthMm).toBeLessThan(Math.hypot(living.x - LIFT_CENTRE.x, living.z - LIFT_CENTRE.z) + 200);
    // the corridor is closed: from the lobby corner a person cannot get out of the fixture
    const out = solveRoute({ rev: 1, world: w, band: [0, person.h], bounds: cw.bounds, from: LIFT_CENTRE, to: { x: -1230, z: 7000 }, body: person }).result;
    expect(out.ok).toBe(false);
  });

  it('a 2200-high piece is flagged as taller than the lift door / main door', () => {
    expect(liftFlags({ w: 800, d: 600, h: 2200 })).toContain(HEIGHT_FLAG);
    expect(HEIGHT_FLAG).toBe('Taller than the lift door / main door — must be tilted (not modelled)');
    expect(liftFlags({ w: 800, d: 600, h: 2100 })).toEqual([]);
  });

  it('a piece whose short side is wider than the lift door is flagged as needing a tilt', () => {
    expect(WIDE_FLAG).toBe('Wider than the lift door — must be tilted (not modelled)');
    // fits the car straight, but 1000 across will not pass a 900 door upright
    expect(liftFlags({ w: 1200, d: 1000, h: 800 })).toEqual([WIDE_FLAG]);
    expect(liftFlags({ w: 1000, d: 1200, h: 800 })).toEqual([WIDE_FLAG]);
    // exactly the door's width passes
    expect(liftFlags({ w: 1200, d: 900, h: 800 })).toEqual([]);
    // with the height flag too
    expect(liftFlags({ w: 1200, d: 1000, h: 2200 })).toEqual([HEIGHT_FLAG, WIDE_FLAG]);
  });

  it('a 2100 x 1400 piece fits the lift car rotated; 2200 x 1400 does not', () => {
    // 2100 long and 1400 high, 300 deep: only turned across the car's diagonal
    expect(fitsLiftCar(2100, 300)).toBe('rotated');
    // the car is placed square only, so a diagonal-only fit is flagged (and not driven)
    expect(liftFlags({ w: 2100, d: 300, h: 1400 })).toEqual([DIAGONAL_FLAG]);
    expect(DIAGONAL_FLAG).toBe('Fits the lift car only on the diagonal — not modelled');
    expect(liftFlags({ w: 2000, d: 300, h: 1400 })).toEqual([]);
    expect(fitsLiftCar(2200, 300)).toBe(false);
    expect(liftFlags({ w: 2200, d: 300, h: 1400 })).toEqual([CAR_FLAG]);
    expect(CAR_FLAG).toBe("Doesn't fit inside the lift car");
    // straight in, either way round
    expect(fitsLiftCar(1300, 2000)).toBe('straight');
    expect(fitsLiftCar(2000, 1300)).toBe('straight');
    expect(fitsLiftCar(1301, 2001)).toBe(false);
  });

  it('liftPose puts the car at the lift car centre, facing its door', () => {
    const p = liftPose(CONTEXT_FIXTURE.lifts[0]!, person)!;
    expect(p.x).toBeCloseTo(LIFT_CENTRE.x);
    expect(p.z).toBeCloseTo(LIFT_CENTRE.z);
    // forward is local +z = (-sin yaw, cos yaw): towards +x (the door)
    const r = (p.yaw * Math.PI) / 180;
    expect(-Math.sin(r)).toBeCloseTo(1);
    // a piece wider than the car but short enough goes in turned
    const q = liftPose(CONTEXT_FIXTURE.lifts[0]!, { ...person, w: 1800, d: 1000 })!;
    expect(Math.abs(Math.cos((q.yaw * Math.PI) / 180))).toBeCloseTo(1);
    expect(liftPose(CONTEXT_FIXTURE.lifts[0]!, { ...person, w: 2100, d: 1400 })).toBeNull();
  });

  it('the shell is one mesh in one material: grey walls, dark wall-top caps, plain floors, a head over the lift door', () => {
    const sh = buildContextShell(CONTEXT_FIXTURE);
    expect(sh.root.children).toEqual([sh.mesh]);
    const pos = sh.mesh.geometry.getAttribute('position');
    const col = sh.mesh.geometry.getAttribute('color');
    const seen = new Set<string>();
    let head = false;
    for (let i = 0; i < col.count; i++) {
      seen.add(new Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString());
      // a block above the lift door, below the wall top
      const y = pos.getY(i) * 1000;
      const z = pos.getZ(i) * 1000;
      if (Math.abs(y - 2100) < 1e-3 && z > 3380 && z < 4300) head = true;
    }
    expect([...seen].sort()).toEqual([CONTEXT_CAP, CONTEXT_FLOOR, CONTEXT_WALL].map((h) => h.slice(1)).sort());
    expect(head).toBe(true);
    sh.dispose();
  });

  it('loadContext() gives the complete floor in every build, with the other flats named by key', async () => {
    const s = await loadContext();
    const flats = s.areas.filter((a) => a.kind === 'flat');
    expect(flats).toHaveLength(7);
    expect(new Set(flats.map((a) => a.key)).size).toBe(7);
    expect(s.areas.some((a) => a.kind === 'corridor')).toBe(true);
  });

  it('loadFlatLabels() is empty outside mode "full": no flat numbers in other builds', async () => {
    expect(import.meta.env.MODE).not.toBe('full');
    expect(await loadFlatLabels()).toEqual({});
  });
});
