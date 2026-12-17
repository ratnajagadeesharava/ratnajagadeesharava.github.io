import type { Vec2 } from '../plan/types';
export { pointInPolygon } from '../plan/derive';

/** Penetration below this (mm) counts as touching, not overlapping. */
const EPS = 0.01;

/** Do two convex polygons overlap by more than EPS? (separating-axis test) */
export function convexOverlap(a: Vec2[], b: Vec2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len === 0) continue;
      const nx = (q.z - p.z) / len;
      const nz = -(q.x - p.x) / len;
      const [a0, a1] = project(a, nx, nz);
      const [b0, b1] = project(b, nx, nz);
      if (Math.min(a1, b1) - Math.max(a0, b0) <= EPS) return false;
    }
  }
  return true;
}

function project(poly: Vec2[], nx: number, nz: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of poly) {
    const d = p.x * nx + p.z * nz;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return [lo, hi];
}

/** Distance along a ray (unit dir) to a segment, or Infinity. */
export function raySegment(o: Vec2, dir: Vec2, a: Vec2, b: Vec2): number {
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const den = dir.x * ez - dir.z * ex;
  if (Math.abs(den) < 1e-12) return Infinity; // parallel
  const ox = a.x - o.x;
  const oz = a.z - o.z;
  const t = (ox * ez - oz * ex) / den;
  const u = (ox * dir.z - oz * dir.x) / den;
  if (t < -1e-9 || u < -1e-9 || u > 1 + 1e-9) return Infinity;
  return Math.max(0, t);
}

/** Distance along a ray to the nearest edge of a polygon, or Infinity. */
export function rayPolygon(o: Vec2, dir: Vec2, poly: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const t = raySegment(o, dir, poly[i]!, poly[(i + 1) % poly.length]!);
    if (t < best) best = t;
  }
  return best;
}
