import type { Vec2 } from '../plan/types';
import { convexOverlap } from '../fit/geometry';
import type { DriveWorld } from './sweep';
import { GRID_CELL } from './constants';

/** Row-major occupancy grid. owner: -1 free, else an index into `names`. */
export interface Grid {
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  owner: Int32Array;
}

export interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export const OUTSIDE_NAME = 'outside the flat';

/**
 * Mark every cell whose square overlaps a solid in the height band, or that pokes
 * outside the outline. The bounds are padded by one cell and that ring is solid,
 * so nothing can ever route off the grid.
 */
export function rasterize(w: DriveWorld, band: [number, number], bounds: Bounds, cell = GRID_CELL): { grid: Grid; names: string[] } {
  const x0 = bounds.minX - cell;
  const z0 = bounds.minZ - cell;
  const nx = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell)) + 2;
  const nz = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / cell)) + 2;
  const owner = new Int32Array(nx * nz).fill(-1);
  const names: string[] = [];
  const nameIndex = (n: string) => {
    let i = names.indexOf(n);
    if (i < 0) i = names.push(n) - 1;
    return i;
  };

  // the border ring
  let outside = -1;
  const markOutside = (i: number) => {
    if (owner[i]! >= 0) return;
    if (outside < 0) outside = nameIndex(OUTSIDE_NAME);
    owner[i] = outside;
  };
  for (let ix = 0; ix < nx; ix++) {
    markOutside(ix);
    markOutside((nz - 1) * nx + ix);
  }
  for (let iz = 0; iz < nz; iz++) {
    markOutside(iz * nx);
    markOutside(iz * nx + nx - 1);
  }

  // solids in the band
  const sq: Vec2[] = [
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
  ];
  const [lo, hi] = band;
  for (const s of w.solids) {
    if (Math.min(hi, s.hi) - Math.max(lo, s.lo) <= 0) continue;
    let idx = -1;
    for (const poly of s.polys) {
      let pminX = Infinity;
      let pminZ = Infinity;
      let pmaxX = -Infinity;
      let pmaxZ = -Infinity;
      for (const p of poly) {
        if (p.x < pminX) pminX = p.x;
        if (p.x > pmaxX) pmaxX = p.x;
        if (p.z < pminZ) pminZ = p.z;
        if (p.z > pmaxZ) pmaxZ = p.z;
      }
      const ix0 = Math.max(0, Math.floor((pminX - x0) / cell));
      const ix1 = Math.min(nx - 1, Math.floor((pmaxX - x0) / cell));
      const iz0 = Math.max(0, Math.floor((pminZ - z0) / cell));
      const iz1 = Math.min(nz - 1, Math.floor((pmaxZ - z0) / cell));
      for (let iz = iz0; iz <= iz1; iz++) {
        const za = z0 + iz * cell;
        sq[0]!.z = sq[1]!.z = za;
        sq[2]!.z = sq[3]!.z = za + cell;
        for (let ix = ix0; ix <= ix1; ix++) {
          const i = iz * nx + ix;
          if (owner[i]! >= 0) continue;
          const xa = x0 + ix * cell;
          sq[0]!.x = sq[3]!.x = xa;
          sq[1]!.x = sq[2]!.x = xa + cell;
          if (convexOverlap(sq, poly)) {
            if (idx < 0) idx = nameIndex(s.name);
            owner[i] = idx;
          }
        }
      }
    }
  }

  // the outline: a cell is solid if its centre or any corner is outside (stricter than centre-only)
  if (w.outline) {
    const ol = w.outline;
    const crossings = (z: number): number[] => {
      const xs: number[] = [];
      for (let i = 0, j = ol.length - 1; i < ol.length; j = i++) {
        const a = ol[i]!;
        const b = ol[j]!;
        if (a.z > z !== b.z > z) xs.push(((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x);
      }
      return xs.sort((p, q) => p - q);
    };
    // same rule as pointInPolygon: inside iff an odd number of crossings lie strictly right of x
    const inside = (xs: number[], x: number) => {
      let n = 0;
      for (let k = xs.length - 1; k >= 0 && xs[k]! > x; k--) n++;
      return (n & 1) === 1;
    };
    let top = crossings(z0);
    for (let iz = 0; iz < nz; iz++) {
      const zc = z0 + (iz + 0.5) * cell;
      const mid = crossings(zc);
      const bot = crossings(z0 + (iz + 1) * cell);
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        if (owner[i]! >= 0) continue;
        const xa = x0 + ix * cell;
        const xb = xa + cell;
        if (
          !inside(mid, xa + cell / 2) ||
          !inside(top, xa) ||
          !inside(top, xb) ||
          !inside(bot, xa) ||
          !inside(bot, xb)
        )
          markOutside(i);
      }
      top = bot;
    }
  }
  return { grid: { x0, z0, cell, nx, nz, owner }, names };
}
