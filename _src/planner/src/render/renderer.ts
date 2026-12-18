import {
  Color,
  AgXToneMapping,
  type OrthographicCamera,
  PCFShadowMap,
  type PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
  WebGPURenderer,
  type Camera,
} from 'three/webgpu';
import type { Plan } from '../plan/types';
import { FLOOR } from '../plan/floor';
import { createOrbit, createTop, type FramingRig, type View, type ViewControls, type ViewRig } from '../views/views';
import { flatBounds } from '../views/startFlat';
import { createLights, setInterior, setSunShadows } from './lights';
import { planBounds } from './shell';
import { DPR_CAP, pickTier, type Tier } from './tier';
import type { WalkLeaf, WalkRig } from '../views/walk';

export { pickTier, type Tier } from './tier';
export type { View } from '../views/views';

export interface Viewer {
  renderer: WebGPURenderer;
  scene: Scene;
  tier: Tier;
  isWebGPU: boolean;
  /** Marks the frame dirty; the loop draws it on the next animation frame. */
  requestRender(): void;
  setView(v: View): Promise<void>;
  camera(): Camera;
  dom: HTMLCanvasElement;
  /** The current view. */
  view(): View;
  /** The active view's controls (disable them while dragging a piece). */
  controls(): ViewControls;
  /** Draws one frame right now, synchronously (screenshots). */
  renderNow(): void;
  /** Frames drawn since start (render-on-demand check). */
  frames(): number;
  /** Runs after every drawn frame (HTML overlays follow the camera here). Returns an unsubscribe. */
  onRender(fn: () => void): () => void;
  /**
   * Keeps the loop drawing every frame until the returned release is called (animations).
   * The release is idempotent.
   */
  hold(): () => void;
  /** Outstanding holds. */
  holds(): number;
  /** Runs at the start of every animation frame while a hold is outstanding, with the elapsed ms. */
  onFrame(fn: (dtMs: number) => void): () => void;
  /** Runs after every view switch. */
  onView(fn: (v: View) => void): () => void;
  /** The door leaves Walk collides with (plan mm); kept for a Walk not yet loaded. */
  setWalkLeaves(leaves: WalkLeaf[]): void;
  /** What Walk does when the walker walks into a closed door (open it); set before Walk loads. */
  onWalkDoor(fn: (id: string) => void): void;
  /**
   * The flat to start in (its id): Top and Orbit frame it, and Walk stands just inside its main
   * door (the walker moves there now if Walk has loaded). Drive is not affected.
   */
  startIn(flatId: string): void;
}

/** Longest step an animation takes in one frame (a stalled tab must not jump). */
const MAX_FRAME_MS = 100;

/** Camera movement below these (metres, radians) is not worth a frame. */
const POS_EPS = 0.001;
const ROT_EPS = 2e-4;

function isMobile(): boolean {
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData && typeof uaData.mobile === 'boolean') return uaData.mobile;
  return /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent);
}

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

function themeBackground(): Color {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  return new Color(bg || '#08080f');
}

