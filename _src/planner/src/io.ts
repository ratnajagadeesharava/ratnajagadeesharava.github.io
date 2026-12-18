/**
 * File in and out (lazy chunk): layout export and import, and the PNG screenshot.
 */
import { exportLayout, importLayout } from './layout/serialize';
import type { Layout, Piece } from './layout/types';
import { flatOutline, pointInPolygon } from './plan/derive';
import type { Plan, Vec2 } from './plan/types';
import type { Viewer } from './render/renderer';

/** The screenshot is drawn at twice the view's pixel ratio, its longer side capped here. */
const SHOT_SCALE = 2;
const SHOT_MAX_SIDE = 4096;

/** A file name made from a layout name: no path or reserved characters. */
export function fileStem(name: string): string {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return s.slice(0, 80) || 'plan';
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  // give the browser a moment to start the download before the URL goes
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadLayout(l: Layout): void {
  download(exportLayout(l), `${fileStem(l.name)}.planner.json`);
}

/**
 * Does parsed JSON look like a planner layout? importLayout repairs any object, so without
 * this a stray JSON file (package.json, say) would import as a blank plan.
 */
export function isPlannerFile(x: unknown): boolean {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>;
  const isObj = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  return o.version === 1 || o.version === 2 || (Array.isArray(o.pieces) && (isObj(o.wallColors) || isObj(o.floors)));
}

/** Reads a chosen file, checked against `plan`; null when it is not a planner layout. */
export async function readLayoutFile(file: File, plan: Plan): Promise<Layout | null> {
  // a layout is a few hundred KB at most; refuse anything absurd before reading it
  if (file.size > 5_000_000) return null;
  try {
    const text = await file.text();
    if (!isPlannerFile(JSON.parse(text))) return null;
    return importLayout(text, plan);
  } catch {
    return null;
  }
}

const outlines = new WeakMap<Plan, Vec2[]>();

/**
 * An imported layout made for another plan (a floor-page file opened on the F006 page, say) can
 * carry pieces that stand nowhere in this one: those whose footprint centre is outside the plan's
 * outline are left out, and returned so the import can say so. (Wall colours and floors this
 * plan does not have were already dropped by validation.)
 */
export function dropOutside(l: Layout, plan: Plan): { layout: Layout; dropped: Piece[] } {
  let outline = outlines.get(plan);
  if (!outline) outlines.set(plan, (outline = flatOutline(plan)));
  const inside = (p: Piece) => pointInPolygon({ x: p.x, z: p.z }, outline);
  const dropped = l.pieces.filter((p) => !inside(p));
  return { layout: dropped.length ? { ...l, pieces: l.pieces.filter(inside) } : l, dropped };
}

/** What the Import button says: the new layout's name, and any pieces it left out. */
export function importedNote(name: string, dropped: Piece[]): string {
  const said = `Imported as ${name}`;
  if (!dropped.length) return said;
  const n = dropped.length;
  const names = dropped.slice(0, 3).map((p) => p.name);
  const list = n > 3 ? `${names.join(', ')} and ${n - 3} more` : names.join(', ');
  return `${said}. Left out ${n} piece${n === 1 ? '' : 's'} outside this plan: ${list}`;
}

/** Draws one frame at twice the resolution and downloads it as `<name>.png`. False on failure. */
export async function screenshot(viewer: Viewer, name: string): Promise<boolean> {
  const r = viewer.renderer;
  const canvas = viewer.dom;
  const prev = r.getPixelRatio();
  const side = Math.max(canvas.clientWidth, canvas.clientHeight, 1);
  const ratio = Math.min(prev * SHOT_SCALE, SHOT_MAX_SIDE / side);
  let blob: Blob | null = null;
  try {
    r.setPixelRatio(ratio);
    viewer.renderNow();
    // toBlob copies the canvas now, before this task ends and the frame is presented
    blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  } finally {
    r.setPixelRatio(prev);
    viewer.requestRender();
  }
  if (!blob) return false;
  download(blob, `${fileStem(name)}.png`);
  return true;
}
