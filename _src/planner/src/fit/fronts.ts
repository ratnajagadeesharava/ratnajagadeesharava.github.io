import type { Plan, Vec2 } from '../plan/types';
import { FRONT_SHAPES, type Piece } from '../layout/types';
import { doorHinge } from '../plan/derive';
import { DOOR_H } from '../plan/constants';
import { DRAWER_GAP, LEAF_THICK } from '../play/constants';
import { convexOverlap } from './geometry';
import { FLOOR_COVERING_MAX_H, pieceFootprints } from './fit';

export { doorHinge };

const LEAF_ARC = 16;
/** Scale that makes the arc polygon circumscribe the circle (never under-sizes it). */
const ARC_CIRCUM = 1 / Math.cos(Math.PI / 2 / LEAF_ARC / 2);

function toWorld(p: Piece, lx: number, lz: number): Vec2 {
  const r = (p.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x + lx * c - lz * s, z: p.z + lx * s + lz * c };
}

/**
 * Hinge x (local, from the piece centre) and sweep direction (+1 towards +x, -1 towards -x)
 * per leaf. 1 leaf hinges on the left; 2 hinge on the outer edges; 4 are two pairs hinged
 * outward (each pair's two leaves hinge on that pair's outer edges). 3 is a pair on the left
 * (hinged outward) plus one single leaf on the right, hinged on the right edge.
 */
function leafHinges(w: number, leaves: number): { x: number; dir: 1 | -1 }[] {
  const lw = w / leaves;
  const L = -w / 2;
  const R = w / 2;
  switch (leaves) {
    case 1:
      return [{ x: L, dir: 1 }];
    case 2:
      return [{ x: L, dir: 1 }, { x: R, dir: -1 }];
    case 3:
      return [{ x: L, dir: 1 }, { x: L + 2 * lw, dir: -1 }, { x: R, dir: -1 }];
    default:
      return [{ x: L, dir: 1 }, { x: 0, dir: -1 }, { x: 0, dir: 1 }, { x: R, dir: -1 }];
  }
}

/** Convex polygons (plan mm) a piece's open front sweeps, on its local +z face. */
export function frontZones(p: Piece): Vec2[][] {
  const f = p.front;
  if (!f || !FRONT_SHAPES.has(p.shape)) return [];
  const face = p.d / 2;
  if (f.kind === 'drawers') {
    const depth = f.depth ?? p.d - DRAWER_GAP;
    const hw = p.w / 2;
    return [
      [[-hw, face], [hw, face], [hw, face + depth], [-hw, face + depth]].map(([x, z]) => toWorld(p, x!, z!)),
    ];
  }
  if (f.kind !== 'hinged' || p.shape === 'bed') return [];
  const leaves = f.leaves ?? 1;
  const r = (p.w / leaves) * ARC_CIRCUM;
  return leafHinges(p.w, leaves).map(({ x, dir }) => {
    const poly: Vec2[] = [toWorld(p, x, face)];
    for (let i = 0; i <= LEAF_ARC; i++) {
      const t = (i / LEAF_ARC) * (Math.PI / 2);
      poly.push(toWorld(p, x + dir * r * Math.cos(t), face + r * Math.sin(t)));
    }
    return poly;
  });
}

type Hinge = NonNullable<ReturnType<typeof doorHinge>>;

/** The door leaf (width x LEAF_THICK, centred on its swing line) turned from closed towards open. */
export function leafPoly(h: Hinge, angleDeg: number): Vec2[] {
  const a = (angleDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const u = { x: c * h.closed.x + s * h.open.x, z: c * h.closed.z + s * h.open.z };
  const n = { x: -u.z, z: u.x };
  const t = LEAF_THICK / 2;
  const corner = (along: number, side: number): Vec2 => ({
    x: h.hinge.x + u.x * along + n.x * side,
    z: h.hinge.z + u.z * along + n.z * side,
  });
  return [corner(0, -t), corner(h.width, -t), corner(h.width, t), corner(0, t)];
}

/**
 * How far (whole degrees, 0 to 90) the leaf swings from closed before it meets a piece standing
 * below the door's height. Floor coverings never stop it. 90 when nothing is in the way.
 */
export function leafStop(plan: Plan, openingId: string, pieces: Piece[]): number {
  const h = doorHinge(plan, openingId);
  if (!h) return 90;
  const feet = pieces
    .filter((q) => q.h > FLOOR_COVERING_MAX_H && q.elevation < DOOR_H)
    .flatMap((q) => pieceFootprints(q));
  for (let a = 0; a <= 90; a++) {
    const leaf = leafPoly(h, a);
    if (feet.some((f) => convexOverlap(leaf, f))) return Math.max(0, a - 1);
  }
  return 90;
}
