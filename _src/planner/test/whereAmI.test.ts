import { describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { UNIT8 } from '../src/plan/unit8';
import { F006 } from '../src/plan/f006';
import { whereAt } from '../src/ui/whereAmI';
import type { Vec2 } from '../src/plan/types';

const centre = (poly: Vec2[]): Vec2 => ({
  x: (Math.min(...poly.map((p) => p.x)) + Math.max(...poly.map((p) => p.x))) / 2,
  z: (Math.min(...poly.map((p) => p.z)) + Math.max(...poly.map((p) => p.z))) / 2,
});
const roomAt = (id: string) => centre(FLOOR.rooms.find((r) => r.id === id)!.poly);
const coreAt = (id: string) => centre(FLOOR.core.find((c) => c.id === id)!.poly);

describe('where am I (the whole floor)', () => {
  it("names a flat's room with the flat's number", () => {
    expect(whereAt(FLOOR, roomAt('kitchen'))).toBe('Flat 8 · Kitchen');
    // the room's name as the flat's drawing prints it
    const bed1 = FLOOR.rooms.find((r) => r.id === 'f3-bed1')!.name;
    expect(whereAt(FLOOR, roomAt('f3-bed1'))).toBe(`Flat 3 · ${bed1}`);
    expect(whereAt(FLOOR, roomAt('f5-living'))).toBe('Flat 5 · Living / Dining');
  });

  it('names the shared parts by their core names', () => {
    // a point in the corridor outside the owner's main door
    expect(whereAt(FLOOR, { x: -1230, z: 3840 })).toBe('Corridor');
    expect(whereAt(FLOOR, roomAt('core-lobby'))).toBe('Lift lobby');
    expect(whereAt(FLOOR, roomAt('core-stair1'))).toBe('Staircase');
    expect(whereAt(FLOOR, roomAt('core-lift-a'))).toBe('Lift');
    // closed core spaces are named too
    expect(whereAt(FLOOR, coreAt('core-void2'))).toBe('Open to sky');
  });

  it('the owner\'s flat alone is still "Flat 8 · <room>"', () => {
    expect(whereAt(UNIT8, centre(UNIT8.rooms.find((r) => r.id === 'master')!.poly))).toBe('Flat 8 · Master bedroom');
  });

  it('a flat with a display label goes by it: "F006 · <room>"', () => {
    expect(whereAt(F006, centre(F006.rooms.find((r) => r.id === 'kitchen')!.poly))).toBe('F006 · Kitchen');
  });

  it('is null in between (a doorway, inside a wall), so the label keeps its last text', () => {
    expect(whereAt(FLOOR, { x: -100000, z: -100000 })).toBeNull();
  });
});
