/**
 * Daily routes: saved start → end pairs in the layout, each checked in a worker for the current
 * body, listed in the panel's Routes section and drawn on the floor, and playable by the car.
 *
 * Checks treat every door as fully open (its leaf a solid at 90°) and every front as closed (Play
 * stops at an open front). Each request carries `rev`, which goes up on every layout, body or
 * context change; a reply for any other `rev` is dropped, so a result for an older layout is
 * never shown. Checks wait GRID_DEBOUNCE after the last change.
 */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';
import type { ContextWorld } from '../context/types';
import type { FitWorld, Solid } from '../fit/fit';
import { pointInPolygon } from '../fit/geometry';
import type { Pointer } from '../interact/pointer';
import type { Store } from '../layout/store';
import { MAX_ROUTES, MAX_ROUTE_NAME, type Route } from '../layout/types';
import type { Vec2 } from '../plan/types';
import type { Viewer } from '../render/renderer';
import { el, isFocused } from '../ui/dom';
import { formatLength } from '../units/length';
import { GRID_DEBOUNCE } from './constants';
import { leafSolid, type DoorState } from './doorState';
import type { Drive, PlayResult } from './drive';
import type { FrontState } from './frontState';
import type { Bounds } from './grid';
import type { RouteMessage, RouteRequest, RouteResult } from './route';
import { createRouteView } from './routeView';
import { driveWorld } from './sweep';

export interface Routes {
  /** Starts picking a new route: click its start, then its end, on the floor (Esc cancels). */
  startNew(): void;
  /** Stops picking. */
  cancel(): void;
  results(): Map<string, RouteResult | 'pending'>;
  play(id: string): Promise<PlayResult>;
  /**
   * Moving day (complete floor only): carry the piece, start in the first lift car, find
   * "Bring it home" from there to the piece's spot and drive it. The flags are shown first.
   */
  movingDay(pieceId: string): Promise<PlayResult>;
  dispose(): void;
}

