import { describe, expect, it } from 'vitest';
import { UNIT8 } from '../src/plan/unit8';
import { whereAt } from '../src/ui/whereAmI';
import { CONTEXT_FIXTURE } from './fixtures/context-fixture';
import type { Vec2 } from '../src/plan/types';

const centre = (poly: Vec2[]): Vec2 => ({
  x: (Math.min(...poly.map((p) => p.x)) + Math.max(...poly.map((p) => p.x))) / 2,
  z: (Math.min(...poly.map((p) => p.z)) + Math.max(...poly.map((p) => p.z))) / 2,
});
const roomAt = (id: string) => centre(UNIT8.rooms.find((r) => r.id === id)!.poly);
const areas = CONTEXT_FIXTURE.areas;

describe('where am I', () => {
  it('names the room of the flat (no number without the local labels)', () => {
    expect(whereAt(UNIT8, areas, {}, roomAt('kitchen'))).toBe('Kitchen');
    expect(whereAt(UNIT8, [], {}, roomAt('master'))).toBe('Master bedroom');
  });

  it('adds the flat number when the local labels have one', () => {
    expect(whereAt(UNIT8, areas, { own: '42' }, roomAt('kitchen'))).toBe('Flat 42 · Kitchen');
  });

  it('names the shared parts and the other flats', () => {
    expect(whereAt(UNIT8, areas, {}, { x: -1230, z: 2500 })).toBe('Corridor');
    expect(whereAt(UNIT8, areas, {}, { x: -3345, z: 3800 })).toBe('Another flat');
    expect(whereAt(UNIT8, areas, { x: '41' }, { x: -3345, z: 3800 })).toBe('Flat 41');
  });

  it('is null in between (a doorway, inside a wall), so the label keeps its last text', () => {
    expect(whereAt(UNIT8, areas, {}, { x: -100000, z: -100000 })).toBeNull();
  });
});
