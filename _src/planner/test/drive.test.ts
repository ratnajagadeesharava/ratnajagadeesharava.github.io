import { describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { OrthographicCamera, Scene } from 'three/webgpu';
import { UNIT8 } from '../src/plan/unit8';
import { buildFitWorld, type FitWorld } from '../src/fit/fit';
import { doorHinge } from '../src/fit/fronts';
import type { Piece } from '../src/layout/types';
import type { Vec2 } from '../src/plan/types';
import { createStore } from '../src/layout/store';
import { defaultLayout } from '../src/layout/defaults';
import { bodyPoly, collides, driveWorld, overlapping, type Body, type DriveWorld, type Pose } from '../src/play/sweep';
import type { Solid } from '../src/fit/fit';
import { ARRIVE, BODY_PRESETS } from '../src/play/constants';
import { createDoorState } from '../src/play/doorState';
import { createFrontState } from '../src/play/frontState';
import { createCarMesh } from '../src/play/carMesh';
import { createDrive, DOOR_HINT, mainDoorInside, openFrontSolids, stepDrive } from '../src/play/drive';
import type { Viewer } from '../src/render/renderer';
import type { Pointer } from '../src/interact/pointer';

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];
const synth = (walls: Vec2[][]): FitWorld =>
  ({
    plan: { rooms: [] },
    walls: walls.map((poly, i) => ({ id: `w${i}`, poly })),
    swings: [],
    obstacles: [],
    outline: rect(-1e5, -1e5, 1e5, 1e5),
  }) as unknown as FitWorld;

const person: Body = { key: 'person', ...BODY_PRESETS.person, label: 'Person' };
const open = driveWorld(synth([]), [], []);
const turnDiff = (a: number, b: number) => Math.abs(((((b - a) % 360) + 540) % 360) - 180);

