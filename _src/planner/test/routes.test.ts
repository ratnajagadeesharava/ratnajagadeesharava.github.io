import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Scene, type Mesh, type MeshBasicNodeMaterial } from 'three/webgpu';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld } from '../src/fit/fit';
import { doorHinge, leafStop } from '../src/fit/fronts';
import type { Layout, Piece, Route } from '../src/layout/types';
import type { Vec2 } from '../src/plan/types';
import { createStore } from '../src/layout/store';
import { defaultLayout } from '../src/layout/defaults';
import { validateLayout } from '../src/layout/serialize';
import { GRID_DEBOUNCE } from '../src/play/constants';
import { createDoorState } from '../src/play/doorState';
import { createFrontState } from '../src/play/frontState';
import { createDrive, presetBody } from '../src/play/drive';
import type { Plan } from '../src/plan/types';
import { FLOOR } from '../src/plan/floor';
import { LOBBY_LIFT, liftOf } from '../src/plan/floor/core';
import { CAR_FLAG, DIAGONAL_FLAG, HEIGHT_FLAG } from '../src/plan/floor/lift';
import { handleRouteRequest, type RouteMessage, type RouteReply, type RouteRequest } from '../src/play/route';
import { createRoutes } from '../src/play/routes';
import { bodyPoly } from '../src/play/sweep';
import { pieceFootprints } from '../src/fit/footprint';
import type { Viewer } from '../src/render/renderer';
import type { Pointer } from '../src/interact/pointer';
import { installFakeDom, uninstallFakeDom, type FakeElement } from './fakeDom';

/** A viewer stand-in: counts holds, runs frame callbacks on demand, a camera that can look straight down. */
function viewerStub() {
  let n = 0;
  const frameFns = new Set<(dt: number) => void>();
  const viewFns = new Set<(v: string) => void>();
  const cam = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  let view = 'top';
  const controls = { enabled: true, mouseButtons: { LEFT: 0, MIDDLE: 1, RIGHT: 2 }, touches: { ONE: 0, TWO: 1 } };
  const v = {
    scene: new Scene(),
    dom: Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) }),
    camera: () => cam,
    controls: () => controls,
    view: () => view,
    requestRender() {},
    hold() {
      n++;
      let done = false;
      return () => {
        if (!done) {
          done = true;
          n--;
        }
      };
    },
    holds: () => n,
    onFrame(fn: (dt: number) => void) {
      frameFns.add(fn);
      return () => void frameFns.delete(fn);
    },
    onView(fn: (v: string) => void) {
      viewFns.add(fn);
      return () => void viewFns.delete(fn);
    },
  };
  return {
    viewer: v as unknown as Viewer,
    holds: () => n,
    frame: (dt = 16) => frameFns.forEach((f) => f(dt)),
    setView: (x: string) => {
      view = x;
      viewFns.forEach((f) => f(x));
    },
    /** A click on the floor at plan point p (the camera looks straight down at it). */
    clickAt(p: Vec2) {
      cam.position.set(p.x / 1000, 10, p.z / 1000);
      cam.up.set(0, 0, -1);
      cam.lookAt(p.x / 1000, 0, p.z / 1000);
      cam.updateMatrixWorld();
      for (const type of ['pointerdown', 'pointerup'])
        v.dom.dispatchEvent(Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: 500, clientY: 500 }));
    },
  };
}

/** The worker, in process: findRoute runs at once, the reply comes on a microtask (or is held back). */
function fakeWorker() {
  const w = {
    onmessage: null as ((e: { data: RouteMessage }) => void) | null,
    onerror: null as ((e: unknown) => void) | null,
    posted: [] as RouteRequest[],
    held: null as RouteMessage[] | null,
    postMessage(req: RouteRequest) {
      w.posted.push(req);
      const reply = handleRouteRequest(req);
      if (w.held) w.held.push(reply);
      else queueMicrotask(() => w.onmessage?.({ data: reply }));
    },
    terminate() {},
    /** Delivers the held replies in the given order of their indices. */
    release(order: number[]) {
      const q = w.held!;
      w.held = null;
      for (const i of order) w.onmessage?.({ data: q[i]! });
    },
  };
  return w;
}

