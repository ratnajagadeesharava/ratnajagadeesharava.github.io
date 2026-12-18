import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { doorHinge, leafStop } from '../src/fit/fronts';
import { DOOR_H } from '../src/plan/constants';
import { convexOverlap } from '../src/fit/geometry';
import { FLOOR } from '../src/plan/floor';
import { createDoorState, nearestDoor, roomName } from '../src/play/doorState';
import { leafReach } from '../src/play/drive';
import { createFrontState } from '../src/play/frontState';
import type { Piece } from '../src/layout/types';

/** A viewer stand-in that counts outstanding holds (each release is idempotent). */
function viewerStub() {
  let n = 0;
  return {
    hold() {
      n++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        n--;
      };
    },
    holds: () => n,
  };
}

const box = (o: Partial<Piece> = {}): Piece => ({
  id: 'k', name: 'Box', shape: 'box', w: 600, d: 600, h: 800, color: '#888',
  x: 0, z: 0, rot: 0, elevation: 0, locked: false, ...o,
});

/** A box standing in the master bedroom door's swing (as in fronts.test.ts). */
function blocker(): Piece {
  const h = doorHinge(UNIT8, 'door-master')!;
  const k = 500 / Math.SQRT2;
  return box({ x: h.hinge.x + (h.closed.x + h.open.x) * k, z: h.hinge.z + (h.closed.z + h.open.z) * k });
}

const swingDoors = UNIT8.openings.filter((o) => o.swing).map((o) => o.id);

