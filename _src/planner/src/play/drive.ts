/**
 * Drive mode: a body-sized car steered to the cursor's floor point (mouse), a dragged finger
 * (touch) or W/S/A/D (arrows too, while driving). It collides with exactly the fit solids
 * (shared collectSolids), plus every door leaf where it stands (fully open ones too) and open
 * front zones. While driving, a click on a door leaf opens or closes that door instead of
 * steering; a leaf that would meet the car stops at it.
 *
 * The car is session state: its pose never goes into the Layout. While it moves or settles,
 * one viewer hold keeps frames coming; the hold is released once the pose has not changed for
 * 2 frames, and always on enable(false), a view change and dispose().
 *
 * play(path) follows a route: it turns on the spot to face each point and drives straight to it,
 * opening each closed door on the way as the car comes near, under its own hold until it ends.
 */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import { collectSolids, type FitWorld, type Solid } from '../fit/fit';
import { doorHinge, leafPoly } from '../fit/fronts';
import { convexOverlap } from '../fit/geometry';
import type { Pointer } from '../interact/pointer';
import type { Store } from '../layout/store';
import type { Piece } from '../layout/types';
import { lobbyPoint, mainDoorOutside } from '../plan/floor/core';
import type { Plan, Vec2 } from '../plan/types';
import type { Viewer } from '../render/renderer';
import { createCarMesh } from './carMesh';
import { ARRIVE, BODY_LABELS, BODY_PRESETS, CAR_SPEED, CAR_TURN, SUBSTEP } from './constants';
import { holdLatch, roomName, type DoorState } from './doorState';
import type { FrontState } from './frontState';
import { bodyText, hudText, type Narrowest } from './hud';
import { bodyPoly, collides, driveWorld, moveBody, sideGaps, type Body, type DriveWorld, type Pose } from './sweep';
import { createTrail } from './trail';

export type { Body, Pose } from './sweep';

const M = 1 / 1000;
const DEG = 180 / Math.PI;
const INSIDE = 600;
/** How far (mm) a long body's back starts inside the main door line. */
const DOOR_CLEAR = 60;
/** The HUD's word when the car runs into a door that is not fully open. */
export const DOOR_HINT = 'Closed door — click it to open';
/** Frames without a pose change before the hold is released. */
const SETTLE_FRAMES = 2;

export interface Drive {
  enable(on: boolean): void;
  enabled(): boolean;
  setBody(b: Body): void;
  body(): Body;
  /**
   * Carry a piece: the body becomes its W x D x H (band [0, h]) and it leaves the solids. False
   * if there is no such piece. `lengthwise` carries it long side first (body W x D = its short x
   * long side), as through a door.
   */
  carry(id: string | null, opts?: { lengthwise?: boolean }): boolean;
  pose(): Pose;
  narrowest(): Narrowest | null;
  /** The solid the car overlaps where it stands (it was placed where it does not fit), or null. */
  blocked(): string | null;
  /** Clears the trail and the narrowest gap, and puts the car back at the start. */
  resetRun(): void;
  place(p: Pose): void;
  /** The carried piece's id, or null. */
  carrying(): string | null;
  /**
   * Drives the path from its first point (Drive turns on). Ends 'arrived', or stopped with the
   * reason: "Stuck at <name>", "<Room> door can only open <n>°", or "Stopped" (Esc, a view or
   * layout change, the user steering, another play).
   */
  play(path: Vec2[]): Promise<PlayResult>;
  /** Runs after enable, body, carry and run changes (panel readouts). */
  onChange(fn: () => void): () => void;
  dispose(): void;
}

export type PlayResult = 'arrived' | { stopped: string };

