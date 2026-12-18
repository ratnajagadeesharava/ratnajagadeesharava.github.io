/**
 * Walk mode (lazy chunk): a person-height camera that cannot pass through walls. Walking into a
 * closed door opens it (through onDoor).
 *
 * Desktop: click the view to capture the mouse (PointerLockControls), WASD to move, Shift to
 * hurry, Esc to free the mouse. Touch: a left-thumb joystick moves, a drag on the right half
 * looks around. A transparent layer over the canvas takes all input while Walk is on, so
 * piece dragging and the other canvas tools stay out of the way; the panel is outside it.
 * Wall painting still works: with the mouse captured a click picks the wall under the centre
 * dot, and a tap on touch picks the wall under the finger (sent as a WALK_PICK event).
 */
import { Euler, PerspectiveCamera } from 'three/webgpu';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { EYE_H } from '../plan/constants';
import type { Plan, Vec2 } from '../plan/types';
import { WALK_PICK, type ViewRig, type WalkPickDetail } from './views';
import { resolveMove, walkBase, walkBump, walkStart, withSolids } from './walkCollision';

const M = 1 / 1000;
/** Walking and hurrying speeds, mm/s. */
const SPEED = 1400;
const HURRY = 2600;
/** Radians per CSS pixel of touch drag. */
const TOUCH_LOOK = 0.005;
const PITCH_MAX = (85 * Math.PI) / 180;
/** Joystick travel radius, CSS px. */
const STICK_R = 56;
/** A touch that travels less than this (px) and lifts within TAP_MS is a tap: it picks a wall. */
const TAP_PX = 8;
const TAP_MS = 350;
/** How long (ms) the closed-door message stays up after the last bump. */
const DOOR_HINT_MS = 2500;
/** A door bumped again within this (ms) is not opened again (one held short stays as it is). */
const DOOR_AGAIN_MS = 1000;
/** Arrow keys are aliases for WASD. */
const ALIAS: Record<string, string> = { ArrowUp: 'KeyW', ArrowLeft: 'KeyA', ArrowDown: 'KeyS', ArrowRight: 'KeyD' };
const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', ...Object.keys(ALIAS)]);

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** A door leaf where it stands now (plan mm); `open` while the door is open or opening. */
export interface WalkLeaf {
  id: string;
  poly: Vec2[];
  open: boolean;
}

export interface WalkOptions {
  /** Every door leaf, open ones too (they stand in the room): the walker collides with them all. */
  leaves?: WalkLeaf[];
  /**
   * Opens a closed door the walker walked into (main's toggle, which flashes a leaf that can only
   * open part of the way). Without it, Walk only says how to open the door.
   */
  onDoor?: (id: string) => void;
  /** The flat Walk starts in (its id); default the owner's. */
  startFlat?: string;
}

export interface WalkRig extends ViewRig {
  /** The door leaves as they stand now; replaces the last set. */
  setLeaves(leaves: WalkLeaf[]): void;
  /** Where the walker stands (plan mm). */
  position(): Vec2;
  /** Puts the walker at a flat's start (just inside its main door, facing in), now. */
  startAt(flatId: string): void;
}

