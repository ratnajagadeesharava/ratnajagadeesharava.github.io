import { describe, expect, it } from 'vitest';
import { PointLight, Scene } from 'three/webgpu';
import { UNIT8 } from '../src/plan/unit8';
import { defaultLayout } from '../src/layout/defaults';
import type { Layout, Piece } from '../src/layout/types';
import { applyMood, litRoomsNear, loadMood, saveMood } from '../src/render/mood';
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

const ctx = (layout: Layout, plan = UNIT8) => ({ scene: new Scene(), plan, layout, requestRender() {} });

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
    const c = ctx(defaultLayout());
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
    const c = ctx({ ...defaultLayout(), pieces: [lamp(0)] });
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
    const c = ctx({ ...defaultLayout(), pieces });
    applyMood('evening', c);
    expect(pointLights(c.scene).length).toBeLessThanOrEqual(MAX_POINT_LIGHTS);

    // a plan with only two rooms leaves ten slots for lamps
    const small = { ...UNIT8, rooms: UNIT8.rooms.slice(0, 2) };
    const c2 = ctx({ ...defaultLayout(), pieces }, small);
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
