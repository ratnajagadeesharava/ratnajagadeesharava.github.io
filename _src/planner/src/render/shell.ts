/**
 * The flat's static shell, generated once from the plan: paintable walls (one
 * merged mesh with a per-face colour range), window glass, the room floors merged into
 * one mesh per finish and tint (a repaint rebuilds only the groups the room left and
 * joined), the ceiling, fixed obstacles, slabs and the neighbouring context massing.
 * The ceiling and plinth are open over the core's open-to-sky voids.
 *
 * World units are metres: world x = plan x, world z = plan z, y up.
 * Setters change GPU data and then call buildShell's onChange (the viewer's requestRender).
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  Path,
  MeshStandardNodeMaterial,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { flatOutline, pointInPolygon, wallFaces } from '../plan/derive';
import { wallSpans } from '../plan/wallSpans';
import type { FloorFinish, Plan, RoomId, Vec2, Wall } from '../plan/types';
import { DEFAULT_WALL, FLOOR_TINT } from '../layout/defaults';
import type { Layout } from '../layout/types';
import { floorMaterial, setFloorTint } from './floors';
import type { Bounds } from './lights';
import { SKIRTING_H } from '../play/constants';

export interface Shell {
  walls: Mesh;
  faceOfTriangle(tri: number): string | null;
  setWallColor(faceId: string, hex: string): void;
  setCeiling(hex: string, visible: boolean): void;
  setFloor(room: RoomId, finish: FloorFinish, tint: string): void;
  roomAt(p: Vec2): RoomId | null;
  /** Show or hide the neighbouring-context footprints (slab and outline). */
  setContextVisible(on: boolean): void;
  /** Everything above, in one group to add to the scene. */
  root: Group;
}

const M = 1 / 1000;
/** Wall tops, seen in plan from above: a dark architectural poché. */
const CAP = '#3b3b48';
const THRESHOLD = '#d9d4cc';
const OBSTACLE = '#d2d2d2';
const SLAB = '#b9b6ae';
const PLINTH = '#55555f';
/** Neighbouring corridor / lobby: a mid-light warm grey, flat on the ground. */
const CONTEXT = '#a9a49b';
const CONTEXT_EDGE = '#6f6b64';
const CONTEXT_T = 15;
const GLASS = '#bcd6e4';
/** Door architraves (light oak) and window frames. */
const DOOR_FRAME = '#cdb08a';
const WINDOW_FRAME = '#f1efea';
/** Architrave width and how far it stands proud of the wall. */
const FRAME_W = 50;
const FRAME_PROUD = 15;
/** Window frame depth (centred in the wall) and mullion width; panes are about this wide. */
const WINDOW_FRAME_D = 60;
const MULLION_W = 40;
const PANE_W = 700;
const SKIRTING_T = 12;
/** Skirting takes its wall face's colour, this much darker. */
const SKIRTING_SHADE = 0.9;
/** Showers are a floor tray, not a block. */
const TRAY_H = 20;
const SLAB_T = 150;

type V3 = [number, number, number];

/** The colour SKIRTING_SHADE as bright (in sRGB, as the eye reads paint). */
export function darker(hex: string): string {
  const rgb = { r: 0, g: 0, b: 0 };
  new Color(hex).getRGB(rgb, SRGBColorSpace);
  const k = SKIRTING_SHADE;
  return `#${new Color().setRGB(rgb.r * k, rgb.g * k, rgb.b * k, SRGBColorSpace).getHexString()}`;
}

/** Plan mm (along / across a wall, height) to world metres. */
function wallFrame(w: Wall) {
  const dx = w.b.x - w.a.x;
  const dz = w.b.z - w.a.z;
  const len = Math.hypot(dx, dz);
  const u = { x: dx / len, z: dz / len };
  const left = { x: u.z, z: -u.x };
  const at = (along: number, across: number, y: number): V3 => [
    (w.a.x + u.x * along + left.x * across) * M,
    y * M,
    (w.a.z + u.z * along + left.z * across) * M,
  ];
  return { len, u, left, at };
}

