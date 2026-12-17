import type { Vec2 } from '../plan/types';
import { collides, moveBody, type Body, type DriveWorld, type Pose } from './sweep';
import { OUTSIDE_NAME, rasterize, type Bounds, type Grid } from './grid';
import { edt } from './edt';

export type RouteResult =
  | { ok: true; path: Vec2[]; lengthMm: number; narrowestMm: number; at: Vec2; between: [string, string]; tightTurns: Vec2[] }
  | { ok: false; blockAt: Vec2; reason: string };

export type RouteRequest = {
  rev: number;
  /** The route this check is for; echoed back. */
  id?: string;
  world: DriveWorld;
  band: [number, number];
  bounds: Bounds;
  from: Vec2;
  to: Vec2;
  body: Body;
  /**
   * Moving day's "Bring it home": `from` is the lift car centre and `to` the piece's spot.
   * The body drives straight out of the lift (facing `liftYaw`, through the lift door's middle
   * `door`) until it has room to turn, is routed to a point in front of or behind the spot,
   * and drives straight in, ending with the footprint of a body at yaw `rot` there. With
   * `door` null it has to turn where it starts.
   */
  home?: { door: Vec2 | null; liftYaw: number; rot: number };
};
export type RouteReply = { rev: number; id?: string; result: RouteResult };
/** What the worker posts back: a result, or the error a check threw. */
export type RouteMessage = RouteReply | { rev: number; id?: string; error: string };

const NO_FIT = "Doesn't fit";

/** Min-heap of (key, node) in typed arrays; duplicates allowed (lazy deletion). */
class Heap {
  private keys = new Float64Array(1024);
  private nodes = new Int32Array(1024);
  size = 0;
  push(key: number, node: number) {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2);
      k.set(this.keys);
      this.keys = k;
      const n = new Int32Array(this.size * 2);
      n.set(this.nodes);
      this.nodes = n;
    }
    const keys = this.keys;
    const nodes = this.nodes;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      keys[i] = keys[p]!;
      nodes[i] = nodes[p]!;
      i = p;
    }
    keys[i] = key;
    nodes[i] = node;
  }
  /** Remove the smallest; returns its node. */
  pop(): number {
    const keys = this.keys;
    const nodes = this.nodes;
    const top = nodes[0]!;
    const n = --this.size;
    if (n > 0) {
      const key = keys[n]!;
      const node = nodes[n]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[i] = keys[c]!;
        nodes[i] = nodes[c]!;
        i = c;
      }
      keys[i] = key;
      nodes[i] = node;
    }
    return top;
  }
}

/**
 * Shortest route for a body that drives facing along each segment.
 *
 * Conservatism (the route must be drivable by the live sweep):
 * - clearance(cell) = dist − cell·√2/2 is a free disc radius around the cell centre.
 * - A cell is passable when clearance ≥ w/2 + M, M = cell·√2/2 + cell/16. Segments are
 *   checked by sampling every cell/8; any point of the swept band is then within
 *   w/2 + cell/16 of a sample and that sample within cell·√2/2 of its passable cell's centre.
 *   (Tighter than the bare "clearance ≥ w/2": path points are not cell centres.)
 * - The start and end points need clearance ≥ half the diagonal + their offset from
 *   their cell's centre, so the body can turn on the spot there and its ends fit.
 * - Inner vertices are cell centres; one with clearance under half the diagonal is a tight turn.
 */
