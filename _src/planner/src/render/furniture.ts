/**
 * Furniture meshes: one mesh per piece, geometry shared per shape and size, material shared
 * per colour. Meshes match the fit engine's footprints (src/fit/fit.ts pieceFootprints):
 * w along local x, d along local z (+z = front), base at the piece's elevation, and
 * rotation.y = −rot (rot turns +x towards +z on the plan).
 */
import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Raycaster,
  Vector2,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Layout, Piece } from '../layout/types';
import type { Viewer } from './renderer';

const M = 1 / 1000;
/** Pieces thinner than this (rugs) still get a visible slab. */
const MIN_H = 2;
/** Bed: the mattress platform is at most this tall; the headboard takes the full height. */
const MATTRESS_H = 500;
const HEADBOARD_D = 60;
const ROUND_R = 40;
const CYL_SEGMENTS = 48;

export interface Furniture {
  /** All piece meshes; add to the scene once. */
  root: Group;
  /** Makes the meshes match the layout: adds, moves, reshapes, recolours and removes. */
  syncFurniture(layout: Layout): void;
  /** The id of the piece under the pointer, or null. */
  pickPiece(ev: { clientX: number; clientY: number }): string | null;
}

interface Shared<T> {
  value: T;
  users: number;
}

function geometryKey(p: Piece): string {
  const arm = p.shape === 'lshape' && p.arm ? `${p.arm.w}x${p.arm.d}` : '';
  return `${p.shape}|${p.w}|${p.d}|${p.h}|${arm}`;
}

/** A box in world metres with its base at y = 0, centred on (cx, cz) in local mm. */
function box(w: number, h: number, d: number, cx = 0, cz = 0, y0 = 0): BufferGeometry {
  return new BoxGeometry(w * M, h * M, d * M).translate(cx * M, (y0 + h / 2) * M, cz * M);
}

function buildGeometry(p: Piece): BufferGeometry {
  const h = Math.max(p.h, MIN_H);
  const hw = p.w / 2;
  const hd = p.d / 2;
  switch (p.shape) {
    case 'rounded': {
      const r = Math.min(ROUND_R, p.w / 4, p.d / 4, h / 4) * M;
      return new RoundedBoxGeometry(p.w * M, h * M, p.d * M, 3, r).translate(0, (h / 2) * M, 0);
    }
    case 'cylinder': {
      // unit radius scaled to w x d, so an elliptical table works too
      const g = new CylinderGeometry(0.5, 0.5, h * M, CYL_SEGMENTS);
      g.scale(p.w * M, 1, p.d * M);
      return g.translate(0, (h / 2) * M, 0);
    }
    case 'lshape': {
      if (!p.arm) return box(p.w, h, p.d);
      const armW = Math.min(p.arm.w, p.w);
      const armD = Math.min(p.arm.d, p.d);
      const parts = [box(armW, h, armD, -hw + armW / 2, hd - armD / 2)];
      if (p.d - armD > 0) parts.push(box(p.w, h, p.d - armD, 0, -armD / 2));
      const g = mergeGeometries(parts) ?? box(p.w, h, p.d);
      for (const q of parts) q.dispose();
      return g;
    }
    case 'bed': {
      const head = Math.min(HEADBOARD_D, p.d / 4);
      const mattress = Math.min(h, MATTRESS_H);
      const parts = [box(p.w, mattress, p.d - head, 0, head / 2), box(p.w, h, head, 0, -hd + head / 2)];
      const g = mergeGeometries(parts) ?? box(p.w, h, p.d);
      for (const q of parts) q.dispose();
      return g;
    }
    default:
      return box(p.w, h, p.d);
  }
}

export function createFurniture(viewer: Viewer): Furniture {
  const root = new Group();
  root.name = 'furniture';
  const meshes = new Map<string, Mesh<BufferGeometry, MeshStandardNodeMaterial>>();
  const geometries = new Map<string, Shared<BufferGeometry>>();
  const materials = new Map<string, Shared<MeshStandardNodeMaterial>>();
  const raycaster = new Raycaster();
  const ndc = new Vector2();

  function takeGeometry(p: Piece): BufferGeometry {
    const key = geometryKey(p);
    let s = geometries.get(key);
    if (!s) {
      s = { value: buildGeometry(p), users: 0 };
      s.value.userData.key = key;
      geometries.set(key, s);
    }
    s.users++;
    return s.value;
  }

  function takeMaterial(color: string): MeshStandardNodeMaterial {
    let s = materials.get(color);
    if (!s) {
      s = { value: new MeshStandardNodeMaterial({ color, roughness: 0.75, metalness: 0 }), users: 0 };
      s.value.userData.key = color;
      materials.set(color, s);
    }
    s.users++;
    return s.value;
  }

  function release<T extends { dispose(): void; userData: Record<string, unknown> }>(map: Map<string, Shared<T>>, v: T): void {
    const key = v.userData.key as string;
    const s = map.get(key);
    if (!s || --s.users > 0) return;
    s.value.dispose();
    map.delete(key);
  }

  return {
    root,
    syncFurniture(layout) {
      const seen = new Set<string>();
      for (const p of layout.pieces) {
        seen.add(p.id);
        let m = meshes.get(p.id);
        if (!m) {
          m = new Mesh(takeGeometry(p), takeMaterial(p.color));
          m.name = `piece:${p.id}`;
          m.userData.pieceId = p.id;
          m.castShadow = true;
          m.receiveShadow = true;
          m.matrixAutoUpdate = false;
          meshes.set(p.id, m);
          root.add(m);
        } else {
          if (m.geometry.userData.key !== geometryKey(p)) {
            const old = m.geometry;
            m.geometry = takeGeometry(p);
            release(geometries, old);
          }
          if (m.material.userData.key !== p.color) {
            const old = m.material;
            m.material = takeMaterial(p.color);
            release(materials, old);
          }
        }
        m.position.set(p.x * M, p.elevation * M, p.z * M);
        m.rotation.set(0, (-p.rot * Math.PI) / 180, 0);
        m.updateMatrix();
      }
      for (const [id, m] of meshes) {
        if (seen.has(id)) continue;
        root.remove(m);
        release(geometries, m.geometry);
        release(materials, m.material);
        meshes.delete(id);
      }
      viewer.requestRender();
    },
    pickPiece(ev) {
      if (!meshes.size) return null;
      const rect = viewer.dom.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, viewer.camera());
      const hit = raycaster.intersectObjects([...meshes.values()], false)[0];
      return hit ? (hit.object.userData.pieceId as string) : null;
    },
  };
}
