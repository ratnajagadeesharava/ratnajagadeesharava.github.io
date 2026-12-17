/**
 * The planner's control panel: a 320 px right-hand sidebar, or below 768 px a bottom sheet
 * dragged by its handle. Sections: View, Units, Add piece, Selected, Paint, Floors, Rooms.
 *
 * Every change goes through the store (with history), and the panel and the shell follow
 * store changes, so undo and redo cover painting, floors, pieces, sun and units.
 */
import type { FitWorld } from '../fit/fit';
import type { Measure } from '../interact/measure';
import type { Pointer } from '../interact/pointer';
import type { Layout } from '../layout/types';
import type { FrontState } from '../play/frontState';
import type { Mood } from '../render/mood';
import type { Store } from '../layout/store';
import { setSun } from '../render/lights';
import type { View, Viewer } from '../render/renderer';
import type { Shell } from '../render/shell';
import type { Units } from '../units/length';
import { mountAddPiece } from './addPiece';
import { el, section, uid } from './dom';
import { mountFloors, mountPaint, syncShell, type WallPicker } from './paint';
import { renderRooms } from './rooms';
import { mountSelected } from './selected';

export interface PanelContext {
  viewer: Viewer;
  shell: Shell;
  store: Store;
  world: FitWorld;
  pointer: Pointer;
  measure: Measure;
  picker: WallPicker;
  /** Sections shown above View (the Layouts section). */
  top?: HTMLElement[];
  /** Day / Evening (the header's switch). */
  mood?: MoodControl;
  /** Open fronts (the Selected form's Open toggle). */
  fronts?: FrontState;
}

export interface MoodControl {
  get(): Mood;
  set(m: Mood): void;
  onChange(fn: (m: Mood) => void): void;
}

/** Bottom-sheet heights (px): collapsed shows just the handle bar. */
const SHEET_MIN = 64;
const SHEET_DEFAULT = 0.45;
const SHEET_MAX = 0.85;
const MOBILE = '(max-width: 767px)';