describe('stepDrive', () => {
  it('reaches a target 1 m ahead in about 0.67 s of 16 ms steps', () => {
    let pose: Pose = { x: 0, z: 0, yaw: 0 };
    const target = { x: 0, z: 1000, yaw: 0 };
    let t = 0;
    while (Math.hypot(target.x - pose.x, target.z - pose.z) > ARRIVE && t < 3000) {
      pose = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, person, open, 16).pose;
      t += 16;
    }
    expect(Math.hypot(target.x - pose.x, target.z - pose.z)).toBeLessThanOrEqual(ARRIVE);
    expect(t / 1000).toBeGreaterThan(0.6);
    expect(t / 1000).toBeLessThan(0.75);
    // arrived: further steps do not move it
    const again = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, person, open, 16).pose;
    expect(again).toEqual(pose);
  });

  it('turns toward a target behind the car', () => {
    let pose: Pose = { x: 0, z: 0, yaw: 0 };
    const target = { x: 0, z: -2000, yaw: 0 };
    pose = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, person, open, 16).pose;
    expect(turnDiff(pose.yaw, 180)).toBeLessThan(180);
    expect(Math.hypot(pose.x, pose.z)).toBeLessThan(1); // turns on the spot first
    for (let i = 0; i < 60; i++) pose = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, person, open, 16).pose;
    // now heading straight at the target (forward is (-sin yaw, cos yaw)) and closing in
    const bearing = (Math.atan2(-(target.x - pose.x), target.z - pose.z) * 180) / Math.PI;
    expect(turnDiff(pose.yaw, bearing)).toBeLessThan(1);
    expect(turnDiff(pose.yaw, 180)).toBeLessThan(10);
    expect(pose.z).toBeLessThan(-100);
  });

  it('drives with W/S and turns with A/D', () => {
    let pose: Pose = { x: 0, z: 0, yaw: 0 };
    pose = stepDrive({ pose, target: null, keys: { f: 1, turn: 0 } }, person, open, 100).pose;
    expect(pose.z).toBeCloseTo(150, 5);
    pose = stepDrive({ pose, target: null, keys: { f: 0, turn: 1 } }, person, open, 100).pose;
    expect(pose.yaw).toBeCloseTo(27, 5);
    pose = stepDrive({ pose, target: null, keys: { f: -1, turn: 0 } }, person, open, 100).pose;
    expect(pose.z).toBeLessThan(150);
  });

  it('stops at a wall with hit.kind wall', () => {
    const w = driveWorld(synth([rect(-2000, 800, 2000, 915)]), [], []);
    let pose: Pose = { x: 0, z: 0, yaw: 0 };
    const target = { x: 0, z: 2000, yaw: 0 };
    let hit: string | undefined;
    for (let i = 0; i < 200; i++) {
      const r = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, person, w, 16);
      pose = r.pose;
      hit ??= r.hit?.kind;
    }
    expect(hit).toBe('wall');
    expect(pose.z + person.d / 2).toBeLessThanOrEqual(800);
    expect(pose.z + person.d / 2).toBeGreaterThan(760);
  });

  it('never overlaps at a 100 ms frame on a dense random set of moves', () => {
    const w = driveWorld(
      synth([rect(-3000, -3000, 3000, -2885), rect(-3000, 2885, 3000, 3000), rect(-3000, -3000, -2885, 3000), rect(2885, -3000, 3000, 3000), rect(-200, -1500, -85, 1500), rect(800, 300, 1400, 700)]),
      [],
      [{ name: 'door', kind: 'leaf', polys: [rect(-1500, 900, -1460, 1800)], lo: 0, hi: 2100 }],
    );
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let pose: Pose = { x: 1500, z: -1500, yaw: 0 };
    expect(collides(person, pose, w)).toBeNull();
    for (let i = 0; i < 1500; i++) {
      const target = rnd() < 0.5 ? { x: rnd() * 6000 - 3000, z: rnd() * 6000 - 3000, yaw: 0 } : null;
      const keys = { f: Math.floor(rnd() * 3) - 1, turn: Math.floor(rnd() * 3) - 1 };
      pose = stepDrive({ pose, target, keys }, person, w, 100).pose;
      expect(collides(person, pose, w)).toBeNull();
    }
  });

  it('does not move at all while it overlaps something (a leaf on the car), and drives once it is gone', () => {
    const leaf = { name: 'door', kind: 'leaf' as const, polys: [rect(-500, -30, 500, 10)], lo: 0, hi: 2100 };
    const w = driveWorld(synth([]), [], [leaf]);
    const start: Pose = { x: 0, z: 0, yaw: 0 };
    let pose = start;
    for (const keys of [{ f: 1, turn: 0 }, { f: -1, turn: 1 }, { f: 0, turn: -1 }]) {
      const r = stepDrive({ pose, target: null, keys }, person, w, 100);
      expect(r.pose).toEqual(start);
      expect(r.hit?.kind).toBe('leaf');
    }
    pose = stepDrive({ pose, target: { x: 0, z: 2000, yaw: 0 }, keys: { f: 0, turn: 0 } }, person, w, 100).pose;
    expect(pose).toEqual(start);
    // the world changed (the leaf went away): it drives again
    pose = stepDrive({ pose, target: null, keys: { f: 1, turn: 0 } }, person, driveWorld(synth([]), [], []), 100).pose;
    expect(pose.z).toBeCloseTo(150, 5);
  });
});

