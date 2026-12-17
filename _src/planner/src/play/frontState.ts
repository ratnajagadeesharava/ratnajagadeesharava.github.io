/**
 * Which pieces' fronts are open (session state: never in Layout). An open front swings its
 * doors out by 90° or pulls its drawers out, animated over DOOR_ANIM_MS with the same hold
 * pattern as the doors.
 */
import { DOOR_ANIM_MS } from './constants';
import { holdLatch, type Holder } from './doorState';

export interface FrontState {
  isOpen(id: string): boolean;
  toggle(id: string): void;
  /** 0 closed to 1 fully open, animated. */
  progress(id: string): number;
  tick(dtMs: number): boolean;
  /** Pieces whose front is open (or opening): these zones block. */
  openIds(): Set<string>;
  onChange(fn: () => void): () => void;
  reset(): void;
  /** Every moving front jumps to its end (view switches). */
  settle(): void;
}

export function createFrontState(viewer?: Holder): FrontState {
  const open = new Set<string>();
  const prog = new Map<string, number>();
  const subs = new Set<() => void>();
  const latch = holdLatch(viewer);
  const emit = () => subs.forEach((f) => f());
  const goal = (id: string) => (open.has(id) ? 1 : 0);
  const moving = () => [...prog].some(([id, p]) => p !== goal(id));

  return {
    isOpen: (id) => open.has(id),
    progress: (id) => prog.get(id) ?? 0,
    openIds: () => new Set(open),
    toggle(id) {
      if (open.has(id)) open.delete(id);
      else open.add(id);
      if (!prog.has(id)) prog.set(id, 0);
      if (moving()) latch.on();
      else latch.off();
      emit();
    },
    tick(dt) {
      let moved = false;
      const step = dt / DOOR_ANIM_MS;
      for (const [id, p] of prog) {
        const g = goal(id);
        if (p === g) continue;
        const next = Math.abs(g - p) <= step ? g : p + Math.sign(g - p) * step;
        if (next === 0) prog.delete(id);
        else prog.set(id, next);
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
      open.clear();
      prog.clear();
      latch.off();
      emit();
    },
    settle() {
      if (!moving()) return;
      for (const id of [...prog.keys()]) {
        if (goal(id)) prog.set(id, 1);
        else prog.delete(id);
      }
      latch.off();
      emit();
    },
  };
}
