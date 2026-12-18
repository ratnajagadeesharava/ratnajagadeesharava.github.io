/**
 * Add piece: a new piece goes to the centre of the room at the view's focus (the walker in Walk,
 * the Top / Orbit target), else of the start-in flat's living room, else of the plan's first room.
 */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import { newId, type Pointer } from '../interact/pointer';
import { pointInPolygon } from '../plan/derive';
import type { Plan, Room, RoomId, Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import type { Store } from '../layout/store';
import type { Viewer } from '../render/renderer';
import type { Shell } from '../render/shell';
import { el } from './dom';
import { pieceForm } from './pieceForm';

const M = 1 / 1000;

let startFlat: string | null = null;

/** The flat the planner starts in (main.ts keeps it current): its living room is the fallback. */
export function setAddPieceStartFlat(flatId: string | null): void {
  startFlat = flatId;
}

/**
 * The room a new piece goes to: `focusRoom` (the room at the view's focus) when the plan has it,
 * else the living room of flat `startFlatId`, else the plan's first room.
 */
export function defaultRoom(plan: Plan, focusRoom: RoomId | null, startFlatId: string | null): Room {
  const at = focusRoom === null ? undefined : plan.rooms.find((r) => r.id === focusRoom);
  if (at) return at;
  const own = startFlatId === null ? [] : plan.rooms.filter((r) => r.flat === startFlatId);
  return own.find((r) => /(^|-)living$/.test(r.id)) ?? own.find((r) => /living/i.test(r.name)) ?? plan.rooms[0]!;
}

/** A point inside the polygon near its middle: the bounding-box centre, else the vertex average, else the given point. */
export function roomCentre(poly: Vec2[], fallback: Vec2): Vec2 {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  const box = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
  if (pointInPolygon(box, poly)) return box;
  const avg = { x: xs.reduce((a, b) => a + b, 0) / xs.length, z: zs.reduce((a, b) => a + b, 0) / zs.length };
  return pointInPolygon(avg, poly) ? avg : fallback;
}

/** The view's focus (plan mm): the walker in Walk, else the controls' target, else the floor at the middle of the view. */
function viewFocus(viewer: Viewer): Vec2 | null {
  if (viewer.view() === 'walk') {
    const c = viewer.camera().position;
    return { x: c.x / M, z: c.z / M };
  }
  const t = (viewer.controls() as unknown as { target?: Vector3 }).target;
  if (t) return { x: t.x / M, z: t.z / M };
  const rc = new Raycaster();
  rc.setFromCamera(new Vector2(0, 0), viewer.camera());
  const hit = new Vector3();
  if (!rc.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), hit)) return null;
  return { x: hit.x / M, z: hit.z / M };
}

export function mountAddPiece(
  root: HTMLElement,
  ctx: { viewer: Viewer; shell: Shell; store: Store; pointer: Pointer; plan: Plan },
): { refreshUnits(): void } {
  const { viewer, shell, store, pointer, plan } = ctx;
  const form = pieceForm(() => store.get().units, { idPrefix: 'add', onInput: () => sync() });
  const add = el('button', { type: 'button', class: 'btn primary', disabled: true }, ['Add']);
  const sync = () => {
    add.disabled = form.values() === null;
  };
  form.clear();
  sync();

  add.addEventListener('click', () => {
    const spec = form.values();
    if (!spec) return;
    const at = viewFocus(viewer);
    const focusRoom = at ? shell.roomAt(at) : null;
    const room = defaultRoom(plan, focusRoom, startFlat);
    const c = roomCentre(room.poly, at && room.id === focusRoom ? at : room.poly[0]!);
    const p: Piece = { id: newId(), ...spec, x: Math.round(c.x), z: Math.round(c.z), rot: 0, locked: false };
    if (spec.shape !== 'lshape') delete p.arm;
    store.set({ ...store.get(), pieces: [...store.get().pieces, p] });
    // selecting shows its fit outline and clearances straight away
    pointer.select(p.id);
  });

  root.append(form.root, el('div', { class: 'actions' }, [add]));
  return {
    refreshUnits() {
      form.refreshUnits();
      sync();
    },
  };
}
