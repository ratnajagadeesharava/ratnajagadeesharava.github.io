/**
 * Selection, dragging and keyboard editing of pieces.
 *
 * Drag: pointer events on the canvas move the piece on the horizontal plane at its
 * elevation. Moves go to the store without history (one undo step per drag) and are
 * coalesced to one per animation frame; only the dragged piece is re-checked while moving,
 * every piece once on release. The view's controls are off while a drag is in progress.
 */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import type { FitWorld } from '../fit/fit';
import { snapToWall } from '../fit/snap';
import type { Layout, Piece } from '../layout/types';
import type { Store } from '../layout/store';
import type { Furniture } from '../render/furniture';
import type { Overlays } from '../render/overlays';
import type { Viewer } from '../render/renderer';

const M = 1 / 1000;
/** Pointer travel (px) before a press becomes a drag. */
const DRAG_START = 4;
const NUDGE = 10;
const NUDGE_BIG = 100;
const DUPLICATE_OFFSET = 200;

export interface Pointer {
  selected(): string | null;
  select(id: string | null): void;
  /** Runs whenever the selection changes. Returns an unsubscribe. */
  onSelect(fn: (id: string | null) => void): () => void;
  /** Snap to the nearest wall face while dragging (default off; holding Alt inverts it for one drag move). */
  setSnap(on: boolean): void;
  /** Off while another tool (the measuring tape) owns canvas presses. */
  setEnabled(on: boolean): void;
  dragging(): boolean;
  dispose(): void;
}

export interface PointerContext {
  viewer: Viewer;
  store: Store;
  world: FitWorld;
  furniture: Furniture;
  overlays: Overlays;
  /** Door leaves: a click on a leaf toggles that door (tried before pieces; the pick returns a leaf only when nothing is in front of it). */
  doors?: { pick(ev: { clientX: number; clientY: number }): string | null; toggle(id: string): void };
  /** Where key and blur events are heard; defaults to window (tests pass a stand-in). */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

const mod360 = (a: number) => Math.round((((a % 360) + 360) % 360) * 1e6) / 1e6;

/** Typing in a form field must not move furniture. */
function isEditable(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function replacePiece(layout: Layout, p: Piece): Layout {
  return { ...layout, pieces: layout.pieces.map((q) => (q.id === p.id ? p : q)) };
}

export function attachPointer({ viewer, store, world, furniture, overlays, doors, win = window }: PointerContext): Pointer {
  const canvas = viewer.dom;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const plane = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const subs = new Set<(id: string | null) => void>();

  let selected: string | null = null;
  let snap = false;
  let enabled = true;

  // press / drag state
  let press: {
    id: string | null;
    /** A press on a door leaf: a click (no drag) toggles it. */
    door?: string;
    pointerId: number;
    x: number;
    y: number;
    offset: { x: number; z: number } | null;
    /** Travelled past DRAG_START: a drag, not a click. */
    moved: boolean;
  } | null = null;
  let dragging = false;
  /** The drag has put at least one history-less move in the store. */
  let dragChanged = false;
  let controlsWere = true;
  let pending: PointerEvent | null = null;
  let raf = 0;

  const piece = (id: string | null) => (id ? store.get().pieces.find((p) => p.id === id) : undefined);

  function select(id: string | null): void {
    if (id === selected) return;
    selected = id;
    overlays.showFit(id);
    subs.forEach((f) => f(id));
  }

  /** Plan point (mm) under the pointer on the plane y = elevation, or null. */
  function floorPoint(ev: { clientX: number; clientY: number }, elevation: number): { x: number; z: number } | null {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, viewer.camera());
    plane.constant = -elevation * M;
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x / M, z: hit.z / M };
  }