describe('an overlapping car never moves (anti-goal #1)', () => {
  /** Random driving (100 ms frames, targets and keys) from an overlapping start: the car never moves. */
  function fuzz(w: DriveWorld, start: Pose, body: Body, n = 600) {
    expect(overlapping(body, start, w).solids.length).toBeGreaterThan(0);
    let pose = start;
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < n; i++) {
      const target = rnd() < 0.5 ? { x: rnd() * 6000 - 3000, z: rnd() * 6000 - 3000, yaw: 0 } : null;
      const keys = { f: Math.floor(rnd() * 3) - 1, turn: Math.floor(rnd() * 3) - 1 };
      pose = stepDrive({ pose, target, keys }, body, w, 100).pose;
      expect(pose).toEqual(start);
    }
    return pose;
  }

  it('a body too wide for a corridor never enters a new solid or digs deeper', () => {
    const walls = [rect(-515, -3000, -400, 3000), rect(400, -3000, 515, 3000), rect(-3000, 3000, 3000, 3115)];
    const w = driveWorld(synth(walls), [], [{ name: 'door', kind: 'leaf', polys: [rect(-1500, -800, -1460, 800)], lo: 0, hi: 2100 }]);
    const wide: Body = { key: 'custom', w: 1000, d: 450, h: 1000, label: 'Wide' };
    const end = fuzz(w, { x: 0, z: 0, yaw: 0 }, wide);
    // it never crossed either corridor wall sideways
    expect(Math.abs(end.x)).toBeLessThan(515);
  });

  it('a walled-in body stays walled in', () => {
    // inner 500 x 500: the 600-wide person overlaps the side walls
    const box = [rect(-350, -350, 350, -250), rect(-350, 250, 350, 350), rect(-350, -350, -250, 350), rect(250, -350, 350, 350)];
    const w = driveWorld(synth(box), [], []);
    const end = fuzz(w, { x: 0, z: 0, yaw: 0 }, person);
    expect(Math.abs(end.x)).toBeLessThan(350);
    expect(Math.abs(end.z)).toBeLessThan(350);
  });

  /**
   * The review's probe: a long thin body at yaw -40 whose front pokes through a thin solid, its
   * back-out blocked by a wall just behind its rear. Driving at a far target whose heading creeps
   * 0.02° a frame must never carry the body's centre to the far side.
   */
  function probe(thin: Solid, rearOverlaps: boolean) {
    const longBody: Body = { key: 'custom', w: 100, d: 2000, h: 1000, label: 'Long' };
    const start: Pose = { x: 0, z: -600, yaw: -40 };
    const rearMinZ = Math.min(...bodyPoly(longBody, start).map((v) => v.z));
    const rearTop = rearOverlaps ? rearMinZ + 10 : rearMinZ - 20;
    const rear: Solid = { name: 'rear wall', kind: 'wall', polys: [rect(-30000, rearTop - 115, 30000, rearTop)], lo: -1e9, hi: 1e9 };
    const w: DriveWorld = { solids: [thin, rear], outline: null };
    const o0 = overlapping(longBody, start, w);
    expect(o0.solids).toContain(thin);
    if (rearOverlaps) expect(o0.solids).toContain(rear);
    const sideOf = (s: Solid, p: Pose) => {
      const poly = s.polys[0]!;
      const cz = poly.reduce((a, v) => a + v.z, 0) / poly.length;
      return Math.sign(p.z - cz);
    };
    const sides = o0.solids.map((s) => sideOf(s, start));
    let pose = start;
    const frontMax0 = Math.max(...bodyPoly(longBody, start).map((v) => v.z));
    for (let k = 0; k < 600; k++) {
      const h = ((-40 + 0.02 * k) * Math.PI) / 180;
      const target = { x: pose.x - Math.sin(h) * 20000, z: pose.z + Math.cos(h) * 20000, yaw: 0 };
      pose = stepDrive({ pose, target, keys: { f: 0, turn: 0 } }, longBody, w, 16).pose;
      o0.solids.forEach((s, i) => expect(sideOf(s, pose)).toBe(sides[i]));
      // never deeper through the thin solid
      expect(Math.max(...bodyPoly(longBody, pose).map((v) => v.z))).toBeLessThanOrEqual(frontMax0 + 1e-6);
      for (const s of overlapping(longBody, pose, w).solids) expect(o0.solids).toContain(s);
      expect(pose).toEqual(start);
    }
    // keys too: forward, with a little turn
    for (let k = 0; k < 200; k++) {
      pose = stepDrive({ pose, target: null, keys: { f: 1, turn: k % 7 === 0 ? 1 : 0 } }, longBody, w, 16).pose;
      o0.solids.forEach((s, i) => expect(sideOf(s, pose)).toBe(sides[i]));
    }
  }

  it('probe: a thin wall poked through cannot be crossed by creeping rotation and forward driving', () => {
    probe({ name: 'wall', kind: 'wall', polys: [rect(-30000, 0, 30000, 115)], lo: -1e9, hi: 1e9 }, false);
  });
  it('probe: the same with the rear wall also overlapped (two-solid start)', () => {
    probe({ name: 'wall', kind: 'wall', polys: [rect(-30000, 0, 30000, 115)], lo: -1e9, hi: 1e9 }, true);
  });
  it('probe: a door leaf poked through cannot be crossed either', () => {
    probe({ name: 'door', kind: 'leaf', polys: [rect(-30000, 0, 30000, 40)], lo: 0, hi: 2100 }, false);
  });
  it('a body straddling a leaf stays put whichever way it is driven', () => {
    const leaf: Solid = { name: 'door', kind: 'leaf', polys: [rect(-2000, -20, 2000, 20)], lo: 0, hi: 2100 };
    fuzz({ solids: [leaf], outline: null }, { x: 0, z: -50, yaw: 0 }, person);
  });

  /** The round-2 review's doorway: a closed leaf between two jambs, a long body poking through. */
  it('review doorway: W with A/D, or the mouse, never gets a body through a closed door', () => {
    const solids: Solid[] = [
      { name: 'door', kind: 'leaf', polys: [rect(-450, 0, 450, 40)], lo: 0, hi: 2100 },
      { name: 'wall', kind: 'wall', polys: [rect(-5000, 0, -450, 115)], lo: -1e9, hi: 1e9 },
      { name: 'wall', kind: 'wall', polys: [rect(450, 0, 5000, 115)], lo: -1e9, hi: 1e9 },
    ];
    const w: DriveWorld = { solids, outline: null };
    for (const body of [
      { key: 'custom' as const, w: 100, d: 2000, h: 1000, label: 'Long' },
      { key: 'custom' as const, w: 300, d: 1800, h: 1000, label: 'Long' },
    ]) {
      const start: Pose = { x: 300, z: -200, yaw: 0 };
      expect(collides(body, start, w)).not.toBeNull();
      let pose = start;
      for (let i = 0; i < 300; i++) {
        pose = stepDrive({ pose, target: null, keys: { f: 1, turn: i % 4 === 0 ? 1 : i % 4 === 2 ? -1 : 0 } }, body, w, 16).pose;
        expect(pose).toEqual(start);
      }
      for (let i = 0; i < 300; i++) {
        pose = stepDrive({ pose, target: { x: 300 + i, z: 3000, yaw: 0 }, keys: { f: 0, turn: 0 } }, body, w, 16).pose;
        expect(pose).toEqual(start);
      }
    }
    // a person centred on a wall stub stays there too
    const stub: DriveWorld = { solids: [{ name: 'wall', kind: 'wall', polys: [rect(-30000, 0, 1000, 115)], lo: -1e9, hi: 1e9 }], outline: null };
    fuzz(stub, { x: 0, z: 57, yaw: 0 }, person);
  });

  it('place() into a spot that does not fit keeps the pose (no ring search), says so, and records no narrowest', () => {
    const s = setup();
    const h = doorHinge(UNIT8, 'door-main')!;
    // centred on the main door's wall, away from the opening: it stays exactly there
    const onWall = { x: h.hinge.x - h.closed.x * 1200 - h.open.x * 50, z: h.hinge.z - h.closed.z * 1200 - h.open.z * 50, yaw: 0 };
    s.drive.place(onWall);
    expect(s.drive.pose()).toEqual(onWall);
    expect(s.drive.blocked()).not.toBeNull();
    // a body wider than any room: no reachable free pose near the start
    s.drive.setBody({ key: 'custom', w: 9000, d: 9000, h: 1000, label: 'Huge' });
    expect(s.drive.blocked()).not.toBeNull();
    s.drive.enable(true);
    expect(s.hud.textContent).toContain("Doesn't fit here");
    s.key('keydown', 'KeyW');
    for (let i = 0; i < 5; i++) s.frame();
    expect(s.drive.blocked()).not.toBeNull();
    expect(s.drive.narrowest()).toBeNull();
    s.drive.setBody({ key: 'person', ...BODY_PRESETS.person, label: 'Person' });
    s.drive.resetRun();
    expect(s.drive.blocked()).toBeNull();
  });
});