export interface DriveContext {
  viewer: Viewer;
  store: Store;
  world: FitWorld;
  pointer: Pointer;
  doors: DoorState;
  fronts: FrontState;
  hud: HTMLElement;
  /** A visually hidden live region: says when the car gets stuck or free (not every frame). */
  announce?: HTMLElement;
  /** The door leaf under a click, or null: while driving, a click on a leaf opens or closes it. */
  pickDoor?: (ev: { clientX: number; clientY: number }) => string | null;
  /** Opens or closes a door (main's toggle: it flashes a leaf that stops short). */
  toggleDoor?: (id: string) => void;
  /** Where key and blur events are heard; defaults to window (tests pass a stand-in). */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

export const presetBody = (key: keyof typeof BODY_PRESETS): Body => ({ key, ...BODY_PRESETS[key], label: BODY_LABELS[key] });

const norm = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
const shortestTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;
const yawToward = (dx: number, dz: number) => Math.atan2(-dx, dz) * DEG;

/**
 * Inside the main door, facing into the flat (forward is local +z: (-sin yaw, cos yaw)): 600 mm
 * in, or further for a long body, so that its back stays DOOR_CLEAR inside the door line (a
 * carried piece starts clear of the closed door and the wall, not stuck in them).
 */
export function mainDoorInside(plan: Plan, body?: Pick<Body, 'w' | 'd'>): Pose {
  const exterior = (wallId: string) => plan.walls.find((w) => w.id === wallId)?.exterior;
  const o =
    plan.openings.find((x) => x.id === (plan.flats.find((f) => f.id === 'own')?.entry ?? 'door-main') && x.swing) ??
    plan.openings.find((x) => x.kind === 'door' && x.swing && exterior(x.wallId));
  const h = o ? doorHinge(plan, o.id) : null;
  if (!h) return { x: 0, z: 0, yaw: 0 };
  const c = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
  const inside = Math.max(INSIDE, (body?.d ?? 0) / 2 + DOOR_CLEAR);
  return { x: c.x + h.open.x * inside, z: c.z + h.open.z * inside, yaw: yawToward(h.open.x, h.open.z) };
}

/**
 * One frame of driving. Keys win over the target. Towards a target the car turns at CAR_TURN
 * and moves at CAR_SPEED scaled by how well it faces the target (on the spot when it faces
 * away); it stops within ARRIVE. A car that overlaps anything (placed where it does not fit, a
 * piece moved or a front opened onto it) does not move at all: it can never pass through a
 * solid. Reset, another body, or moving the thing away frees it (the world is re-checked
 * every frame).
 */
export function stepDrive(
  state: { pose: Pose; target: Pose | null; keys: { f: number; turn: number } },
  body: Body,
  w: DriveWorld,
  dtMs: number,
): { pose: Pose; hit: Solid | null } {
  const { target, keys } = state;
  const dt = dtMs / 1000;
  const start = state.pose;
  const inside = collides(body, start, w);
  if (inside) return { pose: start, hit: inside };
  const hit: Solid | null = null;

  let next: Pose | null = null;
  if (keys.f || keys.turn) {
    const yaw = start.yaw + keys.turn * CAR_TURN * dt;
    const r = yaw / DEG;
    const dist = keys.f * CAR_SPEED * dt;
    next = { x: start.x - Math.sin(r) * dist, z: start.z + Math.cos(r) * dist, yaw };
  } else if (target) {
    const dx = target.x - start.x;
    const dz = target.z - start.z;
    const dist = Math.hypot(dx, dz);
    if (dist > ARRIVE) {
      const diff = shortestTurn(start.yaw, yawToward(dx, dz));
      const maxTurn = CAR_TURN * dt;
      const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
      const err = Math.abs(diff - turn) / DEG;
      const along = err >= Math.PI / 2 ? 0 : Math.min(CAR_SPEED * dt * Math.cos(err), dist);
      const yaw = start.yaw + turn;
      const r = yaw / DEG;
      next = { x: start.x - Math.sin(r) * along, z: start.z + Math.cos(r) * along, yaw };
    }
  }
  if (!next) return { pose: start, hit };
  next = { ...next, yaw: norm(next.yaw) };
  const r = moveBody(body, start, next, w);
  return { pose: { ...r.pose, yaw: norm(r.pose.yaw) }, hit: r.hit ?? hit };
}

/**
 * One frame of following `path` from point `k`: turn on the spot to face the point, then drive
 * straight onto it (stepDrive with keys, so it collides exactly as hand driving does), and on to
 * the next while time is left. k === path.length once the last point is reached.
 */
export function stepPath(pose: Pose, path: Vec2[], k: number, body: Body, w: DriveWorld, dtMs: number): { pose: Pose; k: number; hit: Solid | null } {
  let t = dtMs;
  for (let guard = 0; t > 1e-6 && k < path.length && guard < 16; guard++) {
    const p = path[k]!;
    const dx = p.x - pose.x;
    const dz = p.z - pose.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) {
      k++;
      continue;
    }
    const want = norm(yawToward(dx, dz));
    const diff = shortestTurn(pose.yaw, want);
    const turning = Math.abs(diff) > 1e-6;
    const need = (turning ? Math.abs(diff) / CAR_TURN : dist / CAR_SPEED) * 1000;
    const tt = Math.min(t, need);
    const r = stepDrive({ pose, target: null, keys: turning ? { f: 0, turn: Math.sign(diff) } : { f: 1, turn: 0 } }, body, w, tt);
    if (r.hit) return { pose: r.pose, k, hit: r.hit };
    t -= tt;
    pose = r.pose;
    // a finished turn or leg lands exactly (the float error is far below a millimetre)
    if (tt === need) {
      if (turning) pose = { ...pose, yaw: want };
      else {
        pose = { ...pose, x: p.x, z: p.z };
        k++;
      }
    }
  }
  return { pose, k, hit: null };
}

