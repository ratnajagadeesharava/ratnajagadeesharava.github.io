import type { Vec2 } from '../plan/types';
import type { Piece } from '../layout/types';
import { pieceFootprints, type FitWorld } from './fit';

/** Wall-footprint edges this short are wall ends and door jambs, not faces to stand against. */
const MIN_FACE = 250;

interface Face {
  a: Vec2;
  /** Unit vector along the face, and its length. */
  u: Vec2;
  len: number;
  /** Unit normal pointing away from the wall. */
  n: Vec2;
}

const faceCache = new WeakMap<FitWorld, Face[]>();

function facesOf(world: FitWorld): Face[] {
  let faces = faceCache.get(world);
  if (faces) return faces;
  faces = [];
  for (const { poly } of world.walls) {
    const cx = poly.reduce((s, v) => s + v.x, 0) / poly.length;
    const cz = poly.reduce((s, v) => s + v.z, 0) / poly.length;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len <= MIN_FACE) continue;
      const u = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
      let n = { x: u.z, z: -u.x };
      if ((a.x - cx) * n.x + (a.z - cz) * n.z < 0) n = { x: -n.x, z: -n.z };
      faces.push({ a, u, len, n });
    }
  }
  faceCache.set(world, faces);
  return faces;
}

const dot = (v: Vec2, a: Vec2, n: Vec2) => (v.x - a.x) * n.x + (v.z - a.z) * n.z;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Signed gap (mm) between a piece and a face: negative when the piece pokes into the wall. */
const gapTo = (p: Piece, f: Face) => Math.min(...pieceFootprints(p).flat().map((v) => dot(v, f.a, f.n)));

/**
 * Moves the piece flush against the nearest wall face within `within` mm (gap or overlap) and
 * turns it to the wall's angle, choosing the 90° turn nearest its current rotation. Otherwise
 * returns the piece unchanged.
 */
export function snapToWall(p: Piece, world: FitWorld, within = 150): Piece {
  const verts = pieceFootprints(p).flat();
  let best: Face | null = null;
  let bestGap = Infinity;
  for (const f of facesOf(world)) {
    // the piece's centre must be on the room side, and the piece must lie alongside the face
    if (dot({ x: p.x, z: p.z }, f.a, f.n) <= 0) continue;
    const along = verts.map((v) => dot(v, f.a, f.u));
    if (Math.max(...along) <= 0 || Math.min(...along) >= f.len) continue;
    const gap = Math.min(...verts.map((v) => dot(v, f.a, f.n)));
    if (Math.abs(gap) <= within && Math.abs(gap) < Math.abs(bestGap)) {
      best = f;
      bestGap = gap;
    }
  }
  if (!best) return p;

  // front (local +z → (−sin r, cos r)) facing away from the wall, then the nearest quarter turn to p.rot
  const base = (Math.atan2(-best.n.x, best.n.z) * 180) / Math.PI;
  const k = Math.round(mod(p.rot - base, 360) / 90);
  const rot = Math.round(mod(base + k * 90, 360) * 1e6) / 1e6;
  const turned = { ...p, rot: rot === 360 ? 0 : rot };
  const gap = gapTo(turned, best);
  return { ...turned, x: turned.x - best.n.x * gap, z: turned.z - best.n.z * gap };
}