const centre = (id: string): Vec2 => {
  const poly = UNIT8.rooms.find((r) => r.id === id)!.poly;
  const px = poly.map((p) => p.x);
  const pz = poly.map((p) => p.z);
  return { x: (Math.min(...px) + Math.max(...px)) / 2, z: (Math.min(...pz) + Math.max(...pz)) / 2 };
};
const LIVING: Vec2 = { x: 2000, z: centre('living').z };
const MASTER = centre('master');
const route: Route = { id: 'r1', name: 'Living / Dining → Master bedroom', from: LIVING, to: MASTER };

const box = (o: Partial<Piece>): Piece => ({
  id: 'k', name: 'Box', shape: 'box', w: 600, d: 600, h: 800, color: '#888',
  x: 0, z: 0, rot: 0, elevation: 0, locked: false, ...o,
});

function setup(layout: Partial<Layout> = {}, plan: Plan = UNIT8) {
  const stub = viewerStub();
  const store = createStore({ ...defaultLayout('Plan A', FLOOR), ...layout });
  const doors = createDoorState(plan, stub.viewer);
  const fronts = createFrontState(stub.viewer);
  // main.ts animates the doors on every frame
  stub.viewer.onFrame((dt) => doors.tick(dt));
  const world = buildFitWorld(plan);
  let pointerOn = true;
  const pointer = { setEnabled: (on: boolean) => (pointerOn = on), selected: () => null, select() {}, onSelect: () => () => {} } as unknown as Pointer;
  const hud = { textContent: '', hidden: true } as unknown as HTMLElement;
  const win = new EventTarget();
  const drive = createDrive({ viewer: stub.viewer, store, world, pointer, doors, fronts, hud, win });
  const worker = fakeWorker();
  const panel = document.createElement('div') as unknown as HTMLElement;
  let made = 0;
  const routes = createRoutes({ viewer: stub.viewer, store, world, drive, doors, fronts, panel, pointer, win, workerFactory: () => (made++, worker as unknown as Worker) });
  return { ...stub, store, doors, drive, worker, routes, panel: panel as unknown as FakeElement, win, pointerOn: () => pointerOn, made: () => made };
}

