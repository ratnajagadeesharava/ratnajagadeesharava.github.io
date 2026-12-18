import { describe, expect, it } from 'vitest';
import { PointLight, Scene } from 'three/webgpu';
import { UNIT8 } from '../src/plan/unit8';
import { defaultLayout } from '../src/layout/defaults';
import type { Layout, Piece } from '../src/layout/types';
import { applyMood, flatNear, followPoi, isBalcony, litRoomsNear, loadMood, saveMood } from '../src/render/mood';
import { FLOOR } from '../src/plan/floor/index';
import { F006 } from '../src/plan/f006';
import { createLights, fitSunShadow } from '../src/render/lights';
import type { Plan, Room } from '../src/plan/types';
import { DirectionalLight } from 'three/webgpu';
import { MAX_POINT_LIGHTS } from '../src/play/constants';

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const lamp = (i: number): Piece => ({
  id: `lamp${i}`, name: 'Lamp', shape: 'cylinder', w: 300, d: 300, h: 1500, color: '#eeeeee',
  x: 3000 + i * 10, z: 5000, rot: 0, elevation: 0, locked: false, glow: true,
});

const pointLights = (scene: Scene) => {
  const out: PointLight[] = [];
  scene.traverse((o) => {
    if ((o as PointLight).isPointLight) out.push(o as PointLight);
  });
  return out;
};

const ctx = (layout: Layout, plan: Plan = UNIT8, poi = { x: 3000, z: 3000 }) => ({ scene: new Scene(), plan, layout, poi, requestRender() {} });

describe('mood storage', () => {
  it('defaults to day', () => {
    expect(loadMood(memStorage())).toBe('day');
  });

  it('round-trips through storage under planner.mood', () => {
    const s = memStorage();
    saveMood(s, 'evening');
    expect(s.getItem('planner.mood')).toBe('evening');
    expect(loadMood(s)).toBe('evening');
    saveMood(s, 'day');
    expect(loadMood(s)).toBe('day');
  });

  it('a bad value gives day', () => {
    const s = memStorage();
    s.setItem('planner.mood', 'midnight');
    expect(loadMood(s)).toBe('day');
  });
});