/** Accumulates triangles with normals and colours; each triangle is wound to face its normal. */
class TriBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  /** Face index per triangle (-1 = not paintable). */
  tri: number[] = [];
  private c = new Color();

  get vertexCount() {
    return this.pos.length / 3;
  }

  triangle(a: V3, b: V3, c: V3, n: V3, hex: string, face: number) {
    // cross((b - a), (c - a)) · n < 0 → flip
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const cy = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const cz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    const verts = cx * n[0] + cy * n[1] + cz * n[2] < 0 ? [a, c, b] : [a, b, c];
    this.c.set(hex);
    for (const v of verts) {
      this.pos.push(v[0], v[1], v[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    this.tri.push(face);
  }

  quad(a: V3, b: V3, c: V3, d: V3, n: V3, hex: string, face = -1) {
    this.triangle(a, b, c, n, hex, face);
    this.triangle(a, c, d, n, hex, face);
  }

  /**
   * An axis-aligned block in a wall's frame (along s0..s1, across c0..c1, height y0..y1 mm);
   * `bottom` adds the underside.
   */
  block(f: ReturnType<typeof wallFrame>, s0: number, s1: number, c0: number, c1: number, y0: number, y1: number, hex: string, face = -1, bottom = false) {
    const L: V3 = [f.left.x, 0, f.left.z];
    const R: V3 = [-f.left.x, 0, -f.left.z];
    const U: V3 = [f.u.x, 0, f.u.z];
    const B: V3 = [-f.u.x, 0, -f.u.z];
    const a = f.at;
    this.quad(a(s0, c1, y0), a(s1, c1, y0), a(s1, c1, y1), a(s0, c1, y1), L, hex, face);
    this.quad(a(s0, c0, y0), a(s1, c0, y0), a(s1, c0, y1), a(s0, c0, y1), R, hex, face);
    this.quad(a(s0, c0, y1), a(s1, c0, y1), a(s1, c1, y1), a(s0, c1, y1), [0, 1, 0], hex, face);
    if (bottom) this.quad(a(s0, c0, y0), a(s1, c0, y0), a(s1, c1, y0), a(s0, c1, y0), [0, -1, 0], hex, face);
    this.quad(a(s0, c0, y0), a(s0, c1, y0), a(s0, c1, y1), a(s0, c0, y1), B, hex, face);
    this.quad(a(s1, c0, y0), a(s1, c1, y0), a(s1, c1, y1), a(s1, c0, y1), U, hex, face);
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nrm), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** A plan polygon as a shape in (x, -z), with holes. */
function planShape(poly: Vec2[], holes: Vec2[][] = []): Shape {
  const shape = new Shape(poly.map((p) => new Vector2(p.x * M, -p.z * M)));
  for (const h of holes) shape.holes.push(new Path(h.map((p) => new Vector2(p.x * M, -p.z * M))));
  return shape;
}

/** A flat polygon in the plan (with holes), extruded from y0 to y1 (mm), as a world-space geometry. */
function prism(poly: Vec2[], y0: number, y1: number, holes: Vec2[][] = []): BufferGeometry {
  const shape = planShape(poly, holes);
  const g = new ExtrudeGeometry(shape, { depth: (y1 - y0) * M, bevelEnabled: false });
  // shape (x, -z) with depth along +Z → world (x, y, z) with depth along +y
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0 * M, 0);
  return g;
}

/** A flat polygon (with holes) at height y (mm) facing up, or down. */
function flatPoly(poly: Vec2[], y: number, down = false, holes: Vec2[][] = []): BufferGeometry {
  const g = new ShapeGeometry(planShape(poly, holes));
  // shape (x, -z) in the XY plane → world (x, 0, z), facing +y
  g.rotateX(-Math.PI / 2);
  g.translate(0, y * M, 0);
  if (down) {
    const idx = g.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, a);
    }
    const n = g.getAttribute('normal');
    for (let i = 0; i < n.count; i++) n.setY(i, -n.getY(i));
  }
  return g;
}

