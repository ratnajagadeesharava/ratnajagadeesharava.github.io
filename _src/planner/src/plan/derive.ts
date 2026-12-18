import type { Plan, Room, RoomId, Vec2, Wall } from './types';

export interface WallFace {
  /** `${wallId}:${side}` — stable, used as the key for saved wall colours. */
  id: string;
  wallId: string;
  /** 'L' is the left side looking from wall.a to wall.b (x right, z down, seen from above). */
  side: 'L' | 'R';
  /** The room this face looks into, or null if it faces outside. */
  room: RoomId | null;
}

/** A room as a person names it: "Flat N · Room" (or "<label> · Room") in a flat, the bare name for a shared room. */
export function roomLabel(plan: Plan, room: Room): string {
  const flat = room.flat === null ? undefined : plan.flats.find((f) => f.id === room.flat);
  return flat ? `${flat.label ?? `Flat ${flat.number}`} · ${room.name}` : room.name;
}

/** How far past a wall face we sample to find the room it looks into. */
const FACE_PROBE = 20;
const SWING_SEGMENTS = 16;

// ---- small geometry --------------------------------------------------------

/** Signed shoelace area; positive when the polygon turns from +x towards +z. */
export function polygonArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    s += p.x * q.z - q.x * p.z;
  }
  return s / 2;
}

/** Even-odd point-in-polygon. Points exactly on the boundary may go either way. */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function roomArea(room: Room): number {
  return Math.abs(polygonArea(room.poly));
}

function wallFrame(w: Wall) {
  const dx = w.b.x - w.a.x;
  const dz = w.b.z - w.a.z;
  const len = Math.hypot(dx, dz);
  const u = { x: dx / len, z: dz / len };
  // left of a→b with x right and z down
  const left = { x: u.z, z: -u.x };
  return { len, u, left };
}

const at = (w: Wall, f: ReturnType<typeof wallFrame>, along: number, across: number): Vec2 => ({
  x: w.a.x + f.u.x * along + f.left.x * across,
  z: w.a.z + f.u.z * along + f.left.z * across,
});

function roomAt(plan: Plan, p: Vec2): RoomId | null {
  return plan.rooms.find((r) => pointInPolygon(p, r.poly))?.id ?? null;
}

// ---- derived geometry ------------------------------------------------------

export function wallFaces(plan: Plan): WallFace[] {
  const faces: WallFace[] = [];
  for (const w of plan.walls) {
    const f = wallFrame(w);
    for (const side of ['L', 'R'] as const) {
      const sign = side === 'L' ? 1 : -1;
      const probe = at(w, f, f.len / 2, sign * (w.thickness / 2 + FACE_PROBE));
      faces.push({ id: `${w.id}:${side}`, wallId: w.id, side, room: roomAt(plan, probe) });
    }
  }
  return faces;
}

/** Wall rectangles, split at doors and French doors (which are passable). Windows stay solid. */
export function wallFootprints(plan: Plan): { id: string; poly: Vec2[] }[] {
  const out: { id: string; poly: Vec2[] }[] = [];
  for (const w of plan.walls) {
    const f = wallFrame(w);
    const gaps = plan.openings
      .filter((o) => o.wallId === w.id && (o.kind === 'door' || o.kind === 'french'))
      .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2] as const)
      .sort((a, b) => a[0] - b[0]);
    const spans: [number, number][] = [];
    let s = 0;
    for (const [g0, g1] of gaps) {
      if (g0 > s) spans.push([s, g0]);
      s = Math.max(s, g1);
    }
    if (s < f.len) spans.push([s, f.len]);
    const h = w.thickness / 2;
    spans.forEach(([s0, s1], i) => {
      out.push({ id: `${w.id}#${i}`, poly: [at(w, f, s0, -h), at(w, f, s1, -h), at(w, f, s1, h), at(w, f, s0, h)] });
    });
  }
  return out;
}

/**
 * Where a door's leaf hinges, and the unit vectors of its closed leaf (across the opening) and
 * fully open leaf (perpendicular to the wall, into the room). Null when the opening has no swing.
 */
export function doorHinge(
  plan: Plan,
  openingId: string,
): { hinge: Vec2; closed: Vec2; open: Vec2; width: number; into: RoomId } | null {
  const o = plan.openings.find((x) => x.id === openingId);
  if (!o || !o.swing) return null;
  const w = plan.walls.find((wl) => wl.id === o.wallId);
  if (!w) return null;
  const f = wallFrame(w);
  const h = w.thickness / 2;
  // which face does the door open towards?
  const probeL = at(w, f, o.offset, h + FACE_PROBE);
  const sign = roomAt(plan, probeL) === o.swing.into ? 1 : -1;
  const hingeAlong = o.swing.hinge === 'start' ? o.offset - o.width / 2 : o.offset + o.width / 2;
  const hinge = at(w, f, hingeAlong, sign * h);
  // closed leaf points from the hinge across the opening
  const closed = o.swing.hinge === 'start' ? f.u : { x: -f.u.x, z: -f.u.z };
  const open = { x: f.left.x * sign, z: f.left.z * sign };
  return { hinge, closed, open, width: o.width, into: o.swing.into };
}

/**
 * Door swings as quarter-circle sectors: the hinge, then 17 arc points (16 segments) from the
 * closed leaf (lying across the opening) to the open leaf (perpendicular to the wall, in the room).
 */
