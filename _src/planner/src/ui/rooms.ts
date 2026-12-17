/**
 * Rooms section: each room's floor area, its free floor area and the pieces in it.
 * A piece belongs to the room containing its centre.
 */
import { FLOOR_COVERING_MAX_H, pieceFootprints } from '../fit/fit';
import { pointInPolygon, polygonArea, roomArea } from '../plan/derive';
import type { Plan, RoomId } from '../plan/types';
import type { Layout, Piece } from '../layout/types';
import type { Units } from '../units/length';
import { el } from './dom';

const MM2_PER_SQFT = 304.8 * 304.8;

export interface RoomStat {
  id: RoomId;
  name: string;
  /** mm² */
  area: number;
  /** Area minus the footprints of standing pieces and fixed obstacles in the room, mm² (never negative). */
  free: number;
  pieces: Piece[];
}

/** The room containing the piece's centre, or null. */
export function roomOfPiece(plan: Plan, p: Pick<Piece, 'x' | 'z'>): RoomId | null {
  return plan.rooms.find((r) => pointInPolygon({ x: p.x, z: p.z }, r.poly))?.id ?? null;
}

export function footprintArea(p: Piece): number {
  return pieceFootprints(p).reduce((s, poly) => s + Math.abs(polygonArea(poly)), 0);
}

export function roomStats(plan: Plan, layout: Layout): RoomStat[] {
  const stats = new Map<RoomId, RoomStat>();
  for (const r of plan.rooms) {
    const area = roomArea(r);
    const obstacles = plan.obstacles.filter((o) => o.room === r.id).reduce((s, o) => s + Math.abs(polygonArea(o.poly)), 0);
    stats.set(r.id, { id: r.id, name: r.name, area, free: area - obstacles, pieces: [] });
  }
  for (const p of layout.pieces) {
    const id = roomOfPiece(plan, p);
    const s = id ? stats.get(id) : undefined;
    if (!s) continue;
    s.pieces.push(p);
    // rugs and mats do not take floor space
    if (p.h > FLOOR_COVERING_MAX_H) s.free -= footprintArea(p);
  }
  return [...stats.values()].map((s) => ({ ...s, free: Math.max(0, s.free) }));
}

export function formatArea(mm2: number, units: Units): string {
  const sqft = `${Math.round(mm2 / MM2_PER_SQFT)} sq ft`;
  const m2 = `${(mm2 / 1e6).toFixed(1)} m²`;
  return units === 'imperial' ? `${sqft} · ${m2}` : `${m2} · ${sqft}`;
}

/**
 * What the room list shows, minus the selection: membership, names, colours, free areas
 * (to the mm²) and units. Same signature → the existing list can stay.
 */
export function statsSignature(stats: RoomStat[], units: Units): string {
  return `${units}|${stats.map((s) => `${s.id}:${Math.round(s.free)}:${s.pieces.map((p) => `${p.id}/${p.name}/${p.color}`).join(',')}`).join(';')}`;
}

export function roomsSignature(plan: Plan, layout: Layout): string {
  return statsSignature(roomStats(plan, layout), layout.units);
}

const shown = new WeakMap<HTMLElement, string>();

/**
 * Renders the room list into `root`. It is rebuilt only when what it shows changes; a
 * selection change just moves aria-current. Keyboard focus on a piece survives a rebuild.
 */
export function renderRooms(
  root: HTMLElement,
  plan: Plan,
  layout: Layout,
  selected: string | null,
  onPick: (pieceId: string) => void,
): void {
  const stats = roomStats(plan, layout);
  const sig = statsSignature(stats, layout.units);
  if (shown.get(root) !== sig) {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const focusId = active instanceof HTMLElement && root.contains(active) ? (active.dataset.piece ?? null) : null;
    build(root, stats, layout.units, onPick);
    shown.set(root, sig);
    if (focusId) root.querySelector<HTMLElement>(`[data-piece="${CSS.escape(focusId)}"]`)?.focus();
  }
  for (const b of root.querySelectorAll<HTMLElement>('[data-piece]')) {
    if (b.dataset.piece === selected) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
}

function build(root: HTMLElement, stats: RoomStat[], units: Units, onPick: (pieceId: string) => void): void {
  const items = stats.map((s) => {
    const pieces = s.pieces.length
      ? el(
          'ul',
          { class: 'room-pieces' },
          s.pieces.map((p) =>
            el('li', {}, [
              el('button', { type: 'button', class: 'linkish', 'data-piece': p.id, onclick: () => onPick(p.id) }, [
                el('span', { class: 'swatch', style: `background:${p.color}` }),
                p.name || 'Piece',
              ]),
            ]),
          ),
        )
      : null;
    return el('li', { class: 'room' }, [
      el('div', { class: 'room-head' }, [el('strong', {}, [s.name])]),
      el('div', { class: 'room-area' }, [formatArea(s.area, units)]),
      el('div', { class: 'room-free' }, [`Free ${formatArea(s.free, units)}`]),
      pieces,
    ]);
  });
  root.replaceChildren(el('ul', { class: 'rooms' }, items));
}