describe('openFrontSolids', () => {
  it('ignores stale open ids: deleted pieces, sliding or no front, and the carried piece', () => {
    const world = buildFitWorld(UNIT8);
    const base = { name: 'Wardrobe', shape: 'box' as const, w: 1200, d: 600, h: 2000, color: '#888', x: 5029, z: 4865, rot: 0, elevation: 0, locked: false };
    const hinged: Piece = { ...base, id: 'h', front: { kind: 'hinged', leaves: 2 } };
    const sliding: Piece = { ...base, id: 's', front: { kind: 'sliding' } };
    const none: Piece = { ...base, id: 'n' };
    const open = new Set(['h', 's', 'n', 'gone']);
    const s = openFrontSolids(world, [hinged, sliding, none], open);
    expect(s.map((x) => x.kind)).toEqual(['front']);
    expect(s[0]!.polys.length).toBe(2);
    expect(openFrontSolids(world, [hinged], open, 'h')).toEqual([]);
    expect(openFrontSolids(world, [hinged], new Set())).toEqual([]);
  });
});

describe('carrying from the main door (review)', () => {
  const c = (() => {
    const h = doorHinge(UNIT8, 'door-main')!;
    return { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
  })();
  const piece = (w: number, d: number): Piece => ({ ...pieceA, id: 'P', name: 'Piece', w, d, h: 800, elevation: 0 });

  it('a long body starts far enough in that its back clears the door line', () => {
    const p = mainDoorInside(UNIT8, { w: 900, d: 2000 });
    expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeCloseTo(1060, 3);
    expect(Math.hypot(mainDoorInside(UNIT8, { w: 600, d: 450 }).x - c.x, mainDoorInside(UNIT8, { w: 600, d: 450 }).z - c.z)).toBeCloseTo(600, 3);
  });

  for (const [w, d] of [[900, 2000], [600, 1800], [1000, 2100]] as const)
    it(`a ${w} x ${d} piece carried (doors closed) starts free, and Reset puts it back there free`, () => {
      const s = setup([piece(w, d)]);
      expect(s.drive.carry('P')).toBe(true);
      expect(s.drive.blocked()).toBeNull();
      s.drive.resetRun();
      expect(s.drive.blocked()).toBeNull();
    });

  it('a piece that still does not fit at the door says so (the honest result stays)', () => {
    const s = setup([piece(1600, 2000)]);
    s.drive.carry('P', { lengthwise: true });
    s.drive.enable(true);
    expect(s.drive.blocked()).not.toBeNull();
    expect(s.hud.textContent).toContain("Doesn't fit here");
  });
});

describe('doors while driving (review)', () => {
  const down = (s: ReturnType<typeof setup>, x: number, y: number) =>
    (s.viewer.dom as unknown as EventTarget).dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y }));

  it('a click on a door leaf opens that door instead of steering the car', () => {
    const toggled: string[] = [];
    const s = setup([pieceA], { pickDoor: (ev) => (ev.clientX === 1 ? 'door-master' : null), toggleDoor: (id) => void toggled.push(id) });
    s.drive.enable(true);
    const before = s.drive.pose();
    down(s, 1, 1);
    for (let i = 0; i < 10; i++) s.frame();
    expect(toggled).toEqual(['door-master']);
    expect(s.drive.pose()).toEqual(before);
    // anywhere else still steers (looking straight down at a point 1 m ahead)
    const cam = s.viewer.camera();
    const r = (before.yaw * Math.PI) / 180;
    const ahead = { x: before.x - Math.sin(r) * 1000, z: before.z + Math.cos(r) * 1000 };
    cam.position.set(ahead.x / 1000, 10, ahead.z / 1000);
    cam.up.set(0, 0, -1);
    cam.lookAt(ahead.x / 1000, 0, ahead.z / 1000);
    cam.updateMatrixWorld();
    down(s, 500, 500);
    for (let i = 0; i < 10; i++) s.frame();
    expect(toggled).toEqual(['door-master']);
    expect(s.drive.pose()).not.toEqual(before);
  });

  it('driving into a closed door says how to open it', () => {
    const s = setup([pieceA], { pickDoor: () => null, toggleDoor: () => {} });
    s.drive.enable(true);
    const p = s.drive.pose();
    // turn round to face the closed main door
    s.drive.place({ ...p, yaw: p.yaw + 180 });
    expect(s.drive.blocked()).toBeNull();
    s.key('keydown', 'KeyW');
    for (let i = 0; i < 60; i++) s.frame();
    expect(s.hud.textContent).toContain('Closed door — click it to open');
    expect(DOOR_HINT).toBe('Closed door — click it to open');
    // once the door is open the hint goes
    s.key('keyup', 'KeyW');
    s.doors.toggle('door-main', []);
    for (let i = 0; i < 40; i++) s.doors.tick(16);
    expect(s.hud.textContent).not.toContain('Closed door');
  });
});

