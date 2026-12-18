import { describe, expect, it } from 'vitest';
import { BoxGeometry, type InstancedMesh, Mesh, MeshBasicNodeMaterial, OrthographicCamera, type Object3D } from 'three/webgpu';
import { FLOOR } from '../src/plan/floor';
import { UNIT8 } from '../src/plan/unit8';
import { doorHinge } from '../src/fit/fronts';
import { createDoorState } from '../src/play/doorState';
import { attachWalkDoorPick, createDoorLeaves } from '../src/render/doors';
import { WALK_PICK } from '../src/views/views';
import { resolveMove, walkWorld, withSolids } from '../src/views/walkCollision';
import { flatOutline, wallFootprints } from '../src/plan/derive';
import type { Viewer } from '../src/render/renderer';

const M = 1 / 1000;
const h = doorHinge(UNIT8, 'door-master')!;
/** Middle of the closed leaf (plan mm). */
const mid = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };

/** A top-down camera centred on the closed leaf: screen (500, 500) looks straight down at it. */
function topViewer(cam = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100)) {
  cam.up.set(0, 0, -1);
  cam.position.set(mid.x * M, 40, mid.z * M);
  cam.lookAt(mid.x * M, 0, mid.z * M);
  cam.updateMatrixWorld();
  return {
    dom: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) },
    camera: () => cam,
    requestRender() {},
  } as unknown as Viewer;
}

function slab(y: number): Mesh {
  const m = new Mesh(new BoxGeometry(1, 0.05, 1), new MeshBasicNodeMaterial());
  m.position.set(mid.x * M, y, mid.z * M);
  m.updateMatrixWorld();
  return m;
}

describe('door leaf picking', () => {
  it('picks the leaf under the pointer', () => {
    const doors = createDoorState(UNIT8);
    const leaves = createDoorLeaves(topViewer(), UNIT8, doors);
    leaves.root.updateMatrixWorld(true);
    expect(leaves.pick({ clientX: 500, clientY: 500 })).toBe('door-master');
  });

  it('a piece or wall nearer the eye hides the leaf; one behind it does not', () => {
    const doors = createDoorState(UNIT8);
    let occluders: Object3D[] = [slab(2.5)];
    const leaves = createDoorLeaves(topViewer(), UNIT8, doors, () => occluders);
    leaves.root.updateMatrixWorld(true);
    expect(leaves.pick({ clientX: 500, clientY: 500 })).toBeNull();
    occluders = [slab(0.5)];
    expect(leaves.pick({ clientX: 500, clientY: 500 })).toBe('door-master');
  });
});

describe('Walk: clicks and taps on leaves', () => {
  function setup(viewOf: () => string) {
    const stage = new EventTarget();
    const toggled: string[] = [];
    const walls: unknown[] = [];
    const viewer = { ...topViewer(), view: viewOf } as unknown as Viewer;
    attachWalkDoorPick(stage, viewer, (ev) => (ev.clientX === 500 && ev.clientY === 500 ? 'door-master' : null), (id) => toggled.push(id));
    // the wall picker listens (bubbling) on the same element and skips handled picks
    stage.addEventListener(WALK_PICK, (ev) => {
      if (!ev.defaultPrevented) walls.push(1);
    });
    return { stage, toggled, walls };
  }

  it('the centre-dot click on a leaf toggles the door instead of picking a wall', () => {
    const { stage, toggled, walls } = setup(() => 'walk');
    stage.dispatchEvent(new CustomEvent(WALK_PICK, { detail: null, cancelable: true }));
    expect(toggled).toEqual(['door-master']);
    expect(walls).toHaveLength(0);
  });

  it('a tap away from any leaf still picks the wall', () => {
    const { stage, toggled, walls } = setup(() => 'walk');
    stage.dispatchEvent(new CustomEvent(WALK_PICK, { detail: { clientX: 10, clientY: 10 }, cancelable: true }));
    expect(toggled).toEqual([]);
    expect(walls).toHaveLength(1);
  });
});

