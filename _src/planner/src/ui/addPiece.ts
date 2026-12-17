/** Add piece: a new piece goes to the centre of the room in the middle of the view. */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import { newId, type Pointer } from '../interact/pointer';
import { pointInPolygon } from '../plan/derive';
import type { Plan, RoomId, Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import type { Store } from '../layout/store';
import type { Viewer } from '../render/renderer';
import type { Shell } from '../render/shell';
import { el } from './dom';
import { pieceForm } from './pieceForm';

const M = 1 / 1000;
const FALLBACK_ROOM: RoomId = 'living';

/** A point inside the polygon near its middle: the bounding-box centre, else the vertex average, else the given point. */
export function roomCentre(poly: Vec2[], fallback: Vec2): Vec2 {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  const box = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
  if (pointInPolygon(box, poly)) return box;
  const avg = { x: xs.reduce((a, b) => a + b, 0) / xs.length, z: zs.reduce((a, b) => a + b, 0) / zs.length };
  return pointInPolygon(avg, poly) ? avg : fallback;
}

/** Plan point (mm) at the middle of the view on the floor, or null. */
function viewCentre(viewer: Viewer): Vec2 | null {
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
    const at = viewCentre(viewer);
    const roomId = (at && shell.roomAt(at)) ?? FALLBACK_ROOM;
    const room = plan.rooms.find((r) => r.id === roomId) ?? plan.rooms[0]!;
    const c = roomCentre(room.poly, at ?? room.poly[0]!);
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