describe('car mesh', () => {
  it('draws the footprint outline as line segments (WebGPU has no LineLoop): four closed edges', () => {
    const car = createCarMesh();
    const kinds: string[] = [];
    car.root.traverse((o) => void kinds.push(o.type));
    expect(kinds).not.toContain('LineLoop');
    let seg: { geometry: { getAttribute(n: string): { count: number; getX(i: number): number; getZ(i: number): number } } } | null = null;
    car.root.traverse((o) => {
      if (o.type === 'LineSegments') seg = o as unknown as typeof seg;
    });
    const pos = seg!.geometry.getAttribute('position');
    expect(pos.count).toBe(8);
    // each segment ends where the next starts, and the last returns to the first corner
    for (let i = 0; i < 4; i++) {
      const j = ((i + 1) % 4) * 2;
      expect([pos.getX(i * 2 + 1), pos.getZ(i * 2 + 1)]).toEqual([pos.getX(j), pos.getZ(j)]);
    }
    car.dispose();
  });
});

describe('mainDoorInside', () => {
  it('is 600 mm inside the main door, facing in, and free', () => {
    const p = mainDoorInside(UNIT8);
    const h = doorHinge(UNIT8, 'door-main')!;
    const c = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
    expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeCloseTo(600, 3);
    // forward (local +z) points along the door's open direction
    const r = (p.yaw * Math.PI) / 180;
    expect(-Math.sin(r) * h.open.x + Math.cos(r) * h.open.z).toBeCloseTo(1, 6);
    const w = driveWorld(buildFitWorld(UNIT8), [], []);
    expect(collides(person, p, w)).toBeNull();
  });
});