/** Lets the debounce run and the (microtask) replies land. */
async function settle() {
  vi.advanceTimersByTime(GRID_DEBOUNCE + 1);
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** Runs frames until the play promise settles. */
async function run(s: ReturnType<typeof setup>, p: Promise<'arrived' | { stopped: string }>, dt = 16) {
  let out: 'arrived' | { stopped: string } | undefined;
  void p.then((r) => (out = r));
  for (let i = 0; i < 4000 && out === undefined; i++) {
    s.frame(dt);
    await Promise.resolve();
  }
  await Promise.resolve();
  return out;
}

beforeEach(() => {
  installFakeDom();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  uninstallFakeDom();
});

describe('routes', () => {
  it('a route is added by two floor clicks, named "<start room> → <end room>", and undo removes it', async () => {
    const s = setup();
    s.routes.startNew();
    expect(s.pointerOn()).toBe(false);
    s.clickAt(LIVING);
    s.clickAt(MASTER);
    expect(s.pointerOn()).toBe(true);
    const rs = s.store.get().routes;
    expect(rs).toHaveLength(1);
    expect(rs[0]!.name).toBe('Living / Dining → Master bedroom');
    expect(rs[0]!.from.x).toBeCloseTo(LIVING.x, 3);
    expect(rs[0]!.to.z).toBeCloseTo(MASTER.z, 3);
    expect(s.routes.results().get(rs[0]!.id)).toBe('pending');
    await settle();
    const r = s.routes.results().get(rs[0]!.id);
    expect(r).not.toBe('pending');
    expect(r !== 'pending' && r?.ok).toBe(true);
    expect(s.panel.textContent).toContain('Living / Dining → Master bedroom');
    expect(s.panel.textContent).toContain('Route narrowest');
    s.store.undo();
    expect(s.store.get().routes).toHaveLength(0);
    expect(s.routes.results().size).toBe(0);
  });

  it('Esc cancels a new route', () => {
    const s = setup();
    s.routes.startNew();
    s.clickAt(LIVING);
    s.win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'Escape', key: 'Escape' }));
    expect(s.pointerOn()).toBe(true);
    s.clickAt(MASTER);
    expect(s.store.get().routes).toHaveLength(0);
  });

  it('stale replies are dropped: only the latest revision reaches results()', async () => {
    const s = setup({ routes: [route] });
    await settle();
    const ok = s.routes.results().get('r1');
    expect(ok !== 'pending' && ok?.ok).toBe(true);
    s.worker.held = [];
    // change 1: a box over the end point (this check says ✗) ...
    s.store.set({ ...s.store.get(), pieces: [box({ id: 'b', w: 2000, d: 2000, x: MASTER.x, z: MASTER.z })] });
    expect(s.routes.results().get('r1')).toBe('pending');
    vi.advanceTimersByTime(GRID_DEBOUNCE + 1);
    // ... change 2 before its reply: the box goes away again (this check says ✓)
    s.store.set({ ...s.store.get(), pieces: [] });
    vi.advanceTimersByTime(GRID_DEBOUNCE + 1);
    expect(s.worker.held).toHaveLength(2);
    expect((s.worker.held![0] as RouteReply).result.ok).toBe(false);
    // the newest reply lands first, then the stale one: the stale one must not win
    s.worker.release([1, 0]);
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(true);
    // in order: the stale reply alone leaves it pending, the latest one sets it
    s.worker.held = [];
    s.store.set({ ...s.store.get(), pieces: [box({ id: 'b', w: 2000, d: 2000, x: MASTER.x, z: MASTER.z })] });
    vi.advanceTimersByTime(GRID_DEBOUNCE + 1);
    s.store.set({ ...s.store.get(), pieces: [] });
    vi.advanceTimersByTime(GRID_DEBOUNCE + 1);
    const q = s.worker.held;
    s.worker.held = null;
    s.worker.onmessage!({ data: q[0]! });
    expect(s.routes.results().get('r1')).toBe('pending');
    s.worker.onmessage!({ data: q[1]! });
    const r2 = s.routes.results().get('r1');
    expect(r2 !== 'pending' && r2?.ok).toBe(true);
  });

  it('moving a piece into the path flips ✓ to ✗ after the debounce, with a red pin', async () => {
    const s = setup({ routes: [route], pieces: [box({ id: 'b', w: 600, d: 600, x: centre('bed2').x, z: centre('bed2').z })] });
    await settle();
    let r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(true);
    // this route squeezes through the lobby and the door: amber "tight turn" (still ok)
    expect(s.panel.textContent).toMatch(/✓|tight turn/);
    expect(s.panel.textContent).not.toContain('✗');
    s.store.set({ ...s.store.get(), pieces: [box({ id: 'b', w: 2000, d: 2000, x: MASTER.x, z: MASTER.z })] });
    vi.advanceTimersByTime(GRID_DEBOUNCE - 20);
    expect(s.worker.posted).toHaveLength(1);
    expect(s.routes.results().get('r1')).toBe('pending');
    await settle();
    expect(s.worker.posted).toHaveLength(2);
    r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(false);
    expect(s.panel.textContent).toContain('✗');
    expect(s.panel.textContent).toContain('may fit if turned carefully — try driving it');
    const pins = s.viewer.scene.getObjectByName('route-pins')!;
    const colours = pins.children.map((m) => (m as Mesh).material as MeshBasicNodeMaterial).map((m) => m.color.getHexString());
    expect(colours).toEqual(['e0453a']);
    expect(pins.children[0]!.position.x * 1000).toBeCloseTo((r as { blockAt: Vec2 }).blockAt.x, 0);
  });

  it('a worker error shows ✗ "couldn\'t check" instead of hanging on pending', async () => {
    const s = setup({ routes: [route] });
    s.worker.postMessage = (req: RouteRequest) => {
      s.worker.posted.push(req);
      queueMicrotask(() => s.worker.onmessage?.({ data: { rev: req.rev, id: req.id, error: 'boom' } }));
    };
    await settle();
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && !r?.ok && r?.reason).toBe("Couldn't check");
    expect(s.panel.textContent).toContain("couldn't check");
  });

  it('a worker that fails to load fails what is pending, and the next change makes a new worker', async () => {
    const s = setup({ routes: [route] });
    s.worker.postMessage = (req: RouteRequest) => void s.worker.posted.push(req);
    await settle();
    expect(s.made()).toBe(1);
    expect(s.routes.results().get('r1')).toBe('pending');
    s.worker.onerror?.(new Event('error'));
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && !r?.ok && r?.reason).toBe("Couldn't check");
    // a later change asks a fresh worker
    s.store.set({ ...s.store.get(), pieces: [box({ id: 'p', x: 9000, z: 5000 })] });
    await settle();
    expect(s.made()).toBe(2);
  });

  it('handleRouteRequest turns an exception into an error reply', () => {
    const reply = handleRouteRequest({ rev: 3, id: 'x', world: null } as unknown as RouteRequest);
    expect(reply.rev).toBe(3);
    expect(reply.id).toBe('x');
    expect('error' in reply && typeof reply.error).toBe('string');
  });

  it('delete is undoable', async () => {
    const s = setup({ routes: [route] });
    await settle();
    const del = s.panel.all().find((e) => e.tagName === 'BUTTON' && e.textContent === 'Delete')!;
    del.click();
    expect(s.store.get().routes).toHaveLength(0);
    s.store.undo();
    expect(s.store.get().routes).toEqual([route]);
    await settle();
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(true);
  });

  it('rename is undoable', async () => {
    const s = setup({ routes: [route] });
    await settle();
    s.panel.all().find((e) => e.tagName === 'BUTTON' && e.textContent === 'Rename')!.click();
    const input = s.panel.all().find((e) => e.tagName === 'INPUT')!;
    input.value = 'Bed to bath';
    input.dispatchEvent(new Event('change'));
    expect(s.store.get().routes[0]!.name).toBe('Bed to bath');
    s.store.undo();
    expect(s.store.get().routes[0]!.name).toBe(route.name);
  });

  it('play on an ok route on UNIT8 with an empty layout arrives, opening the door, and releases its hold', async () => {
    const s = setup({ routes: [route] });
    await settle();
    const out = await run(s, s.routes.play('r1'));
    expect(out).toBe('arrived');
    const p = s.drive.pose();
    expect(Math.hypot(p.x - MASTER.x, p.z - MASTER.z)).toBeLessThan(5);
    expect(s.doors.angle('door-master')).toBe(90);
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);
    expect(s.panel.textContent).toContain('Driven narrowest');
  });

  it('checks treat every door as open with its fully open leaf a solid (as Play and Walk see it)', async () => {
    const s = setup({ routes: [route] });
    await settle();
    const req = s.worker.posted[0]!;
    const leaves = req.world.solids.filter((x) => x.kind === 'leaf');
    expect(leaves).toHaveLength(s.doors.ids().length);
    // each one at 90°: square to its wall, reaching a leaf's width along the open direction
    const h = doorHinge(UNIT8, 'door-master')!;
    const reach = (l: (typeof leaves)[number]) => Math.max(...l.polys[0]!.map((p) => (p.x - h.hinge.x) * h.open.x + (p.z - h.hinge.z) * h.open.z));
    expect(leaves.some((l) => Math.abs(reach(l) - h.width) < 60)).toBe(true);
    // the route still passes beside the open leaf
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(true);
  });

  it('play through a door blocked to 30° stops with "can only open 30°"', async () => {
    // a shelf above the person (it stops the leaf, not the body) in the master door's swing
    const h = doorHinge(UNIT8, 'door-master')!;
    let shelf: Piece | null = null;
    for (let a = 30; a < 40 && !shelf; a += 0.25) {
      const r = (a * Math.PI) / 180;
      const u = { x: Math.cos(r) * h.closed.x + Math.sin(r) * h.open.x, z: Math.cos(r) * h.closed.z + Math.sin(r) * h.open.z };
      const q = box({ id: 'shelf', name: 'Shelf', w: 60, d: 60, h: 200, elevation: 1800, x: h.hinge.x + u.x * h.width * 0.8, z: h.hinge.z + u.z * h.width * 0.8 });
      if (leafStop(UNIT8, 'door-master', [q]) === 30) shelf = q;
    }
    expect(shelf).not.toBeNull();
    const s = setup({ routes: [route], pieces: [shelf!] });
    await settle();
    const r = s.routes.results().get('r1');
    expect(r !== 'pending' && r?.ok).toBe(true);
    const out = await run(s, s.routes.play('r1'));
    expect(out).toEqual({ stopped: expect.stringMatching(/can only open 30°/) });
    expect((out as { stopped: string }).stopped).toBe('Flat 8 · Master bedroom door can only open 30°');
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);
  });

  it('an amber route reads "tight turn — may need care", and playing it arrives or stops "Stuck at", never passes through', async () => {
    const bed1 = centre('bed1');
    const s = setup({ routes: [{ id: 'a', name: 'Living → Bedroom I', from: LIVING, to: bed1 }] });
    s.drive.setBody(presetBody('wheelchair'));
    await settle();
    const r = s.routes.results().get('a');
    expect(r !== 'pending' && r?.ok && r.tightTurns.length).toBeGreaterThan(0);
    expect(s.panel.textContent).toContain('tight turn — may need care');
    const out = await run(s, s.routes.play('a'));
    if (out === 'arrived') {
      const p = s.drive.pose();
      expect(Math.hypot(p.x - bed1.x, p.z - bed1.z)).toBeLessThan(5);
    } else expect(out).toEqual({ stopped: expect.stringMatching(/^Stuck at /) });
    // wherever it ended, it overlaps nothing
    expect(s.drive.blocked()).toBeNull();
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);
  });

  it('play while blocked at the start stops at once with "Stuck at <name>"', async () => {
    const at = { x: 2000, z: LIVING.z };
    const s = setup({ pieces: [box({ id: 'b', name: 'Sofa', w: 300, d: 300, x: at.x, z: at.z })] });
    const out = await s.drive.play([at, MASTER]);
    expect(out).toEqual({ stopped: 'Stuck at Sofa' });
    expect(s.holds()).toBe(0);
  });

  it('a view change, Esc and dispose mid-play release every hold', async () => {
    const s = setup({ routes: [route] });
    await settle();
    let out: unknown;
    void s.routes.play('r1').then((r) => (out = r));
    for (let i = 0; i < 10; i++) s.frame();
    expect(s.holds()).toBeGreaterThan(0);
    s.setView('orbit');
    await Promise.resolve();
    await Promise.resolve();
    expect(out).toEqual({ stopped: expect.any(String) });
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);

    out = undefined;
    void s.routes.play('r1').then((r) => (out = r));
    for (let i = 0; i < 10; i++) s.frame();
    s.win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'Escape', key: 'Escape' }));
    await Promise.resolve();
    await Promise.resolve();
    expect(out).toEqual({ stopped: expect.any(String) });
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);

    out = undefined;
    void s.routes.play('r1').then((r) => (out = r));
    for (let i = 0; i < 10; i++) s.frame();
    s.store.reset({ ...defaultLayout('Plan A', FLOOR), routes: [route] });
    await Promise.resolve();
    await Promise.resolve();
    expect(out).toEqual({ stopped: expect.any(String) });
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);

    await settle();
    out = undefined;
    void s.routes.play('r1').then((r) => (out = r));
    for (let i = 0; i < 10; i++) s.frame();
    s.routes.dispose();
    s.drive.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(out).toEqual({ stopped: expect.any(String) });
    expect(s.holds()).toBe(0);
  });
});

