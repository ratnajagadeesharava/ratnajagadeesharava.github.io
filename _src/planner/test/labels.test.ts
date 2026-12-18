import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { CEILING } from '../src/plan/constants';
import type { Plan, Vec2 } from '../src/plan/types';
import type { View } from '../src/views/views';
import { createFloorLabels } from '../src/render/labels';
import { type FakeElement, installFakeDom, uninstallFakeDom } from './fakeDom';
import { placeLabel } from '../src/render/overlays';

/** A camera at the origin looking down -z. */
function camera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(60, 1, 0.05, 200);
  cam.updateMatrixWorld();
  return cam;
}
const label = () => ({ hidden: false, style: { transform: '' } }) as unknown as HTMLElement;

describe('screen labels over 3D points', () => {
  it('a point in front is shown at its screen position', () => {
    const el = label();
    placeLabel(el, new Vector3(0, 0, -5), camera(), 800, 600);
    expect(el.hidden).toBe(false);
    expect(el.style.transform).toBe('translate(400px, 300px) translate(-50%, -50%)');
  });

  it('a point behind the camera is hidden (it would otherwise mirror onto the screen)', () => {
    const el = label();
    placeLabel(el, new Vector3(0.2, 0, 5), camera(), 800, 600);
    expect(el.hidden).toBe(true);
  });
});

// ---- flat numbers and core names over the floor


const sq = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
];

function floorPlan(): Plan {
  return {
    rooms: [],
    walls: [],
    openings: [],
    obstacles: [],
    slabs: [],
    context: [],
    ceiling: CEILING,
    flats: [
      { id: 'f1', number: 1, poly: sq(-12000, 0, -1000, 9000), entry: 'd1' },
      { id: 'f2', number: 2, poly: sq(6000, 0, 17000, 9000), entry: 'd2' },
    ],
    core: [
      { id: 'lift-1', kind: 'lift', name: 'Lift 1', poly: sq(0, 0, 2300, 2300), door: { a: { x: 2300, z: 600 }, b: { x: 2300, z: 1700 } } },
      { id: 'stair-1', kind: 'stair', name: 'Staircase', poly: sq(0, 3000, 3300, 8700) },
    ],
  };
}

/** A Top-like camera over the floor's middle, `span` metres across an 800 px canvas. */
function topCam(span: number): OrthographicCamera {
  const cam = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, 200);
  cam.position.set(2.5, 50, 4.5);
  cam.up.set(0, 0, -1);
  cam.lookAt(2.5, 0, 4.5);
  cam.updateMatrixWorld();
  return cam;
}

describe('floor labels', () => {
  let view: View = 'top';
  let cam = topCam(40);
  const viewer = {
    view: () => view,
    camera: () => cam,
    dom: { clientWidth: 800, clientHeight: 800 } as HTMLCanvasElement,
  };
  let root: FakeElement;
  const spans = () => root.all().filter((e) => e.tagName === 'SPAN');

  beforeEach(() => {
    const doc = installFakeDom();
    root = doc.createElement('div');
    view = 'top';
    cam = topCam(40);
  });
  afterEach(() => uninstallFakeDom());

  it('names every flat "Flat N" and every core object by its name', () => {
    createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    expect(spans().map((s) => s.textContent).sort()).toEqual(['Flat 1', 'Flat 2', 'Lift 1', 'Staircase']);
    expect(spans().every((s) => s.classList.contains('floor-label'))).toBe(true);
  });

  it('shows them in Top and Orbit, at their centres', () => {
    const l = createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    for (const v of ['top', 'orbit'] as View[]) {
      view = v;
      l.update();
      for (const s of spans()) expect(s.hidden).toBe(false);
    }
    view = 'top';
    l.update();
    const flat1 = spans().find((s) => s.textContent === 'Flat 1')!;
    // centre x = -6.5 m; camera centre 2.5 m; 20 px per metre on 800 px over 40 m
    expect(flat1.style.transform).toMatch(/^translate\(220(\.\d+)?px, /);
  });

  it('hides them all in Walk', () => {
    const l = createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    view = 'walk';
    l.update();
    for (const s of spans()) expect(s.hidden).toBe(true);
  });

  it('fades the labels out when a flat is under ~60 px wide', () => {
    const l = createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    const flat1 = () => spans().find((s) => s.textContent === 'Flat 1')!;
    l.update();
    expect(flat1().style.opacity).toBe('1');
    cam = topCam(200); // 11 m flat → 44 px
    l.update();
    expect(flat1().style.opacity).toBe('0');
    cam = topCam(800); // tiny
    l.update();
    for (const s of spans()) expect(s.style.opacity).toBe('0');
  });

  it('dispose removes the label layer', () => {
    const l = createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    expect(spans()).toHaveLength(4);
    l.dispose();
    expect(spans()).toHaveLength(0);
    expect(root.children).toHaveLength(0);
  });

  it("on a one-flat plan shows only that flat's label, by its own name", () => {
    const one: Plan = { ...floorPlan(), flats: [{ id: 'f6', number: 6, poly: sq(0, 0, 11000, 9000), entry: 'd', label: 'F006' }] };
    const l = createFloorLabels(viewer, one, root as unknown as HTMLElement);
    l.update();
    expect(spans().map((s) => s.textContent)).toEqual(['F006']);
    // without a label it is "Flat N"
    l.dispose();
    const { label: _unused, ...f6 } = one.flats[0]!;
    const plain: Plan = { ...one, flats: [f6] };
    createFloorLabels(viewer, plain, root as unknown as HTMLElement);
    expect(spans().map((s) => s.textContent)).toEqual(['Flat 6']);
  });

  it('writes nothing when the camera, view and size have not changed', () => {
    const l = createFloorLabels(viewer, floorPlan(), root as unknown as HTMLElement);
    l.update();
    const flat1 = spans().find((s) => s.textContent === 'Flat 1')!;
    flat1.style.transform = 'untouched';
    flat1.style.opacity = 'untouched';
    l.update();
    expect(flat1.style.transform).toBe('untouched');
    expect(flat1.style.opacity).toBe('untouched');
    // a moved camera places them again
    cam = topCam(41);
    l.update();
    expect(flat1.style.transform).toMatch(/^translate\(/);
  });

  it('reads the viewport size once, not every frame', () => {
    let reads = 0;
    const dom = {
      get clientWidth() {
        reads++;
        return 800;
      },
      get clientHeight() {
        reads++;
        return 800;
      },
    } as HTMLCanvasElement;
    const l = createFloorLabels({ ...viewer, dom }, floorPlan(), root as unknown as HTMLElement);
    const first = reads;
    for (let i = 0; i < 5; i++) {
      cam = topCam(40 + i);
      l.update();
    }
    expect(reads).toBe(first);
  });
});