describe('Walk collision with door leaves', () => {
  const base = walkWorld(
    [...wallFootprints(UNIT8).map((w) => w.poly), ...UNIT8.obstacles.filter((o) => o.height > 0).map((o) => o.poly)],
    flatOutline(UNIT8),
  );
  // stand 700 mm out on the open side and walk straight through the doorway
  const from = { x: mid.x + h.open.x * 700, z: mid.z + h.open.z * 700 };
  const delta = { x: -h.open.x * 1400, z: -h.open.z * 1400 };
  const crossed = (p: { x: number; z: number }) => (p.x - mid.x) * h.open.x + (p.z - mid.z) * h.open.z < -300;

  it('a closed leaf stops the walker; a fully open door lets it through', () => {
    const doors = createDoorState(UNIT8);
    const leafPolys = () => doors.leaves(UNIT8).flatMap((s) => s.polys);
    expect(crossed(resolveMove(from, delta, withSolids(base, leafPolys())))).toBe(false);
    doors.toggle('door-master', []);
    doors.tick(1000);
    expect(crossed(resolveMove(from, delta, withSolids(base, leafPolys())))).toBe(true);
  });

  it('a walk pick outside Walk does nothing', () => {
    const { stage, toggled } = setupOutside();
    stage.dispatchEvent(new CustomEvent(WALK_PICK, { detail: null, cancelable: true }));
    expect(toggled).toEqual([]);
  });
});

function setupOutside() {
  const stage = new EventTarget();
  const toggled: string[] = [];
  const viewer = { ...topViewer(), view: () => 'orbit' } as unknown as Viewer;
  attachWalkDoorPick(stage, viewer, () => 'door-master', (id) => toggled.push(id));
  return { stage, toggled };
}

describe('door leaves drawn as instances', () => {
  const instanced = (root: Object3D) => {
    const out: InstancedMesh[] = [];
    root.traverse((o) => {
      if ((o as Mesh).isMesh) out.push(o as InstancedMesh);
    });
    return out;
  };

  it('the whole floor draws its leaves in a few instanced meshes that cast shadows', () => {
    const doors = createDoorState(FLOOR);
    const leaves = createDoorLeaves(topViewer(), FLOOR, doors);
    const ms = instanced(leaves.root);
    expect(doors.ids().length).toBeGreaterThan(40);
    expect(ms.length).toBeLessThanOrEqual(8);
    for (const m of ms) {
      expect(m.isInstancedMesh).toBe(true);
      expect(m.castShadow && m.receiveShadow).toBe(true);
    }
    expect(ms.reduce((s, m) => s + m.count, 0)).toBe(doors.ids().length);
  });

  it("a leaf's instance matrix follows its door angle", () => {
    const doors = createDoorState(UNIT8);
    const leaves = createDoorLeaves(topViewer(), UNIT8, doors);
    const dir = () => {
      const m = leaves.matrixOf('door-master')!;
      const e = m.elements;
      return { x: e[0]!, z: e[2]!, px: e[12]!, pz: e[14]! };
    };
    const closed = dir();
    expect(closed.x).toBeCloseTo(h.closed.x, 6);
    expect(closed.z).toBeCloseTo(h.closed.z, 6);
    expect(closed.px).toBeCloseTo(h.hinge.x * M, 6);
    expect(closed.pz).toBeCloseTo(h.hinge.z * M, 6);
    doors.toggle('door-master', []);
    doors.tick(1000);
    leaves.sync();
    const a = (doors.angle('door-master') * Math.PI) / 180;
    expect(a).toBeGreaterThan(1);
    const open = dir();
    expect(open.x).toBeCloseTo(Math.cos(a) * h.closed.x + Math.sin(a) * h.open.x, 6);
    expect(open.z).toBeCloseTo(Math.cos(a) * h.closed.z + Math.sin(a) * h.open.z, 6);
  });

  it('picks an open leaf where it now stands, not where it was closed', () => {
    const doors = createDoorState(UNIT8);
    const leaves = createDoorLeaves(topViewer(), UNIT8, doors);
    doors.toggle('door-master', []);
    doors.tick(1000);
    leaves.sync();
    leaves.root.updateMatrixWorld(true);
    // the closed leaf's middle is now empty
    expect(leaves.pick({ clientX: 500, clientY: 500 })).toBeNull();
    // the middle of the open leaf, on screen: 100 px per metre, plan z down the screen
    const a = (doors.angle('door-master') * Math.PI) / 180;
    const ux = Math.cos(a) * h.closed.x + Math.sin(a) * h.open.x;
    const uz = Math.cos(a) * h.closed.z + Math.sin(a) * h.open.z;
    const p = { x: h.hinge.x + (ux * h.width) / 2, z: h.hinge.z + (uz * h.width) / 2 };
    expect(leaves.pick({ clientX: 500 + (p.x - mid.x) / 10, clientY: 500 + (p.z - mid.z) / 10 })).toBe('door-master');
  });
});
