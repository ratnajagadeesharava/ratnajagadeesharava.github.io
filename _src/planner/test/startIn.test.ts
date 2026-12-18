import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { UNIT8 } from '../src/plan/unit8';
import { pointInPolygon } from '../src/plan/derive';
import { planBounds } from '../src/render/shell';
import { blocked, walkBase, walkStart } from '../src/views/walkCollision';
import { flatBounds, resolveStartFlat, START_FLAT_KEY } from '../src/views/startFlat';
import { mountStartIn } from '../src/ui/startIn';
import { installFakeDom, uninstallFakeDom, fieldByLabel, type FakeElement } from './fakeDom';
import type { Vec2 } from '../src/plan/types';
import { createOrbit } from '../src/views/views';
import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

const flats = FLOOR.flats;

describe('resolveStartFlat', () => {
  it('is flat 8 with nothing given', () => {
    expect(resolveStartFlat('', null, flats)).toBe(8);
  });
  it('takes the stored flat', () => {
    expect(resolveStartFlat('', '3', flats)).toBe(3);
  });
  it('a ?flat=N in the URL beats storage', () => {
    expect(resolveStartFlat('?flat=5', '3', flats)).toBe(5);
    expect(resolveStartFlat('?webgl&flat=1', null, flats)).toBe(1);
  });
  it('ignores invalid values (falls back to storage, then 8)', () => {
    expect(resolveStartFlat('?flat=9', '2', flats)).toBe(2);
    expect(resolveStartFlat('?flat=abc', null, flats)).toBe(8);
    expect(resolveStartFlat('?flat=0', 'x', flats)).toBe(8);
    expect(resolveStartFlat('?flat=2.5', '12', flats)).toBe(8);
    expect(resolveStartFlat('?flat=', ' ', flats)).toBe(8);
  });
  it("a one-flat plan without flat 8 falls back to its own flat", () => {
    expect(resolveStartFlat('?flat=3', null, [{ id: 'f6', number: 6, poly: [], entry: 'door-main' }])).toBe(6);
  });
});

describe('walkStart on the floor', () => {
  const world = walkBase(FLOOR);

  it("the owner's flat starts exactly where it always has", () => {
    const s = walkStart(FLOOR, 'own');
    expect(s).toEqual(walkStart(FLOOR));
    expect(s.pos).toEqual({ x: 1500, z: 4865 });
    expect(s.yaw).toBeCloseTo(-Math.PI / 2, 12);
    expect(walkStart(UNIT8)).toEqual(s);
  });

  for (const f of FLOOR.flats) {
    it(`flat ${f.number}: in its living room, inside the flat, clear, facing inward`, () => {
      const s = walkStart(FLOOR, f.id);
      const living = FLOOR.rooms.find((r) => r.flat === f.id && /(^|-)living$/.test(r.id))!;
      expect(pointInPolygon(s.pos, living.poly)).toBe(true);
      expect(pointInPolygon(s.pos, f.poly)).toBe(true);
      expect(blocked(s.pos, world)).toBe(false);
      // facing: a point 1 m ahead is still in the flat, and further from the main door
      const fwd = { x: -Math.sin(s.yaw), z: -Math.cos(s.yaw) };
      const ahead: Vec2 = { x: s.pos.x + fwd.x * 1000, z: s.pos.z + fwd.z * 1000 };
      expect(pointInPolygon(ahead, f.poly)).toBe(true);
      const o = FLOOR.openings.find((x) => x.id === f.entry)!;
      const w = FLOOR.walls.find((x) => x.id === o.wallId)!;
      const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
      const door = { x: w.a.x + ((w.b.x - w.a.x) / len) * o.offset, z: w.a.z + ((w.b.z - w.a.z) / len) * o.offset };
      const dist = (p: Vec2) => Math.hypot(p.x - door.x, p.z - door.z);
      expect(dist(ahead)).toBeGreaterThan(dist(s.pos));
      // within a few metres of its main door
      expect(dist(s.pos)).toBeLessThan(3500);
    });
  }
});

describe('flatBounds', () => {
  it("is the flat outline's box in metres, inside the floor's", () => {
    const all = planBounds(FLOOR);
    for (const f of FLOOR.flats) {
      const b = flatBounds(FLOOR, f.id);
      expect(b.minX).toBeCloseTo(Math.min(...f.poly.map((p) => p.x)) / 1000);
      expect(b.maxZ).toBeCloseTo(Math.max(...f.poly.map((p) => p.z)) / 1000);
      expect(b.minX).toBeGreaterThanOrEqual(all.minX - 1e-9);
      expect(b.maxX).toBeLessThanOrEqual(all.maxX + 1e-9);
      expect(b.minZ).toBeGreaterThanOrEqual(all.minZ - 1e-9);
      expect(b.maxZ).toBeLessThanOrEqual(all.maxZ + 1e-9);
      expect(b.maxX - b.minX).toBeLessThan(all.maxX - all.minX);
    }
  });
  it('is the whole plan for an unknown flat', () => {
    expect(flatBounds(FLOOR, 'nope')).toEqual(planBounds(FLOOR));
  });
});

