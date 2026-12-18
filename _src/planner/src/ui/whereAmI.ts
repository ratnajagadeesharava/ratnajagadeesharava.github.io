/**
 * The where-am-I label: the room (or, on the complete floor, the shared part or other flat) the
 * walker or the drive car is in, shown at the top of the view in Walk and while driving.
 * Flat numbers come only from the local labels (empty in the public build).
 */
import type { FlatLabels } from '../context/load';
import type { ContextArea } from '../context/types';
import { pointInPolygon } from '../plan/derive';
import type { Plan, Vec2 } from '../plan/types';

const AREA_NAMES: Record<Exclude<ContextArea['kind'], 'flat'>, string> = {
  corridor: 'Corridor',
  lobby: 'Lift lobby',
  stair: 'Staircase',
  lift: 'Lift',
};

/** What to call point p, or null when it is in none (a doorway, a wall): keep the last text. */
export function whereAt(plan: Plan, areas: ContextArea[], labels: FlatLabels, p: Vec2): string | null {
  const room = plan.rooms.find((r) => pointInPolygon(p, r.poly));
  if (room) return labels.own ? `Flat ${labels.own} · ${room.name}` : room.name;
  const a = areas.find((x) => pointInPolygon(p, x.poly));
  if (!a) return null;
  if (a.kind !== 'flat') return AREA_NAMES[a.kind];
  const n = a.key ? labels[a.key] : undefined;
  return n ? `Flat ${n}` : 'Another flat';
}

export interface WhereLabel {
  /** Shows the label for p, or hides it (null). */
  show(p: Vec2 | null): void;
}

export function mountWhereLabel(host: HTMLElement, plan: Plan, areas: () => ContextArea[], labels: () => FlatLabels): WhereLabel {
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
      const text = whereAt(plan, areas(), labels(), p);
      if (text !== null && text !== el.textContent) el.textContent = text;
      el.hidden = !el.textContent;
    },
  };
}