export function mountPanel(root: HTMLElement, ctx: PanelContext): void {
  const { viewer, shell, store, world, pointer, measure, picker } = ctx;
  const plan = world.plan;
  // the one rule for the ceiling: shown only in Walk, and only while its box is ticked
  const ceilingVisible = () => viewer.view() === 'walk' && ceilingBox.checked;

  // ---- header: sheet handle, title, undo / redo
  const undo = el('button', { type: 'button', class: 'btn icon', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => store.undo() }, ['↶']);
  const redo = el('button', { type: 'button', class: 'btn icon', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: () => store.redo() }, ['↷']);
  const handle = el('button', { type: 'button', class: 'sheet-handle', 'aria-label': 'Show or hide the controls', 'aria-expanded': 'true' });
  const moodBtns = (['day', 'evening'] as Mood[]).map((m) =>
    el(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        'data-mood': m,
        title: m === 'day' ? 'Daylight look (N)' : 'Evening look with the lights on (N)',
        onclick: () => ctx.mood?.set(m),
      },
      [m === 'day' ? 'Day' : 'Evening'],
    ),
  );
  const syncMood = () => {
    for (const b of moodBtns) b.setAttribute('aria-pressed', String(b.dataset.mood === ctx.mood?.get()));
  };
  const moodSeg = ctx.mood ? el('div', { class: 'seg mood-seg', role: 'group', 'aria-label': 'Look' }, moodBtns) : null;
  ctx.mood?.onChange(syncMood);
  syncMood();
  const header = el('div', { class: 'panel-head' }, [
    handle,
    el('strong', { class: 'panel-title' }, ['Controls']),
    moodSeg,
    el('div', { class: 'inline' }, [undo, redo]),
  ]);

  // ---- View
  const views: { id: View; label: string; title: string }[] = [
    { id: 'top', label: 'Top', title: 'Plan view from above' },
    { id: 'orbit', label: 'Orbit', title: 'Turn around the flat' },
    { id: 'walk', label: 'Walk', title: 'Walk through at eye height (WASD, or the on-screen stick on touch)' },
  ];
  const viewBtns = views.map((v) =>
    el(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        'data-view': v.id,
        title: v.title,
        onclick: async () => {
          // piece shortcuts are off in Walk; a selection left behind would only confuse
          if (v.id === 'walk') pointer.select(null);
          await viewer.setView(v.id);
          // the tape is a floor tool for Top and Orbit; it must not follow into Walk
          if (viewer.view() === 'walk') measure.clear();
          shell.setCeiling(store.get().ceilingColor, ceilingVisible());
          syncView();
        },
      },
      [v.label],
    ),
  );
  const syncView = () => {
    for (const b of viewBtns) b.setAttribute('aria-pressed', String(b.dataset.view === viewer.view()));
    ceilingBox.disabled = viewer.view() !== 'walk';
    tape.disabled = viewer.view() === 'walk';
    tape.title = tape.disabled ? 'Measure works in Top and Orbit view' : TAPE_TITLE;
  };
  const ceilId = uid('ceil');
  const ceilingBox = el('input', { id: ceilId, type: 'checkbox', checked: true, disabled: true });
  ceilingBox.addEventListener('change', () => shell.setCeiling(store.get().ceilingColor, ceilingVisible()));

  const sunId = uid('sun');
  const sun = el('input', { id: sunId, type: 'range', min: 0, max: 359, step: 1 });
  const sunOut = el('output', { for: sunId, class: 'mono' });
  let sunPreview = false;
  sun.addEventListener('input', () => {
    sunPreview = true;
    store.set({ ...store.get(), sunAngle: Number(sun.value) }, { history: false });
  });
  sun.addEventListener('change', () => {
    if (sunPreview) store.set({ ...store.get(), sunAngle: Number(sun.value) });
    sunPreview = false;
  });

  const TAPE_TITLE = 'Measure: click two points on the floor (M). Esc clears.';
  const tape = el('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', title: TAPE_TITLE }, ['Measure (M)']);
  tape.addEventListener('click', () => (measure.active() ? measure.clear() : measure.setActive(true)));
  const snapId = uid('snap');
  const snap = el('input', { id: snapId, type: 'checkbox' });
  snap.addEventListener('change', () => pointer.setSnap(snap.checked));

  const viewSec = section('View', [
    el('div', { class: 'seg', role: 'group', 'aria-label': 'View' }, viewBtns),
    el('label', { class: 'check', for: ceilId, title: 'Walk view only' }, [ceilingBox, 'Ceiling (Walk only)']),
    el('div', { class: 'field' }, [el('label', { for: sunId }, ['Sun angle ', sunOut]), sun]),
    el('div', { class: 'actions' }, [tape, el('label', { class: 'check', for: snapId, title: 'Dragged pieces snap flush to the nearest wall (Alt inverts)' }, [snap, 'Snap to wall'])]),
  ]);

  // ---- Units
  const unitName = uid('units');
  const unitRadios = (['imperial', 'metric'] as Units[]).map((u) => {
    const r = el('input', { type: 'radio', name: unitName, value: u });
    r.addEventListener('change', () => {
      if (r.checked && store.get().units !== u) store.set({ ...store.get(), units: u });
    });
    return el('label', { class: 'seg-radio' }, [r, u === 'imperial' ? 'ft-in' : 'cm']);
  });
  const unitsSec = section('Units', [el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Units' }, unitRadios)]);

  // ---- Add piece, Selected, Paint, Floors, Rooms
  const addBody = el('div');
  const addPiece = mountAddPiece(addBody, { viewer, shell, store, pointer, plan });
  const addSec = section('Add piece', [addBody]);

  const selBody = el('div');
  const selected = mountSelected(selBody, { store, pointer, fronts: ctx.fronts });
  const selSec = section('Selected', [selBody]);

  const paintBody = el('div');
  const paint = mountPaint(paintBody, { store, plan, picker });
  const paintSec = section('Paint', [paintBody]);

  const floorBody = el('div', { class: 'floors' });
  const floors = mountFloors(floorBody, { store, plan });
  const floorSec = section('Floors', [floorBody], false);

  const roomsBody = el('div');
  const roomsSec = section('Rooms', [roomsBody]);

  const scroll = el('div', { class: 'panel-scroll' }, [...(ctx.top ?? []), viewSec, unitsSec, addSec, selSec, paintSec, floorSec, roomsSec]);
  root.replaceChildren(header, scroll);

  // ---- updates, coalesced to one per frame (drags change the store every frame)
  let queued = false;
  let lastUnits: Units = store.get().units;
  function render(): void {
    queued = false;
    const l = store.get();
    for (const r of unitRadios) {
      const input = r.querySelector('input')!;
      input.checked = input.value === l.units;
    }
    if (l.units !== lastUnits) {
      lastUnits = l.units;
      addPiece.refreshUnits();
    }
    sun.value = String(Math.round(l.sunAngle));
    sunOut.textContent = `${Math.round(l.sunAngle)}°`;
    selected.update();
    paint.update();
    floors.update();
    // the room list waits for the end of a drag
    if (!pointer.dragging()) renderRooms(roomsBody, plan, l, pointer.selected(), (id) => pointer.select(id));
  }
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(render);
  };

  let prev: Layout = store.get();
  store.subscribe((l) => {
    syncShell(shell, plan, prev, l, ceilingVisible());
    if (l.sunAngle !== prev.sunAngle) setSun(l.sunAngle);
    prev = l;
    schedule();
  });
  pointer.onSelect((id) => {
    if (id) selSec.open = true;
    schedule();
  });
  picker.onSelect((id) => {
    if (id) paintSec.open = true;
    paint.update();
  });
  measure.onChange((on) => {
    tape.setAttribute('aria-pressed', String(on));
    pointer.setEnabled(!on);
  });

  // the room list's own clicks select pieces; any pointerup on the canvas ends a drag
  viewer.dom.addEventListener('pointerup', schedule);

  // ---- bottom sheet (below 768 px)
  mountSheet(root, handle);

  syncView();
  render();
}