export function createWalk(host: HTMLElement, plan: Plan, requestRender: () => void, opts: WalkOptions = {}): WalkRig {
  // the plan's walls, obstacles and closed core spaces, inside its outline
  const base = walkBase(plan);
  let leaves = opts.leaves ?? [];
  let world = withSolids(base, leaves.map((l) => l.poly));
  let lastDoor = { id: '', at: -Infinity };
  const start = walkStart(plan, opts.startFlat);
  let pos: Vec2 = resolveMove(start.pos, { x: 0, z: 0 }, world);

  const cam = new PerspectiveCamera(70, 1, 0.05, 200);
  const euler = new Euler(0, start.yaw, 0, 'YXZ');
  cam.quaternion.setFromEuler(euler);
  const place = () => cam.position.set(pos.x * M, EYE_H * M, pos.z * M);
  place();

  // ---- input layer, hint and joystick
  const layer = document.createElement('div');
  layer.className = 'walk-layer';
  layer.hidden = true;
  const hint = document.createElement('p');
  hint.className = 'walk-hint';
  const stickBase = document.createElement('div');
  stickBase.className = 'walk-stick';
  stickBase.hidden = true;
  const stickKnob = document.createElement('div');
  stickKnob.className = 'walk-knob';
  stickBase.append(stickKnob);
  // the crosshair: while the mouse is captured, a click picks the wall under it
  const dot = document.createElement('div');
  dot.className = 'walk-dot';
  dot.hidden = true;
  layer.append(hint, stickBase, dot);
  host.append(layer);

  const coarse = matchMedia('(pointer: coarse)');
  const setHint = () => {
    hint.textContent = coarse.matches
      ? 'Left thumb moves · drag on the right to look · tap a door to open it · tap a wall to paint it'
      : 'Click to look around · WASD to move · Shift to hurry · E opens the door ahead · click a wall at the centre dot to paint it · Esc frees the mouse';
  };
  /** Without onDoor, walking into a closed door says how to open it, for a moment. */
  let doorHintTimer = 0;
  const showDoorHint = () => {
    hint.textContent = coarse.matches ? 'Closed door — tap it to open it' : 'Closed door — press E, or click it at the centre dot, to open it';
    hint.hidden = false;
    clearTimeout(doorHintTimer);
    doorHintTimer = window.setTimeout(() => {
      setHint();
      // the usual hint is only up while the mouse is free
      hint.hidden = look.isLocked || (coarse.matches && (stick !== null || drag !== null));
    }, DOOR_HINT_MS);
  };
  /** Asks the Paint section's picker for the wall at a point (null: the centre dot). */
  const pick = (at: WalkPickDetail) =>
    layer.dispatchEvent(new CustomEvent<WalkPickDetail>(WALK_PICK, { detail: at, bubbles: true, cancelable: true }));

  const look = new PointerLockControls(cam, layer);
  look.enabled = false;
  look.addEventListener('change', requestRender);
  look.addEventListener('lock', () => {
    hint.hidden = true;
    dot.hidden = false;
  });
  look.addEventListener('unlock', () => {
    hint.hidden = false;
    dot.hidden = true;
  });
  /**
   * Captures the mouse. Chrome refuses a re-lock right after Esc (the promise rejects): the
   * "click to look around" hint stays up so the next click tries again.
   */
  const lock = () => {
    const showHint = () => {
      setHint();
      hint.hidden = false;
    };
    try {
      const p = layer.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(showHint);
    } catch {
      showHint();
    }
  };

  // ---- keyboard
  const keys = new Set<string>();
  const onKeyDown = (ev: KeyboardEvent) => {
    if (!KEYS.has(ev.code) || isEditable(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.code in ALIAS) ev.preventDefault(); // arrows would otherwise scroll the panel
    keys.add(ALIAS[ev.code] ?? ev.code);
  };
  const onKeyUp = (ev: KeyboardEvent) => void keys.delete(ALIAS[ev.code] ?? ev.code);
  const onBlur = () => keys.clear();

  // ---- touch: joystick (left half) and look (right half); a mouse click captures the pointer
  let stick: { id: number; x: number; y: number; jx: number; jy: number } | null = null;
  let drag: { id: number; x: number; y: number } | null = null;
  const taps = new Map<number, { x: number; y: number; t: number }>();
  layer.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    if (ev.pointerType === 'mouse') {
      if (!look.isLocked) lock();
      else if (ev.button === 0) pick(null);
      return;
    }
    taps.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, t: performance.now() });
    const rect = layer.getBoundingClientRect();
    try {
      layer.setPointerCapture(ev.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    if (ev.clientX - rect.left < rect.width / 2 && !stick) {
      stick = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, jx: 0, jy: 0 };
      stickBase.style.left = `${ev.clientX - rect.left}px`;
      stickBase.style.top = `${ev.clientY - rect.top}px`;
      stickKnob.style.transform = '';
      stickBase.hidden = false;
      hint.hidden = true;
    } else if (!drag) {
      drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
      hint.hidden = true;
    }
  });
  layer.addEventListener('pointermove', (ev) => {
    if (stick && ev.pointerId === stick.id) {
      let dx = ev.clientX - stick.x;
      let dy = ev.clientY - stick.y;
      const len = Math.hypot(dx, dy);
      if (len > STICK_R) {
        dx = (dx / len) * STICK_R;
        dy = (dy / len) * STICK_R;
      }
      stick.jx = dx / STICK_R;
      stick.jy = dy / STICK_R;
      stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    } else if (drag && ev.pointerId === drag.id) {
      euler.setFromQuaternion(cam.quaternion);
      euler.y -= (ev.clientX - drag.x) * TOUCH_LOOK;
      euler.x = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, euler.x - (ev.clientY - drag.y) * TOUCH_LOOK));
      cam.quaternion.setFromEuler(euler);
      drag.x = ev.clientX;
      drag.y = ev.clientY;
      requestRender();
    }
  });
  const end = (ev: PointerEvent) => {
    if (stick && ev.pointerId === stick.id) {
      stick = null;
      stickBase.hidden = true;
    }
    if (drag && ev.pointerId === drag.id) drag = null;
    taps.delete(ev.pointerId);
  };
  layer.addEventListener('pointerup', (ev) => {
    const t = taps.get(ev.pointerId);
    end(ev);
    if (t && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < TAP_PX && performance.now() - t.t < TAP_MS) {
      pick({ clientX: ev.clientX, clientY: ev.clientY });
    }
  });
  layer.addEventListener('pointercancel', end);
  layer.addEventListener('lostpointercapture', end);
  layer.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // ---- movement, run from the render loop's controls.update()
  let last = 0;
  let enabled = false;
  const fwd = { x: 0, z: 0 };
  const update = () => {
    if (!enabled) return;
    const now = performance.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    let f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    let s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    if (stick) {
      f -= stick.jy;
      s += stick.jx;
    }
    const mag = Math.hypot(f, s);
    if (mag < 0.05 || dt === 0) return;
    if (mag > 1) {
      f /= mag;
      s /= mag;
    }
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? HURRY : SPEED;
    euler.setFromQuaternion(cam.quaternion);
    fwd.x = -Math.sin(euler.y);
    fwd.z = -Math.cos(euler.y);
    // right is forward turned a quarter clockwise on the plan
    const step = speed * dt;
    const delta = { x: (fwd.x * f - fwd.z * s) * step, z: (fwd.z * f + fwd.x * s) * step };
    const next = resolveMove(pos, delta, world);
    if (Math.hypot(next.x - pos.x, next.z - pos.z) < step / 2) {
      const id = walkBump(next, delta, leaves.filter((l) => !l.open));
      if (id && !opts.onDoor) showDoorHint();
      else if (id && opts.onDoor && (id !== lastDoor.id || now - lastDoor.at > DOOR_AGAIN_MS)) {
        // walking into a closed door opens it
        lastDoor = { id, at: now };
        opts.onDoor(id);
      }
    }
    if (next.x === pos.x && next.z === pos.z) return;
    pos = next;
    place();
  };

  const controls = {
    get enabled() {
      return enabled;
    },
    set enabled(on: boolean) {
      if (on === enabled) return;
      enabled = on;
      layer.hidden = !on;
      look.enabled = on;
      last = 0;
      if (on) {
        setHint();
        hint.hidden = false;
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
      } else {
        if (look.isLocked) look.unlock();
        clearTimeout(doorHintTimer);
        keys.clear();
        stick = null;
        drag = null;
        taps.clear();
        stickBase.hidden = true;
        dot.hidden = true;
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      }
    },
    update,
  };

  return {
    camera: cam,
    controls,
    setLeaves(next) {
      leaves = next;
      world = withSolids(base, next.map((l) => l.poly));
    },
    position: () => pos,
    startAt(flatId) {
      const s = walkStart(plan, flatId);
      pos = resolveMove(s.pos, { x: 0, z: 0 }, world);
      euler.set(0, s.yaw, 0);
      cam.quaternion.setFromEuler(euler);
      place();
      requestRender();
    },
    resize(w, h) {
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
    },
  };
}
