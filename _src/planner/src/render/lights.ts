import { DirectionalLight, HemisphereLight, type Scene } from 'three/webgpu';
import type { Tier } from './tier';
import { SHADOW_SIZE } from './tier';

/** Bounds of the flat in world metres (x/z), for aiming the sun and sizing its shadow camera. */
export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const SUN_DISTANCE = 20;

let sun: DirectionalLight | null = null;
let hemi: HemisphereLight | null = null;

export type LightMood = 'day' | 'evening';

interface Look {
  sky: number;
  ground: number;
  hemi: number;
  sun: number;
}

/**
 * Outdoor (Top, Orbit) and indoor (Walk) light per mood. Indoors the ceiling hides the sun, so
 * by day the room is lit evenly from all round: a near-white "ground" colour lights the
 * ceiling's underside and walls read true to their paint. In the evening the sun is a low, warm
 * dusk light and the fill is a dim blue dusk; the rooms' own lamps (mood.ts) do the rest.
 */
const LOOKS: Record<LightMood, { out: Look; in: Look; sunColor: number; elevation: number }> = {
  day: {
    out: { sky: 0xf4f6ff, ground: 0x8a7f72, hemi: 1.7, sun: 2.6 },
    in: { sky: 0xffffff, ground: 0xffffff, hemi: 3.4, sun: 0.6 },
    sunColor: 0xfff1dc,
    elevation: 52,
  },
  evening: {
    out: { sky: 0x48527e, ground: 0x2c241c, hemi: 0.55, sun: 1.2 },
    in: { sky: 0x5b5470, ground: 0x3a3029, hemi: 0.5, sun: 0.25 },
    sunColor: 0xff9c5e,
    elevation: 10,
  },
};
let mood: LightMood = 'day';
let interior = false;
let sunAngle = 135;
let center = { x: 0, z: 0 };
let onChange: () => void = () => {};

/**
 * A hemisphere light plus one directional sun with soft PCF shadows, its
 * orthographic shadow camera sized to the flat.
 */
export function createLights(scene: Scene, tier: Tier, b: Bounds, changed: () => void): void {
  onChange = changed;

  const day = LOOKS.day;
  hemi = new HemisphereLight(day.out.sky, day.out.ground, day.out.hemi);
  scene.add(hemi);

  sun = new DirectionalLight(day.sunColor, day.out.sun);
  sun.castShadow = true;
  const size = SHADOW_SIZE[tier];
  sun.shadow.mapSize.set(size, size);
  // PCF with a wide radius for soft edges: three r187's WebGPU renderer dropped PCFSoftShadowMap
  sun.shadow.radius = tier === 'high' ? 6 : 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  fitShadowCamera(sun, b);
  scene.add(sun, sun.target);
}

function fitShadowCamera(s: DirectionalLight, b: Bounds): void {
  center = { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
  // the sun keeps a fixed distance from the centre, so a half-diagonal box covers the area at any angle
  const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 0.5;
  const cam = s.shadow.camera;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = 1;
  cam.far = SUN_DISTANCE + half + 4;
  cam.updateProjectionMatrix();
  s.target.position.set(center.x, 0, center.z);
}

/** Refits the sun's shadow camera and aim to `b` (the flat you are in), keeping the sun angle. */
export function fitSunShadow(b: Bounds): void {
  if (!sun) return;
  fitShadowCamera(sun, b);
  setSun(sunAngle);
}

/** Turns the sun around the flat. 0° shines from +x; angles turn towards +z (clockwise on the plan). */
export function setSun(angleDeg: number): void {
  sunAngle = angleDeg;
  if (!sun) return;
  const a = (angleDeg * Math.PI) / 180;
  const el = (LOOKS[mood].elevation * Math.PI) / 180;
  const flat = Math.cos(el) * SUN_DISTANCE;
  sun.position.set(center.x + Math.cos(a) * flat, Math.sin(el) * SUN_DISTANCE, center.z + Math.sin(a) * flat);
  sun.shadow.needsUpdate = true;
  onChange();
}

function applyLook(): void {
  if (!sun || !hemi) return;
  const look = LOOKS[mood];
  const l = interior ? look.in : look.out;
  hemi.color.setHex(l.sky);
  hemi.groundColor.setHex(l.ground);
  hemi.intensity = l.hemi;
  sun.intensity = l.sun;
  sun.color.setHex(look.sunColor);
  onChange();
}

/** Day sun, or the evening's low warm dusk light (still turned by the sun angle). */
export function setLightMood(m: LightMood): void {
  mood = m;
  setSun(sunAngle);
  applyLook();
}

/** Indoor lighting for Walk (even fill, softer sun), or the outdoor lighting for Top and Orbit. */
export function setInterior(on: boolean): void {
  interior = on;
  applyLook();
}

/** Sun shadows on or off (off in Top view, where wall shadows would hide the floors). */
export function setSunShadows(on: boolean): void {
  if (!sun || sun.castShadow === on) return;
  sun.castShadow = on;
  onChange();
}
