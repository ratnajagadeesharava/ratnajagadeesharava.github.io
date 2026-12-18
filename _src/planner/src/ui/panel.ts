/**
 * The planner's control panel: a 320 px right-hand sidebar, or below 768 px a bottom sheet
 * dragged by its handle. Sections: View, Drive, Routes, Units, Add piece, Selected, Paint, Floors, Rooms.
 *
 * Every change goes through the store (with history), and the panel and the shell follow
 * store changes, so undo and redo cover painting, floors, pieces, sun and units.
 */
import type { FitWorld } from '../fit/fit';
import type { Measure } from '../interact/measure';
import type { Pointer } from '../interact/pointer';
import type { Layout } from '../layout/types';
import type { FrontState } from '../play/frontState';
import type { Drive } from '../play/drive';
import type { Body } from '../play/sweep';
import { BODY_LABELS, BODY_PRESETS } from '../play/constants';
import { narrowestText } from '../play/hud';
import { lengthField } from './fields';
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
  /** The flat the planner starts in (Add piece's fallback room). */
  startFlat?: () => string | null;
  measure: Measure;
  picker: WallPicker;
  /** Sections shown above View (the Layouts section). */
  top?: HTMLElement[];
  /** Day / Evening (the header's switch). */
  mood?: MoodControl;
  /** Open fronts (the Selected form's Open toggle). */
  fronts?: FrontState;
  /** Drive mode, loaded on first use (the play chunk is lazy). */
  drive?: DriveControl;
  /** Builds the Routes section into its body (lazily, the first time the section opens). */
  routes?: (body: HTMLElement) => void;
  /**
   * Moving day (only with the complete floor loaded): carries the selected piece from the lift
   * home, reporting in the Routes section (whose body it is given).
   */
  movingDay?: (routesBody: HTMLElement, pieceId: string) => void;
  /** Said in the Drive section when there is no Moving day (a plan without a lift, the F006 page). */
  movingDayNote?: string;
}

export interface DriveControl {
  /** The drive, or null until it has been loaded. */
  get(): Drive | null;
  load(): Promise<Drive>;
  /** Runs once the drive has loaded, before load() resolves. */
  onLoad(fn: (d: Drive) => void): void;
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
/** Sent to the panel to fold the bottom sheet down (Walk or Drive started on a phone). */
export const SHEET_FOLD = 'planner-sheet-fold';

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
          driveSec?.update();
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

  // ---- Drive
  const routesBody = el('div');
  const movingDay =
    ctx.movingDay &&
    ((id: string) => {
      if (routesSec) routesSec.open = true;
      ctx.movingDay!(routesBody, id);
    });
  const driveSec = ctx.drive ? mountDrive(ctx.drive, ctx, movingDay) : null;

  // ---- Routes: the play chunk fills it in when it first opens
  const routesSec = ctx.routes && section('Routes', [routesBody], false);
  routesSec?.addEventListener('toggle', () => routesSec.open && ctx.routes!(routesBody));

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
  const addPiece = mountAddPiece(addBody, { viewer, shell, store, pointer, plan, startFlat: ctx.startFlat });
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

  const scroll = el('div', { class: 'panel-scroll' }, [...(ctx.top ?? []), viewSec, driveSec?.root, routesSec, unitsSec, addSec, selSec, paintSec, floorSec, roomsSec]);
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
    driveSec?.update();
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
    // the tape and the car both own canvas presses: the newer one wins
    if (on) ctx.drive?.get()?.enable(false);
    pointer.setEnabled(!on);
  });

  // the room list's own clicks select pieces; any pointerup on the canvas ends a drag
  viewer.dom.addEventListener('pointerup', schedule);

  // ---- bottom sheet (below 768 px)
  mountSheet(root, handle);

  syncView();
  render();
}

type BodyChoice = keyof typeof BODY_PRESETS | 'custom';
const CUSTOM_DEFAULT = { w: 600, d: 600, h: 1200 };
export const DRIVE_LOAD_FAILED = "Drive couldn't load. Try again.";

/**
 * A lazy chunk loader that loads once, but forgets a failed load (the next call tries again
 * instead of handing back the same rejection for the rest of the session).
 */
export function retryingLoad<T>(load: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () =>
    (p ??= load().catch((err: unknown) => {
      p = null;
      throw err;
    }));
}

/**
 * The Drive section: body (presets or Custom W x D x H), Carry selected piece, Drive (C),
 * the run's narrowest gap, Reset. The drive itself loads on the first Drive or Carry click.
 */