export interface RoutesContext {
  viewer: Viewer;
  store: Store;
  world: FitWorld;
  drive: Drive;
  doors: DoorState;
  fronts: FrontState;
  /** Where the Routes section's contents go. */
  panel: HTMLElement;
  context?: ContextWorld | null;
  workerFactory?: () => Worker;
  /** Piece picking, paused while a route's points are clicked. */
  pointer?: Pick<Pointer, 'setEnabled'>;
  /** Runs as a new route's picking starts (the tape measure lets go of the canvas). */
  beforePick?: () => void;
  /** Where Esc is heard; defaults to window. */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

const M = 1 / 1000;
const COULDNT = "Couldn't check";
/** A press that moves less than this (px) is a click. */
const CLICK_PX = 5;

/** The worker id of the "Bring it home" check (never a saved route's). */
const HOME = '#home';
/** Room (mm) kept around the flat and a check's points on the complete floor's grid. */
const GRID_PAD = 4000;
const STALE = 'Stopped: the layout changed while checking';

const key = (r: Route) => `${r.from.x},${r.from.z},${r.to.x},${r.to.z}`;

export function createRoutes(ctx: RoutesContext): Routes {
  const { viewer, store, world, drive, panel } = ctx;
  const win = ctx.win ?? window;
  const context = ctx.context ?? null;
  const plan = world.plan;
  const bounds: Bounds = context?.bounds ?? boundsOf(world.outline);
  const flatBox = boundsOf(world.outline);
  /**
   * The grid for a check: on the complete floor, only the flat and the points it joins, with
   * room around them (a smaller grid can only be more conservative, never less).
   */
  const gridBounds = (pts: Vec2[]): Bounds => {
    if (!context) return bounds;
    const b = boundsOf([{ x: flatBox.minX, z: flatBox.minZ }, { x: flatBox.maxX, z: flatBox.maxZ }, ...pts]);
    return {
      minX: Math.max(bounds.minX, b.minX - GRID_PAD),
      minZ: Math.max(bounds.minZ, b.minZ - GRID_PAD),
      maxX: Math.min(bounds.maxX, b.maxX + GRID_PAD),
      maxZ: Math.min(bounds.maxZ, b.maxZ + GRID_PAD),
    };
  };

  /** Every door's leaf fully open: Play opens each door it passes to 90°, where its leaf stays solid. */
  const openLeaves = (): Solid[] => ctx.doors.ids().flatMap((id) => leafSolid(plan, id, 90) ?? []);

  let rev = 0;
  const results = new Map<string, RouteResult | 'pending'>();
  /** Routes whose check failed in the worker (shown as "couldn't check"). */
  const errors = new Set<string>();
  const keys = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let worker: Worker | null = null;
  let picking: { from: Vec2 | null } | null = null;
  let played: { id: string; out: PlayResult | null } | null = null;
  let renaming: { id: string; input: HTMLInputElement } | null = null;
  let lastPieces = store.get().pieces;
  let lastRoutes = store.get().routes;
  const bodySig = () => {
    const b = drive.body();
    return `${b.key}:${b.w}:${b.d}:${b.h}:${drive.carrying() ?? ''}`;
  };
  let lastBody = bodySig();
  /** Moving day's run: its flags, its check, then its outcome. */
  let home: {
    name: string;
    flags: string[];
    result: RouteResult | 'pending' | null;
    out: PlayResult | null;
    rev: number;
    /** The result came from a check (it has a real spot to pin), not from giving up. */
    checked: boolean;
    /** With the result, or the reason there is none. */
    resolve: ((r: RouteResult | string) => void) | null;
  } | null = null;

  const view = createRouteView();
  viewer.scene.add(view.root);

  // ---- checking
  function getWorker(): Worker {
    if (worker) return worker;
    const w = ctx.workerFactory ? ctx.workerFactory() : new Worker(new URL('./route.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<RouteMessage>) => receive(e.data);
    // the worker itself failed (it never loaded): nothing pending will ever come back, and the
    // next change makes a new one
    w.onerror = () => {
      if (worker === w) worker = null;
      w.terminate?.();
      for (const [id, r] of results) if (r === 'pending') fail(id);
      homeDone(COULDNT);
      render();
    };
    return (worker = w);
  }

  function fail(id: string): void {
    const r = store.get().routes.find((x) => x.id === id);
    errors.add(id);
    results.set(id, { ok: false, blockAt: r ? { ...r.from } : { x: 0, z: 0 }, reason: COULDNT });
  }

  function receive(m: RouteMessage): void {
    if (m.id === HOME) {
      // only the check for this very run and revision counts
      if (home?.result === 'pending' && m.rev === home.rev) homeDone('error' in m ? COULDNT : m.result);
      return;
    }
    // an older layout, body or route list: never shown
    if (m.rev !== rev || !m.id || results.get(m.id) !== 'pending') return;
    if ('error' in m) fail(m.id);
    else results.set(m.id, m.result);
    render();
  }

  /**
   * Something changed: a new revision. With `all`, every route is checked again (furniture or
   * body); otherwise only new or moved routes, and those still waiting.
   */
  function changed(all: boolean): void {
    rev++;
    // a "Bring it home" check for an older layout or body is never shown
    if (home?.result === 'pending' && home.rev >= 0 && home.rev !== rev) homeDone(STALE);
    const rs = store.get().routes;
    const ids = new Set(rs.map((r) => r.id));
    for (const id of [...results.keys()]) if (!ids.has(id)) results.delete(id);
    for (const id of [...keys.keys()]) if (!ids.has(id)) keys.delete(id);
    for (const r of rs) {
      const k = key(r);
      if (all || !results.has(r.id) || keys.get(r.id) !== k || errors.has(r.id)) {
        results.set(r.id, 'pending');
        errors.delete(r.id);
      }
      keys.set(r.id, k);
    }
    if (timer !== null) clearTimeout(timer);
    timer = [...results.values()].includes('pending') ? setTimeout(send, GRID_DEBOUNCE) : null;
  }

  function send(): void {
    timer = null;
    const l = store.get();
    const body = drive.body();
    const carried = drive.carrying() ?? undefined;
    // every door fully open (its leaf a solid where it then stands) and every front closed
    const w = driveWorld(world, l.pieces, [...openLeaves(), ...(context?.solids ?? [])], { exclude: carried, outline: context ? context.outline : undefined });
    for (const r of l.routes) {
      if (results.get(r.id) !== 'pending') continue;
      const req: RouteRequest = { rev, id: r.id, world: w, band: [0, body.h], bounds: gridBounds([r.from, r.to]), from: r.from, to: r.to, body: { ...body } };
      try {
        getWorker().postMessage(req);
      } catch {
        fail(r.id);
      }
    }
    render();
  }

  /** The "Bring it home" check is over: a result, or the reason there is none. */
  function homeDone(r: RouteResult | string): void {
    if (!home || home.result !== 'pending') return;
    home.result = typeof r === 'string' ? { ok: false, blockAt: { x: 0, z: 0 }, reason: r } : r;
    home.checked = typeof r !== 'string';
    const done = home.resolve;
    home.resolve = null;
    done?.(r);
  }

  async function movingDay(pieceId: string): Promise<PlayResult> {
    // a run still checking gives up
    homeDone(STALE);
    const p = store.get().pieces.find((q) => q.id === pieceId);
    const lift = context?.shell.lifts[0];
    if (!p || !context || !lift) return { stopped: !p ? 'Select a piece first' : 'Needs the complete floor' };
    cancel();
    // only the complete floor needs these: the public build (mode production) emits no chunk for
    // them, and never gets here anyway (it has no context)
    const mod = import.meta.env.MODE === 'full' || import.meta.env.MODE === 'test' ? await import('../context/world') : null;
    if (!mod) return { stopped: 'Needs the complete floor' };
    const { CAR_FLAG, DIAGONAL_FLAG, liftFlags, liftPose } = mod;
    const me: NonNullable<typeof home> = { name: p.name, flags: liftFlags(p), result: null, out: null, rev: -1, checked: false, resolve: null };
    home = me;
    const end = (out: PlayResult): PlayResult => {
      me.out = out;
      render();
      return out;
    };
    // flagged as not drivable: shown, and nothing moves
    const stop = me.flags.find((f) => f === CAR_FLAG || f === DIAGONAL_FLAG);
    if (stop) return end({ stopped: stop });
    // carried long side first, as through a door (its body is then the piece turned a quarter)
    const lengthwise = p.w > p.d;
    if (!drive.carry(pieceId, { lengthwise })) return end({ stopped: 'Select a piece first' });
    const body = drive.body();
    const start = liftPose(lift, body);
    if (!start) return end({ stopped: CAR_FLAG });
    drive.place(start);
    // straight out through the lift door, unless it fits the car only turned (then it turns there)
    const r = (start.yaw * Math.PI) / 180;
    const mid = { x: (lift.door.a.x + lift.door.b.x) / 2, z: (lift.door.a.z + lift.door.b.z) / 2 };
    const facing = Math.abs(-Math.sin(r) * (mid.x - start.x) + Math.cos(r) * (mid.z - start.z)) > 1;
    // carrying changed the body (a new revision): this check belongs to it
    me.rev = rev;
    me.result = 'pending';
    render();
    const l = store.get();
    const w = driveWorld(world, l.pieces, [...openLeaves(), ...context.solids], { exclude: pieceId, outline: context.outline });
    const req: RouteRequest = {
      rev,
      id: HOME,
      world: w,
      band: [0, body.h],
      bounds: gridBounds([...lift.car, { x: p.x, z: p.z }]),
      from: { x: start.x, z: start.z },
      to: { x: p.x, z: p.z },
      body: { ...body },
      home: { door: facing ? mid : null, liftYaw: start.yaw, rot: lengthwise ? p.rot + 90 : p.rot },
    };
    const res = await new Promise<RouteResult | string>((resolve) => {
      me.resolve = resolve;
      try {
        getWorker().postMessage(req);
      } catch {
        homeDone(COULDNT);
      }
    });
    if (home !== me) return { stopped: 'Stopped' };
    if (typeof res === 'string') return end({ stopped: res });
    if (!res.ok) return end({ stopped: res.reason });
    render();
    return end(await drive.play(res.path));
  }

  // ---- picking a new route's two points
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const floor = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  function floorPoint(ev: { clientX: number; clientY: number }): Vec2 | null {
    const rect = viewer.dom.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, viewer.camera());
    if (!raycaster.ray.intersectPlane(floor, hit)) return null;
    // a route stays on the plan (or the floor around it)
    return { x: clamp(hit.x / M, bounds.minX, bounds.maxX), z: clamp(hit.z / M, bounds.minZ, bounds.maxZ) };
  }
  const roomAt = (p: Vec2) => plan.rooms.find((r) => pointInPolygon(p, r.poly))?.name ?? 'Outside';

  let down: { id: number; x: number; y: number } | null = null;
  const onDown = (ev: PointerEvent) => {
    if (!picking || ev.button !== 0 || !ev.isPrimary) return;
    down = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  };
  const onUp = (ev: PointerEvent) => {
    const d = down;
    down = null;
    if (!picking || !d || ev.pointerId !== d.id || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) >= CLICK_PX) return;
    const p = floorPoint(ev);
    if (!p) return;
    if (!picking.from) {
      picking.from = p;
      render();
      return;
    }
    const from = picking.from;
    cancel();
    const l = store.get();
    if (l.routes.length >= MAX_ROUTES) return;
    const r: Route = { id: newId(), name: `${roomAt(from)} → ${roomAt(p)}`.slice(0, MAX_ROUTE_NAME), from, to: p };
    store.set({ ...l, routes: [...l.routes, r] });
  };
  const onKey = (ev: KeyboardEvent) => {
    if (!picking || ev.code !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancel();
  };
  const dom = viewer.dom as unknown as EventTarget;
  dom.addEventListener('pointerdown', onDown as EventListener);
  dom.addEventListener('pointerup', onUp as EventListener);
  win.addEventListener('keydown', onKey as EventListener, { capture: true });

  function startNew(): void {
    // the car and the route picker both own canvas presses: the newer one wins
    drive.enable(false);
    ctx.beforePick?.();
    ctx.pointer?.setEnabled(false);
    picking = { from: null };
    down = null;
    render();
  }

  function cancel(): void {
    if (!picking) return;
    picking = null;
    down = null;
    ctx.pointer?.setEnabled(!drive.enabled());
    render();
  }

  // ---- the panel
  const newBtn = el('button', { type: 'button', class: 'btn', title: 'Click the start, then the end, on the floor. Esc cancels.' }, ['New route']);
  newBtn.addEventListener('click', () => (picking ? cancel() : startNew()));
  const hint = el('p', { class: 'hint', 'aria-live': 'polite' });
  const list = el('ul', { class: 'routes' });
  const homeBox = el('div', { class: 'route home', 'aria-live': 'polite' });
  homeBox.hidden = true;
  panel.replaceChildren(el('div', { class: 'actions' }, [newBtn]), hint, homeBox, list);

  function homeRow(): void {
    homeBox.hidden = !home;
    if (!home) return homeBox.replaceChildren();
    const f = (mm: number) => formatLength(mm, store.get().units);
    const res = home.result;
    let text = 'Not driven';
    if (res === 'pending') text = 'Checking';
    else if (res && res.ok) text = `${res.tightTurns.length ? 'tight turn — may need care · ' : ''}${f(res.lengthMm)} · Route narrowest ${f(res.narrowestMm)} between ${res.between[0]} and ${res.between[1]}`;
    else if (res) text = res.reason;
    const out = home.out;
    const outcome = !out ? (res && res !== 'pending' && res.ok ? 'Playing' : null) : out === 'arrived' ? 'Arrived' : out.stopped;
    homeBox.replaceChildren(
      el('div', { class: 'route-head' }, [el('strong', {}, [`Bring it home · ${home.name}`])]),
      ...home.flags.map((t) => el('div', { class: 'hint route-flag' }, [`⚠ ${t}`])),
      el('div', { class: 'hint mono' }, [text]),
      ...(outcome ? [el('div', { class: 'hint mono' }, [outcome])] : []),
    );
  }

  function setRoutes(rs: Route[]): void {
    store.set({ ...store.get(), routes: rs });
  }

  function row(r: Route): HTMLElement {
    const res = results.get(r.id);
    const units = store.get().units;
    const f = (mm: number) => formatLength(mm, units);
    let mark = '…';
    let cls = 'route-wait';
    let text = 'Checking';
    let note: string | null = null;
    if (res && res !== 'pending') {
      if (errors.has(r.id)) {
        [mark, cls, text] = ['✗', 'route-bad', "couldn't check"];
      } else if (!res.ok) {
        [mark, cls, text] = ['✗', 'route-bad', res.reason];
        note = 'may fit if turned carefully — try driving it';
      } else {
        const tight = res.tightTurns.length > 0;
        [mark, cls] = tight ? ['tight turn — may need care', 'route-tight'] : ['✓', 'route-ok'];
        text = `${f(res.lengthMm)} · Route narrowest ${f(res.narrowestMm)} between ${res.between[0]} and ${res.between[1]}`;
      }
    }
    const name: HTMLElement =
      renaming?.id === r.id ? renaming.input : el('strong', {}, [r.name]);
    const play = el('button', { type: 'button', class: 'btn' }, ['Play']);
    play.disabled = !res || res === 'pending' || !res.ok;
    play.addEventListener('click', () => void api.play(r.id));
    const rename = el('button', { type: 'button', class: 'btn' }, ['Rename']);
    rename.addEventListener('click', () => startRename(r));
    const del = el('button', { type: 'button', class: 'btn' }, ['Delete']);
    del.addEventListener('click', () => setRoutes(store.get().routes.filter((x) => x.id !== r.id)));
    let driven: string | null = null;
    if (played?.id === r.id) {
      const n = drive.narrowest();
      const out = played.out;
      const outcome = !out ? 'Playing' : out === 'arrived' ? 'Arrived' : out.stopped;
      driven = `Driven narrowest ${n ? `${f(n.width)} · ${n.left || 'open'} ↔ ${n.right || 'open'}` : '—'} · ${outcome}`;
    }
    return el('li', { class: 'route' }, [
      el('div', { class: 'route-head' }, [name, el('span', { class: `route-mark ${cls}` }, [mark])]),
      el('div', { class: 'hint mono' }, [text]),
      note ? el('div', { class: 'hint' }, [note]) : null,
      driven ? el('div', { class: 'hint mono' }, [driven]) : null,
      el('div', { class: 'actions' }, [play, rename, del]),
    ]);
  }

  function startRename(r: Route): void {
    const input = el('input', { type: 'text', value: r.name, maxlength: MAX_ROUTE_NAME, 'aria-label': 'Route name' });
    input.addEventListener('change', () => {
      // Esc already gave up on this one
      if (renaming?.input !== input) return;
      const name = input.value.trim().slice(0, MAX_ROUTE_NAME);
      renaming = null;
      const l = store.get();
      if (name && name !== r.name) setRoutes(l.routes.map((x) => (x.id === r.id ? { ...x, name } : x)));
      else render();
    });
    input.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Enter') input.blur();
      else if (ev.key === 'Escape') {
        ev.stopPropagation();
        renaming = null;
        render();
      }
    });
    renaming = { id: r.id, input };
    render();
    input.focus?.();
  }

