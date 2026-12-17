/**
 * The complete floor's shell as one mesh in one plain material (vertex colours): walls in a
 * single grey with dark section caps on their tops (as the flat's), door heads over the
 * doors, and plain floors. Nothing here can be furnished or painted.
 */
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardNodeMaterial, ShapeUtils, Vector2 } from 'three/webgpu';
import type { Vec2, Wall } from '../plan/types';
import type { ContextShell } from './types';

const M = 1 / 1000;
export const CONTEXT_WALL = '#d9d6cf';
export const CONTEXT_FLOOR = '#bdb8ae';
/** The flat's wall-top poché. */
export const CONTEXT_CAP = '#3b3b48';
/** Floors sit a hair under the flat's, so the two never fight where they meet. */
const FLOOR_Y = -2;

type V3 = [number, number, number];

export function buildContextShell(s: ContextShell): { root: Group; mesh: Mesh; dispose(): void } {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const c = new Color();
  const tri = (a: V3, b: V3, d: V3, n: V3, hex: string) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const cr = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const vs = cr[0]! * n[0] + cr[1]! * n[1] + cr[2]! * n[2] < 0 ? [a, d, b] : [a, b, d];
    c.set(hex);
    for (const v of vs) {
      pos.push(v[0], v[1], v[2]);
      nrm.push(n[0], n[1], n[2]);
      col.push(c.r, c.g, c.b);
    }
  };
  const quad = (a: V3, b: V3, d: V3, e: V3, n: V3, hex: string) => {
    tri(a, b, d, n, hex);
    tri(a, d, e, n, hex);
  };

  /** A block along a wall: s0..s1 along it, its full thickness across, y0..y1 high (mm). */
  const block = (w: Wall, s0: number, s1: number, y0: number, y1: number, bottom: boolean) => {
    const dx = w.b.x - w.a.x;
    const dz = w.b.z - w.a.z;
    const len = Math.hypot(dx, dz);
    const u = { x: dx / len, z: dz / len };
    const l = { x: u.z, z: -u.x };
    const h = w.thickness / 2;
    const at = (s: number, t: number, y: number): V3 => [(w.a.x + u.x * s + l.x * t) * M, y * M, (w.a.z + u.z * s + l.z * t) * M];
    const L: V3 = [l.x, 0, l.z];
    const R: V3 = [-l.x, 0, -l.z];
    const U: V3 = [u.x, 0, u.z];
    const B: V3 = [-u.x, 0, -u.z];
    quad(at(s0, h, y0), at(s1, h, y0), at(s1, h, y1), at(s0, h, y1), L, CONTEXT_WALL);
    quad(at(s0, -h, y0), at(s1, -h, y0), at(s1, -h, y1), at(s0, -h, y1), R, CONTEXT_WALL);
    quad(at(s0, -h, y0), at(s0, h, y0), at(s0, h, y1), at(s0, -h, y1), B, CONTEXT_WALL);
    quad(at(s1, -h, y0), at(s1, h, y0), at(s1, h, y1), at(s1, -h, y1), U, CONTEXT_WALL);
    if (y1 >= w.height) quad(at(s0, -h, y1), at(s1, -h, y1), at(s1, h, y1), at(s0, h, y1), [0, 1, 0], CONTEXT_CAP);
    else quad(at(s0, -h, y1), at(s1, -h, y1), at(s1, h, y1), at(s0, h, y1), [0, 1, 0], CONTEXT_WALL);
    if (bottom) quad(at(s0, -h, y0), at(s1, -h, y0), at(s1, h, y0), at(s0, h, y0), [0, -1, 0], CONTEXT_WALL);
  };

  for (const w of s.walls) {
    const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
    if (len === 0) continue;
    const gaps = s.openings
      .filter((o) => o.wallId === w.id && (o.kind === 'door' || o.kind === 'french'))
      .map((o) => ({ g0: Math.max(0, o.offset - o.width / 2), g1: Math.min(len, o.offset + o.width / 2), head: o.height }))
      .sort((a, b) => a.g0 - b.g0);
    let at = 0;
    for (const g of gaps) {
      if (g.g0 > at) block(w, at, g.g0, 0, w.height, false);
      // the door head
      if (g.head < w.height && g.g1 > g.g0) block(w, g.g0, g.g1, g.head, w.height, true);
      at = Math.max(at, g.g1);
    }
    if (at < len) block(w, at, len, 0, w.height, false);
  }

  for (const poly of s.floors) {
    if (poly.length < 3) continue;
    const contour = poly.map((p: Vec2) => new Vector2(p.x, p.z));
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const v = (n: number): V3 => [poly[n]!.x * M, FLOOR_Y * M, poly[n]!.z * M];
      tri(v(i!), v(j!), v(k!), [0, 1, 0], CONTEXT_FLOOR);
    }
  }

  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeBoundingSphere();
  const mat = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new Mesh(g, mat);
  mesh.name = 'complete-floor';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new Group();
  root.name = 'complete-floor';
  root.add(mesh);
  return {
    root,
    mesh,
    dispose() {
      g.dispose();
      mat.dispose();
    },
  };
}
