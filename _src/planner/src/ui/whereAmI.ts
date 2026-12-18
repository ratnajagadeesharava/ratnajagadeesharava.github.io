/**
 * The where-am-I label: the room the walker or the drive car is in, shown at the top of the view
 * in Walk and while driving. A flat's room is "Flat N · Room" (or "<label> · Room"); the shared
 * parts and the core spaces go by their own names ("Corridor", "Lift lobby", "Staircase", …).
 */
import { pointInPolygon } from '../plan/derive';
import type { Plan, Vec2 } from '../plan/types';

/** What to call point p, or null when it is in none (a doorway, a wall): keep the last text. */
export function whereAt(plan: Plan, p: Vec2): string | null {
  const room = plan.rooms.find((r) => pointInPolygon(p, r.poly));
  if (room) {
    const flat = room.flat === null ? undefined : plan.flats.find((f) => f.id === room.flat);
    return flat ? `${flat.label ?? `Flat ${flat.number}`} · ${room.name}` : room.name;
  }
  return plan.core.find((c) => pointInPolygon(p, c.poly))?.name ?? null;
}

export interface WhereLabel {
  /** Shows the label for p, or hides it (null). */
  show(p: Vec2 | null): void;
}

export function mountWhereLabel(host: HTMLElement, plan: Plan): WhereLabel {
  const el = document.createElement('div');
  el.className = 'where-label';
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  host.append(el);
  return {
    show(p) {
      if (!p) {
        el.hidden = true;
        return;
      }
      const text = whereAt(plan, p);
      if (text !== null && text !== el.textContent) el.textContent = text;
      el.hidden = !el.textContent;
    },
  };
}