export function findRoute(
  g: Grid,
  names: string[],
  d: ReturnType<typeof edt>,
  from: Vec2,
  to: Vec2,
  body: Body,
  /** The end only has to be passable: the turn there is a tight turn (Bring it home's last one). */
  opts: { looseEnd?: boolean } = {},
): RouteResult {
  const { x0, z0, cell, nx, nz, owner } = g;
  const { dist } = d;
  const n = nx * nz;
  const halfDiag = cell * Math.SQRT1_2;
  const R = Math.hypot(body.w, body.d) / 2;
  const need = body.w / 2 + halfDiag + cell / 16;

  const clear = (i: number) => (owner[i]! >= 0 ? -Infinity : dist[i]! - halfDiag);
  const pass = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (owner[i]! < 0 && dist[i]! - halfDiag >= need) pass[i] = 1;

  const cellAt = (x: number, z: number) => {
    const ix = Math.floor((x - x0) / cell);
    const iz = Math.floor((z - z0) / cell);
    return ix < 0 || iz < 0 || ix >= nx || iz >= nz ? -1 : iz * nx + ix;
  };
  const centre = (i: number): Vec2 => ({ x: x0 + ((i % nx) + 0.5) * cell, z: z0 + (Math.floor(i / nx) + 0.5) * cell });
  const endOk = (p: Vec2, i: number) => {
    if (i < 0 || !pass[i]) return false;
    const c = centre(i);
    return clear(i) >= R + Math.hypot(p.x - c.x, p.z - c.z);
  };
  const fail = (blockAt: Vec2): RouteResult => ({ ok: false, blockAt, reason: NO_FIT });

  const s = cellAt(from.x, from.z);
  const t = cellAt(to.x, to.z);
  if (!endOk(from, s)) return fail({ ...from });
  const goalOk = opts.looseEnd ? t >= 0 && pass[t] === 1 : endOk(to, t);

  // ---- A* over 8 neighbours, octile cost, no corner cutting ----
  const gCost = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const tx = t >= 0 ? t % nx : Math.floor((to.x - x0) / cell);
  const tz = t >= 0 ? Math.floor(t / nx) : Math.floor((to.z - z0) / cell);
  const D2 = cell * Math.SQRT2;
  const h = (i: number) => {
    const dx = Math.abs((i % nx) - tx);
    const dz = Math.abs(Math.floor(i / nx) - tz);
    return dx > dz ? cell * (dx - dz) + D2 * dz : cell * (dz - dx) + D2 * dx;
  };
  const heap = new Heap();
  gCost[s] = 0;
  heap.push(h(s), s);
  let best = s;
  let bestD = Infinity;
  let found = false;
  const DX = [1, -1, 0, 0, 1, 1, -1, -1];
  const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
  while (heap.size > 0) {
    const i = heap.pop();
    if (closed[i]) continue;
    closed[i] = 1;
    if (goalOk && i === t) {
      found = true;
      break;
    }
    const c = centre(i);
    const dd = Math.hypot(c.x - to.x, c.z - to.z);
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
    const ix = i % nx;
    const iz = (i - ix) / nx;
    const gi = gCost[i]!;
    for (let k = 0; k < 8; k++) {
      const jx = ix + DX[k]!;
      const jz = iz + DZ[k]!;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const j = jz * nx + jx;
      if (!pass[j] || closed[j]) continue;
      if (k >= 4 && (!pass[iz * nx + jx] || !pass[jz * nx + ix])) continue;
      const ng = gi + (k >= 4 ? D2 : cell);
      if (ng < gCost[j]!) {
        gCost[j] = ng;
        parent[j] = i;
        heap.push(ng + h(j), j);
      }
    }
  }
  if (!found) return fail(centre(best));

  // ---- the raw path: from, cell centres, to ----
  const cells: number[] = [];
  for (let i = t; i >= 0; i = parent[i]!) cells.push(i);
  cells.reverse();
  const pts: Vec2[] = [{ ...from }, ...cells.map(centre), { ...to }];

  // ---- line-of-sight smoothing ----
  const step = cell / 8;
  const los = (a: Vec2, b: Vec2) => {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const m = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k <= m; k++) {
      const i = cellAt(a.x + ((b.x - a.x) * k) / m, a.z + ((b.z - a.z) * k) / m);
      if (i < 0 || !pass[i]) return false;
    }
    return true;
  };
  const path: Vec2[] = [pts[0]!];
  for (let i = 0; i < pts.length - 1; ) {
    let j = i + 1;
    while (j + 1 < pts.length && los(pts[i]!, pts[j + 1]!)) j++;
    path.push(pts[j]!);
    i = j;
  }

  // ---- report ----
  let lengthMm = 0;
  let minClear = Infinity;
  let at: Vec2 = { ...from };
  let dir: Vec2 = { x: 1, z: 0 };
  for (let k = 0; k < path.length - 1; k++) {
    const a = path[k]!;
    const b = path[k + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    lengthMm += len;
    if (len === 0) continue;
    const m = Math.max(1, Math.ceil(len / cell));
    for (let q = 0; q <= m; q++) {
      const p = { x: a.x + ((b.x - a.x) * q) / m, z: a.z + ((b.z - a.z) * q) / m };
      const c = clear(cellAt(p.x, p.z));
      if (c < minClear) {
        minClear = c;
        at = p;
        dir = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
      }
    }
  }
  const side = (sx: number, sz: number) => {
    const reach = 2 * (nx + nz) * cell;
    for (let r = 0; r <= reach; r += cell / 2) {
      const i = cellAt(at.x + sx * r, at.z + sz * r);
      if (i < 0) return OUTSIDE_NAME;
      if (owner[i]! >= 0) return names[owner[i]!] ?? OUTSIDE_NAME;
    }
    return OUTSIDE_NAME;
  };
  const between: [string, string] = [side(-dir.z, dir.x), side(dir.z, -dir.x)];
  const tightTurns = path.slice(1, opts.looseEnd ? path.length : -1).filter((p) => clear(cellAt(p.x, p.z)) < R + (opts.looseEnd ? cell : 0));
  return { ok: true, path, lengthMm, narrowestMm: 2 * minClear, at, between, tightTurns };
}

