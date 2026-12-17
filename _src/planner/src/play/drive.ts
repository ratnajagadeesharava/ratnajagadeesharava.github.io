/**
 * Drive mode: a body-sized car steered to the cursor's floor point (mouse), a dragged finger
 * (touch) or W/S/A/D (arrows too, while driving). It collides with exactly the fit solids
 * (shared collectSolids), plus door leaves that are not fully open and open front zones.
 *
 * The car is session state: its pose never goes into the Layout. While it moves or settles,
 * one viewer hold keeps frames coming; the hold is released once the pose has not changed for
 * 2 frames, and always on enable(false), a view change and dispose().
 */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import type { ContextWorld } from '../context/types';
import { collectSolids, type FitWorld, type Solid } from '../fit/fit';
import { doorHinge } from '../fit/fronts';
import type { Pointer } from '../interact/pointer';
import type { Store } from '../layout/store';
import type { Piece } from '../layout/types';
import type { Plan, Vec2 } from '../plan/types';
import type { Viewer } from '../render/renderer';
import { createCarMesh } from './carMesh';
import { ARRIVE, BODY_LABELS, BODY_PRESETS, CAR_SPEED, CAR_TURN, SUBSTEP } from './constants';
import { holdLatch, type DoorState } from './doorState';
import type { FrontState } from './frontState';
import { bodyText, hudText, type Narrowest } from './hud';
import { bodyPoly, clipArea, collides, driveWorld, moveBody, overlapping, sideGaps, type Body, type DriveWorld, type Pose } from './sweep';
import { convexOverlap } from '../fit/geometry';
import { createTrail } from './trail';

export type { Body, Pose } from './sweep';

const M = 1 / 1000;
const DEG = 180 / Math.PI;
/** How far (mm) the car is pushed out when something (a closing door) has landed on it. */
const ESCAPE_MAX = 600;
const PLACE_MAX = 1500;
const ESCAPE_STEP = 20;
const ESCAPE_DIRS = 16;
const INSIDE = 600;
/** Frames without a pose change before the hold is released. */
const SETTLE_FRAMES = 2;

export interface Drive {
  enable(on: boolean): void;
  enabled(): boolean;
  setBody(b: Body): void;
  body(): Body;
  /** Carry a piece: the body becomes its W x D x H (band [0, h]) and it leaves the solids. False if there is no such piece. */
  carry(id: string | null): boolean;
  pose(): Pose;
  narrowest(): Narrowest | null;
  /** The solid the car overlaps where it stands (it was placed where it does not fit), or null. */
  blocked(): string | null;
  /** Clears the trail and the narrowest gap, and puts the car back at the start. */
  resetRun(): void;
  place(p: Pose): void;
  /** Runs after enable, body, carry and run changes (panel readouts). */
  onChange(fn: () => void): () => void;
  dispose(): void;
}

