import type { Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';

const CIRCLE_SEGMENTS = 24;
/** Scale that makes the 24-gon circumscribe the circle (never under-sizes it). */
const CIRCUM = Math.cos(Math.PI / CIRCLE_SEGMENTS);
/** Pieces this low (rugs, mats) are floor coverings: furniture stands on them. */
export const FLOOR_COVERING_MAX_H = 10;

/** Local frame: +x is the piece's right, +z its front. rot turns +x towards +z. */
export function toWorld(p: Piece, lx: number, lz: number): Vec2 {
  const r = (p.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x + lx * c - lz * s, z: p.z + lx * s + lz * c };
}

const localRect = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

/** Convex footprint polygons in plan coordinates. An L-shape gives two; everything else one. */
export function pieceFootprints(p: Piece): Vec2[][] {
  const hw = p.w / 2;
  const hd = p.d / 2;
  let parts: [number, number][][];
  if (p.shape === 'cylinder') {
    parts = [
      Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
        const t = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
        return [(hw * Math.cos(t)) / CIRCUM, (hd * Math.sin(t)) / CIRCUM] as [number, number];
      }),
    ];
  } else if (p.shape === 'lshape' && p.arm) {
    const armW = Math.min(p.arm.w, p.w);
    const armD = Math.min(p.arm.d, p.d);
    parts = [
      localRect(-hw, -hd, hw, hd - armD), // back bar, full width
      localRect(-hw, hd - armD, -hw + armW, hd), // front-left leg
    ];
  } else {
    parts = [localRect(-hw, -hd, hw, hd)];
  }
  return parts.map((part) => part.map(([lx, lz]) => toWorld(p, lx, lz)));
}

