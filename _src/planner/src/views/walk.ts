/**
 * Walk mode (lazy chunk): a person-height camera that cannot pass through walls.
 *
 * Desktop: click the view to capture the mouse (PointerLockControls), WASD to move, Shift to
 * hurry, Esc to free the mouse. Touch: a left-thumb joystick moves, a drag on the right half
 * looks around. A transparent layer over the canvas takes all input while Walk is on, so
 * piece dragging and the other canvas tools stay out of the way; the panel is outside it.
 */
import { Euler, PerspectiveCamera } from 'three/webgpu';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { EYE_H } from '../plan/constants';
import { flatOutline, wallFootprints } from '../plan/derive';
import type { Plan, Vec2 } from '../plan/types';
import type { ViewRig } from './views';
import { resolveMove, walkStart, walkWorld } from './walkCollision';

const M = 1 / 1000;
/** Walking and hurrying speeds, mm/s. */
const SPEED = 1400;
const HURRY = 2600;
/** Radians per CSS pixel of touch drag. */
const TOUCH_LOOK = 0.005;
const PITCH_MAX = (85 * Math.PI) / 180;
/** Joystick travel radius, CSS px. */
const STICK_R = 56;
/** Arrow keys are aliases for WASD. */
const ALIAS: Record<string, string> = { ArrowUp: 'KeyW', ArrowLeft: 'KeyA', ArrowDown: 'KeyS', ArrowRight: 'KeyD' };
const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', ...Object.keys(ALIAS)]);

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function createWalk(host: HTMLElement, plan: Plan, requestRender: () => void): ViewRig {
  const world = walkWorld(
    [...wallFootprints(plan).map((w) => w.poly), ...plan.obstacles.filter((o) => o.height > 0).map((o) => o.poly)],
    flatOutline(plan),
  );
  const start = walkStart(plan);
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
  layer.append(hint, stickBase);
  host.append(layer);

  const coarse = matchMedia('(pointer: coarse)');
  const setHint = () => {
    hint.textContent = coarse.matches
      ? 'Left thumb moves · drag on the right to look'
      : 'Click to look around · WASD to move · Shift to hurry · Esc frees the mouse';
  };

  const look = new PointerLockControls(cam, layer);
  look.enabled = false;
  look.addEventListener('change', requestRender);
  look.addEventListener('lock', () => (hint.hidden = true));
  look.addEventListener('unlock', () => (hint.hidden = false));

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
  layer.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    if (ev.pointerType === 'mouse') {
      if (!look.isLocked) look.lock();
      return;
    }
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
  };
  layer.addEventListener('pointerup', end);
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
        keys.clear();
        stick = null;
        drag = null;
        stickBase.hidden = true;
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
    resize(w, h) {
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
    },
  };
}
