import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from 'three/webgpu';
import { CEILING } from '../plan/constants';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Bounds } from '../render/lights';

export type View = 'top' | 'orbit' | 'walk';

/**
 * Walk's input layer covers the canvas, so a wall pick there is sent as this bubbling
 * CustomEvent from the layer: detail is the tap's client point, or null for the screen centre
 * (the crosshair, while the mouse is captured).
 */
export const WALK_PICK = 'planner-walk-pick';
export type WalkPickDetail = { clientX: number; clientY: number } | null;

/** What the render loop and the pointer need from a view's controls. */
export interface ViewControls {
  enabled: boolean;
  /** Called every animation frame (damping, walking). */
  update(): unknown;
}

export interface ViewRig {
  camera: Camera;
  controls: ViewControls;
  resize(w: number, h: number): void;
}

/** Top and Orbit: frame a part of the plan (a flat) as they frame the whole plan at first. */
export interface FramingRig extends ViewRig {
  /** Points the camera at these bounds (metres) so they fill the view; zooming out still reaches the whole plan. */
  frame(b: Bounds): void;
}

/** Extra room around the flat when framing it. */
const MARGIN = 1.22;
/** Orbit: the framed flat fills at most 1 / this of the view either way (~15% margin). */
const ORBIT_MARGIN = 1.15;
const TOP_HEIGHT = 40;

const centre = (b: Bounds) => ({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });

/** Straight down, orthographic, with MapControls (pan and zoom, no rotation). Plan z points down the screen. */
export function createTop(dom: HTMLElement, b: Bounds): FramingRig & { controls: OrbitControls } {
  const c = centre(b);
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  cam.up.set(0, 0, -1);
  cam.position.set(c.x, TOP_HEIGHT, c.z);
  cam.lookAt(c.x, 0, c.z);
  let aspect = 1;
  /** Half the view height (metres) that fits x with the margin at the current aspect. */
  const halfFor = (x: Bounds) => Math.max(((x.maxZ - x.minZ) * MARGIN) / 2, ((x.maxX - x.minX) * MARGIN) / 2 / aspect);
  const controls = new MapControls(cam, dom);
  controls.enableRotate = false;
  // with up = -z, panning must follow the screen, not the "ground" plane
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.minZoom = 0.6;
  controls.maxZoom = 12;
  controls.target.set(c.x, 0, c.z);
  controls.enabled = false;
  controls.update();
  return {
    camera: cam,
    controls,
    frame(f) {
      // the frustum keeps fitting the whole plan; the zoom brings the part up to fill the view
      const fc = centre(f);
      cam.position.set(fc.x, TOP_HEIGHT, fc.z);
      controls.target.set(fc.x, 0, fc.z);
      cam.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, halfFor(b) / Math.max(1e-6, halfFor(f))));
      cam.updateProjectionMatrix();
      controls.update();
    },
    resize(w, h) {
      aspect = w / Math.max(1, h);
      const halfH = halfFor(b);
      cam.left = -halfH * aspect;
      cam.right = halfH * aspect;
      cam.top = halfH;
      cam.bottom = -halfH;
      cam.updateProjectionMatrix();
    },
  };
}

/** Perspective orbit around the flat's centre, damped, never below 85° from vertical. */
/** `ceiling` (mm) is how high the framed flat's walls stand, so their tops are kept in view too. */
export function createOrbit(dom: HTMLElement, b: Bounds, ceiling: number = CEILING): FramingRig & { controls: OrbitControls } {
  const c = centre(b);
  const cam = new PerspectiveCamera(50, 1, 0.05, 200);
  const diag = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ);
  const polar = (52 * Math.PI) / 180;
  const azim = (35 * Math.PI) / 180;
  /** Above and back from the centre of x, far enough to see all of it. */
  const place = (x: Bounds) => {
    const xc = centre(x);
    const dist = Math.hypot(x.maxX - x.minX, x.maxZ - x.minZ) * 1.15;
    cam.position.set(
      xc.x + Math.sin(polar) * Math.sin(azim) * dist,
      Math.cos(polar) * dist,
      xc.z + Math.sin(polar) * Math.cos(azim) * dist,
    );
  };
  place(b);
  const controls = new OrbitControls(cam, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.maxPolarAngle = (85 * Math.PI) / 180;
  controls.minDistance = 1.5;
  controls.maxDistance = diag * 3;
  controls.zoomToCursor = true;
  controls.target.set(c.x, 0, c.z);
  controls.enabled = false;
  controls.update();
  /**
   * The nearest distance, along the current view direction, at which every corner of x (floor to
   * ceiling) projects inside the view with ORBIT_MARGIN at the current aspect.
   */
  const fitDistance = (x: Bounds) => {
    const xc = centre(x);
    const w = new Vector3(Math.sin(polar) * Math.sin(azim), Math.cos(polar), Math.sin(polar) * Math.cos(azim));
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), w).normalize();
    const up = new Vector3().crossVectors(w, right);
    const tanV = Math.tan(((cam.fov / 2) * Math.PI) / 180);
    const tanH = tanV * cam.aspect;
    const q = new Vector3();
    let d = 0;
    for (const px of [x.minX, x.maxX])
      for (const pz of [x.minZ, x.maxZ])
        for (const py of [0, ceiling / 1000]) {
          q.set(px - xc.x, py, pz - xc.z);
          const back = q.dot(w);
          d = Math.max(d, back + (ORBIT_MARGIN * Math.abs(q.dot(right))) / tanH, back + (ORBIT_MARGIN * Math.abs(q.dot(up))) / tanV);
        }
    return d;
  };
  return {
    camera: cam,
    controls,
    frame(f) {
      const fc = centre(f);
      const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, fitDistance(f)));
      cam.position.set(
        fc.x + Math.sin(polar) * Math.sin(azim) * d,
        Math.cos(polar) * d,
        fc.z + Math.sin(polar) * Math.cos(azim) * d,
      );
      controls.target.set(fc.x, 0, fc.z);
      controls.update();
    },
    resize(w, h) {
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
    },
  };
}