export function doorSwings(plan: Plan): { id: string; room: RoomId; poly: Vec2[] }[] {
  const out: { id: string; room: RoomId; poly: Vec2[] }[] = [];
  for (const o of plan.openings) {
    const d = doorHinge(plan, o.id);
    if (!d) continue;
    const { hinge, closed, open } = d;
    const poly: Vec2[] = [hinge];
    for (let i = 0; i <= SWING_SEGMENTS; i++) {
      const t = (i / SWING_SEGMENTS) * (Math.PI / 2);
      const c = Math.cos(t);
      const s = Math.sin(t);
      poly.push({
        x: hinge.x + o.width * (c * closed.x + s * open.x),
        z: hinge.z + o.width * (c * closed.z + s * open.z),
      });
    }
    out.push({ id: o.id, room: d.into, poly });
  }
  return out;
}

/**
 * Outer face of the exterior walls: the outer boundary of the union of every wall
 * (unsplit), every room and the balcony slab (the balcony is furnishable).
 * Works for axis-aligned plans, by cells of the plan's coordinate grid.
 */
export function flatOutline(plan: Plan): Vec2[] {
  const shapes: Vec2[][] = [
    ...plan.walls.map((w) => {
      const f = wallFrame(w);
      const h = w.thickness / 2;
      return [at(w, f, 0, -h), at(w, f, f.len, -h), at(w, f, f.len, h), at(w, f, 0, h)];
    }),
    ...plan.rooms.map((r) => r.poly),
    ...plan.slabs.filter((sl) => sl.kind === 'balcony').map((sl) => sl.poly),
  ];
  const uniq = (vals: number[]) => [...new Set(vals.map((n) => Math.round(n * 1000) / 1000))].sort((a, b) => a - b);
  const xs = uniq(shapes.flat().map((p) => p.x));
  const zs = uniq(shapes.flat().map((p) => p.z));
  const nx = xs.length - 1;
  const nz = zs.length - 1;
  // cell grid with a one-cell empty border, so the flood fill starts outside
  const W = nx + 2;
  const H = nz + 2;
  const filled = new Uint8Array(W * H);
  // each shape fills only the cells of its bounding box: whole for an axis-aligned rectangle,
  // else by its cells' centres
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  /** First grid index whose value is >= v. */
  const lower = (vals: number[], val: number) => {
    let lo = 0;
    let hi = vals.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vals[mid]! < val) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  for (const s of shapes) {
    if (s.length < 3) continue;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const p of s) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    const i0 = lower(xs, r3(x0));
    const i1 = lower(xs, r3(x1));
    const j0 = lower(zs, r3(z0));
    const j1 = lower(zs, r3(z1));
    const box =
      s.length === 4 &&
      s.every((p, k) => {
        const q = s[(k + 1) % 4]!;
        return p.x === q.x || p.z === q.z;
      });
    for (let j = j0; j < j1; j++)
      for (let i = i0; i < i1; i++) {
        const k = (j + 1) * W + (i + 1);
        if (filled[k]) continue;
        if (box || pointInPolygon({ x: (xs[i]! + xs[i + 1]!) / 2, z: (zs[j]! + zs[j + 1]!) / 2 }, s)) filled[k] = 1;
      }
  }
  // flood the outside; anything not reached (including holes) is inside the flat
  const outside = new Uint8Array(W * H);
  const stack = [0];
  outside[0] = 1;
  while (stack.length) {
    const k = stack.pop()!;
    const ci = k % W;
    const cj = (k - ci) / W;
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const n = j * W + i;
      if (outside[n] || filled[n]) continue;
      outside[n] = 1;
      stack.push(n);
    }
  }
  // grid-corner coordinate of padded index (corner index c maps to xs[c - 1])
  const X = (c: number) => xs[c - 1]!;
  const Z = (c: number) => zs[c - 1]!;
  const isIn = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H && !outside[j * W + i];
  // directed boundary edges between corner points, keeping the inside on the left of travel
  const next = new Map<string, [number, number]>();
  const key = (i: number, j: number) => `${i},${j}`;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      if (!isIn(i, j)) continue;
      // cell (i,j) spans corners (i,j)..(i+1,j+1)
      if (!isIn(i, j - 1)) next.set(key(i + 1, j), [i, j]); // top edge, right→left
      if (!isIn(i, j + 1)) next.set(key(i, j + 1), [i + 1, j + 1]); // bottom edge, left→right
      if (!isIn(i - 1, j)) next.set(key(i, j), [i, j + 1]); // left edge, top→bottom
      if (!isIn(i + 1, j)) next.set(key(i + 1, j + 1), [i + 1, j]); // right edge, bottom→top
    }
  const first = next.keys().next().value;
  if (first === undefined) return [];
  const corners: [number, number][] = [];
  let cur = first;
  do {
    const [i, j] = cur.split(',').map(Number) as [number, number];
    corners.push([i, j]);
    const n = next.get(cur);
    if (!n) break;
    cur = key(n[0], n[1]);
  } while (cur !== first && corners.length <= next.size);
  // drop collinear corners
  const pts = corners.map(([i, j]) => ({ x: X(i), z: Z(j) }));
  const out = pts.filter((p, k) => {
    const a = pts[(k - 1 + pts.length) % pts.length]!;
    const b = pts[(k + 1) % pts.length]!;
    return (p.x - a.x) * (b.z - p.z) - (p.z - a.z) * (b.x - p.x) !== 0;
  });
  return polygonArea(out) < 0 ? out.reverse() : out;
}
