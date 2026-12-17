import { describe, expect, it } from 'vitest';
import { PointLight, Scene } from 'three/webgpu';
import { UNIT8 } from '../src/plan/unit8';
import { defaultLayout } from '../src/layout/defaults';
import type { Layout, Piece } from '../src/layout/types';
import { applyMood, loadMood, saveMood } from '../src/render/mood';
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
