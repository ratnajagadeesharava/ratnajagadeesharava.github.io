/**
 * Door leaves' open state (session state: never in Layout, everything starts closed).
 *
 * A toggle sets a target angle (90°, or the leaf stop if a piece is in the way); tick() moves
 * the angles towards their targets at 90° per DOOR_ANIM_MS. While anything moves, one viewer
 * hold keeps the render loop drawing; it is released when the motion ends, on reset() and on
 * settle().
 */
import type { Solid } from '../fit/fit';
import { doorHinge, leafPoly, leafStop } from '../fit/fronts';
import { convexOverlap } from '../fit/geometry';
import { FLOOR_COVERING_MAX_H, pieceFootprints } from '../fit/footprint';
import type { Piece } from '../layout/types';
import { DOOR_H } from '../plan/constants';
import { roomLabel } from '../plan/derive';
import type { Plan, Vec2 } from '../plan/types';
import { DOOR_ANIM_MS } from './constants';

/** What the state needs from the viewer: a hold that keeps frames coming. */
export interface Holder {
  hold(): () => void;
}

export interface DoorState {
  angle(id: string): number;
  target(id: string): number;
  /** True while the door is meant to be open: open, opening, or stopped short while opening. */
  open(id: string): boolean;
  /**
   * Opens a closed (or closing) door, closes an open (or opening) one. A leaf stopped short by
   * the limit keeps its direction: one stopped while closing opens on the next toggle.
   */
  toggle(id: string, pieces: Piece[]): { stoppedAt: number | null; blocker?: string };
  /** Advances the animation; true while anything moved. */
  tick(dtMs: number): boolean;
  onChange(fn: () => void): () => void;
  /** Every door closed at once. */
  reset(): void;
  /** Every moving door jumps to its target (view switches). */
  settle(): void;
  /**
   * Every leaf as a leaf solid at its current angle. A fully open (90°) leaf is still drawn
   * standing in the room, so it stays a solid for the car and Walk (nothing passes through it).
   */
  leaves(plan: Plan): Solid[];
  /** Ids of the doors that have a leaf. */
  ids(): string[];
  /**
   * Something a moving leaf must stop at (the drive car), or null: given a motion from one angle
   * to another, the limit returns how far the leaf may go. Used by tick() and settle().
   */
  setLimit(fn: DoorLimit | null): void;
  /** Runs when the limit holds a moving leaf short (it stopped at the car), with where it stopped. */
  onStop(fn: (id: string, angle: number) => void): () => void;
}

/** How far (degrees) door `id` may swing from `from` towards `to`. */
export type DoorLimit = (id: string, from: number, to: number) => number;

/** One hold while anything animates; released when it stops. */
export function holdLatch(viewer?: Holder): { on(): void; off(): void } {
  let release: (() => void) | null = null;
  return {
    on() {
      if (!release && viewer) release = viewer.hold();
    },
    off() {
      release?.();
      release = null;
    },
  };
}

const DEG_PER_MS = 90 / DOOR_ANIM_MS;

/** The id of a piece the leaf meets at `angle`, if any. */
function leafBlocker(plan: Plan, id: string, pieces: Piece[], angle: number): string | undefined {
  const h = doorHinge(plan, id);
  if (!h) return undefined;
  const leaf = leafPoly(h, angle);
  return pieces.find(
    (q) => q.h > FLOOR_COVERING_MAX_H && q.elevation < DOOR_H && pieceFootprints(q).some((f) => convexOverlap(leaf, f)),
  )?.id;
}

/** The room a door opens into, named as where-am-I names it ("Flat 5 · Living / Dining"). */
export function roomName(plan: Plan, id: string): string {
  const o = plan.openings.find((x) => x.id === id);
  const room = plan.rooms.find((r) => r.id === o?.swing?.into);
  return room ? roomLabel(plan, room) : 'This';
}

