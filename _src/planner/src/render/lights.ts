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

/** Sun elevation above the horizon. */
const SUN_ELEVATION = (52 * Math.PI) / 180;
const SUN_DISTANCE = 20;

let sun: DirectionalLight | null = null;
let hemi: HemisphereLight | null = null;

/** Outdoor (Top, Orbit) and indoor (Walk) light. Indoors the ceiling hides the sun, so the room
 * is lit evenly from all round: a near-white "ground" colour lights the ceiling's underside and
 * walls read true to their paint. */
const OUTDOOR = { sky: 0xf4f6ff, ground: 0x8a7f72, hemi: 1.7, sun: 2.6 };
const INDOOR = { sky: 0xffffff, ground: 0xffffff, hemi: 3.4, sun: 0.6 };
let center = { x: 0, z: 0 };
let onChange: () => void = () => {};

/**
 * A hemisphere light plus one directional sun with soft PCF shadows, its
 * orthographic shadow camera sized to the flat.
 */
export function createLights(scene: Scene, tier: Tier, b: Bounds, changed: () => void): void {
  onChange = changed;
  center = { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };

  hemi = new HemisphereLight(OUTDOOR.sky, OUTDOOR.ground, OUTDOOR.hemi);
  scene.add(hemi);

  sun = new DirectionalLight(0xfff1dc, OUTDOOR.sun);
  sun.castShadow = true;
  const size = SHADOW_SIZE[tier];
  sun.shadow.mapSize.set(size, size);
  // PCF with a radius: three r187's WebGPU renderer dropped PCFSoftShadowMap.
  sun.shadow.radius = tier === 'high' ? 3 : 2;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  // the sun keeps a fixed distance from the centre, so a half-diagonal box covers the flat at any angle
  const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 0.5;
  const cam = sun.shadow.camera;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = 1;
  cam.far = SUN_DISTANCE + half + 4;
  cam.updateProjectionMatrix();
  sun.target.position.set(center.x, 0, center.z);
  scene.add(sun, sun.target);
}

/** Turns the sun around the flat. 0° shines from +x; angles turn towards +z (clockwise on the plan). */
export function setSun(angleDeg: number): void {
  if (!sun) return;
  const a = (angleDeg * Math.PI) / 180;
  const flat = Math.cos(SUN_ELEVATION) * SUN_DISTANCE;
  sun.position.set(center.x + Math.cos(a) * flat, Math.sin(SUN_ELEVATION) * SUN_DISTANCE, center.z + Math.sin(a) * flat);
  sun.shadow.needsUpdate = true;
  onChange();
}

/** Indoor lighting for Walk (even fill, softer sun), or the outdoor lighting for Top and Orbit. */
export function setInterior(on: boolean): void {
  if (!sun || !hemi) return;
  const l = on ? INDOOR : OUTDOOR;
  hemi.color.setHex(l.sky);
  hemi.groundColor.setHex(l.ground);
  hemi.intensity = l.hemi;
  sun.intensity = l.sun;
  onChange();
}

/** Sun shadows on or off (off in Top view, where wall shadows would hide the floors). */
export function setSunShadows(on: boolean): void {
  if (!sun || sun.castShadow === on) return;
  sun.castShadow = on;
  onChange();
}