describe('applyMood', () => {
  it('evening adds at most MAX_POINT_LIGHTS point lights, one per room first, none casting shadows', () => {
    const c = ctx(defaultLayout('Plan A', FLOOR));
    applyMood('evening', c);
    const lights = pointLights(c.scene);
    // the balcony is open to the sky: no ceiling light; the 12 indoor rooms each get one
    const indoor = UNIT8.rooms.filter((r) => r.id !== 'balcony');
    expect(lights.length).toBe(Math.min(MAX_POINT_LIGHTS, indoor.length));
    expect(lights.some((l) => l.userData.room === 'balcony')).toBe(false);
    expect(new Set(lights.map((l) => l.userData.room))).toEqual(new Set(indoor.map((r) => r.id)));
    expect(lights.length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
    expect(lights.every((l) => l.userData.room)).toBe(true);
    expect(lights.some((l) => l.castShadow)).toBe(false);
    // at the ceiling minus 300 mm (world metres)
    expect(lights[0]!.position.y).toBeCloseTo((UNIT8.ceiling - 300) / 1000, 6);
  });

  it('day removes them all', () => {
    const c = ctx({ ...defaultLayout('Plan A', FLOOR), pieces: [lamp(0)] });
    applyMood('evening', c);
    expect(pointLights(c.scene).length).toBeGreaterThan(0);
    applyMood('day', c);
    expect(pointLights(c.scene)).toHaveLength(0);
    // and switching again does not stack lights
    applyMood('evening', c);
    applyMood('evening', c);
    expect(pointLights(c.scene).length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
  });

  it('with 20 glow pieces the total is still at most 12, rooms first', () => {
    const pieces = Array.from({ length: 20 }, (_, i) => lamp(i));
    const c = ctx({ ...defaultLayout('Plan A', FLOOR), pieces });
    applyMood('evening', c);
    expect(pointLights(c.scene).length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);

    // a plan with only two rooms leaves ten slots for lamps
    const small = { ...UNIT8, rooms: UNIT8.rooms.slice(0, 2) };
    const c2 = ctx({ ...defaultLayout('Plan A', FLOOR), pieces }, small);
    applyMood('evening', c2);
    const lights = pointLights(c2.scene);
    expect(lights).toHaveLength(MAX_POINT_LIGHTS);
    expect(lights.filter((l) => l.userData.room)).toHaveLength(2);
    expect(lights.filter((l) => l.userData.pieceId)).toHaveLength(MAX_POINT_LIGHTS - 2);
    // a lamp's light sits at its top
    const top = lights.find((l) => l.userData.pieceId === 'lamp0')!;
    expect(top.position.y).toBeCloseTo(1.5, 6);
  });
});

/** Flat 3 (4 rooms incl. a balcony), the owner's flat (2 rooms), a corridor room, laid out along x. */
function buildingPlan(): Plan {
  const room = (id: string, flat: string | null, x: number, w = 1000): Room => ({
    id, name: id, label: null, floor: 'tile', flat,
    poly: [{ x, z: 0 }, { x: x + w, z: 0 }, { x: x + w, z: 1000 }, { x, z: 1000 }],
  });
  const rooms = [
    room('own-living', 'own', 0), room('own-bed', 'own', 1000),
    room('hall', null, 2000),
    room('f3-bed', 'f3', 3000), room('f3-kitchen', 'f3', 4000), room('f3-bath', 'f3', 5000), room('f3-balcony', 'f3', 6000),
  ];
  const poly = (x0: number, x1: number) => [{ x: x0, z: 0 }, { x: x1, z: 0 }, { x: x1, z: 1000 }, { x: x0, z: 1000 }];
  return {
    ...UNIT8, rooms,
    flats: [
      { id: 'own', number: 8, poly: poly(0, 2000), entry: 'd8' },
      { id: 'f3', number: 3, poly: poly(3000, 7000), entry: 'd3' },
    ],
  };
}

describe('litRoomsNear', () => {
  const plan = buildingPlan();
  it('lists the flat containing the point first, balconies excluded', () => {
    const r = litRoomsNear(plan, { x: 3500, z: 500 }, 12).map((x) => x.id);
    expect(r.slice(0, 3)).toEqual(['f3-bed', 'f3-kitchen', 'f3-bath']);
    expect(r).not.toContain('f3-balcony');
    // then the nearest others by centre distance
    expect(r.slice(3)).toEqual(['hall', 'own-bed', 'own-living']);
  });
  it('never returns more than max, and flat 3 fills the slots before the owner\'s flat', () => {
    const r = litRoomsNear(plan, { x: 3500, z: 500 }, 3).map((x) => x.id);
    expect(r).toEqual(['f3-bed', 'f3-kitchen', 'f3-bath']);
    expect(litRoomsNear(plan, { x: 3500, z: 500 }, 2).length).toBe(2);
    expect(litRoomsNear(plan, { x: 3500, z: 500 }, MAX_POINT_LIGHTS).length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
  });
  it('outside every flat it uses the nearest flat', () => {
    const r = litRoomsNear(plan, { x: 7800, z: 500 }, 3).map((x) => x.id);
    expect(r[0]).toBe('f3-bath');
    expect(r.slice().sort()).toEqual(['f3-bath', 'f3-bed', 'f3-kitchen']);
  });
  it('UNIT8 alone: everything but the balcony, up to max', () => {
    const r = litRoomsNear(UNIT8, { x: 3000, z: 3000 }, 100).map((x) => x.id);
    expect(r).not.toContain('balcony');
    expect(r.length).toBe(UNIT8.rooms.length - 1);
  });
});

describe('fitSunShadow', () => {
  it('fits the shadow camera and aim to the given bounds', () => {
    const scene = new Scene();
    createLights(scene, 'low', { minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, () => {});
    const sun = scene.children.find((o) => (o as DirectionalLight).isDirectionalLight) as DirectionalLight;
    fitSunShadow({ minX: 20, maxX: 24, minZ: 30, maxZ: 33 });
    const half = 2.5 + 0.5; // half the 4 x 3 diagonal, plus the margin
    expect(sun.shadow.camera.right).toBeCloseTo(half);
    expect(sun.shadow.camera.left).toBeCloseTo(-half);
    expect(sun.target.position.x).toBeCloseTo(22);
    expect(sun.target.position.z).toBeCloseTo(31.5);
  });
});

/** A point well inside a room (its bounding-box centre, which is inside for these rooms). */
const inRoom = (plan: Plan, id: string) => {
  const r = plan.rooms.find((x) => x.id === id)!;
  const xs = r.poly.map((p) => p.x);
  const zs = r.poly.map((p) => p.z);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
};

describe('isBalcony', () => {
  it('counts plain and prefixed balcony ids, and nothing else', () => {
    const r = (id: string, name = 'x'): Room => ({ id, name, label: null, floor: 'tile', flat: null, poly: [] });
    for (const id of ['balcony', 'f3-balcony', 'balconyTop', 'f4-balconyTop']) expect(isBalcony(r(id))).toBe(true);
    for (const id of ['living', 'f3-bed1', 'core-corridor']) expect(isBalcony(r(id))).toBe(false);
    // every FLOOR room named Balcony is one
    for (const x of FLOOR.rooms) expect(isBalcony(x)).toBe(x.name === 'Balcony');
  });
});

describe('lights near you on FLOOR (Review Focus 5)', () => {
  it("in flat 3's bedroom: flat 3's indoor rooms first, at most MAX_POINT_LIGHTS, the owner's only after", () => {
    const p = inRoom(FLOOR, 'f3-master');
    expect(flatNear(FLOOR, p)).toBe('f3');
    const lit = litRoomsNear(FLOOR, p, MAX_POINT_LIGHTS);
    const f3 = FLOOR.rooms.filter((r) => r.flat === 'f3' && !isBalcony(r)).map((r) => r.id);
    expect(lit.length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
    expect(new Set(lit.slice(0, f3.length).map((r) => r.id))).toEqual(new Set(f3));
    expect(lit.some(isBalcony)).toBe(false);
    // the owner's rooms only fill slots left over after flat 3's
    const firstOwn = lit.findIndex((r) => r.flat === 'own');
    if (firstOwn >= 0) expect(firstOwn).toBeGreaterThanOrEqual(f3.length);
  });

  it('applyMood lights the rooms near the point of interest', () => {
    const c = ctx(defaultLayout('Plan A', FLOOR), FLOOR, inRoom(FLOOR, 'f3-master'));
    applyMood('evening', c);
    const rooms = pointLights(c.scene).filter((l) => l.userData.room).map((l) => l.userData.room as string);
    expect(rooms.length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
    expect(rooms).toContain('f3-master');
    expect(rooms).not.toContain('living');
    expect(pointLights(c.scene).length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);
  });

  it('moving within one flat does not re-apply; walking into another flat does', () => {
    const c = ctx(defaultLayout('Plan A', FLOOR), FLOOR, inRoom(FLOOR, 'f3-master'));
    applyMood('evening', c);
    const group = c.scene.getObjectByName('evening-lights');
    for (const id of ['f3-kitchen', 'f3-living', 'f3-bed2']) {
      expect(followPoi('evening', { ...c, poi: inRoom(FLOOR, id) })).toBe(false);
      expect(c.scene.getObjectByName('evening-lights')).toBe(group);
    }
    expect(followPoi('evening', { ...c, poi: inRoom(FLOOR, 'f1-living') })).toBe(true);
    const after = c.scene.getObjectByName('evening-lights');
    expect(after).not.toBe(group);
    const rooms = pointLights(c.scene).filter((l) => l.userData.room).map((l) => l.userData.room as string);
    expect(rooms).toContain('f1-living');
    expect(rooms).not.toContain('f3-master');
    // one evening group only
    let n = 0;
    c.scene.traverse((o) => void (o.name === 'evening-lights' && n++));
    expect(n).toBe(1);
  });

  it('by day following does nothing', () => {
    const c = ctx(defaultLayout('Plan A', FLOOR), FLOOR, inRoom(FLOOR, 'f3-master'));
    applyMood('day', c);
    expect(followPoi('day', { ...c, poi: inRoom(FLOOR, 'f1-living') })).toBe(false);
    expect(pointLights(c.scene)).toHaveLength(0);
  });

  it('UNIT8 alone lights the same rooms as before, wherever the point is', () => {
    const today = new Set(UNIT8.rooms.filter((r) => r.id !== 'balcony').slice(0, MAX_POINT_LIGHTS).map((r) => r.id));
    for (const poi of [{ x: 3000, z: 3000 }, inRoom(UNIT8, 'kitchen'), { x: -50000, z: 90000 }]) {
      const c = ctx(defaultLayout('Plan A', FLOOR), UNIT8, poi);
      applyMood('evening', c);
      expect(new Set(pointLights(c.scene).filter((l) => l.userData.room).map((l) => l.userData.room))).toEqual(today);
    }
  });

  it('a one-flat plan (F006) is always its flat', () => {
    expect(flatNear(F006, { x: -99999, z: -99999 })).toBe('f006');
    expect(flatNear(F006, inRoom(F006, 'kitchen'))).toBe('f006');
  });
});
