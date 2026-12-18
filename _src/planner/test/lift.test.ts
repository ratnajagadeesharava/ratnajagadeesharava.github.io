import { describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { LOBBY_LIFT, liftOf } from '../src/plan/floor/core';
import { fitsLiftCar, liftFlags, liftPose, CAR_FLAG, DIAGONAL_FLAG, HEIGHT_FLAG, WIDE_FLAG } from '../src/plan/floor/lift';
import { BODY_PRESETS } from '../src/play/constants';
import type { Body } from '../src/play/sweep';

const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
const lift = liftOf(FLOOR, LOBBY_LIFT)!;
const carCentre = {
  x: lift.car.reduce((a, p) => a + p.x, 0) / lift.car.length,
  z: lift.car.reduce((a, p) => a + p.z, 0) / lift.car.length,
};
/** Forward is local +z = (-sin yaw, cos yaw). */
const forward = (yaw: number) => ({ x: -Math.sin((yaw * Math.PI) / 180), z: Math.cos((yaw * Math.PI) / 180) });

describe('the lift checks (Moving day)', () => {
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

  it("liftPose puts the car at the lobby lift's car centre, facing its door", () => {
    const p = liftPose(lift, person)!;
    expect(p.x).toBeCloseTo(carCentre.x);
    expect(p.z).toBeCloseTo(carCentre.z);
    const mid = { x: (lift.door.a.x + lift.door.b.x) / 2, z: (lift.door.a.z + lift.door.b.z) / 2 };
    const d = Math.hypot(mid.x - p.x, mid.z - p.z);
    const f = forward(p.yaw);
    expect((f.x * (mid.x - p.x) + f.z * (mid.z - p.z)) / d).toBeCloseTo(1);
    // a piece wider than the car but short enough goes in turned a quarter
    const q = liftPose(lift, { ...person, w: 1800, d: 1000 })!;
    const g = forward(q.yaw);
    expect(g.x * f.x + g.z * f.z).toBeCloseTo(0);
    expect(liftPose(lift, { ...person, w: 2100, d: 1400 })).toBeNull();
  });
});