/** Body poses along a path every SUBSTEP, plus turns on the spot at its points; s = distance along. */
export function pathPoses(path: Vec2[]): { s: number; pose: Pose }[] {
  const out: { s: number; pose: Pose }[] = [];
  let s = 0;
  let yaw: number | null = null;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    const y = yawToward(b.x - a.x, b.z - a.z);
    if (yaw !== null) {
      const d = shortestTurn(yaw, y);
      const n = Math.ceil(Math.abs(d) / 10);
      for (let j = 1; j < n; j++) out.push({ s, pose: { x: a.x, z: a.z, yaw: yaw + (d * j) / n } });
    }
    yaw = y;
    const n = Math.max(1, Math.ceil(len / SUBSTEP));
    for (let j = 0; j <= n; j++) out.push({ s: s + (len * j) / n, pose: { x: a.x + ((b.x - a.x) * j) / n, z: a.z + ((b.z - a.z) * j) / n, yaw: y } });
    s += len;
  }
  return out;
}

/** How far before a door's swing the car asks it to open (it waits there while the leaf moves). */
const DOOR_AHEAD = 300;
/** Slack on the near-the-door prefilter (mm). */
const LEAF_PAD = 50;

/**
 * The doors a path goes through (its body meets the closed leaf), each with the distance along
 * the path at which to open it: DOOR_AHEAD before the body first meets any of the leaf's swing.
 */
export function pathDoors(plan: Plan, ids: string[], body: Body, poses: { s: number; pose: Pose }[]): { id: string; at: number }[] {
  const out: { id: string; at: number }[] = [];
  const R = Math.hypot(body.w, body.d) / 2;
  for (const id of ids) {
    const h = doorHinge(plan, id);
    if (!h) continue;
    const near = poses.filter((p) => Math.hypot(p.pose.x - h.hinge.x, p.pose.z - h.hinge.z) <= h.width + R + LEAF_PAD);
    const closed = leafPoly(h, 0);
    if (!near.some((p) => convexOverlap(bodyPoly(body, p.pose), closed))) continue;
    const swing = Array.from({ length: 19 }, (_, i) => leafPoly(h, i * 5));
    const first = near.find((p) => {
      const b = bodyPoly(body, p.pose);
      return swing.some((l) => convexOverlap(b, l));
    });
    out.push({ id, at: (first?.s ?? 0) - DOOR_AHEAD });
  }
  return out;
}

/**
 * How far door `id`'s leaf gets from angle `from` towards `to` (checked every 1°, so a slow
 * frame cannot jump over anything) before it would overlap one of `blockers`; it stops at the
 * last free step. Blockers the leaf already overlaps where it stands are ignored.
 */
export function leafReach(plan: Plan, id: string, from: number, to: number, blockers: Vec2[][]): number {
  const h = doorHinge(plan, id);
  if (!h || from === to) return to;
  const here = leafPoly(h, from);
  const live = blockers.filter((p) => !convexOverlap(here, p));
  if (!live.length) return to;
  const n = Math.ceil(Math.abs(to - from));
  let ok = from;
  for (let k = 1; k <= n; k++) {
    const a = from + ((to - from) * k) / n;
    const leaf = leafPoly(h, a);
    if (live.some((p) => convexOverlap(leaf, p))) return ok;
    ok = a;
  }
  return to;
}

/**
 * Zones of the open fronts. Only pieces that still exist and still have a hinged or drawer front
 * count: FrontState can hold stale ids (front changed to sliding or removed, piece deleted).
 */