describe('the Start in control', () => {
  beforeEach(() => void installFakeDom());
  afterEach(() => uninstallFakeDom());

  const memStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };

  it('lists the flats by number, the owner\'s marked, flat 8 chosen', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const picks: string[] = [];
    mountStartIn(host as unknown as HTMLElement, { flats, value: 8, storage: memStorage(), onPick: (id) => picks.push(id) });
    const select = fieldByLabel(host, 'Start in');
    expect(select.tagName).toBe('SELECT');
    const opts = select.children.filter((c) => c.tagName === 'OPTION');
    expect(opts.map((o) => o.textContent)).toEqual(['Flat 1', 'Flat 2', 'Flat 3', 'Flat 4', 'Flat 5', 'Flat 6', 'Flat 7', 'Flat 8 (yours)']);
    expect(opts.map((o) => o.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(select.value).toBe('8');
    expect(picks).toEqual([]);
  });

  it('a change remembers the flat and moves there', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const store = memStorage();
    const picks: string[] = [];
    mountStartIn(host as unknown as HTMLElement, { flats, value: 8, storage: store, onPick: (id) => picks.push(id) });
    const select = fieldByLabel(host, 'Start in');
    select.value = '3';
    select.dispatchEvent(new Event('change'));
    expect(store.m.get(START_FLAT_KEY)).toBe('3');
    expect(picks).toEqual(['f3']);
  });

  it('after a pick the select lets go of focus, so arrow keys walk again', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const picks: string[] = [];
    mountStartIn(host as unknown as HTMLElement, { flats, value: 8, storage: memStorage(), onPick: (id) => picks.push(id) });
    const select = fieldByLabel(host, 'Start in');
    select.focus();
    expect(document.activeElement).toBe(select);
    select.value = '5';
    select.dispatchEvent(new Event('change'));
    expect(picks).toEqual(['f5']);
    expect(document.activeElement).not.toBe(select);
  });

  it('a storage that refuses does not stop the move', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const picks: string[] = [];
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('no storage');
      },
    };
    mountStartIn(host as unknown as HTMLElement, { flats, value: 2, storage, onPick: (id) => picks.push(id) });
    const select = fieldByLabel(host, 'Start in');
    expect(select.value).toBe('2');
    select.value = '8';
    select.dispatchEvent(new Event('change'));
    expect(picks).toEqual(['own']);
  });

  it('hides itself for a one-flat plan', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const one = [flats.find((f) => f.id === 'own')!];
    const root = mountStartIn(host as unknown as HTMLElement, { flats: one, value: 8, storage: memStorage(), onPick: () => {} }).root as unknown as FakeElement;
    expect(root.hidden).toBe(true);
  });
});

describe('Orbit frames the start-in flat', () => {
  /** Enough of a canvas for OrbitControls under Node. */
  const dom = () => {
    const el = { style: {}, addEventListener() {}, removeEventListener() {}, setPointerCapture() {}, releasePointerCapture() {} } as Record<string, unknown>;
    el.getRootNode = () => el;
    el.ownerDocument = el;
    return el as unknown as HTMLElement;
  };

  it.each([
    [1.6, 3],
    [0.5, 3],
    [1, 8],
    [0.46, 1],
  ])('at aspect %s the whole of flat %s is in view with a margin', (aspect, n) => {
    const rig = createOrbit(dom(), planBounds(FLOOR));
    rig.resize(aspect * 1000, 1000);
    const f = flats.find((x) => x.number === n)!;
    const b = flatBounds(FLOOR, f.id);
    rig.frame(b);
    const cam = rig.camera as PerspectiveCamera;
    cam.updateMatrixWorld();
    let most = 0;
    for (const x of [b.minX, b.maxX])
      for (const z of [b.minZ, b.maxZ])
        for (const y of [0, FLOOR.ceiling / 1000]) {
          const p = new Vector3(x, y, z).project(cam);
          most = Math.max(most, Math.abs(p.x), Math.abs(p.y));
          expect(p.z).toBeLessThan(1);
        }
    // in view with ~15% margin, and not lost in the middle either
    expect(most).toBeLessThanOrEqual(1 / 1.1);
    expect(most).toBeGreaterThan(0.7);
  });

  it("keeps a taller plan's wall tops in view (its own ceiling, not the default)", () => {
    const tall = 6000;
    const rig = createOrbit(dom(), planBounds(FLOOR), tall);
    rig.resize(500, 1000);
    const b = flatBounds(FLOOR, flats.find((x) => x.number === 3)!.id);
    rig.frame(b);
    const cam = rig.camera as PerspectiveCamera;
    cam.updateMatrixWorld();
    for (const x of [b.minX, b.maxX])
      for (const z of [b.minZ, b.maxZ]) {
        const p = new Vector3(x, tall / 1000, z).project(cam);
        expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThanOrEqual(1 / 1.1);
      }
  });
});
