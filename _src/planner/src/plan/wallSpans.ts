/**
 * How far each wall's visible faces run along its centre line, so junctions close
 * cleanly: no notch at outer L-corners, and no coplanar overlap (z-fighting) anywhere.
 *
 * Per end P of wall A, against every other non-parallel wall B near P:
 * - P lies on B's centre line strictly inside B (a T into B), or B continues collinearly
 *   through P with another wall: A stops at B's near face (trimmed, no end cap).
 * - B ends at P too (an L-corner): the lower-indexed wall of the pair runs on to B's far
 *   face and gets the end cap; the other stops at its near face.
 * - A collinear wall continues from P: nothing changes and there is no end cap.
 * - Nothing touches P: a free end with an end cap.
 * Trims win over extensions when an end has both.
 */
import type { Plan, Vec2, Wall } from './types';

export interface WallSpan {
  /** Faces run from s0 to s1 along a→b, in mm (s0 may be < 0 and s1 > len when extended). */
  s0: number;
  s1: number;
  /** Whether that end shows an end cap. */
  cap0: boolean;
  cap1: boolean;
}

const EPS = 1;

function frame(w: Wall) {
  const dx = w.b.x - w.a.x;
  const dz = w.b.z - w.a.z;
  const len = Math.hypot(dx, dz);
  const u = { x: dx / len, z: dz / len };
  return { len, u, n: { x: u.z, z: -u.x } };
}

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.z * b.z;
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });

type Hit = { kind: 'interior' | 'end'; j: number; d: number; sigma: number; h: number };

/** Where end P of A (u_in pointing into A) meets wall B, if at all. */
function hit(P: Vec2, uIn: Vec2, B: Wall, j: number): Hit | null {
  const fb = frame(B);
  const sigma = dot(uIn, fb.n);
  if (Math.abs(sigma) < 1e-6) return null; // parallel
  const rel = sub(P, B.a);
  const s = dot(rel, fb.u);
  const d = dot(rel, fb.n);
  const h = B.thickness / 2;
  if (Math.abs(d) > h + EPS || s < -EPS || s > fb.len + EPS) return null;
  const atEnd = Math.abs(s) <= EPS || Math.abs(s - fb.len) <= EPS;
  return { kind: atEnd ? 'end' : 'interior', j, d, sigma: Math.sign(sigma), h };
}

const near = (k: Hit) => k.h - k.sigma * k.d;
const far = (k: Hit) => -k.h - k.sigma * k.d;
const same = (p: Vec2, q: Vec2) => Math.abs(p.x - q.x) <= EPS && Math.abs(p.z - q.z) <= EPS;

function collinear(A: Wall, B: Wall): boolean {
  const fa = frame(A);
  const fb = frame(B);
  return Math.abs(fa.u.x * fb.u.z - fa.u.z * fb.u.x) < 1e-6 && Math.abs(dot(sub(B.a, A.a), fa.n)) <= EPS;
}

export function wallSpans(plan: Plan): WallSpan[] {
  const walls = plan.walls;

  /** Trim (>0) or extension (<0) at one end of wall i, plus whether it shows a cap. */
  const endOf = (i: number, end: 0 | 1): { t: number; cap: boolean } => {
    const A = walls[i]!;
    const fa = frame(A);
    const P = end === 0 ? A.a : A.b;
    const uIn = end === 0 ? fa.u : { x: -fa.u.x, z: -fa.u.z };

    // a collinear wall carries on from P
    if (walls.some((B, j) => j !== i && collinear(A, B) && (same(B.a, P) || same(B.b, P)))) return { t: 0, cap: false };

    const hits = walls.map((B, j) => (j === i ? null : hit(P, uIn, B, j))).filter((k): k is Hit => k !== null);
    if (!hits.length) return { t: 0, cap: true };

    const trims: number[] = [];
    const extends_: number[] = [];
    for (const k of hits) {
      const B = walls[k.j]!;
      const through =
        k.kind === 'interior' || hits.some((o) => o !== k && o.kind === 'end' && collinear(B, walls[o.j]!));
      if (through) {
        trims.push(near(k));
        continue;
      }
      // an L-corner, if B's end here also meets A at an end; otherwise A covers the corner
      const fb = frame(B);
      const Q = Math.hypot(P.x - B.a.x, P.z - B.a.z) < Math.hypot(P.x - B.b.x, P.z - B.b.z) ? B.a : B.b;
      const qIn = Q === B.a ? fb.u : { x: -fb.u.x, z: -fb.u.z };
      const back = hit(Q, qIn, A, i);
      const paired = back !== null && back.kind === 'end';
      if (paired && k.j < i) trims.push(near(k));
      else extends_.push(far(k));
    }
    if (trims.length) return { t: Math.max(...trims), cap: false };
    return { t: Math.min(...extends_), cap: true };
  };

  return walls.map((w, i) => {
    const len = frame(w).len;
    const e0 = endOf(i, 0);
    const e1 = endOf(i, 1);
    return { s0: e0.t, s1: len - e1.t, cap0: e0.cap, cap1: e1.cap };
  });
}