function mountSheet(panel: HTMLElement, handle: HTMLButtonElement): void {
  const mq = matchMedia(MOBILE);
  let height = Math.round(innerHeight * SHEET_DEFAULT);
  let collapsed = false;
  const apply = () => {
    if (!mq.matches) {
      panel.style.removeProperty('--sheet-h');
      panel.classList.remove('collapsed');
      return;
    }
    panel.classList.toggle('collapsed', collapsed);
    panel.style.setProperty('--sheet-h', `${collapsed ? SHEET_MIN : height}px`);
    handle.setAttribute('aria-expanded', String(!collapsed));
  };
  mq.addEventListener('change', apply);

  let drag: { id: number; y: number; h: number; moved: boolean } | null = null;
  /** The click that follows a drag must not also toggle. */
  let justDragged = false;
  handle.addEventListener('pointerdown', (ev) => {
    if (!mq.matches) return;
    drag = { id: ev.pointerId, y: ev.clientY, h: panel.getBoundingClientRect().height, moved: false };
    handle.setPointerCapture(ev.pointerId);
  });
  handle.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dy = drag.y - ev.clientY;
    if (!drag.moved && Math.abs(dy) < 4) return;
    drag.moved = true;
    const h = Math.min(innerHeight * SHEET_MAX, Math.max(SHEET_MIN, drag.h + dy));
    collapsed = false;
    panel.classList.remove('collapsed');
    panel.style.setProperty('--sheet-h', `${h}px`);
  });
  const end = (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const h = panel.getBoundingClientRect().height;
    justDragged = drag.moved;
    if (drag.moved) {
      collapsed = h < SHEET_MIN + 60;
      if (!collapsed) height = h;
    }
    drag = null;
    apply();
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('click', () => {
    if (!mq.matches) return;
    // a drag already decided; a plain tap toggles
    if (justDragged) {
      justDragged = false;
      return;
    }
    collapsed = !collapsed;
    apply();
  });
  apply();
}