/** A viewer stand-in: counts holds, runs frame callbacks on demand. */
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
    controls,
    frame: (dt = 16) => frameFns.forEach((f) => f(dt)),
    setView: (x: string) => {
      view = x;
      viewFns.forEach((f) => f(x));
    },
  };
}

const pieceA: Piece = {
  id: 'A', name: 'Armchair', shape: 'box', w: 800, d: 700, h: 900, color: '#888',
  x: 5029, z: 4865, rot: 0, elevation: 300, locked: false,
};

function setup(pieces: Piece[] = [pieceA], extra: Partial<Parameters<typeof createDrive>[0]> = {}) {
  const stub = viewerStub();
  const store = createStore({ ...defaultLayout('Plan A', FLOOR), pieces });
  const win = new EventTarget();
  const hud = { textContent: '', hidden: true } as unknown as HTMLElement;
  let enabledPointer = true;
  const doors = createDoorState(UNIT8);
  const pointer = { setEnabled: (on: boolean) => (enabledPointer = on), selected: () => 'A', select() {}, onSelect: () => () => {} } as unknown as Pointer;
  const announce = { textContent: '' } as unknown as HTMLElement;
  let said = 0;
  Object.defineProperty(announce, 'textContent', { get: () => (announce as unknown as { t: string }).t ?? '', set: (v: string) => { said++; (announce as unknown as { t: string }).t = v; } });
  const drive = createDrive({
    viewer: stub.viewer,
    store,
    world: buildFitWorld(UNIT8),
    pointer,
    doors,
    fronts: createFrontState(),
    hud,
    announce,
    win,
    ...extra,
  });
  const key = (type: string, code: string) => win.dispatchEvent(Object.assign(new Event(type), { code, key: code }));
  return { ...stub, store, drive, doors, win, hud, announce, said: () => said, key, pointerOn: () => enabledPointer };
}