/** The worker's whole job, kept pure so it can be tested here. */
export function solveRoute(req: RouteRequest): RouteReply {
  const { grid, names } = rasterize(req.world, req.band, req.bounds);
  return { rev: req.rev, id: req.id, result: findRoute(grid, names, edt(grid), req.from, req.to, req.body) };
}

/** Extra reach (mm, beyond half the body's diagonal) of the points tried in front of and behind the spot. */
const HOME_REACH = [50, 500, 1000];
/** How far past the lift door (mm, beyond what turning needs) a turning point is looked for, and in what steps. */
const EXIT_REACH = 3000;
const EXIT_STEP = 100;

/** The body drives from p straight to q, facing p.yaw, without touching anything (the exact sweep). */
function straight(body: Body, p: Pose, q: Vec2, w: DriveWorld): boolean {
  if (collides(body, p, w)) return false;
  return moveBody(body, p, { x: q.x, z: q.z, yaw: p.yaw }, w).hit === null;
}

/** "Bring it home" (see RouteRequest.home): the grid route in the middle, exact sweeps at both ends. */
export function solveHome(req: RouteRequest & { home: NonNullable<RouteRequest['home']> }): RouteReply {
  const { grid, names } = rasterize(req.world, req.band, req.bounds);
  const d = edt(grid);
  const { body, world, from, to } = req;
  const { door, liftYaw, rot } = req.home;
  const reply = (result: RouteResult): RouteReply => ({ rev: req.rev, id: req.id, result });
  const R = Math.hypot(body.w, body.d) / 2;
  const r = (rot * Math.PI) / 180;
  const front = { x: -Math.sin(r), z: Math.cos(r) };
  // a point needs room to turn on the spot there; skip the hopeless ones before routing
  const roomy = (p: Vec2) => {
    const ix = Math.floor((p.x - grid.x0) / grid.cell);
    const iz = Math.floor((p.z - grid.z0) / grid.cell);
    if (ix < 0 || iz < 0 || ix >= grid.nx || iz >= grid.nz) return false;
    const i = iz * grid.nx + ix;
    return grid.owner[i]! < 0 && d.dist[i]! - grid.cell * Math.SQRT1_2 >= R + grid.cell;
  };
  // out of the lift, straight, to the first point past its door with room to turn
  let exit: Vec2 | null = door ? null : { ...from };
  if (door) {
    const y = (liftYaw * Math.PI) / 180;
    const fwd = { x: -Math.sin(y), z: Math.cos(y) };
    const lift = { x: from.x, z: from.z, yaw: liftYaw };
    for (let k = Math.max(body.d / 2, R + grid.cell); k <= R + EXIT_REACH && !exit; k += EXIT_STEP) {
      const p = { x: door.x + fwd.x * k, z: door.z + fwd.z * k };
      if (roomy(p) && straight(body, lift, p, world)) exit = p;
    }
    if (!exit) return reply({ ok: false, blockAt: { ...door }, reason: 'No room to turn out of the lift' });
  }
  const out = Math.hypot(exit!.x - from.x, exit!.z - from.z);
  let first: RouteResult | null = null;
  for (const extra of HOME_REACH)
    for (const side of [1, -1]) {
      const k = R + extra;
      const a = { x: to.x + front.x * side * k, z: to.z + front.z * side * k };
      // driving in from the front faces backwards: the same footprint as the piece. The turn at
      // the start of that run may be tight (the live sweep decides when it is driven).
      if (!straight(body, { x: a.x, z: a.z, yaw: side === 1 ? rot + 180 : rot }, to, world)) continue;
      const mid = findRoute(grid, names, d, exit!, a, body, { looseEnd: true });
      first ??= mid;
      if (!mid.ok) continue;
      return reply({ ...mid, path: [{ ...from }, ...mid.path, { ...to }], lengthMm: out + mid.lengthMm + k });
    }
  return reply(first ?? { ok: false, blockAt: { ...to }, reason: NO_FIT });
}

/** solveRoute, but an exception becomes an error reply (the caller must never wait forever). */
export function handleRouteRequest(req: RouteRequest): RouteMessage {
  try {
    return req.home ? solveHome(req as Parameters<typeof solveHome>[0]) : solveRoute(req);
  } catch (err) {
    return { rev: req?.rev ?? -1, id: req?.id, error: String(err) };
  }
}
