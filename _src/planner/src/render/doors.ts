/**
 * Door leaves: one mesh (one draw) per door, a light oak slab with its handles merged in, hinged at the
 * jamb on the side the door swings into. sync() turns each leaf to its DoorState angle.
 */
import { BoxGeometry, type BufferGeometry, Group, Mesh, type Object3D, Raycaster, Vector2 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { doorHinge } from '../fit/fronts';
import type { Plan } from '../plan/types';
import type { DoorState } from '../play/doorState';
import { LEAF_THICK } from '../play/constants';
import { surfaceMaterial } from './furniture';
import type { Viewer } from './renderer';
import { WALK_PICK, type WalkPickDetail } from '../views/views';

const M = 1 / 1000;
const LEAF_COLOR = '#d9bf98';
/** Clearance under the leaf and either side of it, mm. */
const GAP = 6;
const HANDLE = { w: 120, h: 20, d: 50, y: 1000, from: 80 };

export interface DoorLeaves {
  root: Group;
  /** The door whose leaf is under the pointer, or null. */
  pick(ev: { clientX: number; clientY: number }): string | null;
  /** Turns every leaf to its current angle. */
  sync(): void;
}

/** A leaf in its hinge frame: along +x from the hinge, centred on z = 0, base at the floor. */
function leafGeometry(width: number, height: number): BufferGeometry {
  const w = width - 2 * GAP;
  const h = height - GAP;
  const slab = new BoxGeometry(w * M, h * M, LEAF_THICK * M).translate((GAP + w / 2) * M, (GAP + h / 2) * M, 0);
  const handles = [1, -1].map((side) =>
    new BoxGeometry(HANDLE.w * M, HANDLE.h * M, HANDLE.d * M).translate(
      (width - HANDLE.from - HANDLE.w / 2) * M,
      HANDLE.y * M,
      side * ((LEAF_THICK + HANDLE.d) / 2) * M,
    ),
  );
  const g = mergeGeometries([slab, ...handles])!;
  slab.dispose();
  for (const q of handles) q.dispose();
  return g;
}

/**
 * `occluders` (pieces, walls) are raycast with the leaves: a leaf is picked only when it is the
 * nearest thing under the pointer.
 */
export function createDoorLeaves(viewer: Viewer, plan: Plan, doors: DoorState, occluders: () => Object3D[] = () => []): DoorLeaves {
  const root = new Group();
  root.name = 'door-leaves';
  const material = surfaceMaterial(LEAF_COLOR, 'wood');
  const leaves = new Map<string, { mesh: Mesh; closed: { x: number; z: number }; open: { x: number; z: number } }>();

  for (const id of doors.ids()) {
    const h = doorHinge(plan, id);
    const o = plan.openings.find((q) => q.id === id);
    if (!h || !o) continue;
    const mesh = new Mesh(leafGeometry(h.width, o.height), material);
    mesh.name = `leaf:${id}`;
    mesh.userData.doorId = id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.position.set(h.hinge.x * M, 0, h.hinge.z * M);
    leaves.set(id, { mesh, closed: h.closed, open: h.open });
    root.add(mesh);
  }

  const raycaster = new Raycaster();
  const ndc = new Vector2();

  function sync(): void {
    for (const [id, l] of leaves) {
      const a = (doors.angle(id) * Math.PI) / 180;
      const ux = Math.cos(a) * l.closed.x + Math.sin(a) * l.open.x;
      const uz = Math.cos(a) * l.closed.z + Math.sin(a) * l.open.z;
      // rotation.y = θ maps local +x to (cos θ, 0, −sin θ)
      l.mesh.rotation.set(0, -Math.atan2(uz, ux), 0);
      l.mesh.updateMatrix();
    }
    viewer.requestRender();
  }
  sync();

  return {
    root,
    sync,
    pick(ev) {
      const rect = viewer.dom.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, viewer.camera());
      const hit = raycaster.intersectObjects([...[...leaves.values()].map((l) => l.mesh), ...occluders()], false)[0];
      return (hit?.object.userData.doorId as string | undefined) ?? null;
    },
  };
}

/**
 * Walk's centre-dot click and touch tap (WALK_PICK, sent by its input layer) try the door leaves
 * first: a hit toggles that door and marks the event handled, so the wall picker skips it.
 * Listens in the capture phase on `target` (an ancestor of the layer), ahead of the wall picker.
 */
export function attachWalkDoorPick(
  target: EventTarget,
  viewer: Pick<Viewer, 'view' | 'dom'>,
  pick: (ev: { clientX: number; clientY: number }) => string | null,
  toggle: (id: string) => void,
): void {
  target.addEventListener(
    WALK_PICK,
    (ev) => {
      if (viewer.view() !== 'walk') return;
      const at = (ev as CustomEvent<WalkPickDetail>).detail;
      const rect = viewer.dom.getBoundingClientRect();
      const id = pick({ clientX: at?.clientX ?? rect.left + rect.width / 2, clientY: at?.clientY ?? rect.top + rect.height / 2 });
      if (!id) return;
      ev.preventDefault();
      ev.stopPropagation();
      toggle(id);
    },
    { capture: true },
  );
}