describe('route repair', () => {
  it('clamps route points, caps names and the number of routes', () => {
    const far = { id: 'f', name: 'x'.repeat(500), from: { x: -1e9, z: 5 }, to: { x: 5, z: 1e9 } };
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, name: 'R', from: { x: 0, z: 0 }, to: { x: 1, z: 1 } }));
    const l = validateLayout({ ...defaultLayout('Plan A', FLOOR), routes: [far, ...many] }, FLOOR)!;
    const r = l.routes[0]!;
    expect(r.from.x).toBe(-100000);
    expect(r.to.z).toBe(100000);
    expect(r.name.length).toBeLessThanOrEqual(80);
    expect(l.routes.length).toBe(50);
  });
});

describe('moving day (the whole floor)', () => {
  const cw = () => FLOOR;
  const car = liftOf(FLOOR, LOBBY_LIFT)!.car;
  const LIFT = { x: car.reduce((a, p) => a + p.x, 0) / car.length, z: car.reduce((a, p) => a + p.z, 0) / car.length };

  it('carries the piece from the lift car through the main door to its spot, flagging a tall piece first', async () => {
    const tv = box({ id: 'tv', name: 'Tall shelf', w: 500, d: 400, h: 2200, x: 2000, z: LIVING.z, rot: 30 });
    const s = setup({ pieces: [tv] }, cw());
    const p = s.routes.movingDay('tv');
    await vi.dynamicImportSettled();
    // the flags are shown before any driving
    expect(s.panel.textContent).toContain('Bring it home · Tall shelf');
    expect(s.panel.textContent).toContain(HEIGHT_FLAG);
    expect(s.drive.carrying()).toBe('tv');
    expect(Math.hypot(s.drive.pose().x - LIFT.x, s.drive.pose().z - LIFT.z)).toBeLessThan(1);
    const out = await run(s, p);
    expect(out).toBe('arrived');
    const q = s.drive.pose();
    expect(Math.hypot(q.x - tv.x, q.z - tv.z)).toBeLessThan(5);
    // carried long side first, it ends as the piece stands: the same footprint
    expect([s.drive.body().w, s.drive.body().d]).toEqual([400, 500]);
    const key = (ps: Vec2[]) => ps.map((c) => `${Math.round(c.x / 10)},${Math.round(c.z / 10)}`).sort();
    expect(key(bodyPoly(s.drive.body(), q))).toEqual(key(pieceFootprints(tv)[0]!));
    expect(s.doors.angle('door-main')).toBe(90);
    expect(s.panel.textContent).toContain('Arrived');
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.holds()).toBe(0);
  });

  it('a piece that fits the lift car in no orientation is flagged and not driven', async () => {
    const sofa = box({ id: 'sofa', name: 'Sofa', w: 2200, d: 1400, h: 800, x: 2000, z: LIVING.z });
    const s = setup({ pieces: [sofa] }, cw());
    const out = await s.routes.movingDay('sofa');
    expect(out).toEqual({ stopped: CAR_FLAG });
    expect(s.panel.textContent).toContain(CAR_FLAG);
    expect(s.drive.enabled()).toBe(false);
    expect(s.drive.carrying()).toBeNull();
  });

  it('a piece that fits the lift car only on the diagonal is flagged before any drive and not driven', async () => {
    const pole = box({ id: 'pole', name: 'Mirror', w: 2100, d: 300, h: 1400, x: 2000, z: LIVING.z });
    const s = setup({ pieces: [pole] }, cw());
    const before = s.drive.pose();
    const out = await s.routes.movingDay('pole');
    expect(out).toEqual({ stopped: DIAGONAL_FLAG });
    expect(s.panel.textContent).toContain(DIAGONAL_FLAG);
    expect(s.panel.textContent).not.toContain(CAR_FLAG);
    expect(s.drive.enabled()).toBe(false);
    expect(s.drive.carrying()).toBeNull();
    expect(s.drive.pose()).toEqual(before);
    expect(s.worker.posted.filter((r) => r.home)).toHaveLength(0);
  });

  it('a sofa fits the car lengthwise but has no room to turn in a 2 m corridor: it says so and is not driven', async () => {
    const sofa = box({ id: 'sofa', name: 'Sofa', w: 2000, d: 900, h: 850, x: 3000, z: 5800 });
    const s = setup({ pieces: [sofa] }, cw());
    const out = await run(s, s.routes.movingDay('sofa'));
    expect(out).toEqual({ stopped: 'No room to turn out of the lift' });
    expect(s.drive.body()).toMatchObject({ key: 'carry', w: 900, d: 2000 });
    expect(s.drive.enabled()).toBe(false);
    expect(s.panel.textContent).toContain('No room to turn out of the lift');
  });

  it('a check for an older layout is dropped: a piece moved while checking stops the run', async () => {
    const tv = box({ id: 'tv', name: 'Shelf', w: 500, d: 400, h: 800, x: 2000, z: LIVING.z });
    const s = setup({ pieces: [tv] }, cw());
    s.worker.held = [];
    const p = s.routes.movingDay('tv');
    await vi.dynamicImportSettled();
    expect(s.worker.held).toHaveLength(1);
    s.store.set({ ...s.store.get(), pieces: [tv, box({ id: 'x', x: 8000, z: 5000 })] });
    s.worker.release([0]);
    expect(await p).toEqual({ stopped: 'Stopped: the layout changed while checking' });
    // the late reply changed nothing
    expect(s.panel.textContent).toContain('the layout changed');
    expect(s.drive.enabled()).toBe(false);
  });

  it('is unavailable on a plan without a lift car (the owner\'s flat alone)', async () => {
    const s = setup({ pieces: [box({ id: 'tv', x: 2000, z: LIVING.z })] });
    expect(await s.routes.movingDay('tv')).toEqual({ stopped: 'Moving day needs a lift: this plan has none' });
  });
});