export function planBounds(plan: Plan): Bounds {
  const pts = flatOutline(plan);
  const xs = pts.map((p) => p.x * M);
  const zs = pts.map((p) => p.z * M);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

function buildWalls(plan: Plan, layout: Layout) {
  const b = new TriBuilder();
  const glass = new TriBuilder();
  const faces = wallFaces(plan);
  const faceIds = faces.map((f) => f.id);
  const interior = new Set(faces.filter((f) => f.room !== null).map((f) => f.id));
  /** Each face's vertices; those from `skirt` on are its skirting. */
  const ranges = new Map<string, { start: number; count: number; skirt: number }>();

  const spans = wallSpans(plan);
  plan.walls.forEach((w, wi) => {
    const f = wallFrame(w);
    // faces run from S0 to S1 so junctions close without overlaps (see wallSpans)
    const { s0: S0, s1: S1, cap0, cap1 } = spans[wi]!;
    const h = w.thickness / 2;
    const H = w.height;
    const ops = plan.openings
      .filter((o) => o.wallId === w.id)
      .map((o) => ({
        kind: o.kind,
        s0: Math.max(S0, o.offset - o.width / 2),
        s1: Math.min(S1, o.offset + o.width / 2),
        y0: Math.max(0, o.sill),
        y1: Math.min(H, o.sill + o.height),
      }))
      .sort((p, q) => p.s0 - q.s0);

    // ---- the two paintable faces: outline with door notches, window holes
    const outline: Vector2[] = [new Vector2(S0, 0)];
    for (const o of ops) {
      if (o.y0 > 0) continue;
      outline.push(new Vector2(o.s0, 0), new Vector2(o.s0, o.y1), new Vector2(o.s1, o.y1), new Vector2(o.s1, 0));
    }
    outline.push(new Vector2(S1, 0), new Vector2(S1, H), new Vector2(S0, H));
    const shape = new Shape(outline);
    for (const o of ops) {
      if (o.y0 <= 0) continue;
      shape.holes.push(new Shape([new Vector2(o.s0, o.y0), new Vector2(o.s1, o.y0), new Vector2(o.s1, o.y1), new Vector2(o.s0, o.y1)]));
    }
    const sg = new ShapeGeometry(shape);
    const sp = sg.getAttribute('position');
    const si = sg.getIndex();
    for (const side of ['L', 'R'] as const) {
      const id = `${w.id}:${side}`;
      const face = faceIds.indexOf(id);
      const sign = side === 'L' ? 1 : -1;
      const n: V3 = [f.left.x * sign, 0, f.left.z * sign];
      const hex = layout.wallColors[id] ?? DEFAULT_WALL;
      const start = b.vertexCount;
      const vert = (k: number) => f.at(sp.getX(k), sign * h, sp.getY(k));
      const count = si ? si.count : sp.count;
      for (let t = 0; t < count; t += 3) {
        const k0 = si ? si.getX(t) : t;
        const k1 = si ? si.getX(t + 1) : t + 1;
        const k2 = si ? si.getX(t + 2) : t + 2;
        b.triangle(vert(k0), vert(k1), vert(k2), n, hex, face);
      }
      // skirting along the room side, broken at door openings, right after the face so the
      // face's colour range covers it
      const skirt = b.vertexCount;
      if (interior.has(id)) {
        const skirtHex = darker(hex);
        const c0 = sign > 0 ? h : -h - SKIRTING_T;
        const c1 = sign > 0 ? h + SKIRTING_T : -h;
        let from = S0;
        for (const o of [...ops.filter((q) => q.y0 <= 0), { s0: S1, s1: S1 }]) {
          if (o.s0 - from > 1) b.block(f, from, o.s0, c0, c1, 0, Math.min(SKIRTING_H, H), skirtHex, face);
          from = Math.max(from, o.s1);
        }
      }
      ranges.set(id, { start, count: b.vertexCount - start, skirt });
    }
    sg.dispose();

    // ---- reveals, thresholds and glass in each opening
    const nu: V3 = [f.u.x, 0, f.u.z];
    const nuNeg: V3 = [-f.u.x, 0, -f.u.z];
    for (const o of ops) {
      b.quad(f.at(o.s0, -h, o.y0), f.at(o.s0, h, o.y0), f.at(o.s0, h, o.y1), f.at(o.s0, -h, o.y1), nu, DEFAULT_WALL);
      b.quad(f.at(o.s1, -h, o.y0), f.at(o.s1, h, o.y0), f.at(o.s1, h, o.y1), f.at(o.s1, -h, o.y1), nuNeg, DEFAULT_WALL);
      if (o.y1 < H) b.quad(f.at(o.s0, -h, o.y1), f.at(o.s1, -h, o.y1), f.at(o.s1, h, o.y1), f.at(o.s0, h, o.y1), [0, -1, 0], DEFAULT_WALL);
      if (o.y0 > 0) b.quad(f.at(o.s0, -h, o.y0), f.at(o.s1, -h, o.y0), f.at(o.s1, h, o.y0), f.at(o.s0, h, o.y0), [0, 1, 0], DEFAULT_WALL);
      else b.quad(f.at(o.s0, -h, 1), f.at(o.s1, -h, 1), f.at(o.s1, h, 1), f.at(o.s0, h, 1), [0, 1, 0], THRESHOLD);
      if (o.kind === 'window' || o.kind === 'ventilator') {
        glass.quad(f.at(o.s0, 0, o.y0), f.at(o.s1, 0, o.y0), f.at(o.s1, 0, o.y1), f.at(o.s0, 0, o.y1), [f.left.x, 0, f.left.z], GLASS);
        // frame round the glass, plus mullions between panes
        const fd = WINDOW_FRAME_D / 2;
        const fw = Math.min(FRAME_W, (o.s1 - o.s0) / 4, (o.y1 - o.y0) / 4);
        b.block(f, o.s0, o.s0 + fw, -fd, fd, o.y0, o.y1, WINDOW_FRAME);
        b.block(f, o.s1 - fw, o.s1, -fd, fd, o.y0, o.y1, WINDOW_FRAME);
        b.block(f, o.s0 + fw, o.s1 - fw, -fd, fd, o.y0, o.y0 + fw, WINDOW_FRAME);
        b.block(f, o.s0 + fw, o.s1 - fw, -fd, fd, o.y1 - fw, o.y1, WINDOW_FRAME, -1, true);
        const panes = Math.max(1, Math.round((o.s1 - o.s0) / PANE_W));
        for (let i = 1; i < panes; i++) {
          const m = o.s0 + ((o.s1 - o.s0) * i) / panes;
          b.block(f, m - MULLION_W / 2, m + MULLION_W / 2, -fd, fd, o.y0 + fw, o.y1 - fw, WINDOW_FRAME);
        }
      } else if (o.y0 <= 0) {
        // door architraves on both faces: two jambs and a head, standing proud of the wall
        for (const sign of [1, -1]) {
          const c0 = sign > 0 ? h : -h - FRAME_PROUD;
          const c1 = sign > 0 ? h + FRAME_PROUD : -h;
          const top = Math.min(H, o.y1 + FRAME_W);
          const a0 = Math.max(S0, o.s0 - FRAME_W);
          const a1 = Math.min(S1, o.s1 + FRAME_W);
          if (o.s0 - a0 > 1) b.block(f, a0, o.s0, c0, c1, 0, top, DOOR_FRAME);
          if (a1 - o.s1 > 1) b.block(f, o.s1, a1, c0, c1, 0, top, DOOR_FRAME);
          if (top - o.y1 > 1) b.block(f, o.s0, o.s1, c0, c1, o.y1, top, DOOR_FRAME, -1, true);
        }
      }
    }

    // ---- end caps (free ends and outer corners only) and the top cap
    if (cap0) b.quad(f.at(S0, -h, 0), f.at(S0, h, 0), f.at(S0, h, H), f.at(S0, -h, H), nuNeg, DEFAULT_WALL);
    if (cap1) b.quad(f.at(S1, -h, 0), f.at(S1, h, 0), f.at(S1, h, H), f.at(S1, -h, H), nu, DEFAULT_WALL);
    b.quad(f.at(S0, -h, H), f.at(S1, -h, H), f.at(S1, h, H), f.at(S0, h, H), [0, 1, 0], CAP);
  });

  const walls = new Mesh(b.geometry(), new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }));
  walls.name = 'walls';
  walls.castShadow = true;
  walls.receiveShadow = true;

  const glassMesh = new Mesh(
    glass.geometry(),
    new MeshStandardNodeMaterial({
      color: GLASS,
      roughness: 0.05,
      metalness: 0,
      transparent: true,
      opacity: 0.22,
      side: DoubleSide,
      depthWrite: false,
    }),
  );
  glassMesh.name = 'glass';
  glassMesh.renderOrder = 2;

  return { walls, glassMesh, ranges, faceIds, triFace: Int32Array.from(b.tri) };
}