describe('door state', () => {
  it('toggle then tick past 400 ms reaches 90; toggling again closes', () => {
    const doors = createDoorState(UNIT8);
    expect(doors.angle('door-master')).toBe(0);
    expect(doors.toggle('door-master', [])).toEqual({ stoppedAt: null });
    expect(doors.target('door-master')).toBe(90);
    expect(doors.tick(200)).toBe(true);
    expect(doors.angle('door-master')).toBeCloseTo(45, 6);
    doors.tick(250);
    expect(doors.angle('door-master')).toBe(90);
    expect(doors.tick(16)).toBe(false);
    doors.toggle('door-master', []);
    expect(doors.target('door-master')).toBe(0);
    doors.tick(401);
    expect(doors.angle('door-master')).toBe(0);
  });

  it('a blocking box stops the leaf at leafStop', () => {
    const doors = createDoorState(UNIT8);
    const pieces = [blocker()];
    const stop = leafStop(UNIT8, 'door-master', pieces);
    expect(stop).toBeLessThan(90);
    const r = doors.toggle('door-master', pieces);
    expect(r.stoppedAt).toBe(stop);
    expect(r.blocker).toBe('k');
    doors.tick(1000);
    expect(doors.angle('door-master')).toBe(stop);
  });

  it('leaves() lists every leaf, fully open ones too (a 90° leaf is still a solid), up to the door height', () => {
    const doors = createDoorState(UNIT8);
    expect(doors.leaves(UNIT8)).toHaveLength(swingDoors.length);
    doors.toggle('door-master', []);
    doors.tick(100);
    // half open still blocks
    expect(doors.leaves(UNIT8)).toHaveLength(swingDoors.length);
    doors.tick(1000);
    expect(doors.angle('door-master')).toBe(90);
    const leaves = doors.leaves(UNIT8);
    // the open leaf is drawn where it stands, so it stays solid there (no driving through it)
    expect(leaves).toHaveLength(swingDoors.length);
    const h = doorHinge(UNIT8, 'door-master')!;
    const open = leaves.find((l) => l.polys[0]!.some((p) => Math.abs((p.x - h.hinge.x) * h.open.x + (p.z - h.hinge.z) * h.open.z) > h.width - 60))!;
    expect(open).toBeDefined();
    for (const l of leaves) {
      expect(l.kind).toBe('leaf');
      expect(l.lo).toBe(0);
      expect(l.hi).toBe(DOOR_H);
      expect(l.polys).toHaveLength(1);
    }
  });

  it('holds return to 0 after the animation', () => {
    const v = viewerStub();
    const doors = createDoorState(UNIT8, v);
    doors.toggle('door-master', []);
    doors.toggle('door-bed1', []);
    expect(v.holds()).toBe(1);
    doors.tick(200);
    expect(v.holds()).toBe(1);
    doors.tick(250);
    expect(v.holds()).toBe(0);
    // a door that cannot move at all takes no hold
    const stuck = box({ ...blocker(), w: 2000, d: 2000 });
    doors.toggle('door-master', []); // closes
    doors.tick(500);
    const r = doors.toggle('door-master', [stuck]);
    expect(r.stoppedAt).toBe(0);
    expect(v.holds()).toBe(0);
  });

  it('a closing (or opening) leaf stops at an extra blocker (the car) and never overlaps it', () => {
    const v = viewerStub();
    const doors = createDoorState(UNIT8, v);
    const h = doorHinge(UNIT8, 'door-master')!;
    // a 350 mm square in the middle of the swing, 45° between closed and open
    const dir = { x: (h.closed.x + h.open.x) / Math.SQRT2, z: (h.closed.z + h.open.z) / Math.SQRT2 };
    const c = { x: h.hinge.x + dir.x * h.width * 0.6, z: h.hinge.z + dir.z * h.width * 0.6 };
    const car = [
      { x: c.x - 175, z: c.z - 175 }, { x: c.x + 175, z: c.z - 175 }, { x: c.x + 175, z: c.z + 175 }, { x: c.x - 175, z: c.z + 175 },
    ];
    const clear = () => doors.leaves(UNIT8).every((l) => !l.polys.some((p) => convexOverlap(p, car)));
    // open it fully with nothing in the way, then the car drives into the swing
    doors.toggle('door-master', []);
    for (let i = 0; i < 40; i++) doors.tick(16);
    expect(doors.angle('door-master')).toBe(90);
    doors.setLimit((id, from, to) => leafReach(UNIT8, id, from, to, [car]));
    const stops: [string, number][] = [];
    const unsub = doors.onStop((id, a) => void stops.push([id, a]));
    doors.toggle('door-master', []); // close
    for (let i = 0; i < 60; i++) {
      doors.tick(100); // slow frames: up to 22.5° a frame must not jump over the car
      expect(clear()).toBe(true);
    }
    const stopped = doors.angle('door-master');
    expect(stopped).toBeGreaterThan(0);
    expect(stopped).toBeLessThan(90);
    // the stop is told once (main flashes it), with where the leaf stopped
    expect(stops).toEqual([['door-master', stopped]]);
    unsub();
    expect(v.holds()).toBe(0);
    // a leaf the car stopped while closing opens on the next toggle (no dead end)
    expect(doors.open('door-master')).toBe(false);
    doors.setLimit(null);
    doors.toggle('door-master', []);
    expect(doors.open('door-master')).toBe(true);
    expect(doors.target('door-master')).toBe(90);
    // settle() (view switch) respects the limit too
    doors.settle();
    expect(doors.angle('door-master')).toBe(90);
    doors.setLimit((id, from, to) => leafReach(UNIT8, id, from, to, [car]));
    doors.toggle('door-master', []);
    doors.settle();
    expect(clear()).toBe(true);
    expect(doors.angle('door-master')).toBeGreaterThan(0);
    // opening from closed is stopped by the car as well
    doors.setLimit(null);
    doors.reset();
    doors.setLimit((id, from, to) => leafReach(UNIT8, id, from, to, [car]));
    doors.toggle('door-master', []);
    for (let i = 0; i < 60; i++) {
      doors.tick(100);
      expect(clear()).toBe(true);
    }
    expect(doors.angle('door-master')).toBeLessThan(90);
  });

  it('holds return to 0 after reset() mid-animation, and settle() finishes at once', () => {
    const v = viewerStub();
    const doors = createDoorState(UNIT8, v);
    doors.toggle('door-master', []);
    doors.tick(100);
    expect(v.holds()).toBe(1);
    doors.reset();
    expect(v.holds()).toBe(0);
    expect(doors.angle('door-master')).toBe(0);
    expect(doors.tick(16)).toBe(false);

    doors.toggle('door-master', []);
    doors.tick(100);
    doors.settle();
    expect(v.holds()).toBe(0);
    expect(doors.angle('door-master')).toBe(90);
  });

  it('onChange fires on toggle, completion and reset', () => {
    const doors = createDoorState(UNIT8);
    let n = 0;
    const off = doors.onChange(() => n++);
    doors.toggle('door-master', []);
    expect(n).toBe(1);
    doors.tick(500);
    expect(n).toBe(2);
    doors.reset();
    expect(n).toBe(3);
    off();
    doors.toggle('door-master', []);
    expect(n).toBe(3);
  });

  it('nearestDoor finds a door within 1200 mm in front of the eye, and none behind', () => {
    const h = doorHinge(UNIT8, 'door-master')!;
    const mid = { x: h.hinge.x + h.closed.x * (h.width / 2), z: h.hinge.z + h.closed.z * (h.width / 2) };
    // stand 800 mm out on the open side, looking at the door
    const eye = { x: mid.x + h.open.x * 800, z: mid.z + h.open.z * 800 };
    expect(nearestDoor(UNIT8, eye, { x: -h.open.x, z: -h.open.z })).toBe('door-master');
    expect(nearestDoor(UNIT8, eye, { x: h.open.x, z: h.open.z })).not.toBe('door-master');
    const far = { x: mid.x + h.open.x * 1500, z: mid.z + h.open.z * 1500 };
    expect(nearestDoor(UNIT8, far, { x: -h.open.x, z: -h.open.z })).not.toBe('door-master');
  });
});

describe('front state', () => {
  it('opens and closes over DOOR_ANIM_MS with a hold that is always released', () => {
    const v = viewerStub();
    const fronts = createFrontState(v);
    expect(fronts.isOpen('a')).toBe(false);
    fronts.toggle('a');
    expect(fronts.isOpen('a')).toBe(true);
    expect([...fronts.openIds()]).toEqual(['a']);
    expect(v.holds()).toBe(1);
    fronts.tick(200);
    expect(fronts.progress('a')).toBeCloseTo(0.5, 6);
    fronts.tick(300);
    expect(fronts.progress('a')).toBe(1);
    expect(v.holds()).toBe(0);
    fronts.toggle('a');
    expect(fronts.isOpen('a')).toBe(false);
    fronts.tick(100);
    fronts.reset();
    expect(v.holds()).toBe(0);
    expect(fronts.progress('a')).toBe(0);
    expect(fronts.openIds().size).toBe(0);
  });
});

describe('door names', () => {
  it('name the room the door opens into the way where-am-I does, with its flat', () => {
    const o = FLOOR.openings.find((x) => x.swing?.into === 'f5-living')!;
    expect(roomName(FLOOR, o.id)).toBe('Flat 5 · Living / Dining');
    expect(roomName(FLOOR, 'no-such-door')).toBe('This');
  });
});