export function createDoorState(plan: Plan, viewer?: Holder): DoorState {
  const ids = plan.openings.filter((o) => o.swing && doorHinge(plan, o.id)).map((o) => o.id);
  const angles = new Map<string, number>(ids.map((id) => [id, 0]));
  const targets = new Map<string, number>(ids.map((id) => [id, 0]));
  /** Where each toggle meant the leaf to go (targets drop to the stop when a limit holds it). */
  const wants = new Map<string, number>(ids.map((id) => [id, 0]));
  const subs = new Set<() => void>();
  const stopSubs = new Set<(id: string, angle: number) => void>();
  const stopped = (id: string, a: number) => stopSubs.forEach((f) => f(id, a));
  const latch = holdLatch(viewer);
  const emit = () => subs.forEach((f) => f());
  const moving = () => ids.some((id) => angles.get(id) !== targets.get(id));
  let limit: DoorLimit | null = null;
  const reach = (id: string, from: number, to: number) => (limit && from !== to ? limit(id, from, to) : to);

  return {
    angle: (id) => angles.get(id) ?? 0,
    target: (id) => targets.get(id) ?? 0,
    open: (id) => (wants.get(id) ?? 0) > 0,
    ids: () => [...ids],
    toggle(id, pieces) {
      if (!angles.has(id)) return { stoppedAt: null };
      let result: { stoppedAt: number | null; blocker?: string } = { stoppedAt: null };
      if (wants.get(id)! > 0) {
        targets.set(id, 0);
        wants.set(id, 0);
      } else {
        const stop = leafStop(plan, id, pieces);
        targets.set(id, stop);
        wants.set(id, stop);
        if (stop < 90) {
          result = { stoppedAt: stop };
          const b = leafBlocker(plan, id, pieces, stop + 1);
          if (b) result.blocker = b;
        }
      }
      if (moving()) latch.on();
      else latch.off();
      emit();
      return result;
    },
    tick(dt) {
      let moved = false;
      for (const id of ids) {
        const a = angles.get(id)!;
        const t = targets.get(id)!;
        if (a === t) continue;
        const step = DEG_PER_MS * dt;
        const want = Math.abs(t - a) <= step ? t : a + Math.sign(t - a) * step;
        const got = reach(id, a, want);
        angles.set(id, got);
        // stopped by a blocker: this is where the leaf stays
        if (got !== want) {
          targets.set(id, got);
          stopped(id, got);
        }
        moved = true;
      }
      if (moved && !moving()) {
        latch.off();
        emit();
      }
      return moved;
    },
    onChange(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    reset() {
      for (const id of ids) {
        angles.set(id, 0);
        targets.set(id, 0);
        wants.set(id, 0);
      }
      latch.off();
      emit();
    },
    settle() {
      if (!moving()) return;
      const held: [string, number][] = [];
      for (const id of ids) {
        const t = targets.get(id)!;
        const got = reach(id, angles.get(id)!, t);
        angles.set(id, got);
        targets.set(id, got);
        if (got !== t) held.push([id, got]);
      }
      held.forEach(([id, a]) => stopped(id, a));
      latch.off();
      emit();
    },
    setLimit(fn) {
      limit = fn;
    },
    onStop(fn) {
      stopSubs.add(fn);
      return () => void stopSubs.delete(fn);
    },
    leaves(p) {
      const out: Solid[] = [];
      for (const id of ids) {
        const s = leafSolid(p, id, angles.get(id)!);
        if (s) out.push(s);
      }
      return out;
    },
  };
}

/** Door `id`'s leaf at `angle` as a leaf solid (up to the door height), or null. */
export function leafSolid(plan: Plan, id: string, angle: number): Solid | null {
  const h = doorHinge(plan, id);
  return h ? { name: `${roomName(plan, id)} door`, kind: 'leaf', polys: [leafPoly(h, angle)], lo: 0, hi: DOOR_H } : null;
}

/** The nearest door (centre within `max` mm) in front of the eye, or null. */
export function nearestDoor(plan: Plan, eye: Vec2, forward: Vec2, max = 1200): string | null {
  const fl = Math.hypot(forward.x, forward.z) || 1;
  const f = { x: forward.x / fl, z: forward.z / fl };
  let best: string | null = null;
  let bestD = Infinity;
  for (const o of plan.openings) {
    if (!o.swing) continue;
    const h = doorHinge(plan, o.id);
    if (!h) continue;
    const c = { x: h.hinge.x + (h.closed.x * h.width) / 2, z: h.hinge.z + (h.closed.z * h.width) / 2 };
    const v = { x: c.x - eye.x, z: c.z - eye.z };
    const d = Math.hypot(v.x, v.z);
    // in front: within about 60° of the view direction
    if (d > max || d < 1e-6 || (v.x * f.x + v.z * f.z) / d < 0.5) continue;
    if (d < bestD) {
      bestD = d;
      best = o.id;
    }
  }
  return best;
}