export interface DriveContext {
  viewer: Viewer;
  store: Store;
  world: FitWorld;
  pointer: Pointer;
  doors: DoorState;
  fronts: FrontState;
  hud: HTMLElement;
  context?: ContextWorld | null;
  /** Where key and blur events are heard; defaults to window (tests pass a stand-in). */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

export const presetBody = (key: keyof typeof BODY_PRESETS): Body => ({ key, ...BODY_PRESETS[key], label: BODY_LABELS[key] });

const norm = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
const shortestTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;
const yawToward = (dx: number, dz: number) => Math.atan2(-dx, dz) * DEG;

/** 600 mm inside the main door, facing into the flat (forward is local +z: (-sin yaw, cos yaw)). */
export function mainDoorInside(plan: Plan): Pose {
  const exterior = (wallId: string) => plan.walls.find((w) => w.id === wallId)?.exterior;
  const o =
    plan.openings.find((x) => x.id === 'door-main' && x.swing) ??
    plan.openings.find((x) => x.kind === 'door' && x.swing && exterior(x.wallId));
  const h = o ? doorHinge(plan, o.id) : null;
  if (!h) return { x: 0, z: 0, yaw: 0 };
  const c = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
  return { x: c.x + h.open.x * INSIDE, z: c.z + h.open.z * INSIDE, yaw: yawToward(h.open.x, h.open.z) };
}

const YAW_STEP = 5;
/** Depth change (mm) that counts as a real decrease, not rounding. */
const DEPTH_EPS = 0.01;
const TINY = 1e-6;

const dot = (v: Vec2, n: Vec2) => v.x * n.x + v.z * n.z;
const minDot = (poly: Vec2[], n: Vec2) => poly.reduce((m, v) => Math.min(m, dot(v, n)), Infinity);
const maxDot = (poly: Vec2[], n: Vec2) => poly.reduce((m, v) => Math.max(m, dot(v, n)), -Infinity);

/** One overlapped solid polygon, with the exit direction fixed when the overlap was found. */
interface Track {
  /** Unit exit normal: from the polygon towards the side the body's centre was on. */
  n: Vec2;
  /** Polygon's far extent along n, and its centroid's position along n. */
  top: number;
  mid: number;
  /** Current penetration: how far the body must still move along n to clear the polygon. */
  depth: number;
  /** The centre started strictly on the exit side (false only for a dead-centre start). */
  strict: boolean;
}

/**
 * The exit direction for a polygon the body overlaps: among the polygon's edge normals whose
 * side the body's centre is on, the one with the least penetration (an SAT minimum translation
 * restricted to the centre's side). A body centred exactly on it takes the shallowest axis.
 */
function track(poly: Vec2[], body: Vec2[], centre: Vec2): Track {
  const cen = { x: poly.reduce((a, v) => a + v.x, 0) / poly.length, z: poly.reduce((a, v) => a + v.z, 0) / poly.length };
  for (const strict of [true, false]) {
    let best: Track | null = null;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len === 0) continue;
      for (const sgn of [1, -1]) {
        const n = { x: (sgn * (q.z - p.z)) / len, z: (sgn * -(q.x - p.x)) / len };
        const side = dot(centre, n) - dot(cen, n);
        if (strict ? side <= TINY : side < -TINY) continue;
        const top = maxDot(poly, n);
        const depth = top - minDot(body, n);
        if (!best || depth < best.depth) best = { n, top, mid: dot(cen, n), depth, strict };
      }
    }
    if (best) return best;
  }
  return { n: { x: 0, z: 1 }, top: maxDot(poly, { x: 0, z: 1 }), mid: cen.z, depth: Infinity, strict: false };
}

/**
 * A move that starts overlapping something (a carried piece placed where it does not fit, a door
 * leaf closed onto the car). Per overlapped polygon (walls, pieces, fronts and leaves alike) the
 * exit side is fixed at the start: the side the body's centre is on. Every substep must
 *  - enter no solid the body was not already in,
 *  - keep the centre on each polygon's exit side,
 *  - not deepen any polygon's penetration along its fixed exit normal (one polygon's gain can
 *    never pay for another's loss), and not grow the part outside the outline,
 *  - and strictly reduce at least one of them; otherwise the car stays still.
 * Once clear, the rest of the move is a normal moveBody. `free` says whether the end pose
 * overlaps nothing.
 */
