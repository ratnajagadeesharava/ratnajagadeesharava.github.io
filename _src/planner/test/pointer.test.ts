import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { OrthographicCamera } from 'three/webgpu';
import { attachPointer, type Pointer } from '../src/interact/pointer';
import { buildFitWorld } from '../src/fit/fit';
import { createStore, type Store } from '../src/layout/store';
import { defaultLayout } from '../src/layout/defaults';
import { UNIT8 } from '../src/plan/unit8';
import type { Piece } from '../src/layout/types';
import type { Viewer } from '../src/render/renderer';
import type { Furniture } from '../src/render/furniture';
import type { Overlays } from '../src/render/overlays';

const world = buildFitWorld(UNIT8);
/** Living-room centre; the fake top view maps screen (500, 500) here at 10 mm per pixel. */
const CX = 5029;
const CZ = 4865;

class FakeCanvas extends EventTarget {
  captured = new Set<number>();
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1000, height: 1000 } as DOMRect;
  }
  setPointerCapture(id: number) {
    this.captured.add(id);
  }
  hasPointerCapture(id: number) {
    return this.captured.has(id);
  }
  releasePointerCapture(id: number) {
    this.captured.delete(id);
  }
}

function pointer(type: string, x: number, y: number, o: Record<string, unknown> = {}): Event {
  return Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, buttons: 1, altKey: false, clientX: x, clientY: y, ...o });
}

let frames: FrameRequestCallback[] = [];
const flush = () => {
  const f = frames;
  frames = [];
  f.forEach((cb) => cb(0));
};

let canvas: FakeCanvas;
let win: EventTarget;
let controls: { enabled: boolean };
let view: 'top' | 'orbit' | 'walk';
let store: Store;
let ptr: Pointer;
/** Doors toggled by clicks; a fake leaf sits under screen (100, 100). */
let toggled: string[] = [];
const sofa: Piece = {
  id: 'sofa', name: 'Sofa', shape: 'box', w: 2000, d: 900, h: 800, color: '#888',
  x: CX, z: CZ, rot: 0, elevation: 0, locked: false,
};
const cur = () => store.get().pieces[0]!;

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  const cam = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  cam.up.set(0, 0, -1);
  cam.position.set(CX / 1000, 40, CZ / 1000);
  cam.lookAt(CX / 1000, 0, CZ / 1000);
  cam.updateMatrixWorld();
  canvas = new FakeCanvas();
  win = new EventTarget();
  controls = { enabled: true };
  view = 'top';
  const viewer = { dom: canvas, camera: () => cam, controls: () => controls, view: () => view, requestRender() {} } as unknown as Viewer;
  store = createStore({ ...defaultLayout('Plan A', FLOOR), pieces: [sofa] });
  const furniture = { pickPiece: (ev: { clientX: number; clientY: number }) => (Math.abs(ev.clientX - 500) < 100 && Math.abs(ev.clientY - 500) < 45 ? 'sofa' : null) } as Furniture;
  const overlays = { showFit() {}, refreshAll() {} } as unknown as Overlays;
  toggled = [];
  const doors = {
    pick: (ev: { clientX: number; clientY: number }) => (Math.abs(ev.clientX - 100) < 20 && Math.abs(ev.clientY - 100) < 20 ? 'door-master' : null),
    toggle: (id: string) => void toggled.push(id),
  };
  ptr = attachPointer({ viewer, store, world, furniture, overlays, doors, win });
});

afterEach(() => {
  ptr.dispose();
  vi.unstubAllGlobals();
});

/** Press on the sofa and move by (dx, dy) px, applying the coalesced move. */
function dragBy(dx: number, dy: number, o: Record<string, unknown> = {}) {
  canvas.dispatchEvent(pointer('pointerdown', 500, 500));
  canvas.dispatchEvent(pointer('pointermove', 500 + dx, 500 + dy, o));
  flush();
}