describe('createDrive', () => {
  it('the HUD says how to get out when stuck, and the live region speaks only when that changes', () => {
    const s = setup();
    s.drive.enable(true);
    const h = doorHinge(UNIT8, 'door-main')!;
    const onWall = { x: h.hinge.x - h.closed.x * 1200 - h.open.x * 50, z: h.hinge.z - h.closed.z * 1200 - h.open.z * 50, yaw: 0 };
    const before = s.said();
    s.drive.place(onWall);
    expect(s.hud.textContent).toContain("Doesn't fit here: outside the flat. Reset or change the body");
    expect(s.announce.textContent).toBe("Doesn't fit here: outside the flat. Reset or change the body");
    const n = s.said();
    expect(n).toBe(before + 1);
    // frames and HUD refreshes while still stuck say nothing new
    s.key('keydown', 'KeyW');
    for (let i = 0; i < 5; i++) s.frame();
    s.store.set({ ...s.store.get() });
    expect(s.said()).toBe(n);
    s.drive.resetRun();
    expect(s.announce.textContent).toBe('The car is free');
    expect(s.said()).toBe(n + 1);
  });

  it('carry lengthwise makes the body the piece turned a quarter, and follows a resize', () => {
    const s = setup();
    expect(s.drive.carry('A', { lengthwise: true })).toBe(true);
    expect(s.drive.body()).toMatchObject({ key: 'carry', w: 700, d: 800, h: 900 });
    s.store.set({ ...s.store.get(), pieces: s.store.get().pieces.map((p) => (p.id === 'A' ? { ...p, w: 600 } : p)) });
    expect(s.drive.body()).toMatchObject({ w: 600, d: 700 });
    // a plain carry is the piece as it stands
    s.drive.carry('A');
    expect(s.drive.body()).toMatchObject({ w: 600, d: 700 });
  });

  it('carry falls back to person when the carried piece goes away', () => {
    const s = setup();
    expect(s.drive.body().key).toBe('person');
    expect(s.drive.carry('A')).toBe(true);
    expect(s.drive.body()).toMatchObject({ key: 'carry', w: 800, d: 700, h: 900 });
    s.store.set({ ...s.store.get(), pieces: [] });
    expect(s.drive.body().key).toBe('person');
    // undo brings A back, but the body stays person (no ghost carry)
    s.store.undo();
    expect(s.drive.body().key).toBe('person');
    // reset (layout switch) without A also falls back
    s.drive.carry('A');
    s.store.reset({ ...defaultLayout('Plan A', FLOOR), pieces: [] });
    expect(s.drive.body().key).toBe('person');
    // undo of the add that made A
    const s2 = setup();
    s2.store.reset({ ...defaultLayout('Plan A', FLOOR), pieces: [] });
    s2.store.set({ ...s2.store.get(), pieces: [pieceA] });
    s2.drive.carry('A');
    s2.store.undo();
    expect(s2.drive.body().key).toBe('person');
  });

  it('holds are released on enable(false) mid-motion, on a view change and when the car stops', () => {
    const s = setup();
    s.drive.enable(true);
    expect(s.pointerOn()).toBe(false);
    expect(s.controls.mouseButtons.LEFT).not.toBe(0);
    s.key('keydown', 'KeyW');
    expect(s.viewer.holds()).toBe(1);
    s.frame();
    s.frame();
    expect(s.viewer.holds()).toBe(1);
    s.drive.enable(false);
    expect(s.viewer.holds()).toBe(0);
    expect(s.pointerOn()).toBe(true);
    expect(s.controls.mouseButtons.LEFT).toBe(0);

    // a view change mid-motion
    s.drive.enable(true);
    s.key('keydown', 'KeyW');
    s.frame();
    expect(s.viewer.holds()).toBe(1);
    s.setView('orbit');
    expect(s.viewer.holds()).toBe(0);
    expect(s.drive.enabled()).toBe(true);

    // released after 2 still frames
    s.key('keydown', 'KeyD');
    s.frame();
    s.key('keyup', 'KeyD');
    s.frame();
    s.frame();
    s.frame();
    expect(s.viewer.holds()).toBe(0);

    // Walk turns Drive off; Esc too
    s.setView('walk');
    expect(s.drive.enabled()).toBe(false);
    s.drive.enable(true);
    s.key('keydown', 'Escape');
    expect(s.drive.enabled()).toBe(false);
    expect(s.viewer.holds()).toBe(0);
    s.drive.dispose();
    expect(s.viewer.holds()).toBe(0);
  });

  it('a door closed while the car stands in its swing stops at the car (P10a)', () => {
    const s = setup();
    const h = doorHinge(UNIT8, 'door-master')!;
    s.doors.toggle('door-master', []);
    for (let i = 0; i < 40; i++) s.doors.tick(16);
    expect(s.doors.angle('door-master')).toBe(90);
    s.drive.setBody({ key: 'vacuum', ...BODY_PRESETS.vacuum, label: 'Robot vacuum' });
    const dir = { x: (h.closed.x + h.open.x) / Math.SQRT2, z: (h.closed.z + h.open.z) / Math.SQRT2 };
    // facing out of the wedge between the wall and the leaf (forward is (-sin yaw, cos yaw))
    const yaw = (Math.atan2(-dir.x, dir.z) * 180) / Math.PI;
    s.drive.place({ x: h.hinge.x + dir.x * h.width * 0.6, z: h.hinge.z + dir.z * h.width * 0.6, yaw });
    s.drive.enable(true);
    expect(s.drive.blocked()).toBeNull();
    s.doors.toggle('door-master', []);
    for (let i = 0; i < 40; i++) s.doors.tick(100);
    expect(s.doors.angle('door-master')).toBeGreaterThan(0);
    expect(s.drive.blocked()).toBeNull();
    // and the car is not stuck: it drives on out of the wedge
    const before = s.drive.pose();
    s.key('keydown', 'KeyW');
    s.frame(100);
    expect(s.drive.pose()).not.toEqual(before);
  });

  it('records the narrowest gap only while moving, and resetRun clears it', () => {
    const s = setup();
    s.drive.enable(true);
    expect(s.drive.narrowest()).toBeNull();
    s.key('keydown', 'KeyW');
    for (let i = 0; i < 10; i++) s.frame();
    s.key('keyup', 'KeyW');
    const n = s.drive.narrowest();
    expect(n).not.toBeNull();
    expect(n!.width).toBeGreaterThan(600);
    expect(s.hud.textContent).toContain('Narrowest so far');
    s.drive.resetRun();
    expect(s.drive.narrowest()).toBeNull();
  });
});