/** Creates the renderer, scene, lights and views. Null when the browser has neither WebGPU nor WebGL2. */
export async function createViewer(canvas: HTMLCanvasElement, plan: Plan = FLOOR): Promise<Viewer | null> {
  const forceWebGL = new URLSearchParams(location.search).has('webgl');
  if (!('gpu' in navigator) && !hasWebGL2()) return null;

  let renderer: WebGPURenderer;
  try {
    renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL });
    await renderer.init();
  } catch (err) {
    console.warn('planner: no 3D backend', err);
    return null;
  }

  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const tier = pickTier({
    webgpu: isWebGPU,
    dpr: devicePixelRatio,
    cores: navigator.hardwareConcurrency || 4,
    mobile: isMobile(),
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, DPR_CAP[tier]));
  renderer.toneMapping = AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = themeBackground();

  let dirty = true;
  let frames = 0;
  const afterRender = new Set<() => void>();
  const frameFns = new Set<(dt: number) => void>();
  const viewFns = new Set<(v: View) => void>();
  let holdCount = 0;
  let lastTime = -1;
  const requestRender = () => {
    dirty = true;
  };

  const bounds = planBounds(plan);
  createLights(scene, tier, bounds, requestRender);

  const framing: FramingRig[] = [createTop(canvas, bounds), createOrbit(canvas, bounds, plan.ceiling)];
  const rigs: Partial<Record<View, ViewRig>> = { top: framing[0], orbit: framing[1] };
  let view: View = 'orbit';
  let active: ViewRig = rigs.orbit!;
  active.controls.enabled = true;

  // Ambient occlusion (high tier, Orbit and Walk): loaded on first need, then used by draw().
  let ao: { render(cam: Camera): boolean } | null = null;
  let aoLoading = false;
  const loadAO = () => {
    if (tier !== 'high' || view === 'top' || aoLoading) return;
    aoLoading = true;
    import('./ao')
      .then((m) => {
        ao = m.createAO(renderer, scene);
        requestRender();
      })
      .catch((err: unknown) => console.warn('planner: ambient occlusion unavailable', err));
  };
  const draw = (cam: Camera) => {
    if (!(ao && view !== 'top' && ao.render(cam))) renderer.render(scene, cam);
  };

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    for (const r of Object.values(rigs)) r?.resize(w, h);
    requestRender();
  };
  resize();
  new ResizeObserver(resize).observe(canvas);

  // the site's theme toggle flips data-theme on <html>
  new MutationObserver(() => {
    scene.background = themeBackground();
    requestRender();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // Render on demand: draw only when something is marked dirty or the camera has moved
  // (user input or damping). The damped tail stops once the camera moves less than
  // POS_EPS / ROT_EPS from the last drawn pose, so a frame is never more than that stale.
  const lastPos = new Vector3(Infinity, 0, 0);
  const lastQuat = new Quaternion();
  let lastZoom = NaN;
  renderer.setAnimationLoop((time: number) => {
    const held = holdCount > 0;
    if (held) {
      const dt = lastTime < 0 ? 16 : Math.min(MAX_FRAME_MS, Math.max(0, time - lastTime));
      lastTime = time;
      for (const fn of frameFns) fn(dt);
    } else lastTime = -1;
    const cam = active.camera as PerspectiveCamera | OrthographicCamera;
    active.controls.update();
    const moved =
      cam.position.distanceToSquared(lastPos) > POS_EPS * POS_EPS ||
      cam.quaternion.angleTo(lastQuat) > ROT_EPS ||
      cam.zoom !== lastZoom;
    if (!dirty && !moved && !held) return;
    dirty = false;
    lastPos.copy(cam.position);
    lastQuat.copy(cam.quaternion);
    lastZoom = cam.zoom;
    draw(cam);
    frames++;
    for (const fn of afterRender) fn();
    if (!ao) loadAO();
  });

  let viewSeq = 0;
  let walkLeaves: WalkLeaf[] = [];
  let walkDoor: ((id: string) => void) | null = null;
  let walkRig: WalkRig | null = null;
  let walkFlat: string | undefined;

  return {
    renderer,
    scene,
    tier,
    isWebGPU,
    dom: canvas,
    requestRender,
    async setView(v) {
      if (v === view) return;
      const seq = ++viewSeq;
      let rig = rigs[v];
      if (!rig && v === 'walk') {
        try {
          const { createWalk } = await import('../views/walk');
          walkRig ??= createWalk(canvas.parentElement ?? document.body, plan, requestRender, {
            leaves: walkLeaves,
            onDoor: (id) => walkDoor?.(id),
            startFlat: walkFlat,
          });
          rig = rigs.walk ??= walkRig;
          rig.resize(canvas.clientWidth, canvas.clientHeight);
        } catch (err) {
          console.warn('planner: walk mode unavailable', err);
          return;
        }
      }
      // a later click won while this one was loading
      if (!rig || seq !== viewSeq) return;
      active.controls.enabled = false;
      view = v;
      active = rig;
      active.controls.enabled = true;
      // wall shadows would paint grey blocks over the floors in the plan view; in Walk the
      // ceiling is overhead, so the sun must not cast roofless shadows across the floors
      setSunShadows(v === 'orbit');
      setInterior(v === 'walk');
      requestRender();
      for (const fn of viewFns) fn(v);
    },
    camera: () => active.camera,
    view: () => view,
    controls: () => active.controls,
    renderNow() {
      draw(active.camera);
      frames++;
    },
    frames: () => frames,
    onRender(fn) {
      afterRender.add(fn);
      return () => void afterRender.delete(fn);
    },
    hold() {
      holdCount++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holdCount--;
        requestRender();
      };
    },
    holds: () => holdCount,
    setWalkLeaves(leaves) {
      walkLeaves = leaves;
      walkRig?.setLeaves(leaves);
    },
    onWalkDoor(fn) {
      walkDoor = fn;
    },
    startIn(flatId) {
      const b = flatBounds(plan, flatId);
      for (const r of framing) r.frame(b);
      walkFlat = flatId;
      walkRig?.startAt(flatId);
      requestRender();
    },
    onFrame(fn) {
      frameFns.add(fn);
      return () => void frameFns.delete(fn);
    },
    onView(fn) {
      viewFns.add(fn);
      return () => void viewFns.delete(fn);
    },
  };
}