/** onChange runs after every setter, so the caller can request a frame. */
export function buildShell(plan: Plan, layout: Layout, onChange: () => void = () => {}): Shell {
  const root = new Group();
  root.name = 'shell';

  // ---- walls
  const { walls, glassMesh, ranges, faceIds, triFace } = buildWalls(plan, layout);
  root.add(walls, glassMesh);
  const colorAttr = walls.geometry.getAttribute('color') as BufferAttribute;
  const tmp = new Color();

  // ---- floors: one mesh per finish and tint (a handful for the whole floor, not one per room).
  // The count grows with each distinct finish / tint pair painted (one draw each).
  const groups = new Map<string, Mesh<BufferGeometry, MeshStandardNodeMaterial>>();
  const roomFloor = new Map<RoomId, { finish: FloorFinish; tint: string }>();
  const roomGeo = new Map<RoomId, BufferGeometry>();
  const keyOf = (f: { finish: FloorFinish; tint: string }) => `${f.finish}:${f.tint.toLowerCase()}`;
  for (const r of plan.rooms) {
    roomFloor.set(r.id, layout.floors[r.id] ?? { finish: r.floor, tint: FLOOR_TINT[r.floor] });
    roomGeo.set(r.id, flatPoly(r.poly, 0));
  }
  /** Rebuilds one group's merged geometry from its rooms (creating or dropping its mesh). */
  const rebuildFloor = (key: string, f: { finish: FloorFinish; tint: string }) => {
    const rooms = plan.rooms.filter((r) => keyOf(roomFloor.get(r.id)!) === key).map((r) => r.id);
    let m = groups.get(key);
    if (!rooms.length) {
      if (m) {
        m.removeFromParent();
        m.geometry.dispose();
        m.material.dispose();
        groups.delete(key);
      }
      return;
    }
    const g = mergeGeometries(rooms.map((id) => roomGeo.get(id)!));
    if (!g) throw new Error(`shell: could not merge the ${key} floors`);
    g.computeBoundingSphere();
    if (m) {
      m.geometry.dispose();
      m.geometry = g;
    } else {
      m = new Mesh(g, floorMaterial(f.finish, f.tint));
      m.name = `floors:${key}`;
      m.receiveShadow = true;
      groups.set(key, m);
      root.add(m);
    }
    m.userData.rooms = rooms;
  };
  {
    const seen = new Map<string, { finish: FloorFinish; tint: string }>();
    for (const f of roomFloor.values()) seen.set(keyOf(f), f);
    for (const [k, f] of seen) rebuildFloor(k, f);
  }

  // ---- ceiling (shown only in Walk); it, like the plinth, is open over the open-to-sky voids
  const outline = flatOutline(plan);
  const voids = plan.core.filter((o) => o.kind === 'void' && o.poly.length >= 3).map((o) => o.poly);
  const ceilingMat = new MeshStandardNodeMaterial({ color: layout.ceilingColor, roughness: 0.95, metalness: 0 });
  const ceiling = new Mesh(flatPoly(outline, plan.ceiling, true, voids), ceilingMat);
  ceiling.name = 'ceiling';
  ceiling.visible = false;
  root.add(ceiling);

  // ---- fixed obstacles
  if (plan.obstacles.length) {
    const g = mergeGeometries(plan.obstacles.map((o) => prism(o.poly, 0, Math.max(o.height, TRAY_H))));
    if (g) {
      const m = new Mesh(g, new MeshStandardNodeMaterial({ color: OBSTACLE, roughness: 0.6, metalness: 0 }));
      m.name = 'obstacles';
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    }
  }

  // ---- slabs, plus a plinth under the whole flat so it reads as a cut-away floor
  {
    const slabGeo = mergeGeometries(plan.slabs.map((s) => prism(s.poly, -SLAB_T, -1)));
    const plinthGeo = prism(outline, -SLAB_T - 2, -2, voids);
    if (slabGeo) {
      const m = new Mesh(slabGeo, new MeshStandardNodeMaterial({ color: SLAB, roughness: 0.9, metalness: 0 }));
      m.name = 'slabs';
      m.receiveShadow = true;
      root.add(m);
    }
    const plinth = new Mesh(plinthGeo, new MeshStandardNodeMaterial({ color: PLINTH, roughness: 0.95, metalness: 0 }));
    plinth.name = 'plinth';
    root.add(plinth);
  }

  // ---- neighbouring context: flat floor-level footprints, for orientation only
  const contextParts: (Mesh | LineSegments)[] = [];
  if (plan.context.length) {
    const g = mergeGeometries(plan.context.map((poly) => prism(poly, 0, CONTEXT_T)));
    if (g) {
      const m = new Mesh(g, new MeshStandardNodeMaterial({ color: CONTEXT, roughness: 0.95, metalness: 0 }));
      m.name = 'context';
      m.castShadow = false;
      m.receiveShadow = true;
      root.add(m);
      contextParts.push(m);
    }
    const pts: number[] = [];
    const y = (CONTEXT_T + 1) * M;
    for (const poly of plan.context) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        pts.push(a.x * M, y, a.z * M, b.x * M, y, b.z * M);
      }
    }
    const lg = new BufferGeometry();
    lg.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const outline = new LineSegments(lg, new LineBasicNodeMaterial({ color: CONTEXT_EDGE }));
    outline.name = 'context-outline';
    root.add(outline);
    contextParts.push(outline);
  }

  return {
    walls,
    root,
    faceOfTriangle(tri) {
      const f = triFace[tri];
      return f === undefined || f < 0 ? null : (faceIds[f] ?? null);
    },
    setWallColor(faceId, hex) {
      const r = ranges.get(faceId);
      if (!r) return;
      tmp.set(hex);
      const arr = colorAttr.array as Float32Array;
      for (let v = r.start; v < r.start + r.count; v++) {
        // the skirting is the same colour, darker
        if (v === r.skirt) tmp.set(darker(hex));
        arr[v * 3] = tmp.r;
        arr[v * 3 + 1] = tmp.g;
        arr[v * 3 + 2] = tmp.b;
      }
      colorAttr.addUpdateRange(r.start * 3, r.count * 3);
      colorAttr.needsUpdate = true;
      onChange();
    },
    setCeiling(hex, visible) {
      ceilingMat.color.set(hex);
      ceiling.visible = visible;
      onChange();
    },
    setFloor(room, finish, tint) {
      const was = roomFloor.get(room);
      if (!was) return;
      const next = { finish, tint };
      const from = keyOf(was);
      const to = keyOf(next);
      if (from !== to) {
        const only = groups.get(from);
        if (only && (only.userData.rooms as RoomId[]).length === 1 && !groups.has(to) && was.finish === finish) {
          // the room's own group just changes tint: a uniform write, no rebuild
          setFloorTint(only.material, tint);
          groups.delete(from);
          groups.set(to, only);
          only.name = `floors:${to}`;
          roomFloor.set(room, next);
        } else {
          roomFloor.set(room, next);
          rebuildFloor(from, was);
          rebuildFloor(to, next);
        }
      }
      onChange();
    },
    setContextVisible(on) {
      for (const o of contextParts) o.visible = on;
      onChange();
    },
    roomAt(p) {
      return plan.rooms.find((r) => pointInPolygon(p, r.poly))?.id ?? null;
    },
  };
}
