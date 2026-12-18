/**
 * The building core's look, built from the plan's CoreObject polygons only:
 *
 * - lift: a 50 mm steel frame and two closed brushed-steel panels on the object's `door` line,
 *   and the car inside (steel floor and walls, the front wall open where the doors are);
 * - stair: two flights (nominal riser 150 mm, tread 280 mm, as many steps as fit the well's
 *   length) with a mid landing at half the ceiling height and a 900 mm handrail;
 * - void: a 1000 mm railing on its edge (the floor and ceiling over it are the shell's concern);
 * - shafts (fire, electrical, EB panel, communication): a steel access door on the object's `door`
 *   line (its corridor side), through the wall it lies in, proud of the corridor face.
 *
 * Everything is merged per material: at most one mesh each for steel, the lift door panels and
 * the stone of the stairs.
 *
 * World units are metres: world x = plan x / 1000, world z = plan z / 1000, y up.
 */
import {
  BoxGeometry,
  type BufferGeometry,
  ExtrudeGeometry,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Shape,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DOOR_H, INT_WALL } from '../plan/constants';
import type { CoreObject, Plan, Vec2, Wall } from '../plan/types';

const M = 1 / 1000;

export const STEEL = '#9aa0a6';
const STONE = '#cbc5ba';

/** Stair dimensions (mm). */
export const RISER = 150;
export const TREAD = 280;
export const HANDRAIL_H = 900;
/** Gap between the two flights, where the handrail runs. */
const STAIR_GAP = 100;
/** Thickness under each step and the landing (the waist), so the upper flight is open below. */
const WAIST = 150;
const RAIL = 50;
const POST = 40;

/** Lift dimensions (mm). */
const FRAME = 50;
const FRAME_DEPTH = 150;
const PANEL_T = 30;
const PANEL_GAP = 10;
const CAR_H = 2400;
const CAR_WALL = 50;

export const VOID_RAIL_H = 1000;
const VOID_POST_STEP = 1500;

/**
 * A shaft's access door spans its wall, from the door line to just proud of the corridor face:
 * the wall's thickness is the plan's (wallThicknessAt), this when no plan wall is found.
 */
const SHAFT_WALL = INT_WALL;
const SHAFT_DOOR_W = 750;
const EB_DOOR_W = 1200;

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
export interface Tread extends Rect {
  /** Top of the step (mm). */
  y: number;
}
export interface Flight {
  risers: number;
  /** Actual riser height (mm): half the ceiling over the riser count, ~150. */
  rise: number;
  tread: number;
  /** Risers − 1 treads; the last riser lands on the landing (or the floor above). */
  treads: Tread[];
  /** Plan points of the flight's nosing line start and end (mm), with heights. */
  from: { p: Vec2; y: number };
  to: { p: Vec2; y: number };
}
export interface StairLayout {
  flights: [Flight, Flight];
  landing: Rect & { y: number };
}

interface Box2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
function bounds(poly: Vec2[]): Box2 {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** Area centroid (falls back to the vertex mean for a degenerate polygon). */
export function polyCentre(poly: Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const k = p.x * q.z - q.x * p.z;
    a += k;
    cx += (p.x + q.x) * k;
    cz += (p.z + q.z) * k;
  }
  if (Math.abs(a) < 1e-9) {
    const n = Math.max(1, poly.length);
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, z: poly.reduce((s, p) => s + p.z, 0) / n };
  }
  return { x: cx / (3 * a), z: cz / (3 * a) };
}

/**
 * The stair in a well: the long side of the poly's bounding box is the run. The flights sit
 * side by side across the short side with a 100 mm gap; a floor landing at one end and the mid
 * landing at the other, each as deep as a flight is wide (at most a quarter of the run).
 * The floor landing is at the end nearer the stair's `door` midpoint if it has one, otherwise
 * at the low end (min x or min z).
 */