  function render(): void {
    const rs = store.get().routes;
    newBtn.setAttribute('aria-pressed', String(!!picking));
    newBtn.disabled = !picking && rs.length >= MAX_ROUTES;
    hint.textContent = picking ? (picking.from ? 'Click the end on the floor (Esc cancels)' : 'Click the start on the floor (Esc cancels)') : rs.length ? '' : 'No routes yet';
    // moving a focused name field would blur it (and commit it) mid-typing: the list waits
    if (!renaming || !isFocused(renaming.input)) list.replaceChildren(...rs.map(row));
    homeRow();
    const shown: RouteResult[] = [];
    if (home?.checked && home.result && home.result !== 'pending') shown.push(home.result);
    for (const r of rs) {
      const res = results.get(r.id);
      if (res && res !== 'pending' && !errors.has(r.id)) shown.push(res);
    }
    view.update(shown);
    viewer.requestRender();
  }

  // ---- following the app
  const unsubs = [
    store.subscribe((l) => {
      if (renaming && !l.routes.some((r) => r.id === renaming!.id)) renaming = null;
      // units, sun or paint alone change no check
      if (l.pieces !== lastPieces) changed(true);
      else if (l.routes !== lastRoutes) changed(false);
      lastPieces = l.pieces;
      lastRoutes = l.routes;
      render();
    }),
    drive.onChange(() => {
      // the car took the canvas back (Drive or C): the newer one wins
      if (picking && drive.enabled()) cancel();
      const s = bodySig();
      if (s !== lastBody) {
        lastBody = s;
        changed(true);
      }
      render();
    }),
  ];