describe('pointer dragging', () => {
  it('a drag moves the piece, turns the controls off, and is one undo step', () => {
    dragBy(100, 0);
    expect(ptr.dragging()).toBe(true);
    expect(controls.enabled).toBe(false);
    expect(cur().x).toBe(CX + 1000);
    canvas.dispatchEvent(pointer('pointerup', 600, 500, { buttons: 0 }));
    expect(ptr.dragging()).toBe(false);
    expect(controls.enabled).toBe(true);
    expect(store.undo()).toBe(true);
    expect(cur().x).toBe(CX);
  });

  it('lost pointer capture ends the drag, keeps the move, and hover no longer drags', () => {
    dragBy(100, 0);
    canvas.dispatchEvent(pointer('lostpointercapture', 600, 500));
    expect(ptr.dragging()).toBe(false);
    expect(controls.enabled).toBe(true);
    expect(cur().x).toBe(CX + 1000);
    canvas.dispatchEvent(pointer('pointermove', 700, 500, { buttons: 0 }));
    flush();
    expect(cur().x).toBe(CX + 1000);
    // committed as one history step
    store.undo();
    expect(cur().x).toBe(CX);
  });

  it('a move with no button held ends a drag whose pointerup was swallowed', () => {
    dragBy(100, 0);
    canvas.dispatchEvent(pointer('pointermove', 800, 500, { buttons: 0 }));
    flush();
    expect(ptr.dragging()).toBe(false);
    expect(controls.enabled).toBe(true);
    expect(cur().x).toBe(CX + 1000);
  });

  it('window blur ends the drag', () => {
    dragBy(100, 0);
    win.dispatchEvent(new Event('blur'));
    expect(ptr.dragging()).toBe(false);
    expect(controls.enabled).toBe(true);
  });

  it('a new press after a swallowed pointerup ends the old drag and is handled', () => {
    dragBy(100, 0);
    // the old press never got its pointerup; this press on empty floor must not be ignored
    canvas.dispatchEvent(pointer('pointerdown', 900, 900));
    expect(ptr.dragging()).toBe(false);
    expect(controls.enabled).toBe(true);
    canvas.dispatchEvent(pointer('pointerup', 900, 900, { buttons: 0 }));
    expect(ptr.selected()).toBeNull(); // the empty click was seen and deselected
    // the earlier drag was committed as its own step
    store.undo();
    expect(cur().x).toBe(CX);
    canvas.dispatchEvent(pointer('pointerdown', 500, 500));
    expect(ptr.dragging()).toBe(true);
  });
});

describe('wall snap while dragging (R19: default off)', () => {
  // living room's bottom wall face is at z = 6465; 110 px down puts the sofa's front edge 50 mm from it
  it('is off by default', () => {
    dragBy(0, 110);
    expect(cur().z).toBe(CZ + 1100);
  });

  it('snaps flush when turned on', () => {
    ptr.setSnap(true);
    dragBy(0, 110);
    expect(cur().z).toBe(6465 - 450);
  });

  it('Alt inverts the setting for that move', () => {
    dragBy(0, 110, { altKey: true });
    expect(cur().z).toBe(6465 - 450);
    canvas.dispatchEvent(pointer('pointerup', 500, 610, { buttons: 0 }));
    store.undo();
    ptr.setSnap(true);
    dragBy(0, 110, { altKey: true });
    expect(cur().z).toBe(CZ + 1100);
  });
});

describe('keys and tools', () => {
  const key = (code: string) => win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code, key: code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }));

  it('Delete removes an unlocked piece', () => {
    ptr.select('sofa');
    key('Delete');
    expect(store.get().pieces).toHaveLength(0);
  });

  it('Delete and Backspace leave a locked piece alone', () => {
    store.set({ ...store.get(), pieces: [{ ...sofa, locked: true }] });
    ptr.select('sofa');
    key('Delete');
    key('Backspace');
    expect(store.get().pieces).toHaveLength(1);
  });

  it('in Walk the piece shortcuts are off, but undo and redo still work', () => {
    const ctrlKey = (code: string) => win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code, key: code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }));
    ptr.select('sofa');
    store.set({ ...store.get(), sunAngle: 10 });
    view = 'walk';
    for (const c of ['ArrowUp', 'ArrowRight', 'KeyR', 'Delete', 'Backspace']) key(c);
    ctrlKey('KeyD');
    expect(store.get().pieces).toEqual([sofa]);
    ctrlKey('KeyZ');
    expect(store.get().sunAngle).not.toBe(10);
    ctrlKey('KeyY');
    expect(store.get().sunAngle).toBe(10);
    view = 'orbit';
    key('Delete');
    expect(store.get().pieces).toHaveLength(0);
  });

  it('presses are ignored while disabled (another tool owns the canvas)', () => {
    ptr.setEnabled(false);
    dragBy(100, 0);
    expect(ptr.dragging()).toBe(false);
    expect(cur().x).toBe(CX);
    ptr.setEnabled(true);
    canvas.dispatchEvent(pointer('pointerup', 600, 500, { buttons: 0 }));
    dragBy(100, 0);
    expect(cur().x).toBe(CX + 1000);
  });
});

describe('door leaves', () => {
  it('a click on a leaf toggles that door and leaves the selection alone', () => {
    ptr.select('sofa');
    canvas.dispatchEvent(pointer('pointerdown', 100, 100));
    canvas.dispatchEvent(pointer('pointerup', 101, 100, { buttons: 0 }));
    expect(toggled).toEqual(['door-master']);
    expect(ptr.selected()).toBe('sofa');
    expect(controls.enabled).toBe(true);
  });

  it('a drag that starts on a leaf orbits instead of toggling', () => {
    canvas.dispatchEvent(pointer('pointerdown', 100, 100));
    canvas.dispatchEvent(pointer('pointermove', 160, 100));
    canvas.dispatchEvent(pointer('pointerup', 160, 100, { buttons: 0 }));
    expect(toggled).toEqual([]);
    expect(cur().x).toBe(CX);
  });

  it('the leaf pick is tried in Walk too', () => {
    view = 'walk';
    canvas.dispatchEvent(pointer('pointerdown', 100, 100));
    canvas.dispatchEvent(pointer('pointerup', 100, 100, { buttons: 0 }));
    expect(toggled).toEqual(['door-master']);
  });
});