export function mountDrive(dc: DriveControl, ctx: PanelContext, movingDay?: (id: string) => void): { root: HTMLElement; update(): void } {
  const { store, pointer, measure, viewer } = ctx;
  const units = () => store.get().units;
  const choices: BodyChoice[] = ['person', 'tray', 'wheelchair', 'vacuum', 'custom'];
  const selId = uid('body');
  const select = el(
    'select',
    { id: selId },
    [...choices.map((c) => el('option', { value: c }, [c === 'custom' ? 'Custom' : BODY_LABELS[c]])), el('option', { value: 'carry', hidden: true }, ['Carried'])],
  );
  const custom = { ...CUSTOM_DEFAULT };
  const dims = (['w', 'd', 'h'] as const).map((k) =>
    lengthField(k.toUpperCase(), units, {
      onCommit: (mm) => {
        custom[k] = mm;
        apply();
      },
    }),
  );
  const customRow = el('div', { class: 'row3' }, dims.map((f) => f.root));
  const chosen = (): Body => {
    const c = (select.value === 'carry' ? 'person' : select.value) as BodyChoice;
    return c === 'custom' ? { key: 'custom', ...custom, label: 'Custom' } : { key: c, ...BODY_PRESETS[c], label: BODY_LABELS[c] };
  };
  function apply(): void {
    dc.get()?.setBody(chosen());
    update();
  }
  select.addEventListener('change', apply);

  // however it loads (this section or the C key), it starts with the chosen body
  dc.onLoad((d) => {
    d.setBody(chosen());
    d.onChange(update);
    update();
  });
  const loadMsg = el('p', { class: 'hint', role: 'status' });
  loadMsg.hidden = true;
  /** The drive, or null if its chunk failed to load (said here; the next click tries again). */
  const load = async (): Promise<Drive | null> => {
    try {
      const d = await dc.load();
      loadMsg.hidden = true;
      loadMsg.textContent = '';
      return d;
    } catch (err) {
      console.error('planner: drive did not load', err);
      loadMsg.textContent = DRIVE_LOAD_FAILED;
      loadMsg.hidden = false;
      return null;
    }
  };

  const driveBtn = el('button', { type: 'button', class: 'btn', title: 'Cursor or W/S/A/D; Esc stops (C)' }, ['Drive (C)']);
  driveBtn.addEventListener('click', async () => {
    const d = await load();
    if (!d) return;
    if (!d.enabled()) measure.clear();
    d.enable(!d.enabled());
  });
  const carryBtn = el('button', { type: 'button', class: 'btn', title: 'Carried long side first, as through a door' }, ['Carry selected piece']);
  carryBtn.addEventListener('click', async () => {
    const id = pointer.selected();
    const p = store.get().pieces.find((q) => q.id === id);
    if (!p) return;
    const d = await load();
    // long side first, as through a door (and as Moving day carries it)
    if (d?.carry(p.id, { lengthwise: p.w > p.d })) {
      measure.clear();
      d.enable(true);
    }
  });
  // only with the complete floor: from the lift, along the corridor, home
  const movingBtn = movingDay
    ? el('button', { type: 'button', class: 'btn', title: 'Carry the selected piece from the lift to its spot (footprint and height only)' }, ['Moving day'])
    : null;
  movingBtn?.addEventListener('click', () => {
    const id = pointer.selected();
    if (!id) return;
    measure.clear();
    movingDay!(id);
  });
  const movingNote = !movingDay && ctx.movingDayNote ? el('p', { class: 'hint' }, [ctx.movingDayNote]) : null;
  const resetBtn = el('button', { type: 'button', class: 'btn' }, ['Reset']);
  resetBtn.addEventListener('click', () => dc.get()?.resetRun());
  const narrowOut = el('output', { class: 'mono hint', 'aria-live': 'polite' });

  const root = section(
    'Drive',
    [
      el('div', { class: 'field' }, [el('label', { for: selId }, ['Body']), select]),
      customRow,
      el('div', { class: 'actions' }, [driveBtn, carryBtn, ...(movingBtn ? [movingBtn] : []), resetBtn]),
      ...(movingNote ? [movingNote] : []),
      narrowOut,
      loadMsg,
    ],
    false,
  );

  function update(): void {
    const d = dc.get();
    const b = d?.body() ?? chosen();
    // carrying shows as such; a carried piece that went away falls back to a preset
    if (d && b.key !== select.value) select.value = b.key;
    customRow.hidden = select.value !== 'custom';
    dims.forEach((f, i) => f.set(custom[(['w', 'd', 'h'] as const)[i]!]));
    driveBtn.setAttribute('aria-pressed', String(!!d?.enabled()));
    const walk = viewer.view() === 'walk';
    driveBtn.disabled = walk;
    carryBtn.disabled = walk || !pointer.selected();
    if (movingBtn) movingBtn.disabled = carryBtn.disabled;
    resetBtn.disabled = !d;
    narrowOut.textContent = narrowestText(d?.narrowest() ?? null, units());
  }
  update();
  return { root, update };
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
  panel.addEventListener(SHEET_FOLD, () => {
    if (!mq.matches || collapsed) return;
    collapsed = true;
    apply();
  });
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
