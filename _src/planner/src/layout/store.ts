import type { Layout } from './types';

export interface Store {
  get(): Layout;
  set(next: Layout, opts?: { history?: boolean }): void;
  undo(): boolean;
  redo(): boolean;
  /** Replaces the layout and forgets all history (switching layouts: undo must not cross into another). */
  reset(next: Layout): void;
  subscribe(fn: (l: Layout) => void): () => void;
}

const DEPTH = 100;

export function createStore(initial: Layout): Store {
  let cur = initial;
  const past: Layout[] = [];
  let future: Layout[] = [];
  /** Layout before an in-progress drag (history:false sets), or null. */
  let pending: Layout | null = null;
  const subs = new Set<(l: Layout) => void>();
  const emit = () => subs.forEach((f) => f(cur));

  return {
    get: () => cur,
    set(next, opts) {
      if (opts?.history === false) {
        pending ??= cur;
      } else {
        past.push(pending ?? cur);
        if (past.length > DEPTH) past.shift();
        pending = null;
      }
      future = [];
      cur = next;
      emit();
    },
    undo() {
      if (pending) {
        future.push(cur);
        cur = pending;
        pending = null;
      } else {
        const prev = past.pop();
        if (!prev) return false;
        future.push(cur);
        cur = prev;
      }
      emit();
      return true;
    },
    redo() {
      const next = future.pop();
      if (!next) return false;
      past.push(cur);
      cur = next;
      emit();
      return true;
    },
    reset(next) {
      past.length = 0;
      future = [];
      pending = null;
      cur = next;
      emit();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}
