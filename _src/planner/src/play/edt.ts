import type { Grid } from './grid';

/**
 * Exact Euclidean distance transform (Felzenszwalb & Huttenlocher), between cell
 * centres, in mm. `nearest` is the owner (index into names) of the nearest solid
 * cell, -1 if the grid has none. Solid cells have distance 0.
 */
export function edt(g: Grid): { dist: Float32Array; nearest: Int32Array } {
  const { nx, nz, owner, cell } = g;
  const n = nx * nz;
  const INF = Infinity;
  // column pass: the nearest solid row in the same column
  const colD = new Float64Array(n);
  const colZ = new Int32Array(n);
  for (let ix = 0; ix < nx; ix++) {
    let last = -1;
    for (let iz = 0; iz < nz; iz++) {
      const i = iz * nx + ix;
      if (owner[i]! >= 0) last = iz;
      colZ[i] = last;
    }
    last = -1;
    for (let iz = nz - 1; iz >= 0; iz--) {
      const i = iz * nx + ix;
      if (owner[i]! >= 0) last = iz;
      const up = colZ[i]!;
      let best = up;
      if (last >= 0 && (up < 0 || last - iz < iz - up)) best = last;
      colZ[i] = best;
      colD[i] = best < 0 ? INF : (best - iz) * (best - iz);
    }
  }

  // row pass: lower envelope of parabolas over the columns' squared distances
  const dist = new Float32Array(n);
  const nearest = new Int32Array(n);
  const v = new Int32Array(nx);
  const zb = new Float64Array(nx + 1);
  for (let iz = 0; iz < nz; iz++) {
    const row = iz * nx;
    let k = -1;
    for (let q = 0; q < nx; q++) {
      const fq = colD[row + q]!;
      if (fq === INF) continue;
      if (k < 0) {
        k = 0;
        v[0] = q;
        zb[0] = -INF;
        zb[1] = INF;
        continue;
      }
      // zb[0] is -Infinity, so this stops at k = 0 at the latest
      let s = 0;
      for (;;) {
        const p = v[k]!;
        s = (fq + q * q - (colD[row + p]! + p * p)) / (2 * (q - p));
        if (s <= zb[k]!) k--;
        else break;
      }
      k++;
      v[k] = q;
      zb[k] = s;
      zb[k + 1] = INF;
    }
    if (k < 0) {
      for (let q = 0; q < nx; q++) {
        dist[row + q] = INF;
        nearest[row + q] = -1;
      }
      continue;
    }
    let j = 0;
    for (let q = 0; q < nx; q++) {
      while (zb[j + 1]! < q) j++;
      const p = v[j]!;
      const d2 = (q - p) * (q - p) + colD[row + p]!;
      dist[row + q] = Math.sqrt(d2) * cell;
      nearest[row + q] = owner[colZ[row + p]! * nx + p]!;
    }
  }
  return { dist, nearest };
}