export function escapeMove(body: Body, from: Pose, to: Pose, w: DriveWorld): { pose: Pose; hit: Solid | null; free: boolean } {
  const set = overlapping(body, from, w);
  if (!set.solids.length && !set.outside) return { ...moveBody(body, from, to, w), free: true };
  const poly0 = bodyPoly(body, from);
  const c0 = { x: from.x, z: from.z };
  const tracks: Track[] = [];
  const rest: Solid[] = [];
  for (const s of w.solids) {
    if (!set.solids.includes(s)) {
      rest.push(s);
      continue;
    }
    const keep: Vec2[][] = [];
    for (const sp of s.polys) {
      if (convexOverlap(poly0, sp)) tracks.push(track(sp, poly0, c0));
      else keep.push(sp);
    }
    if (keep.length) rest.push({ ...s, polys: keep });
  }
  const restWorld: DriveWorld = { solids: rest, outline: set.outside ? null : w.outline };
  const outsideOf = (poly: Vec2[]) => (set.outside && w.outline ? Math.max(0, body.w * body.d - clipArea(w.outline, poly)) : 0);
  let outside = outsideOf(poly0);

  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const dyaw = shortestTurn(from.yaw, to.yaw);
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SUBSTEP), Math.ceil(Math.abs(dyaw) / YAW_STEP));
  const sx = dx / steps;
  const sz = dz / steps;
  const sy = dyaw / steps;
  let pose = { ...from };
  let hit: Solid | null = set.solids[0] ?? null;

  /** New depths if `t` is allowed, else null. */
  const judge = (t: Pose): { depths: number[]; outside: number } | null => {
    const bp = bodyPoly(body, t);
    let better = false;
    const depths: number[] = [];
    for (const tr of tracks) {
      const side = dot(t, tr.n) - tr.mid;
      if (tr.strict ? side <= TINY : side < -TINY) return null;
      const d = tr.top - minDot(bp, tr.n);
      if (d > Math.max(tr.depth, 0) + TINY) return null;
      if (tr.depth > 0 && d < tr.depth - DEPTH_EPS) better = true;
      depths.push(d);
    }
    const out = outsideOf(bp);
    if (out > outside + TINY) return null;
    if (out < outside - DEPTH_EPS) better = true;
    return better ? { depths, outside: out } : null;
  };

  for (let i = 0; i < steps; i++) {
    const tries: Pose[] = [];
    for (const y of sy === 0 ? [pose.yaw] : [pose.yaw + sy, pose.yaw]) {
      tries.push({ x: pose.x + sx, z: pose.z + sz, yaw: y });
      if (sx !== 0 && sz !== 0) tries.push({ x: pose.x + sx, z: pose.z, yaw: y }, { x: pose.x, z: pose.z + sz, yaw: y });
    }
    let moved = false;
    for (const t of tries) {
      const blocker = collides(body, t, restWorld);
      if (blocker) {
        hit ??= blocker;
        continue;
      }
      const ok = judge(t);
      if (!ok) continue;
      ok.depths.forEach((d, k) => (tracks[k]!.depth = d));
      outside = ok.outside;
      pose = t;
      moved = true;
      break;
    }
    if (!moved) break;
    if (!collides(body, pose, w)) {
      const r = moveBody(body, pose, to, w);
      return { pose: r.pose, hit: r.hit ?? hit, free: true };
    }
  }
  return { pose, hit, free: !collides(body, pose, w) };
}

/**
 * The nearest pose (same yaw) within `max` mm that overlaps nothing and that the car can reach
 * by an escapeMove (never across a wall or leaf its centre is not already past), or null.
 */
export function freePose(body: Body, p: Pose, w: DriveWorld, max = PLACE_MAX): Pose | null {
  if (!collides(body, p, w)) return p;
  for (let r = ESCAPE_STEP; r <= max; r += ESCAPE_STEP)
    for (let i = 0; i < ESCAPE_DIRS; i++) {
      const a = (i / ESCAPE_DIRS) * 2 * Math.PI;
      const q = { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r, yaw: p.yaw };
      if (collides(body, q, w)) continue;
      const m = escapeMove(body, p, q, w);
      if (m.free) return m.pose;
    }
  return null;
}

/**
 * One frame of driving. Keys win over the target. Towards a target the car turns at CAR_TURN
 * and moves at CAR_SPEED scaled by how well it faces the target (on the spot when it faces
 * away); it stops within ARRIVE. If the start pose already overlaps something, the car is first
 * pushed out to the nearest reachable free pose within ESCAPE_MAX; failing that it may only
 * make moves that shrink the overlap (escapeMove), so it can never pass through anything.
 */
