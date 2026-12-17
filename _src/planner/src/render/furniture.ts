/**
 * Furniture meshes: one mesh per piece, geometry shared per shape and size, material shared
 * per colour, surface and lamp flag. Surfaces are procedural TSL (fabric, wood, metal, plain)
 * at real scale; box pieces get a small bevel. An open front adds one more mesh for that piece
 * (its door panels swung out, or its drawers pulled out). Meshes match the fit engine's footprints (src/fit/fit.ts pieceFootprints):
 * w along local x, d along local z (+z = front), base at the piece's elevation, and
 * rotation.y = −rot (rot turns +x towards +z on the plan).
 */
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Raycaster,
  type UniformNode,
  Vector2,
} from 'three/webgpu';
import { float, mx_noise_float, positionLocal, uniform, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { DEFAULT_MATERIAL, FRONT_SHAPES, type Layout, type Material, type Piece } from '../layout/types';
import { leafHinges } from '../fit/fronts';
import { DRAWER_GAP } from '../play/constants';
import type { Viewer } from './renderer';

const M = 1 / 1000;
/** Pieces thinner than this (rugs) still get a visible slab. */
const MIN_H = 2;
/** Bed: the mattress platform is at most this tall; the headboard takes the full height. */
const MATTRESS_H = 500;
const HEADBOARD_D = 60;
const ROUND_R = 40;
/** Box pieces' edge bevel. */
const BEVEL_R = 6;
const CYL_SEGMENTS = 48;
/** Front door panels' thickness, and the drawers' inset from the sides. */
const PANEL_T = 18;
const DRAWER_INSET = 10;

export const materialOf = (p: Pick<Piece, 'shape' | 'material'>): Material => p.material ?? DEFAULT_MATERIAL[p.shape];

/** 1 in the evening (lamps glow), 0 by day; one uniform shared by every lamp material. */
const glowLevel = uniform(0);

export function setGlow(on: boolean): void {
  glowLevel.value = on ? 1 : 0;
}

/**
 * A procedural surface at real scale (world units are metres; the pattern follows the piece's
 * local axes, so wood grain runs along its width).
 */
export function surfaceMaterial(color: string, kind: Material, glow = false): MeshStandardNodeMaterial {
  const tint = uniform(new Color(color)) as UniformNode<'color', Color>;
  const p = positionLocal;
  const m = new MeshStandardNodeMaterial({ color, metalness: 0, roughness: 0.7 });
  switch (kind) {
    case 'fabric': {
      const weave = mx_noise_float(p.mul(420)).mul(0.035).add(mx_noise_float(p.mul(38)).mul(0.03));
      m.colorNode = tint.mul(float(1).add(weave));
      m.roughnessNode = float(0.9);
      break;
    }
    case 'wood': {
      const grain = mx_noise_float(vec3(p.x.mul(1.6), p.y.mul(48), p.z.mul(48)));
      const fine = mx_noise_float(vec3(p.x.mul(9), p.y.mul(320), p.z.mul(320))).mul(0.045);
      m.colorNode = tint.mul(float(0.9).add(grain.mul(0.12)).add(fine));
      m.roughnessNode = float(0.55).add(grain.mul(0.06));
      break;
    }
    case 'metal': {
      const brush = mx_noise_float(vec3(p.x.mul(3), p.y.mul(700), p.z.mul(700)));
      m.colorNode = tint.mul(float(0.96).add(brush.mul(0.05)));
      m.metalnessNode = float(0.8);
      m.roughnessNode = float(0.34).add(brush.mul(0.08));
      break;
    }
    default:
      m.roughnessNode = float(0.7);
  }
  if (glow) m.emissiveNode = tint.mul(glowLevel.mul(1.4));
  return m;
}

export interface Furniture {
  /** All piece meshes; add to the scene once. */
  root: Group;
  /** Makes the meshes match the layout: adds, moves, reshapes, recolours and removes. */
  syncFurniture(layout: Layout): void;
  /** The id of the piece under the pointer, or null. */
  pickPiece(ev: { clientX: number; clientY: number }): string | null;
  /** Shows each piece's front opened by `progress(id)` (0 hides it). */
  syncFronts(layout: Layout, progress: (id: string) => number): void;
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
    default: {
      // a small bevel catches the light on the edges
      const r = Math.min(BEVEL_R, p.w / 4, p.d / 4, h / 4) * M;
      return new RoundedBoxGeometry(p.w * M, h * M, p.d * M, 2, r).translate(0, (h / 2) * M, 0);
    }
  }
}