export function stairFlights(poly: Vec2[], ceiling: number, door?: { a: Vec2; b: Vec2 }): StairLayout {
  const b = bounds(poly);
  const alongX = b.maxX - b.minX > b.maxZ - b.minZ;
  const [uMin, uMax, vMin, vMax] = alongX ? [b.minX, b.maxX, b.minZ, b.maxZ] : [b.minZ, b.maxZ, b.minX, b.maxX];
  const L = uMax - uMin;
  const W = vMax - vMin;
  let dir = 1;
  if (door) {
    const m = { x: (door.a.x + door.b.x) / 2, z: (door.a.z + door.b.z) / 2 };
    const u = alongX ? m.x : m.z;
    if (Math.abs(u - uMax) < Math.abs(u - uMin)) dir = -1;
  }
  const uFloor = dir > 0 ? uMin : uMax;
  /** s = distance along the run from the floor end. */
  const at = (s: number, v: number): Vec2 => {
    const u = uFloor + dir * s;
    return alongX ? { x: u, z: v } : { x: v, z: u };
  };
  const rectOf = (s0: number, s1: number, v0: number, v1: number): Rect => {
    const p = at(s0, v0);
    const q = at(s1, v1);
    return { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), z0: Math.min(p.z, q.z), z1: Math.max(p.z, q.z) };
  };

  const half = ceiling / 2;
  const fw = (W - STAIR_GAP) / 2;
  const D = Math.min(fw, L / 4);
  const target = Math.max(2, Math.round(half / RISER));
  const fit = Math.floor((L - 2 * D) / TREAD) + 1;
  const n = Math.max(2, Math.min(target, fit));
  const rise = half / n;
  const sLand = L - D;
  const s0 = sLand - (n - 1) * TREAD;
  const lane1: [number, number] = [vMin, vMin + fw];
  const lane2: [number, number] = [vMax - fw, vMax];
  const vRail = (vMin + vMax) / 2;

  const up: Tread[] = [];
  const down: Tread[] = [];
  for (let k = 1; k < n; k++) {
    up.push({ ...rectOf(s0 + (k - 1) * TREAD, s0 + k * TREAD, lane1[0], lane1[1]), y: k * rise });
    down.push({ ...rectOf(sLand - k * TREAD, sLand - (k - 1) * TREAD, lane2[0], lane2[1]), y: half + k * rise });
  }
  const f1: Flight = {
    risers: n,
    rise,
    tread: TREAD,
    treads: up,
    from: { p: at(s0, vRail), y: rise },
    to: { p: at(sLand, vRail), y: half },
  };
  const f2: Flight = {
    risers: n,
    rise,
    tread: TREAD,
    treads: down,
    from: { p: at(sLand, vRail), y: half + rise },
    to: { p: at(s0, vRail), y: ceiling },
  };
  return { flights: [f1, f2], landing: { ...rectOf(sLand, L, vMin, vMax), y: half } };
}

/** The poly edge an access door goes on: the one whose midpoint has the largest x. */
export function accessEdge(poly: Vec2[]): { a: Vec2; b: Vec2 } {
  let best = 0;
  let bestX = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const mx = (a.x + b.x) / 2;
    if (mx > bestX + 1e-9) {
      bestX = mx;
      best = i;
    }
  }
  return { a: poly[best]!, b: poly[(best + 1) % poly.length]! };
}

// ---- geometry helpers (inputs in mm, output in world metres, unindexed so they all merge)

function plain(g: BufferGeometry): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  return out;
}

/** An axis-aligned box. */
function aabb(r: Rect, y0: number, y1: number): BufferGeometry {
  const g = new BoxGeometry((r.x1 - r.x0) * M, (y1 - y0) * M, (r.z1 - r.z0) * M);
  g.translate(((r.x0 + r.x1) / 2) * M, ((y0 + y1) / 2) * M, ((r.z0 + r.z1) / 2) * M);
  return plain(g);
}