export function openFrontSolids(world: FitWorld, pieces: Piece[], open: Set<string>, exclude: string | null = null): Solid[] {
  const live = pieces.filter((p) => open.has(p.id) && p.id !== exclude && p.front && p.front.kind !== 'sliding');
  if (!live.length) return [];
  return collectSolids(world, live, { openFronts: new Set(live.map((p) => p.id)) }).filter((s) => s.kind === 'front');
}

type Buttons = { LEFT?: unknown; MIDDLE?: unknown; RIGHT?: unknown };
type Touches = { ONE?: unknown; TWO?: unknown };
type Remappable = { mouseButtons?: Buttons; touches?: Touches };

const KEY_F: Record<string, number> = { KeyW: 1, ArrowUp: 1, KeyS: -1, ArrowDown: -1 };
const KEY_TURN: Record<string, number> = { KeyA: -1, ArrowLeft: -1, KeyD: 1, ArrowRight: 1 };

function isEditable(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

export function createDrive(ctx: DriveContext): Drive {
  const { viewer, store, world, pointer, doors, fronts, hud } = ctx;
  const win = ctx.win ?? window;
  const plan = world.plan;

  let on = false;
  let body: Body = presetBody('person');
  let carryId: string | null = null;
  let carryLong = false;
  /** The carried piece's body footprint. */
  const carrySize = (p: Piece) => (carryLong ? { w: Math.min(p.w, p.d), d: Math.max(p.w, p.d) } : { w: p.w, d: p.d });
  let narrow: Narrowest | null = null;
  let target: Pose | null = null;
  const keys = new Set<string>();
  let touchId: number | null = null;
  let still = 0;
  let driveTime = 0;
  let dw: DriveWorld | null = null;
  let doorSig = '';
  const latch = holdLatch(viewer);
  /** The route being played, or null. */
  let run: {
    path: Vec2[];
    k: number;
    poses: { s: number; pose: Pose }[];
    doors: { id: string; at: number; state: 'ahead' | 'opening' | 'done' }[];
    pieces: Piece[];
    hold: { on(): void; off(): void };
    done: (r: PlayResult) => void;
  } | null = null;
  let lastBlocked: string | null = null;
  /** A closed (or part-open) door the car last ran into by hand: the HUD says how to open it. */
  let leafHit: string | null = null;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());

  const car = createCarMesh();
  const trail = createTrail();
  car.setBody(body);
  car.root.visible = trail.root.visible = false;
  viewer.scene.add(trail.root, car.root);

  const sigOfDoors = () => doors.ids().map((id) => doors.angle(id)).join(',');

  function driveWorldNow(): DriveWorld {
    const sig = sigOfDoors();
    if (!dw || sig !== doorSig) {
      doorSig = sig;
      const extra = [...doors.leaves(plan), ...openFrontSolids(world, store.get().pieces, fronts.openIds(), carryId)];
      dw = driveWorld(world, store.get().pieces, extra, { exclude: carryId ?? undefined });
    }
    return dw;
  }
  const dirty = () => {
    dw = null;
  };

  /** In the lift lobby facing the owner's main door, on a plan that has one; else inside the main door. */
  function start(): Pose {
    if (plan.rooms.some((r) => r.id === 'core-lobby')) {
      const lobby = lobbyPoint(plan);
      const door = mainDoorOutside(plan);
      return { x: lobby.x, z: lobby.z, yaw: yawToward(door.x - lobby.x, door.z - lobby.z) };
    }
    return mainDoorInside(plan, body);
  }

  let pose: Pose = start();
  car.setPose(pose);
  // a door never swings onto the car while Drive is on (the hidden car does not stop doors)
  doors.setLimit((id, from, to) => (on ? leafReach(plan, id, from, to, [bodyPoly(body, pose)]) : to));

  const blockedNow = () => collides(body, pose, driveWorldNow())?.name ?? null;
  const renderHud = () => {
    const b = blockedNow();
    // the car stands where it does not fit (placed there): it does not move until it is reset,
    // given another body, or the thing in the way goes
    const stuck = b ? `Doesn't fit here: ${b}. Reset or change the body` : '';
    const doorHint = leafHit && ctx.pickDoor ? ` · ${DOOR_HINT}` : '';
    hud.textContent = b ? `${bodyText(body, store.get().units)} · ${stuck}` : hudText(body, narrow, store.get().units) + doorHint;
    if (b !== lastBlocked && ctx.announce) ctx.announce.textContent = on ? stuck || 'The car is free' : '';
    lastBlocked = b;
  };

  function wake(): void {
    if (!on) return;
    still = 0;
    latch.on();
    viewer.requestRender();
  }

  // ---- the view's controls: left button (one finger) drives; orbit / pan move to the right button
  let saved: { c: Remappable; left: unknown; right: unknown; one: unknown } | null = null;
  function remap(): void {
    const c = viewer.controls() as unknown as Remappable;
    if (!c.mouseButtons) return;
    saved = { c, left: c.mouseButtons.LEFT, right: c.mouseButtons.RIGHT, one: c.touches?.ONE };
    c.mouseButtons.RIGHT = c.mouseButtons.LEFT;
    c.mouseButtons.LEFT = -1;
    if (c.touches) c.touches.ONE = -1;
  }
  function unmap(): void {
    if (!saved) return;
    const { c, left, right, one } = saved;
    c.mouseButtons!.LEFT = left;
    c.mouseButtons!.RIGHT = right;
    if (c.touches) c.touches.ONE = one;
    saved = null;
  }

  function finish(r: PlayResult): void {
    const cur = run;
    if (!cur) return;
    run = null;
    cur.hold.off();
    target = null;
    cur.done(r);
  }

  function stop(): void {
    finish({ stopped: 'Stopped' });
    target = null;
    keys.clear();
    touchId = null;
    latch.off();
  }

  /** Distance along the played path to the car. */
  function along(cur: NonNullable<typeof run>): number {
    let s = 0;
    for (let i = 1; i < cur.k && i < cur.path.length; i++) s += Math.hypot(cur.path[i]!.x - cur.path[i - 1]!.x, cur.path[i]!.z - cur.path[i - 1]!.z);
    const a = cur.path[cur.k - 1];
    const b = cur.path[cur.k];
    if (!a || !b) return s;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) return s;
    const t = ((pose.x - a.x) * (b.x - a.x) + (pose.z - a.z) * (b.z - a.z)) / len;
    return s + Math.max(0, Math.min(len, t));
  }

  /** Opens the doors the car is coming to; false while it must wait for a leaf (or play ended). */
  function doorsReady(cur: NonNullable<typeof run>): boolean {
    const s = along(cur);
    let wait = false;
    for (const d of cur.doors) {
      if (d.state === 'done') continue;
      if (d.state === 'ahead') {
        if (s < d.at) continue;
        if (!doors.open(d.id)) doors.toggle(d.id, store.get().pieces);
        d.state = 'opening';
      }
      if (doors.angle(d.id) !== doors.target(d.id)) {
        wait = true;
        continue;
      }
      const a = doors.angle(d.id);
      const h = doorHinge(plan, d.id);
      if (a < 90 && h) {
        const leaf = leafPoly(h, a);
        if (cur.poses.some((p) => convexOverlap(bodyPoly(body, p.pose), leaf))) {
          finish({ stopped: `${roomName(plan, d.id)} door can only open ${Math.round(a)}°` });
          return false;
        }
      }
      d.state = 'done';
    }
    return !wait;
  }

  function tick(dt: number): void {
    const cur = run;
    if (cur) {
      // waiting at a door that is still swinging (or play just ended there)
      if (!doorsReady(cur)) return;
      const w = driveWorldNow();
      const r = stepPath(pose, cur.path, cur.k, body, w, dt);
      cur.k = r.k;
      apply(r.pose, w, dt);
      if (r.hit) finish({ stopped: `Stuck at ${r.hit.name}` });
      else if (r.k >= cur.path.length) finish('arrived');
      return;
    }
    const f = keys.size ? [...keys].reduce((s, k) => s + (KEY_F[k] ?? 0), 0) : 0;
    const turn = keys.size ? [...keys].reduce((s, k) => s + (KEY_TURN[k] ?? 0), 0) : 0;
    const w = driveWorldNow();
    const r = stepDrive({ pose, target, keys: { f: Math.sign(f), turn: Math.sign(turn) } }, body, w, dt);
    const was = leafHit;
    if (r.hit) leafHit = r.hit.kind === 'leaf' && closedLeaf(r.hit.name) ? r.hit.name : null;
    else if (r.pose.x !== pose.x || r.pose.z !== pose.z) leafHit = null;
    apply(r.pose, w, dt);
    if (leafHit !== was) renderHud();
  }

  /** Is the leaf solid called `name` a door that is not fully open (a click would open it)? */
  function closedLeaf(name: string): boolean {
    return doors.ids().some((id) => doors.angle(id) < 90 && `${roomName(plan, id)} door` === name);
  }

  /** Takes the frame's new pose: trail, narrowest gap, HUD; settles the hold when nothing moved. */
  function apply(next: Pose, w: DriveWorld, dt: number): void {
    const moved = Math.hypot(next.x - pose.x, next.z - pose.z);
    if (moved === 0 && next.yaw === pose.yaw) {
      if (++still >= SETTLE_FRAMES) latch.off();
      return;
    }
    still = 0;
    latch.on();
    pose = next;
    car.setPose(pose);
    driveTime += dt;
    trail.push(pose.x, pose.z, driveTime);
    // gaps measured from inside a solid would be nonsense
    if (moved > 0.01 && !collides(body, pose, w)) {
      const g = sideGaps(body, pose, w);
      // sideGaps' "right" is local +x, which is the driver's left (forward is local +z)
      if (!narrow || g.width < narrow.width) {
        narrow = { width: g.width, left: g.right, right: g.left };
        emit();
      }
    }
    renderHud();
    viewer.requestRender();
  }

  // ---- input
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const floor = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  function floorPoint(ev: { clientX: number; clientY: number }): Pose | null {
    const rect = viewer.dom.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, viewer.camera());
    if (!raycaster.ray.intersectPlane(floor, hit)) return null;
    return { x: hit.x / M, z: hit.z / M, yaw: 0 };
  }
  const aim = (ev: PointerEvent) => {
    // a hover does not steer a playing route
    if (run) return;
    const p = floorPoint(ev);
    if (!p) return;
    target = p;
    keys.clear();
    wake();
  };
  const onDown = (ev: PointerEvent) => {
    if (!on || ev.button !== 0 || !ev.isPrimary) return;
    // a click on a door leaf opens or closes it (a leaf that would meet the car stops there)
    const door = ctx.pickDoor?.(ev) ?? null;
    if (door && ctx.toggleDoor) {
      finish({ stopped: 'Stopped' });
      target = null;
      ctx.toggleDoor(door);
      return;
    }
    if (ev.pointerType === 'touch') touchId = ev.pointerId;
    // the user takes the wheel
    finish({ stopped: 'Stopped' });
    aim(ev);
  };
  const onMove = (ev: PointerEvent) => {
    if (!on || !ev.isPrimary) return;
    if (ev.pointerType === 'touch') {
      if (ev.pointerId === touchId) aim(ev);
      return;
    }
    // the right (or middle) button is moving the camera
    if (ev.buttons & 6) return;
    aim(ev);
  };
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== touchId) return;
    touchId = null;
    target = null;
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (!on || ev.ctrlKey || ev.metaKey || ev.altKey || isEditable(ev.target)) return;
    if (ev.code === 'Escape') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      enable(false);
      return;
    }
    if (!(ev.code in KEY_F) && !(ev.code in KEY_TURN)) return;
    // arrows nudge furniture outside Drive; here they steer
    ev.preventDefault();
    ev.stopImmediatePropagation();
    finish({ stopped: 'Stopped' });
    keys.add(ev.code);
    target = null;
    wake();
  };
  const onKeyUp = (ev: KeyboardEvent) => {
    keys.delete(ev.code);
  };
  const onBlur = () => keys.clear();

  const dom = viewer.dom as unknown as EventTarget;
  dom.addEventListener('pointerdown', onDown as EventListener);
  dom.addEventListener('pointermove', onMove as EventListener);
  dom.addEventListener('pointerup', onUp as EventListener);
  dom.addEventListener('pointercancel', onUp as EventListener);
  win.addEventListener('keydown', onKeyDown as EventListener, { capture: true });
  win.addEventListener('keyup', onKeyUp as EventListener, { capture: true });
  win.addEventListener('blur', onBlur);

  // ---- state that follows the app
  const unsubs: (() => void)[] = [
    viewer.onFrame((dt) => {
      if (on) tick(dt);
    }),
    viewer.onView((v) => {
      stop();
      if (v === 'walk') enable(false);
      else if (on) {
        unmap();
        remap();
      }
    }),
    store.subscribe((l) => {
      dirty();
      // the played path was checked against other furniture (or another layout)
      if (run && l.pieces !== run.pieces) finish({ stopped: 'Stopped: the layout changed' });
      if (carryId) {
        const p = l.pieces.find((q) => q.id === carryId);
        // the carried piece was deleted, undone away or its layout switched out
        if (!p) setBody(presetBody('person'));
        else if (carrySize(p).w !== body.w || carrySize(p).d !== body.d || p.h !== body.h) {
          body = { ...body, ...carrySize(p), h: p.h };
          car.setBody(body);
        }
      }
      renderHud();
    }),
    doors.onChange(() => {
      dirty();
      leafHit = null;
      renderHud();
    }),
    fronts.onChange(() => {
      dirty();
      renderHud();
    }),
  ];

  function place(p: Pose): void {
    // no searching for a nearby spot: a pose that does not fit stays put and says so
    pose = { ...p };
    renderHud();
    car.setPose(pose);
    viewer.requestRender();
  }

  function setBody(b: Body): void {
    finish({ stopped: 'Stopped' });
    if (b.key !== 'carry') carryId = null;
    body = b;
    car.setBody(b);
    dirty();
    narrow = null;
    renderHud();
    viewer.requestRender();
    emit();
  }

  function enable(next: boolean): void {
    if (next === on) return;
    if (next && viewer.view() === 'walk') return;
    on = next;
    if (on) {
      pointer.setEnabled(false);
      remap();
      // turning on where it is stuck is news
      lastBlocked = null;
      renderHud();
    } else {
      stop();
      unmap();
      pointer.setEnabled(true);
    }
    car.root.visible = trail.root.visible = on;
    hud.hidden = !on;
    (viewer.dom as Partial<HTMLElement>).classList?.toggle('driving', on);
    viewer.requestRender();
    emit();
  }

  function play(path: Vec2[]): Promise<PlayResult> {
    finish({ stopped: 'Stopped' });
    if (path.length < 2) return Promise.resolve('arrived');
    enable(true);
    if (!on) return Promise.resolve({ stopped: 'Play works in Top and Orbit' });
    keys.clear();
    target = null;
    narrow = null;
    trail.clear();
    driveTime = 0;
    const a = path[0]!;
    const b = path.find((p) => Math.hypot(p.x - a.x, p.z - a.z) > 1e-6) ?? path[1]!;
    place({ x: a.x, z: a.z, yaw: norm(yawToward(b.x - a.x, b.z - a.z)) });
    emit();
    const stuck = blockedNow();
    if (stuck) return Promise.resolve({ stopped: `Stuck at ${stuck}` });
    const poses = pathPoses(path);
    const hold = holdLatch(viewer);
    hold.on();
    viewer.requestRender();
    return new Promise<PlayResult>((done) => {
      run = {
        path,
        k: 1,
        poses,
        doors: pathDoors(plan, doors.ids(), body, poses).map((d) => ({ ...d, state: 'ahead' as const })),
        pieces: store.get().pieces,
        hold,
        done: (r) => {
          emit();
          done(r);
        },
      };
    });
  }

  function resetRun(): void {
    finish({ stopped: 'Stopped' });
    narrow = null;
    trail.clear();
    driveTime = 0;
    target = null;
    place(start());
    renderHud();
    emit();
  }

  return {
    enable,
    enabled: () => on,
    setBody,
    body: () => body,
    carry(id, opts) {
      if (!id) {
        if (carryId) setBody(presetBody('person'));
        return false;
      }
      const p = store.get().pieces.find((q) => q.id === id);
      if (!p) return false;
      carryId = id;
      carryLong = !!opts?.lengthwise;
      setBody({ key: 'carry', ...carrySize(p), h: p.h, label: p.name });
      resetRun();
      return true;
    },
    pose: () => ({ ...pose }),
    carrying: () => carryId,
    play,
    narrowest: () => (narrow ? { ...narrow } : null),
    blocked: blockedNow,
    resetRun,
    place,
    onChange(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    dispose() {
      enable(false);
      doors.setLimit(null);
      latch.off();
      unsubs.forEach((u) => u());
      dom.removeEventListener('pointerdown', onDown as EventListener);
      dom.removeEventListener('pointermove', onMove as EventListener);
      dom.removeEventListener('pointerup', onUp as EventListener);
      dom.removeEventListener('pointercancel', onUp as EventListener);
      win.removeEventListener('keydown', onKeyDown as EventListener, { capture: true });
      win.removeEventListener('keyup', onKeyUp as EventListener, { capture: true });
      win.removeEventListener('blur', onBlur);
      car.dispose();
      trail.dispose();
      subs.clear();
    },
  };
}