export function stepDrive(
  state: { pose: Pose; target: Pose | null; keys: { f: number; turn: number } },
  body: Body,
  w: DriveWorld,
  dtMs: number,
): { pose: Pose; hit: Solid | null } {
  const { target, keys } = state;
  const dt = dtMs / 1000;
  let start = state.pose;
  let hit: Solid | null = null;
  const inside = collides(body, start, w);
  if (inside) {
    hit = inside;
    const free = freePose(body, start, w, ESCAPE_MAX);
    if (free) start = free;
  }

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
  const r = collides(body, start, w) ? escapeMove(body, start, next, w) : moveBody(body, start, next, w);
  return { pose: { ...r.pose, yaw: norm(r.pose.yaw) }, hit: r.hit ?? hit };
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
  const context = ctx.context ?? null;

  let on = false;
  let body: Body = presetBody('person');
  let carryId: string | null = null;
  let narrow: Narrowest | null = null;
  let target: Pose | null = null;
  const keys = new Set<string>();
  let touchId: number | null = null;
  let still = 0;
  let driveTime = 0;
  let dw: DriveWorld | null = null;
  let doorSig = '';
  const latch = holdLatch(viewer);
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
      const extra = [...doors.leaves(plan), ...openFrontSolids(world, store.get().pieces, fronts.openIds(), carryId), ...(context?.solids ?? [])];
      dw = driveWorld(world, store.get().pieces, extra, { exclude: carryId ?? undefined, outline: context ? null : undefined });
    }
    return dw;
  }
  const dirty = () => {
    dw = null;
  };

  function start(): Pose {
    if (context) {
      const { lobby, mainDoorOutside } = context.shell;
      return { x: lobby.x, z: lobby.z, yaw: yawToward(mainDoorOutside.x - lobby.x, mainDoorOutside.z - lobby.z) };
    }
    return mainDoorInside(plan);
  }

  let pose: Pose = freePose(body, start(), driveWorldNow()) ?? start();
  car.setPose(pose);

  const blockedNow = () => collides(body, pose, driveWorldNow())?.name ?? null;
  const renderHud = () => {
    const b = blockedNow();
    // the car stands where it does not fit (placed there): it can only back out
    hud.textContent = b ? `${bodyText(body, store.get().units)} · Doesn't fit here: ${b}. Drive it clear` : hudText(body, narrow, store.get().units);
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

  function stop(): void {
    target = null;
    keys.clear();
    touchId = null;
    latch.off();
  }

  function tick(dt: number): void {
    const w = driveWorldNow();
    const f = keys.size ? [...keys].reduce((s, k) => s + (KEY_F[k] ?? 0), 0) : 0;
    const turn = keys.size ? [...keys].reduce((s, k) => s + (KEY_TURN[k] ?? 0), 0) : 0;
    const r = stepDrive({ pose, target, keys: { f: Math.sign(f), turn: Math.sign(turn) } }, body, w, dt);
    const moved = Math.hypot(r.pose.x - pose.x, r.pose.z - pose.z);
    if (moved === 0 && r.pose.yaw === pose.yaw) {
      if (++still >= SETTLE_FRAMES) latch.off();
      return;
    }
    still = 0;
    latch.on();
    pose = r.pose;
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
    const p = floorPoint(ev);
    if (!p) return;
    target = p;
    keys.clear();
    wake();
  };
  const onDown = (ev: PointerEvent) => {
    if (!on || ev.button !== 0 || !ev.isPrimary) return;
    if (ev.pointerType === 'touch') touchId = ev.pointerId;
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
      if (carryId) {
        const p = l.pieces.find((q) => q.id === carryId);
        // the carried piece was deleted, undone away or its layout switched out
        if (!p) setBody(presetBody('person'));
        else if (p.w !== body.w || p.d !== body.d || p.h !== body.h) {
          body = { ...body, w: p.w, d: p.d, h: p.h };
          car.setBody(body);
        }
      }
      renderHud();
    }),
    doors.onChange(dirty),
    fronts.onChange(dirty),
  ];

  function place(p: Pose): void {
    pose = freePose(body, p, driveWorldNow()) ?? p;
    car.setPose(pose);
    viewer.requestRender();
  }

  function setBody(b: Body): void {
    if (b.key !== 'carry') carryId = null;
    body = b;
    car.setBody(b);
    dirty();
    narrow = null;
    // a bigger body may not fit where the old one stood
    if (collides(body, pose, driveWorldNow())) place(pose);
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

  function resetRun(): void {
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
    carry(id) {
      if (!id) {
        if (carryId) setBody(presetBody('person'));
        return false;
      }
      const p = store.get().pieces.find((q) => q.id === id);
      if (!p) return false;
      carryId = id;
      setBody({ key: 'carry', w: p.w, d: p.d, h: p.h, label: p.name });
      resetRun();
      return true;
    },
    pose: () => ({ ...pose }),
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