/**
 * The open front of a piece in its local frame (base at y = 0), opened by `t` (0 to 1):
 * hinged doors swing out up to 90°, drawers slide out up to their depth. Null when nothing shows.
 */
export function frontGeometry(p: Piece, t: number): BufferGeometry | null {
  const f = p.front;
  if (!f || t <= 0 || !FRONT_SHAPES.has(p.shape) || f.kind === 'sliding') return null;
  const h = Math.max(p.h, MIN_H);
  const face = p.d / 2;
  const parts: BufferGeometry[] = [];
  if (f.kind === 'drawers') {
    const body = p.shape === 'bed' ? Math.min(h, MATTRESS_H) : h;
    const depth = Math.min(f.depth ?? p.d - DRAWER_GAP, p.d);
    const w = Math.max(p.w - 2 * DRAWER_INSET, 1);
    const y0 = body * 0.08;
    const dh = body * 0.84;
    parts.push(box(w, dh, depth, 0, face - depth / 2 + depth * t + 1, y0));
  } else if (p.shape !== 'bed') {
    const leaves = f.leaves ?? 1;
    const lw = p.w / leaves;
    const a = (t * Math.PI) / 2;
    for (const { x, dir } of leafHinges(p.w, leaves)) {
      const g = new BoxGeometry(lw * M, (h - 10) * M, PANEL_T * M);
      // the panel's outer face is on the hinge line, so open it stays inside its zone
      g.translate((dir * lw * M) / 2, ((h - 10) / 2 + 5) * M, (-PANEL_T / 2) * M);
      g.rotateY(-dir * a);
      g.translate(x * M, 0, face * M);
      parts.push(g);
    }
  }
  if (!parts.length) return null;
  const g = parts.length === 1 ? parts[0]! : mergeGeometries(parts);
  if (parts.length > 1) for (const q of parts) q.dispose();
  return g;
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

  const materialKey = (p: Piece) => `${p.color}|${materialOf(p)}|${p.glow ? 1 : 0}`;
  const frontMeshes = new Map<string, { mesh: Mesh<BufferGeometry, MeshStandardNodeMaterial>; key: string }>();

  function takeMaterial(p: Piece): MeshStandardNodeMaterial {
    const key = materialKey(p);
    let s = materials.get(key);
    if (!s) {
      s = { value: surfaceMaterial(p.color, materialOf(p), p.glow), users: 0 };
      s.value.userData.key = key;
      materials.set(key, s);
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
          m = new Mesh(takeGeometry(p), takeMaterial(p));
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
          if (m.material.userData.key !== materialKey(p)) {
            const old = m.material;
            m.material = takeMaterial(p);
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
    syncFronts(layout, progress) {
      const seen = new Set<string>();
      for (const p of layout.pieces) {
        const t = progress(p.id);
        const body = meshes.get(p.id);
        if (t <= 0 || !body) continue;
        const key = `${geometryKey(p)}|${JSON.stringify(p.front ?? null)}|${t}`;
        let fm = frontMeshes.get(p.id);
        if (fm && fm.key === key && fm.mesh.material === body.material) {
          seen.add(p.id);
          fm.mesh.matrix.copy(body.matrix);
          continue;
        }
        const g = frontGeometry(p, t);
        if (!g) continue;
        seen.add(p.id);
        if (!fm) {
          const mesh = new Mesh(g, body.material);
          mesh.name = `front:${p.id}`;
          mesh.userData.frontOf = p.id;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.matrixAutoUpdate = false;
          root.add(mesh);
          fm = { mesh, key };
          frontMeshes.set(p.id, fm);
        } else {
          fm.mesh.geometry.dispose();
          fm.mesh.geometry = g;
          fm.mesh.material = body.material;
          fm.key = key;
        }
        fm.mesh.matrix.copy(body.matrix);
        fm.mesh.matrixWorldNeedsUpdate = true;
      }
      for (const [id, fm] of frontMeshes) {
        if (seen.has(id)) continue;
        root.remove(fm.mesh);
        fm.mesh.geometry.dispose();
        frontMeshes.delete(id);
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
