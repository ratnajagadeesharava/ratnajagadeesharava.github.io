/**
 * Door leaves: a light oak slab with its handles merged in, hinged at the jamb on the side the
 * door swings into. Leaves of one size share a geometry and are drawn as one InstancedMesh (a
 * handful of draws for the whole floor); each leaf is an instance whose matrix is its hinge
 * and swing. sync() turns each leaf to its DoorState angle.
 */
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  type Object3D,
  Raycaster,
  type UniformNode,
  Vector2,
} from 'three/webgpu';
import { float, mx_noise_float, positionGeometry, uniform, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { doorHinge } from '../fit/fronts';
import type { Plan } from '../plan/types';
import type { DoorState } from '../play/doorState';
import { LEAF_THICK } from '../play/constants';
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
  /** The leaf's instance matrix (hinge and swing, in the leaves' group), or null. */
  matrixOf(id: string): Matrix4 | null;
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
 * The furniture's wood surface, but read in the leaf's own frame (positionGeometry, before the
 * instance matrix), so the grain stays on the leaf as it swings.
 */
function leafMaterial(): MeshStandardNodeMaterial {
  const tint = uniform(new Color(LEAF_COLOR)) as UniformNode<'color', Color>;
  const p = positionGeometry;
  const m = new MeshStandardNodeMaterial({ color: LEAF_COLOR, metalness: 0, roughness: 0.7 });
  const grain = mx_noise_float(vec3(p.x.mul(1.6), p.y.mul(48), p.z.mul(48)));
  const fine = mx_noise_float(vec3(p.x.mul(9), p.y.mul(320), p.z.mul(320))).mul(0.045);
  m.colorNode = tint.mul(float(0.9).add(grain.mul(0.12)).add(fine));
  m.roughnessNode = float(0.55).add(grain.mul(0.06));
  return m;
}

/**
 * `occluders` (pieces, walls) are raycast with the leaves: a leaf is picked only when it is the
 * nearest thing under the pointer.
 */
export function createDoorLeaves(viewer: Pick<Viewer, 'dom' | 'camera' | 'requestRender'>, plan: Plan, doors: DoorState, occluders: () => Object3D[] = () => []): DoorLeaves {
  const root = new Group();
  root.name = 'door-leaves';
  const material = leafMaterial();

  type Leaf = { id: string; hinge: { x: number; z: number }; closed: { x: number; z: number }; open: { x: number; z: number } };
  // leaves grouped by size (one shared geometry, one InstancedMesh each)
  const sizes = new Map<string, { width: number; height: number; leaves: Leaf[] }>();
  for (const id of doors.ids()) {
    const h = doorHinge(plan, id);
    const o = plan.openings.find((q) => q.id === id);
    if (!h || !o) continue;
    const key = `${h.width}x${o.height}`;
    let s = sizes.get(key);
    if (!s) sizes.set(key, (s = { width: h.width, height: o.height, leaves: [] }));
    s.leaves.push({ id, hinge: h.hinge, closed: h.closed, open: h.open });
  }
  const meshes: InstancedMesh[] = [];
  /** Door id → its mesh and instance. */
  const where = new Map<string, { mesh: InstancedMesh; index: number; leaf: Leaf }>();
  for (const [key, s] of sizes) {
    const mesh = new InstancedMesh(leafGeometry(s.width, s.height), material, s.leaves.length);
    mesh.name = `leaves:${key}`;
    mesh.userData.doorIds = s.leaves.map((l) => l.id);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    s.leaves.forEach((leaf, index) => where.set(leaf.id, { mesh, index, leaf }));
    meshes.push(mesh);
    root.add(mesh);
  }

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const m4 = new Matrix4();

  function sync(): void {
    for (const [id, { mesh, index, leaf }] of where) {
      const a = (doors.angle(id) * Math.PI) / 180;
      const ux = Math.cos(a) * leaf.closed.x + Math.sin(a) * leaf.open.x;
      const uz = Math.cos(a) * leaf.closed.z + Math.sin(a) * leaf.open.z;
      // rotation about y by θ maps local +x to (cos θ, 0, −sin θ)
      m4.makeRotationY(-Math.atan2(uz, ux)).setPosition(leaf.hinge.x * M, 0, leaf.hinge.z * M);
      mesh.setMatrixAt(index, m4);
    }
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      // culling and picking use the instances' bounds
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
    }
    viewer.requestRender();
  }
  sync();

  return {
    root,
    sync,
    matrixOf(id) {
      const w = where.get(id);
      if (!w) return null;
      const out = new Matrix4();
      w.mesh.getMatrixAt(w.index, out);
      return out;
    },
    pick(ev) {
      const rect = viewer.dom.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, viewer.camera());
      const hit = raycaster.intersectObjects([...meshes, ...occluders()], false)[0];
      if (!hit || hit.instanceId === undefined || !meshes.includes(hit.object as InstancedMesh)) return null;
      return ((hit.object.userData.doorIds as string[])[hit.instanceId] as string | undefined) ?? null;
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
