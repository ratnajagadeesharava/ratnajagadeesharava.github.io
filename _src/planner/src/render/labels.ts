/**
 * HTML labels over the floor: "Flat N" (or the flat's own label) at each flat's centre and each
 * core object's name (Lift, Staircase, Fire shaft …) at its centre, at ceiling height. A plan of
 * one flat (the F006 page) shows only that flat's label. Shown in Top and Orbit,
 * hidden in Walk. A label fades out when its area is drawn too small to read: a flat under
 * ~60 px wide on screen, a core object under ~30 px.
 *
 * update() repositions them; call it after each drawn frame (Viewer.onRender) and on a view
 * switch. dispose() takes them off the page.
 */
import { type Camera, Vector3 } from 'three/webgpu';
import type { Plan, Vec2 } from '../plan/types';
import { placeLabel } from './overlays';
import { polyCentre } from './core';
import type { Viewer } from './renderer';

const M = 1 / 1000;

/** Projected width (px) at which a flat label is fully shown, and below which it is gone. */
const FLAT_FULL = 60;
const FLAT_GONE = 45;
/** The same for the (much smaller) core objects. */
const CORE_FULL = 30;
const CORE_GONE = 20;

export interface FloorLabels {
  update(): void;
  /** Removes the labels' layer from the page. */
  dispose(): void;
}

const v = new Vector3();

/** The screen width (px) of a plan polygon at height y (mm). */
function screenWidth(poly: Vec2[], y: number, cam: Camera, w: number): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of poly) {
    v.set(p.x * M, y * M, p.z * M).project(cam);
    const sx = ((v.x + 1) / 2) * w;
    lo = Math.min(lo, sx);
    hi = Math.max(hi, sx);
  }
  return hi - lo;
}

export function createFloorLabels(
  viewer: Pick<Viewer, 'view' | 'camera' | 'dom'>,
  plan: Plan,
  root: HTMLElement,
): FloorLabels {
  const layer = document.createElement('div');
  layer.className = 'floor-labels';
  root.append(layer);

  type Label = { el: HTMLElement; at: Vector3; poly: Vec2[]; full: number; gone: number };
  const labels: Label[] = [];
  const add = (text: string, poly: Vec2[], core: boolean) => {
    const el = document.createElement('span');
    el.className = core ? 'floor-label floor-label-core' : 'floor-label';
    el.textContent = text;
    el.hidden = true;
    layer.append(el);
    const c = polyCentre(poly);
    labels.push({
      el,
      at: new Vector3(c.x * M, plan.ceiling * M, c.z * M),
      poly,
      full: core ? CORE_FULL : FLAT_FULL,
      gone: core ? CORE_GONE : FLAT_GONE,
    });
  };
  // a one-flat plan (the F006 page) names only its flat, by its own label
  for (const f of plan.flats) add(f.label ?? `Flat ${f.number}`, f.poly, false);
  if (plan.flats.length !== 1) for (const o of plan.core) add(o.name, o.poly, true);

  // the viewport size, read once and then on resize (not every frame)
  let w = viewer.dom.clientWidth;
  let h = viewer.dom.clientHeight;
  const ro =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          w = viewer.dom.clientWidth;
          h = viewer.dom.clientHeight;
        });
  ro?.observe(viewer.dom);
  /** What the labels were last placed for: view, size and the camera's matrices. */
  let last = '';
  const opacity = new Map<Label, string>();

  return {
    update() {
      const view = viewer.view();
      const cam = viewer.camera();
      const key = `${view}|${w}|${h}|${cam.matrixWorld.elements.join(',')}|${cam.projectionMatrix.elements.join(',')}`;
      if (key === last) return;
      last = key;
      const walk = view === 'walk';
      for (const l of labels) {
        if (walk) {
          l.el.hidden = true;
          continue;
        }
        placeLabel(l.el, l.at, cam, w, h);
        const sw = screenWidth(l.poly, plan.ceiling, cam, w);
        const o = Math.min(1, Math.max(0, (sw - l.gone) / (l.full - l.gone)));
        const text = o === 1 ? '1' : o === 0 ? '0' : o.toFixed(2);
        if (opacity.get(l) !== text) {
          opacity.set(l, text);
          l.el.style.opacity = text;
        }
      }
    },
    dispose() {
      ro?.disconnect();
      layer.remove();
    },
  };
}
