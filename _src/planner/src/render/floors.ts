/**
 * Procedural floor finishes in TSL, at real scale (world units are metres),
 * so they need no texture downloads and stay sharp at any zoom.
 */
import { Color, MeshStandardNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs,
  float,
  floor,
  fract,
  fwidth,
  hash,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import type { FloorFinish } from '../plan/types';

type N = Node<'float'>;
type TintUniform = UniformNode<'color', Color>;
type Pattern = { color: Node<'vec3'> | Node<'color'> | Node<'float'>; roughness: Node };

/** Anti-aliased thin line: 1 within `half` of an edge (distance `d`), fading over one pixel. */
function line(d: N, half: number): N {
  const aa = max(fwidth(d), float(1e-5));
  return float(1).sub(smoothstep(float(half).sub(aa), float(half).add(aa), d));
}

const TILE = 0.6; // 600 mm
const GROUT = 0.003; // 3 mm
const PLANK_W = 0.15; // 150 mm

function tile(tint: TintUniform): Pattern {
  const p = positionWorld.xz;
  const cell = p.div(TILE);
  const id = floor(cell);
  const f = fract(cell).mul(TILE);
  const edge = min(min(f.x, f.y), min(float(TILE).sub(f.x), float(TILE).sub(f.y)));
  const grout = line(edge, GROUT / 2);
  const v = hash(id.x.mul(31).add(id.y.mul(977)).add(50000));
  const speck = mx_noise_float(p.mul(9)).mul(0.025);
  const face = tint.mul(float(0.965).add(v.mul(0.05)).add(speck));
  return { color: mix(face, tint.mul(0.62), grout), roughness: mix(float(0.32), float(0.85), grout) };
}

function wood(tint: TintUniform): Pattern {
  const p = positionWorld.xz;
  const rowF = p.y.div(PLANK_W);
  const row = floor(rowF);
  const rh = hash(row.add(7000));
  // each row gets its own plank length (0.9 to 2.1 m) and stagger
  const len = float(0.9).add(rh.mul(1.2));
  const u = p.x.add(rh.mul(3.1));
  const plank = floor(u.div(len));
  const fu = fract(u.div(len)).mul(len);
  const fv = fract(rowF).mul(PLANK_W);
  const seam = line(min(min(fu, len.sub(fu)), min(fv, float(PLANK_W).sub(fv))), 0.0006);
  const ph = hash(plank.mul(13).add(row.mul(101)).add(90000));
  const grain = mx_noise_float(vec2(u.mul(2.5).add(ph.mul(17)), p.y.mul(55)));
  const fine = mx_noise_float(vec2(u.mul(14), p.y.mul(260))).mul(0.04);
  const face = tint.mul(float(0.84).add(ph.mul(0.24)).add(grain.mul(0.1)).add(fine));
  return { color: mix(face, tint.mul(0.45), seam), roughness: mix(float(0.55), float(0.9), seam) };
}

function marble(tint: TintUniform): Pattern {
  const p = positionWorld.xz;
  const warp = mx_fractal_noise_float(vec3(p.x.mul(0.7), p.y.mul(0.7), 0), 4, 2, 0.5);
  const s = abs(sin(p.x.mul(1.1).add(p.y.mul(0.6)).add(warp.mul(3.2)).mul(3.0)));
  const vein = float(1).sub(smoothstep(float(0), float(0.1), s));
  const faint = float(1).sub(smoothstep(float(0), float(0.35), abs(sin(p.x.mul(0.5).sub(p.y.mul(1.3)).add(warp.mul(2)).mul(5)))));
  const cloud = mx_noise_float(p.mul(1.8)).mul(0.04);
  const face = tint.mul(float(1).add(cloud));
  const veined = mix(face, tint.mul(0.58), vein.mul(0.75).add(faint.mul(0.12)));
  return { color: veined, roughness: float(0.18) };
}

function cement(tint: TintUniform): Pattern {
  const p = positionWorld.xz;
  const low = mx_fractal_noise_float(vec3(p.x.mul(0.45), p.y.mul(0.45), 0), 3, 2, 0.5);
  const speck = mx_noise_float(p.mul(45)).mul(0.035);
  return { color: tint.mul(float(1).add(low.mul(0.14)).add(speck)), roughness: float(0.88) };
}

const PATTERNS: Record<FloorFinish, (t: TintUniform) => Pattern> = {
  tile,
  wood,
  marble,
  cement,
};

/** A floor material for one finish. Its tint is a uniform: change it with `setFloorTint`. */
export function floorMaterial(finish: FloorFinish, tint: string): MeshStandardNodeMaterial {
  const t = uniform(new Color(tint)) as TintUniform;
  const pat = PATTERNS[finish](t);
  const m = new MeshStandardNodeMaterial({ metalness: 0 });
  m.colorNode = pat.color;
  m.roughnessNode = pat.roughness;
  m.userData = { finish, tint: t };
  return m;
}

export function floorFinishOf(m: MeshStandardNodeMaterial): FloorFinish {
  return (m.userData as { finish: FloorFinish }).finish;
}

/** Retints a floor material in place (a uniform write, no shader rebuild). */
export function setFloorTint(m: MeshStandardNodeMaterial, hex: string): void {
  (m.userData as { tint: TintUniform }).tint.value.set(hex);
}
