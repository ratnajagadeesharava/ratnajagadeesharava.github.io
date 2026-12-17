/**
 * Measuring tape: press M (or the panel's tape button), then click two points on the floor.
 * A line with its length label is drawn between them; Esc clears it and leaves the tool.
 * Points snap to wall and room corners within SNAP_MM.
 *
 * A click is a press and release that travels less than CLICK_PX, so orbiting and panning
 * still work while the tool is on.
 */
import { BufferAttribute, BufferGeometry, Group, LineBasicNodeMaterial, LineSegments, Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import { wallFootprints } from '../plan/derive';
import type { Plan, Vec2 } from '../plan/types';
import type { Store } from '../layout/store';
import { placeLabel } from '../render/overlays';
import type { Viewer } from '../render/renderer';
import { formatLength } from '../units/length';

const M = 1 / 1000;
export const SNAP_MM = 50;
const CLICK_PX = 4;
/** The tape floats this far above the floor (mm). */
const LIFT = 6;
const TICK = 120;
const COLOR = '#fbbf24';

/** Every wall-rectangle corner and room corner, de-duplicated. */
export function measureCorners(plan: Plan): Vec2[] {
  const seen = new Set<string>();
  const out: Vec2[] = [];
  const add = (p: Vec2) => {
    const k = `${Math.round(p.x)},${Math.round(p.z)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ x: p.x, z: p.z });
  };
  for (const r of plan.rooms) r.poly.forEach(add);
  for (const w of wallFootprints(plan)) w.poly.forEach(add);
  return out;
}

/** The nearest corner within `max` mm of p, or p itself. */
export function snapToCorner(p: Vec2, corners: readonly Vec2[], max = SNAP_MM): Vec2 {
  let best: Vec2 | null = null;
  let bestD = max;
  for (const c of corners) {
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d <= bestD) {
      bestD = d;
      best = c;
    }
  }
  return best ? { x: best.x, z: best.z } : p;
}

export interface Measure {
  root: Group;
  active(): boolean;
  setActive(on: boolean): void;
  /** Clears the line and leaves the tool. */
  clear(): void;
  /** Length of the finished (or in-progress) line in mm, or null. */
  length(): number | null;
  /** Runs when the tool turns on or off. */
  onChange(fn: (active: boolean) => void): () => void;
}

function isEditable(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

export function createMeasure(viewer: Viewer, plan: Plan, store: Store, labelRoot: HTMLElement): Measure {
  const corners = measureCorners(plan);
  const root = new Group();
  root.name = 'measure';
  const geo = new BufferGeometry();
  const pos = new Float32Array(18);
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const line = new LineSegments(geo, new LineBasicNodeMaterial({ color: COLOR, depthTest: false, transparent: true }));
  line.renderOrder = 20;
  line.frustumCulled = false;
  line.visible = false;
  root.add(line);

  const label = document.createElement('span');
  label.className = 'fit-label measure-label';
  label.hidden = true;
  labelRoot.append(label);

  const canvas = viewer.dom;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const plane = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const anchor = new Vector3();
  /** The label has a line to name (it may still be hidden while its anchor is behind the camera). */
  let labelOn = false;
  const subs = new Set<(on: boolean) => void>();

  let on = false;
  let a: Vec2 | null = null;
  let b: Vec2 | null = null;
  /** Second point is following the pointer. */
  let live = false;
  let down: { id: number; x: number; y: number } | null = null;

  function floorAt(ev: { clientX: number; clientY: number }): Vec2 | null {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, viewer.camera());
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return snapToCorner({ x: hit.x / M, z: hit.z / M }, corners);
  }

  function draw(): void {
    if (!a || !b) {
      line.visible = false;
      labelOn = false;
      label.hidden = true;
      viewer.requestRender();
      return;
    }
    const y = LIFT * M;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const t = len > 0 ? { x: (-dz / len) * (TICK / 2), z: (dx / len) * (TICK / 2) } : { x: 0, z: 0 };
    pos.set([
      a.x * M, y, a.z * M, b.x * M, y, b.z * M,
      (a.x - t.x) * M, y, (a.z - t.z) * M, (a.x + t.x) * M, y, (a.z + t.z) * M,
      (b.x - t.x) * M, y, (b.z - t.z) * M, (b.x + t.x) * M, y, (b.z + t.z) * M,
    ]);
    (geo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    line.visible = true;
    anchor.set(((a.x + b.x) / 2) * M, y, ((a.z + b.z) / 2) * M);
    label.textContent = formatLength(len, store.get().units);
    labelOn = true;
    place();
    viewer.requestRender();
  }

  function place(): void {
    if (!labelOn) return;
    // hidden while the line's middle is behind the camera, like the fit labels
    placeLabel(label, anchor, viewer.camera(), canvas.clientWidth, canvas.clientHeight);
  }
  viewer.onRender(place);
  store.subscribe(() => {
    if (a && b) draw();
  });

  function setActive(next: boolean): void {
    // the tape measures on the floor from above: not in Walk
    if (next && viewer.view() === 'walk') return;
    if (next === on) return;
    on = next;
    canvas.classList.toggle('measuring', on);
    if (!on) {
      live = false;
      down = null;
    }
    subs.forEach((f) => f(on));
  }

  function clear(): void {
    a = b = null;
    live = false;
    draw();
    setActive(false);
  }

  // capture phase: while measuring, presses belong to the tape (orbiting still works, see onUp)
  canvas.addEventListener(
    'pointerdown',
    (ev) => {
      if (!on || ev.button !== 0 || !ev.isPrimary) return;
      down = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    },
    { capture: true },
  );
  canvas.addEventListener('pointermove', (ev) => {
    if (!on || !live || !a) return;
    const p = floorAt(ev);
    if (!p) return;
    b = p;
    draw();
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!on || !down || ev.pointerId !== down.id) return;
    const click = Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < CLICK_PX;
    down = null;
    if (!click) return;
    const p = floorAt(ev);
    if (!p) return;
    if (!a || !live) {
      // first point (or a fresh measurement after a finished one)
      a = p;
      b = p;
      live = true;
    } else {
      b = p;
      live = false;
    }
    draw();
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || isEditable(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.code === 'KeyM') {
      setActive(!on);
    } else if (ev.code === 'Escape' && (on || a)) {
      clear();
    }
  });

  return {
    root,
    active: () => on,
    setActive,
    clear,
    length: () => (a && b ? Math.hypot(b.x - a.x, b.z - a.z) : null),
    onChange(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}