  const api: Routes = {
    startNew,
    cancel,
    movingDay,
    results: () => new Map(store.get().routes.filter((r) => results.has(r.id)).map((r) => [r.id, results.get(r.id)!])),
    async play(id) {
      const res = results.get(id);
      if (!res || res === 'pending') return { stopped: 'Still checking' };
      if (!res.ok) return { stopped: res.reason };
      cancel();
      const me = { id, out: null as PlayResult | null };
      played = me;
      render();
      const out = await drive.play(res.path);
      me.out = out;
      render();
      return out;
    },
    dispose() {
      cancel();
      homeDone('Stopped');
      home = null;
      if (played && !played.out) drive.enable(false);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      unsubs.forEach((u) => u());
      dom.removeEventListener('pointerdown', onDown as EventListener);
      dom.removeEventListener('pointerup', onUp as EventListener);
      win.removeEventListener('keydown', onKey as EventListener, { capture: true });
      worker?.terminate();
      worker = null;
      view.dispose();
      panel.replaceChildren();
      viewer.requestRender();
    },
  };

  changed(true);
  render();
  return api;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function boundsOf(poly: Vec2[]): Bounds {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) };
}

function newId(): string {
  const c = globalThis.crypto;
  return c?.randomUUID ? c.randomUUID() : `route-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