/**
 * A box standing on the plan: `len` along the unit direction t, `depth` across it, from y0 to
 * y1, centred at c (all mm).
 */
function slab(c: Vec2, t: Vec2, len: number, depth: number, y0: number, y1: number): BufferGeometry {
  const g = new BoxGeometry(len * M, (y1 - y0) * M, depth * M);
  // rotateY(θ) maps local +x to (cos θ, 0, −sin θ)
  g.rotateY(Math.atan2(-t.z, t.x));
  g.translate(c.x * M, ((y0 + y1) / 2) * M, c.z * M);
  return plain(g);
}

/** A square bar between two 3D points (mm, plan x/z with height y). */
function bar(a: { p: Vec2; y: number }, b: { p: Vec2; y: number }, size: number): BufferGeometry {
  const A = new Vector3(a.p.x * M, a.y * M, a.p.z * M);
  const B = new Vector3(b.p.x * M, b.y * M, b.p.z * M);
  const d = B.clone().sub(A);
  const len = d.length();
  const g = new BoxGeometry(len, size * M, size * M);
  const x = d.normalize();
  const ref = Math.abs(x.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const y = ref.sub(x.clone().multiplyScalar(ref.dot(x))).normalize();
  const z = new Vector3().crossVectors(x, y);
  g.applyMatrix4(new Matrix4().makeBasis(x, y, z).setPosition(A.add(B).multiplyScalar(0.5)));
  return plain(g);
}

/** A polygon extruded from y0 to y1 (mm). */
function prism(poly: Vec2[], y0: number, y1: number): BufferGeometry {
  const shape = new Shape(poly.map((p) => new Vector2(p.x * M, -p.z * M)));
  const g = new ExtrudeGeometry(shape, { depth: (y1 - y0) * M, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0 * M, 0);
  return plain(g);
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });
const len2 = (a: Vec2) => Math.hypot(a.x, a.z);
const unit = (a: Vec2): Vec2 => {
  const l = len2(a) || 1;
  return { x: a.x / l, z: a.z / l };
};
const along = (a: Vec2, t: Vec2, s: number): Vec2 => ({ x: a.x + t.x * s, z: a.z + t.z * s });
/** The edge normal of a→b pointing away from point c. */
function outward(a: Vec2, b: Vec2, c: Vec2): Vec2 {
  const t = unit(sub(b, a));
  const n = { x: t.z, z: -t.x };
  const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  return (c.x - m.x) * n.x + (c.z - m.z) * n.z > 0 ? { x: -n.x, z: -n.z } : n;
}
/** Distance from p to the segment a→b, and p's position along it. */
function onSegment(p: Vec2, a: Vec2, b: Vec2): { d: number; s: number } {
  const t = unit(sub(b, a));
  const s = (p.x - a.x) * t.x + (p.z - a.z) * t.z;
  const q = along(a, t, s);
  return { d: len2(sub(p, q)), s };
}

// ---- per kind

type Parts = { steel: BufferGeometry[]; panels: BufferGeometry[]; stone: BufferGeometry[] };

function lift(o: CoreObject, out: Parts): void {
  const c = polyCentre(o.poly);
  out.steel.push(prism(o.poly, 0, 20));
  const door = o.door;
  // car walls along every edge, inset by half their thickness; the edge with the door keeps
  // only the parts beside and above the opening
  for (let i = 0; i < o.poly.length; i++) {
    const a = o.poly[i]!;
    const b = o.poly[(i + 1) % o.poly.length]!;
    const L = len2(sub(b, a));
    if (L < 1) continue;
    const t = unit(sub(b, a));
    const n = outward(a, b, c);
    const inset = (p: Vec2) => along(p, n, -CAR_WALL / 2);
    const piece = (s0: number, s1: number, y0: number, y1: number) => {
      if (s1 - s0 < 1 || y1 - y0 < 1) return;
      out.steel.push(slab(inset(along(a, t, (s0 + s1) / 2)), t, s1 - s0, CAR_WALL, y0, y1));
    };
    const da = door ? onSegment(door.a, a, b) : null;
    const db = door ? onSegment(door.b, a, b) : null;
    const tol = FRAME_DEPTH;
    if (da && db && da.d <= tol && db.d <= tol && Math.max(da.s, db.s) > 0 && Math.min(da.s, db.s) < L) {
      const s0 = Math.max(0, Math.min(da.s, db.s));
      const s1 = Math.min(L, Math.max(da.s, db.s));
      piece(0, s0, 20, CAR_H);
      piece(s1, L, 20, CAR_H);
      piece(s0, s1, DOOR_H + FRAME, CAR_H);
    } else piece(0, L, 20, CAR_H);
  }
  if (!door) return;
  const W = len2(sub(door.b, door.a));
  if (W < 2 * FRAME + 2 * PANEL_GAP) return;
  const t = unit(sub(door.b, door.a));
  // frame: two jambs and a head, 50 mm, deep enough to show through the wall
  out.steel.push(slab(along(door.a, t, FRAME / 2), t, FRAME, FRAME_DEPTH, 0, DOOR_H + FRAME));
  out.steel.push(slab(along(door.b, t, -FRAME / 2), t, FRAME, FRAME_DEPTH, 0, DOOR_H + FRAME));
  out.steel.push(slab(along(door.a, t, W / 2), t, W, FRAME_DEPTH, DOOR_H, DOOR_H + FRAME));
  // two closed panels meeting in the middle
  const pw = (W - 2 * FRAME - PANEL_GAP) / 2;
  out.panels.push(slab(along(door.a, t, FRAME + pw / 2), t, pw, PANEL_T, 0, DOOR_H));
  out.panels.push(slab(along(door.b, t, -FRAME - pw / 2), t, pw, PANEL_T, 0, DOOR_H));
}

function stair(o: CoreObject, ceiling: number, out: Parts): void {
  const s = stairFlights(o.poly, ceiling, o.door);
  for (const f of s.flights) for (const tr of f.treads) out.stone.push(aabb(tr, Math.max(0, tr.y - f.rise - WAIST), tr.y));
  out.stone.push(aabb(s.landing, s.landing.y - WAIST, s.landing.y));
  const [f1, f2] = s.flights;
  const railUp = (p: { p: Vec2; y: number }) => ({ p: p.p, y: p.y + HANDRAIL_H });
  // flight 1: rail and posts at both ends
  out.steel.push(bar(railUp(f1.from), railUp(f1.to), RAIL));
  out.steel.push(bar(f1.from, railUp(f1.from), POST));
  out.steel.push(bar(f1.to, railUp(f1.to), POST));
  // flight 2: rail from the landing up, cut at the ceiling
  const a = railUp(f2.from);
  let b = railUp(f2.to);
  const top = ceiling - RAIL / 2;
  if (b.y > top) {
    const k = (top - a.y) / (b.y - a.y);
    b = { p: { x: a.p.x + (b.p.x - a.p.x) * k, z: a.p.z + (b.p.z - a.p.z) * k }, y: top };
  }
  if (b.y > a.y) out.steel.push(bar(a, b, RAIL));
}

function voidRailing(o: CoreObject, out: Parts): void {
  const n = o.poly.length;
  for (let i = 0; i < n; i++) {
    const a = o.poly[i]!;
    const b = o.poly[(i + 1) % n]!;
    const L = len2(sub(b, a));
    if (L < 1) continue;
    const t = unit(sub(b, a));
    const mid = along(a, t, L / 2);
    // top rail (its top at 1000 mm), a mid rail and a kerb, overlapping the corner posts
    out.steel.push(slab(mid, t, L + RAIL, RAIL, VOID_RAIL_H - RAIL, VOID_RAIL_H));
    out.steel.push(slab(mid, t, L, 30, VOID_RAIL_H / 2 - 15, VOID_RAIL_H / 2 + 15));
    out.steel.push(slab(mid, t, L, 30, 0, 100));
    const k = Math.max(1, Math.ceil(L / VOID_POST_STEP));
    for (let j = 0; j < k; j++) out.steel.push(slab(along(a, t, (L * j) / k), t, POST, POST, 0, VOID_RAIL_H - RAIL));
  }
}

/**
 * The thickness of the plan wall a door line lies in: the wall whose centre line is within half
 * its thickness of the line's midpoint and that runs past it; INT_WALL if there is none.
 */
export function wallThicknessAt(walls: Wall[], door: { a: Vec2; b: Vec2 }): number {
  const m = { x: (door.a.x + door.b.x) / 2, z: (door.a.z + door.b.z) / 2 };
  let best: Wall | null = null;
  for (const w of walls) {
    const L = len2(sub(w.b, w.a));
    if (L < 1) continue;
    const { d, s } = onSegment(m, w.a, w.b);
    if (d <= w.thickness / 2 + 1 && s >= -1 && s <= L + 1 && (!best || w.thickness > best.thickness)) best = w;
  }
  return best ? best.thickness : SHAFT_WALL;
}

function shaftDoor(o: CoreObject, plan: Plan, out: Parts): void {
  // the door line from the plan (the corridor side), else the edge the corridor is drawn on
  const { a, b } = o.door ?? accessEdge(o.poly);
  const L = len2(sub(b, a));
  const W = Math.min(L - 200, o.kind === 'eb-panel' ? EB_DOOR_W : SHAFT_DOOR_W);
  if (W < 300) return;
  const t = unit(sub(b, a));
  const n = outward(a, b, polyCentre(o.poly));
  const T = wallThicknessAt(plan.walls, { a, b });
  const H = Math.min(DOOR_H, plan.ceiling - 300);
  const mid = along(a, t, L / 2);
  // spans from the door line (the wall's shaft face) to 10 mm proud of its corridor face
  out.steel.push(slab(along(mid, n, T / 2), t, W, T + 20, 0, H));
  // a handle near one side
  const handle = along(along(mid, t, W / 2 - 120), n, T + 10 + 15);
  out.steel.push(slab(handle, t, 25, 30, 950, 1150));
}

export interface CoreLook {
  root: Group;
  dispose(): void;
}

export function buildCore(plan: Plan): CoreLook {
  const parts: Parts = { steel: [], panels: [], stone: [] };
  for (const o of plan.core) {
    if (o.poly.length < 3) continue;
    if (o.kind === 'lift') lift(o, parts);
    else if (o.kind === 'stair') stair(o, plan.ceiling, parts);
    else if (o.kind === 'void') voidRailing(o, parts);
    else shaftDoor(o, plan, parts);
  }
  const root = new Group();
  root.name = 'core';
  const materials: Material[] = [];
  const add = (name: string, geos: BufferGeometry[], mat: () => Material) => {
    if (!geos.length) return;
    const g = mergeGeometries(geos);
    for (const x of geos) x.dispose();
    if (!g) throw new Error(`core: could not merge ${name}`);
    g.computeBoundingSphere();
    const m = mat();
    materials.push(m);
    const mesh = new Mesh(g, m);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  };
  add('core-steel', parts.steel, () => new MeshStandardNodeMaterial({ color: STEEL, metalness: 0.8, roughness: 0.35 }));
  // brushed: the same steel, a little rougher so the panels read apart from the frame
  add('core-lift-panels', parts.panels, () => new MeshStandardNodeMaterial({ color: STEEL, metalness: 0.8, roughness: 0.45 }));
  add('core-stone', parts.stone, () => new MeshStandardNodeMaterial({ color: STONE, metalness: 0, roughness: 0.8 }));
  return {
    root,
    dispose() {
      for (const c of root.children) (c as Mesh).geometry.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
