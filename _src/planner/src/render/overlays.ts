/**
 * Fit feedback drawn over the scene: the selected piece's outline in its fit colour, its
 * clearance lines with HTML length labels, red outlines on any other piece that collides,
 * and door swing arcs on the floor (always shown).
 *
 * Labels live in one absolutely-positioned container over the canvas and are repositioned
 * by projecting their 3D anchors after each drawn frame (Viewer.onRender), so they cost
 * nothing while the picture is still.
 */
import {
  BufferAttribute,
  BufferGeometry,
  type Camera,
  Color,
  DoubleSide,
  Group,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  MeshBasicNodeMaterial,
  Vector3,
} from 'three/webgpu';
import { checkPiece, pieceFootprints, type FitState, type FitWorld } from '../fit/fit';
import { doorSwings } from '../plan/derive';
import type { Vec2 } from '../plan/types';
import type { Layout, Piece } from '../layout/types';
import { formatLength } from '../units/length';
import type { Viewer } from './renderer';

const M = 1 / 1000;

const projected = new Vector3();

/**
 * Puts an HTML label over a 3D point, or hides it when the point is behind the camera (a
 * projection would mirror it onto the screen) or well off screen. w and h are the canvas's
 * CSS size.
 */
export function placeLabel(el: HTMLElement, at: Vector3, cam: Camera, w: number, h: number): void {
  const v = projected.copy(at).project(cam);
  const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
  el.hidden = !visible;
  if (visible) el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -50%)`;
}

export const FIT_COLOR: Record<FitState, string> = { ok: '#6366f1', tight: '#fbbf24', hit: '#f87171' };
export const TIGHT_NOTE = 'Tight: plan sizes may be off by ~3″';

/** Outline band width, drawn just outside the footprint (mm). */
const BAND = 30;
/** Floor-level overlays sit this far above the floor (mm) to avoid z-fighting. */
const LIFT = 4;
const SWING_COLOR = '#8a8aa6';
const CLEAR_COLOR = '#e4e4f0';
const TICK = 60;

export interface Overlays {
  root: Group;
  /** Checks one piece and draws its outline colour, clearance lines and labels (null hides them). */
  showFit(pieceId: string | null): void;
  /** Re-checks every piece (red outlines on colliding ones), then redraws the selected piece. */
  refreshAll(): void;
  /**
   * Shows a reason line at a plan point (mm, at height y mm) and flashes the given pieces red,
   * for `ms` (default 1 s).
   */
  flash(reason: string, at: { x: number; z: number; y: number }, pieceIds: string[], ms?: number): void;
}

/** The "front" arrow on a selected piece with a front: its length beyond the face and head size, mm. */
const ARROW_LEN = 260;
const ARROW_HEAD = 90;
const ARROW_W = 24;
const FLASH_MS = 1000;

/** Positions for a band around each polygon, `out` mm outside it, at height y (m). */
function bandTriangles(polys: Vec2[][], y: number, out: number, dst: number[]): void {
  for (const poly of polys) {
    const n = poly.length;
    // signed area tells which side is outside
    let area = 0;
    for (let i = 0; i < n; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % n]!;
      area += p.x * q.z - q.x * p.z;
    }
    const sign = area > 0 ? -1 : 1;
    const offset = (i: number): Vec2 => {
      // miter at vertex i from its two edge normals
      const a = poly[(i + n - 1) % n]!;
      const b = poly[i]!;
      const c = poly[(i + 1) % n]!;
      const n1 = norm({ x: (b.z - a.z) * sign, z: -(b.x - a.x) * sign });
      const n2 = norm({ x: (c.z - b.z) * sign, z: -(c.x - b.x) * sign });
      const m = norm({ x: n1.x + n2.x, z: n1.z + n2.z });
      const k = out / Math.max(0.3, m.x * n2.x + m.z * n2.z);
      return { x: b.x + m.x * k, z: b.z + m.z * k };
    };
    const outer = poly.map((_, i) => offset(i));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p0 = poly[i]!;
      const p1 = poly[j]!;
      const o0 = outer[i]!;
      const o1 = outer[j]!;
      dst.push(p0.x * M, y, p0.z * M, p1.x * M, y, p1.z * M, o1.x * M, y, o1.z * M);
      dst.push(p0.x * M, y, p0.z * M, o1.x * M, y, o1.z * M, o0.x * M, y, o0.z * M);
    }
  }
}

/** Triangles for an arrow out of the piece's local +z face, at height y (m); returns its tip (mm). */
function frontArrow(p: Piece, y: number, dst: number[]): Vec2 {
  const r = (p.rot * Math.PI) / 180;
  const at = (lx: number, lz: number): Vec2 => ({
    x: p.x + lx * Math.cos(r) - lz * Math.sin(r),
    z: p.z + lx * Math.sin(r) + lz * Math.cos(r),
  });
  const z0 = p.d / 2 + BAND + 20;
  const z1 = z0 + ARROW_LEN - ARROW_HEAD;
  const tipZ = z0 + ARROW_LEN;
  const w = ARROW_W / 2;
  const tri = (a: Vec2, b: Vec2, c: Vec2) => dst.push(a.x * M, y, a.z * M, b.x * M, y, b.z * M, c.x * M, y, c.z * M);
  tri(at(-w, z0), at(w, z0), at(w, z1));
  tri(at(-w, z0), at(w, z1), at(-w, z1));
  tri(at(-ARROW_HEAD / 2, z1), at(ARROW_HEAD / 2, z1), at(0, tipZ));
  return at(0, tipZ + 120);
}

function norm(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.z) || 1;
  return { x: v.x / l, z: v.z / l };
}

/** A mesh or line set whose position buffer grows as needed and is rewritten in place. */
function dynamic<T extends Mesh | LineSegments>(obj: T): (positions: number[]) => void {
  let cap = 0;
  return (positions) => {
    let g = obj.geometry as BufferGeometry;
    if (positions.length > cap) {
      // a fresh geometry rather than a swapped attribute: the renderer caches attributes per geometry
      cap = Math.max(positions.length, cap * 2, 96);
      const old = g;
      g = new BufferGeometry();
      const attr = new BufferAttribute(new Float32Array(cap), 3);
      g.setAttribute('position', attr);
      obj.geometry = g;
      old.dispose();
    }
    obj.visible = positions.length > 0;
    if (!obj.visible) return;
    const attr = g.getAttribute('position') as BufferAttribute;
    (attr.array as Float32Array).set(positions);
    attr.needsUpdate = true;
    g.setDrawRange(0, positions.length / 3);
  };
}

export function createOverlays(
  viewer: Viewer,
  world: FitWorld,
  getLayout: () => Layout,
  labelRoot: HTMLElement,
): Overlays {
  const root = new Group();
  root.name = 'overlays';

  // ---- door swings: arc plus the open leaf, static
  {
    const pos: number[] = [];
    const y = LIFT * M;
    for (const s of doorSwings(world.plan)) {
      const [hinge, ...arc] = s.poly;
      if (!hinge || arc.length < 2) continue;
      for (let i = 0; i + 1 < arc.length; i++) pos.push(arc[i]!.x * M, y, arc[i]!.z * M, arc[i + 1]!.x * M, y, arc[i + 1]!.z * M);
      const leaf = arc[arc.length - 1]!;
      pos.push(hinge.x * M, y, hinge.z * M, leaf.x * M, y, leaf.z * M);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    const swings = new LineSegments(g, new LineBasicNodeMaterial({ color: SWING_COLOR, transparent: true, opacity: 0.8 }));
    swings.name = 'door-swings';
    root.add(swings);
  }

  // ---- selected outline (floor and top), other pieces' hit outlines, clearance lines
  const outlineMat = new MeshBasicNodeMaterial({ color: FIT_COLOR.ok, side: DoubleSide, depthWrite: false });
  outlineMat.polygonOffset = true;
  outlineMat.polygonOffsetFactor = -2;
  outlineMat.polygonOffsetUnits = -2;
  const outline = new Mesh(new BufferGeometry(), outlineMat);
  outline.name = 'fit-outline';
  outline.renderOrder = 5;
  outline.frustumCulled = false;
  const setOutline = dynamic(outline);

  const othersMat = new MeshBasicNodeMaterial({ color: FIT_COLOR.hit, side: DoubleSide, depthWrite: false, transparent: true, opacity: 0.85 });
  othersMat.polygonOffset = true;
  othersMat.polygonOffsetFactor = -2;
  othersMat.polygonOffsetUnits = -2;
  const others = new Mesh(new BufferGeometry(), othersMat);
  others.name = 'fit-others';
  others.renderOrder = 4;
  others.frustumCulled = false;
  const setOthers = dynamic(others);

  const lines = new LineSegments(new BufferGeometry(), new LineBasicNodeMaterial({ color: CLEAR_COLOR, depthTest: false, transparent: true }));
  lines.name = 'fit-clearances';
  lines.renderOrder = 10;
  lines.frustumCulled = false;
  const setLines = dynamic(lines);
  const flashMat = new MeshBasicNodeMaterial({ color: FIT_COLOR.hit, side: DoubleSide, depthWrite: false });
  flashMat.polygonOffset = true;
  flashMat.polygonOffsetFactor = -3;
  flashMat.polygonOffsetUnits = -3;
  const flashMesh = new Mesh(new BufferGeometry(), flashMat);
  flashMesh.name = 'fit-flash';
  flashMesh.renderOrder = 6;
  flashMesh.frustumCulled = false;
  const setFlash = dynamic(flashMesh);
  root.add(outline, others, lines, flashMesh);
  setOutline([]);
  setOthers([]);
  setLines([]);
  setFlash([]);

  // ---- HTML labels: four clearances and one status chip
  const layer = document.createElement('div');
  layer.className = 'fit-labels';
  labelRoot.append(layer);
  type Label = { el: HTMLElement; at: Vector3; on: boolean };
  const mkLabel = (cls: string): Label => {
    const el = document.createElement('span');
    el.className = cls;
    el.hidden = true;
    layer.append(el);
    return { el, at: new Vector3(), on: false };
  };
  const clearLabels = [0, 1, 2, 3].map(() => mkLabel('fit-label'));
  const chip = mkLabel('fit-chip');
  const frontTag = mkLabel('front-tag');
  frontTag.el.textContent = 'front →';
  const flashChip = mkLabel('fit-chip');
  flashChip.el.dataset.state = 'hit';
  const labels = [...clearLabels, chip, frontTag, flashChip];

  const place = () => {
    const w = viewer.dom.clientWidth;
    const h = viewer.dom.clientHeight;
    const cam = viewer.camera();
    for (const l of labels) {
      if (!l.on) {
        l.el.hidden = true;
        continue;
      }
      placeLabel(l.el, l.at, cam, w, h);
    }
  };
  viewer.onRender(place);

  /** Last known state per piece id (from refreshAll, or from showFit for the selected piece). */
  const states = new Map<string, FitState>();
  let selected: string | null = null;
  const color = new Color();

  function drawOthers(layout: Layout): void {
    const pos: number[] = [];
    for (const p of layout.pieces) {
      if (p.id === selected || states.get(p.id) !== 'hit') continue;
      bandTriangles(pieceFootprints(p), (p.elevation + LIFT) * M, BAND, pos);
    }
    setOthers(pos);
  }

  function showFit(pieceId: string | null): void {
    const layout = getLayout();
    const p = pieceId ? layout.pieces.find((q) => q.id === pieceId) : undefined;
    const changedSelection = (p?.id ?? null) !== selected;
    selected = p?.id ?? null;
    if (changedSelection) drawOthers(layout);
    if (!p) {
      setOutline([]);
      setLines([]);
      for (const l of labels) if (l !== flashChip) l.on = false;
      place();
      viewer.requestRender();
      return;
    }

    const fit = checkPiece(p, layout.pieces, world);
    states.set(p.id, fit.state);

    const feet = pieceFootprints(p);
    const pos: number[] = [];
    bandTriangles(feet, (p.elevation + LIFT) * M, BAND, pos);
    if (p.h > 10) bandTriangles(feet, (p.elevation + p.h + 1) * M, BAND / 2, pos);
    frontTag.on = !!p.front;
    if (p.front) {
      const tip = frontArrow(p, (p.elevation + LIFT) * M, pos);
      frontTag.at.set(tip.x * M, (p.elevation + LIFT) * M, tip.z * M);
    }
    setOutline(pos);
    outlineMat.color.copy(color.set(FIT_COLOR[fit.state]));

    // clearance lines at mid-height of the piece, with end ticks at the obstacle
    const y = (p.elevation + Math.max(p.h, 0) / 2) * M;
    const lp: number[] = [];
    fit.clearances.forEach((c, i) => {
      const l = clearLabels[i]!;
      if (!Number.isFinite(c.mm) || c.mm < 0.5) {
        l.on = false;
        return;
      }
      lp.push(c.from.x * M, y, c.from.z * M, c.to.x * M, y, c.to.z * M);
      const d = norm({ x: c.to.x - c.from.x, z: c.to.z - c.from.z });
      const t = { x: -d.z * (TICK / 2), z: d.x * (TICK / 2) };
      lp.push((c.to.x - t.x) * M, y, (c.to.z - t.z) * M, (c.to.x + t.x) * M, y, (c.to.z + t.z) * M);
      l.on = true;
      l.at.set(((c.from.x + c.to.x) / 2) * M, y, ((c.from.z + c.to.z) / 2) * M);
      const text = formatLength(c.mm, layout.units);
      if (l.el.textContent !== text) l.el.textContent = text;
    });
    setLines(lp);

    chip.on = fit.state !== 'ok';
    if (chip.on) {
      const text = fit.state === 'hit' ? (fit.reason ?? 'Does not fit') : TIGHT_NOTE;
      if (chip.el.textContent !== text) chip.el.textContent = text;
      chip.el.dataset.state = fit.state;
      chip.at.set(p.x * M, (p.elevation + Math.max(p.h, 0)) * M, p.z * M);
    }
    viewer.requestRender();
  }

  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  function flash(reason: string, at: { x: number; z: number; y: number }, pieceIds: string[], ms = FLASH_MS): void {
    const layout = getLayout();
    const pos: number[] = [];
    for (const p of layout.pieces) {
      if (!pieceIds.includes(p.id)) continue;
      const feet = pieceFootprints(p);
      bandTriangles(feet, (p.elevation + LIFT) * M, BAND * 1.5, pos);
      if (p.h > 10) bandTriangles(feet, (p.elevation + p.h + 2) * M, BAND, pos);
    }
    setFlash(pos);
    flashChip.on = true;
    flashChip.el.textContent = reason;
    flashChip.at.set(at.x * M, at.y * M, at.z * M);
    place();
    viewer.requestRender();
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      setFlash([]);
      flashChip.on = false;
      place();
      viewer.requestRender();
    }, ms);
  }

  return {
    root,
    flash,
    showFit,
    refreshAll() {
      const layout = getLayout();
      states.clear();
      for (const p of layout.pieces) states.set(p.id, checkPiece(p, layout.pieces, world).state);
      drawOthers(layout);
      showFit(selected);
    },
  };
}
