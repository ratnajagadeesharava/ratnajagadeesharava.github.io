/**
 * The car's trail: the last TRAIL_SECONDS of motion (drive time, so it does not fade while the
 * car stands still) as one flat ribbon mesh, faded by age. One draw call, fixed buffers.
 */
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute } from 'three/tsl';
import { TRAIL_SECONDS } from './constants';

const M = 1 / 1000;
const MAX = 2048;
const HALF_W = 30; // mm
/** A new sample after this much travel (mm) or time (ms). */
const MIN_STEP = 40;
const MIN_MS = 250;
const Y = 0.006;
const MAX_ALPHA = 0.75;

export interface Trail {
  root: Mesh;
  /** Adds the car's position at drive time `t` (ms) and redraws. */
  push(x: number, z: number, t: number): void;
  clear(): void;
  /** Samples kept (tests). */
  size(): number;
  dispose(): void;
}

export function createTrail(color = '#e4572e'): Trail {
  const xs = new Float64Array(MAX);
  const zs = new Float64Array(MAX);
  const ts = new Float64Array(MAX);
  let n = 0;

  const pos = new Float32Array(MAX * 2 * 3);
  const fade = new Float32Array(MAX * 2);
  const idx = new Uint16Array((MAX - 1) * 6);
  for (let i = 0; i < MAX - 1; i++) {
    const a = i * 2;
    idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
  }
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3);
  const fadeAttr = new BufferAttribute(fade, 1);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('fade', fadeAttr);
  geo.setIndex(new BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const mat = new MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false });
  mat.opacityNode = attribute('fade', 'float');
  const root = new Mesh(geo, mat);
  root.name = 'drive-trail';
  root.frustumCulled = false;
  root.renderOrder = 1;

  const drop = (k: number) => {
    xs.copyWithin(0, k, n);
    zs.copyWithin(0, k, n);
    ts.copyWithin(0, k, n);
    n -= k;
  };

  function rebuild(now: number): void {
    for (let i = 0; i < n; i++) {
      // direction of travel at this sample, and its left normal
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      let dx = xs[b]! - xs[a]!;
      let dz = zs[b]! - zs[a]!;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const nx = -dz * HALF_W;
      const nz = dx * HALF_W;
      pos.set([(xs[i]! + nx) * M, Y, (zs[i]! + nz) * M, (xs[i]! - nx) * M, Y, (zs[i]! - nz) * M], i * 6);
      const f = MAX_ALPHA * Math.max(0, 1 - (now - ts[i]!) / (TRAIL_SECONDS * 1000));
      fade[i * 2] = fade[i * 2 + 1] = f;
    }
    posAttr.needsUpdate = true;
    fadeAttr.needsUpdate = true;
    geo.setDrawRange(0, Math.max(0, n - 1) * 6);
  }

  return {
    root,
    push(x, z, t) {
      let k = 0;
      while (k < n && t - ts[k]! > TRAIL_SECONDS * 1000) k++;
      if (k) drop(k);
      const last = n - 1;
      if (n && Math.hypot(x - xs[last]!, z - zs[last]!) < MIN_STEP && t - ts[last]! < MIN_MS) return;
      if (n && Math.hypot(x - xs[last]!, z - zs[last]!) < 1) {
        ts[last] = t;
      } else {
        if (n === MAX) drop(1);
        xs[n] = x;
        zs[n] = z;
        ts[n] = t;
        n++;
      }
      rebuild(t);
    },
    clear() {
      n = 0;
      geo.setDrawRange(0, 0);
    },
    size: () => n,
    dispose() {
      root.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}