  function endDrag(commit: boolean): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    pending = null;
    if (dragging) {
      viewer.controls().enabled = controlsWere;
      dragging = false;
      // one history step for the whole drag
      if (commit && dragChanged) store.set({ ...store.get() });
      dragChanged = false;
    }
    press = null;
  }

  function applyMove(): void {
    raf = 0;
    const ev = pending;
    pending = null;
    if (!ev || !press?.offset || !press.id) return;
    const p = piece(press.id);
    if (!p) return endDrag(false);
    const at = floorPoint(ev, p.elevation);
    if (!at) return;
    let next: Piece = { ...p, x: Math.round(at.x + press.offset.x), z: Math.round(at.z + press.offset.z) };
    if (snap !== ev.altKey) next = snapToWall(next, world);
    if (next.x === p.x && next.z === p.z && next.rot === p.rot) return;
    store.set(replacePiece(store.get(), next), { history: false });
    dragChanged = true;
  }

  /** Ends a press whose pointerup never arrived (lost capture, blur, OS gesture), keeping moves made so far. */
  function abandon(): void {
    if (!press) return;
    endDrag(press.moved);
    overlays.refreshAll();
  }

  const onDown = (ev: PointerEvent) => {
    // the same pointer pressing again means its last pointerup was swallowed
    if (press && ev.pointerId === press.pointerId) abandon();
    if (!enabled || press || ev.button !== 0 || !ev.isPrimary) return;
    // the pick is occlusion-aware: a piece or wall in front of a leaf wins
    const door = doors?.pick(ev) ?? null;
    if (door) {
      // the view still orbits if this turns into a drag
      press = { id: null, door, pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, offset: null, moved: false };
      return;
    }
    const id = furniture.pickPiece(ev);
    press = { id, pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, offset: null, moved: false };
    if (!id) return; // empty space: the controls orbit/pan as usual
    select(id);
    const p = piece(id);
    if (!p || p.locked) return;
    const at = floorPoint(ev, p.elevation);
    if (!at) return;
    press.offset = { x: p.x - at.x, z: p.z - at.z };
    // this listener runs in the capture phase, before the controls see the press
    controlsWere = viewer.controls().enabled;
    viewer.controls().enabled = false;
    dragging = true;
    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch {
      // the pointer is already gone (or the event was synthetic): moves still arrive on the canvas
    }
  };

  const onMove = (ev: PointerEvent) => {
    if (!press || ev.pointerId !== press.pointerId) return;
    // no button held: the release happened somewhere we never heard about
    if (ev.buttons === 0) return abandon();
    if (!dragging) return;
    // a click should not move the piece
    if (!press.moved && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_START) return;
    press.moved = true;
    pending = ev;
    if (!raf) raf = requestAnimationFrame(applyMove);
  };

  const onUp = (ev: PointerEvent) => {
    if (!press || ev.pointerId !== press.pointerId) return;
    const still = Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_START;
    if (press.door) {
      const door = press.door;
      press = null;
      if (still) doors?.toggle(door);
      return;
    }
    const emptyClick = !press.id && still;
    if (pending) applyMove();
    // end first: releasing capture fires lostpointercapture, which would otherwise end it uncommitted
    endDrag(press?.moved ?? false);
    if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
    if (emptyClick) select(null);
    overlays.refreshAll();
  };

  const onCancel = (ev: PointerEvent) => {
    if (!press || ev.pointerId !== press.pointerId) return;
    abandon();
  };
  const onBlur = () => abandon();

  // ---- keyboard (store changes re-check every piece through the store subscription in main.ts)
  function commit(p: Piece): void {
    store.set(replacePiece(store.get(), p));
  }

  /** Arrow keys move along the plan axis nearest to the screen's up/right. */
  function nudge(key: string, step: number): { x: number; z: number } {
    const cam = viewer.camera();
    const f = new Vector3();
    cam.getWorldDirection(f);
    if (Math.hypot(f.x, f.z) < 0.1) f.copy(cam.up).applyQuaternion(cam.quaternion);
    const fwd = Math.abs(f.x) > Math.abs(f.z) ? { x: Math.sign(f.x), z: 0 } : { x: 0, z: Math.sign(f.z) };
    // screen right = forward turned clockwise seen from above (x right, z down)
    const right = { x: -fwd.z, z: fwd.x };
    const d = key === 'ArrowUp' ? fwd : key === 'ArrowDown' ? { x: -fwd.x, z: -fwd.z } : key === 'ArrowRight' ? right : { x: -right.x, z: -right.z };
    return { x: d.x * step, z: d.z * step };
  }

  const onKey = (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || isEditable(ev.target)) return;
    const ctrl = ev.ctrlKey || ev.metaKey;

    if (ctrl && ev.code === 'KeyZ') {
      ev.preventDefault();
      endDrag(false);
      if (ev.shiftKey) store.redo();
      else store.undo();
      return;
    }
    if (ctrl && ev.code === 'KeyY') {
      ev.preventDefault();
      endDrag(false);
      store.redo();
      return;
    }

    // Walk owns the keyboard (WASD and arrows move the walker); only undo and redo stay live
    if (viewer.view() === 'walk') return;

    const p = piece(selected);
    if (!p || dragging) return;

    if (ctrl && ev.code === 'KeyD') {
      ev.preventDefault();
      const copy: Piece = { ...p, id: newId(), x: p.x + DUPLICATE_OFFSET, z: p.z + DUPLICATE_OFFSET, locked: false };
      store.set({ ...store.get(), pieces: [...store.get().pieces, copy] });
      select(copy.id);
      return;
    }
    if (ctrl || ev.altKey) return;

    if (ev.code === 'Delete' || ev.code === 'Backspace') {
      ev.preventDefault();
      // a locked piece stays put, and stays
      if (p.locked) return;
      store.set({ ...store.get(), pieces: store.get().pieces.filter((q) => q.id !== p.id) });
      select(null);
      return;
    }
    if (ev.code === 'Escape') {
      select(null);
      return;
    }
    if (p.locked) return;
    if (ev.code === 'KeyR') {
      ev.preventDefault();
      commit({ ...p, rot: mod360(p.rot + (ev.shiftKey ? 15 : 90)) });
      return;
    }
    if (ev.key.startsWith('Arrow')) {
      ev.preventDefault();
      const d = nudge(ev.key, ev.shiftKey ? NUDGE_BIG : NUDGE);
      commit({ ...p, x: p.x + d.x, z: p.z + d.z });
    }
  };

  // capture phase so a press on a piece turns the controls off before they react to it
  canvas.addEventListener('pointerdown', onDown, { capture: true });
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);
  win.addEventListener('blur', onBlur);
  win.addEventListener('keydown', onKey);

  // a piece removed by undo or elsewhere can no longer be selected
  const unsub = store.subscribe((l) => {
    if (selected && !l.pieces.some((q) => q.id === selected)) select(null);
  });

  return {
    selected: () => selected,
    select(id) {
      select(id);
      overlays.refreshAll();
    },
    onSelect(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    setSnap(on) {
      snap = on;
    },
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (!on) abandon();
    },
    dragging: () => dragging,
    dispose() {
      endDrag(false);
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onCancel);
      win.removeEventListener('blur', onBlur);
      win.removeEventListener('keydown', onKey);
      unsub();
    },
  };
}
