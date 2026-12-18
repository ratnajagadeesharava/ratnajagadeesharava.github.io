import './styles.css';
import { Vector3 } from 'three/webgpu';
import { LIBRARY_KEY, loadLibrary } from './layout/serialize';
import { createStore } from './layout/store';
import type { Plan, Vec2 } from './plan/types';
import { LOBBY_LIFT, liftOf } from './plan/floor/core';
import { createViewer } from './render/renderer';
import { fitSunShadow, setSun } from './render/lights';
import { buildShell } from './render/shell';
import { buildCore } from './render/core';
import { createFloorLabels } from './render/labels';
import { createFurniture } from './render/furniture';
import { createOverlays } from './render/overlays';
import { attachPointer } from './interact/pointer';
import { createMeasure } from './interact/measure';
import { attachWallPicker } from './ui/paint';
import { DRIVE_LOAD_FAILED, mountPanel, retryingLoad, SHEET_FOLD, type DriveControl, type MoodControl } from './ui/panel';
import { mountLayouts, showBanner } from './ui/layouts';
import { buildFitWorld } from './fit/fit';
import type { Piece } from './layout/types';
import { applyMood, flatNear, followPoi, loadMood, saveMood, syncMoodPieces, type Mood } from './render/mood';
import { attachWalkDoorPick, createDoorLeaves } from './render/doors';
import { createDoorState, leafSolid, nearestDoor, roomName } from './play/doorState';
import { createFrontState } from './play/frontState';
import { DOOR_H } from './plan/constants';
import { doorHinge } from './fit/fronts';
import type { Drive } from './play/drive';
import type { Routes } from './play/routes';
import { mountWhereLabel } from './ui/whereAmI';
import { mountNavDock } from './ui/navDock';
import { mountStartIn } from './ui/startIn';
import { flatBounds, resolveStartFlat, START_FLAT_KEY } from './views/startFlat';

/** Typing in a form field must not switch looks or doors. */
function isEditable(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** Margin (m) around the flat the sun's shadow camera is fitted to. */
const SUN_PAD = 1;

const NO_3D = "Your browser can't show 3D (needs WebGPU or WebGL2).";

function showMessage(text: string): void {
  const el = document.getElementById('message');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

/** localStorage, or a throwaway in-memory store where the browser refuses it (saves then fail visibly). */
function browserStorage(): Storage {
  try {
    return window.localStorage;
  } catch {
    const m = new Map<string, string>();
    return {
      get length() {
        return m.size;
      },
      clear: () => m.clear(),
      getItem: (k) => m.get(k) ?? null,
      key: (i) => [...m.keys()][i] ?? null,
      removeItem: (k) => void m.delete(k),
      setItem: () => {
        throw new Error('browser storage is unavailable');
      },
    };
  }
}

/** What a page changes when it boots the app on its own plan (the F006 page). */
export interface AppOptions {
  /** localStorage key of the page's saved layouts (default: the floor page's 'planner.v1'). */
  storageKey?: string;
  /** Said in the Drive section when the plan has no lift for Moving day. */
  movingDayNote?: string;
  /** A line at the foot of the Layouts section. */
  layoutsFooter?: () => HTMLElement;
}

/** Boots the planner on `plan` (each page's entry in src/pages calls it). */
export async function main(plan: Plan, options: AppOptions = {}): Promise<void> {
  const storageKey = options.storageKey ?? LIBRARY_KEY;
  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  const viewer = canvas ? await createViewer(canvas, plan) : null;
  if (!viewer) {
    showMessage(NO_3D);
    return;
  }

  const storage = browserStorage();
  const { lib, warning } = loadLibrary(storage, plan, storageKey);
  const store = createStore(lib.layouts[lib.active]!);
  const stage = viewer.dom.parentElement ?? document.body;
  if (warning) showBanner(stage, warning);
  // ---- the flat to start in: ?flat=N, else the last choice, else flat 8 (remembered)
  const storedFlat = (() => {
    try {
      return storage.getItem(START_FLAT_KEY);
    } catch {
      return null;
    }
  })();
  const startNo = resolveStartFlat(location.search, storedFlat, plan.flats);
  try {
    if (plan.flats.length > 1) storage.setItem(START_FLAT_KEY, String(startNo));
  } catch {
    /* storage refused: the choice lasts this visit */
  }
  /** The flat the planner starts in (Add piece falls back to its living room). */
  let startFlatId: string | null = null;
  const startIn = (flatId: string) => {
    startFlatId = flatId;
    viewer.startIn(flatId);
  };
  const startFlat = plan.flats.find((f) => f.number === startNo);
  if (startFlat) startIn(startFlat.id);
  mountStartIn(stage, { flats: plan.flats, value: startNo, storage, onPick: startIn });

  const shell = buildShell(plan, store.get(), viewer.requestRender);
  viewer.scene.add(shell.root);
  // lift doors and cars, staircases, void railings, shaft doors (casting and taking shadows as the walls do)
  const core = buildCore(plan);
  viewer.scene.add(core.root);
  setSun(store.get().sunAngle);

  // the plan's walls, doors, fittings and closed core spaces, inside its outline
  const world = buildFitWorld(plan);
  const furniture = createFurniture(viewer);

  // the drive, once its chunk has loaded (Drive click or C)
  let drive: Drive | null = null;
  /** The point of interest (plan mm): the walker in Walk, the car while driving, else the Top / Orbit target. */
  const poi = (): Vec2 => {
    if (viewer.view() === 'walk') {
      const c = viewer.camera().position;
      return { x: c.x * 1000, z: c.z * 1000 };
    }
    if (drive?.enabled()) {
      const p = drive.pose();
      return { x: p.x, z: p.z };
    }
    const t = (viewer.controls() as unknown as { target?: Vector3 }).target;
    return t ? { x: t.x * 1000, z: t.z * 1000 } : { x: 0, z: 0 };
  };

  // ---- looks: Day / Evening (kept apart from layouts, not part of undo)
  let mood: Mood = loadMood(storage);
  const moodSubs = new Set<(m: Mood) => void>();
  const moodCtx = () => ({ scene: viewer.scene, plan, layout: store.get(), poi: poi(), requestRender: viewer.requestRender, renderer: viewer.renderer });
  const moodControl: MoodControl = {
    get: () => mood,
    set(m) {
      if (m === mood) return;
      mood = m;
      saveMood(storage, m);
      applyMood(m, moodCtx());
      moodSubs.forEach((f) => f(m));
    },
    onChange: (fn) => void moodSubs.add(fn),
  };
  applyMood(mood, moodCtx());

  /**
   * Lights and sun follow the point of interest: the evening lights move when the rooms near it
   * change (followPoi compares the set), the sun's shadow camera is refitted when its flat changes.
   * Called after drawn frames only, so an idle view does no work.
   */
  let sunFlat: string | null | undefined;
  const followYou = () => {
    const ctx = moodCtx();
    const flat = flatNear(plan, ctx.poi);
    if (flat !== sunFlat) {
      sunFlat = flat;
      if (flat !== null) {
        const b = flatBounds(plan, flat);
        fitSunShadow({ minX: b.minX - SUN_PAD, maxX: b.maxX + SUN_PAD, minZ: b.minZ - SUN_PAD, maxZ: b.maxZ + SUN_PAD });
      }
    }
    followPoi(mood, ctx);
  };
  followYou();

  // ---- doors and fronts: session state, animated under a viewer hold
  const doors = createDoorState(plan, viewer);
  const fronts = createFrontState(viewer);
  // pieces (and their open fronts) and the walls hide a leaf behind them from the pointer
  const leaves = createDoorLeaves(viewer, plan, doors, () => [shell.walls, ...furniture.root.children]);
  // Walk collides with every leaf, fully open ones too (they stand in the room)
  const syncWalkLeaves = () =>
    viewer.setWalkLeaves(
      doors.ids().flatMap((id) => {
        const s = leafSolid(plan, id, doors.angle(id));
        return s ? [{ id, poly: s.polys[0]!, open: doors.open(id) }] : [];
      }),
    );
  syncWalkLeaves();
  viewer.scene.add(leaves.root);
  viewer.onFrame((dt) => {
    if (doors.tick(dt)) {
      leaves.sync();
      syncWalkLeaves();
    }
    if (fronts.tick(dt)) furniture.syncFronts(store.get(), fronts.progress);
  });
  // a view switch (Walk entry included) finishes any animation at once, releasing its hold
  viewer.onView(() => {
    doors.settle();
    fronts.settle();
  });
  doors.onChange(() => {
    leaves.sync();
    syncWalkLeaves();
  });
  fronts.onChange(() => furniture.syncFronts(store.get(), fronts.progress));
  // a layout switch (or import) starts with every door and front closed
  const resetLayout = store.reset.bind(store);
  store.reset = (next) => {
    doors.reset();
    fronts.reset();
    resetLayout(next);
  };
  const labelRoot = viewer.dom.parentElement ?? document.body;
  const overlays = createOverlays(viewer, world, store.get, labelRoot);
  const measure = createMeasure(viewer, plan, store, labelRoot);
  viewer.scene.add(furniture.root, overlays.root, measure.root);
  const toggleDoor = (id: string) => {
    const { stoppedAt, blocker } = doors.toggle(id, store.get().pieces);
    if (stoppedAt === null) return;
    const h = doorHinge(plan, id);
    const at = h ? { x: h.hinge.x + (h.open.x * h.width) / 2, z: h.hinge.z + (h.open.z * h.width) / 2, y: DOOR_H } : { x: 0, z: 0, y: DOOR_H };
    overlays.flash(`${roomName(plan, id)} door can only open ${stoppedAt}°`, at, blocker ? [blocker] : []);
  };
  // in Walk, walking into a closed door opens it (or flashes how far it can open)
  viewer.onWalkDoor(toggleDoor);
  // a leaf held short by the drive car says so, as one held by a piece does
  doors.onStop((id, a) => {
    const h = doorHinge(plan, id);
    const at = h ? { x: h.hinge.x + (h.open.x * h.width) / 2, z: h.hinge.z + (h.open.z * h.width) / 2, y: DOOR_H } : { x: 0, z: 0, y: DOOR_H };
    overlays.flash(`${roomName(plan, id)} door stops at the car (${Math.round(a)}°)`, at, []);
  });
  attachWalkDoorPick(stage, viewer, leaves.pick, toggleDoor);
  const pointer = attachPointer({ viewer, store, world, furniture, overlays, doors: { pick: leaves.pick, toggle: toggleDoor } });
  furniture.syncFurniture(store.get());
  store.subscribe((l) => {
    furniture.syncFurniture(l);
    furniture.syncFronts(l, fronts.progress);
    syncMoodPieces(mood, moodCtx());
    // while dragging only the dragged piece is re-checked; everything is on release
    if (pointer.dragging()) overlays.showFit(pointer.selected());
    else overlays.refreshAll();
  });
  overlays.refreshAll();

  // ---- Drive mode: the play chunk loads on the first Drive click or C
  const driveHud = document.createElement('div');
  driveHud.className = 'drive-hud';
  driveHud.hidden = true;
  // says only when the car gets stuck or free (the HUD itself changes every frame)
  const driveSay = document.createElement('div');
  driveSay.className = 'sr-only';
  driveSay.setAttribute('aria-live', 'polite');
  stage.append(driveHud, driveSay);
  // where-am-I, top centre: the walker's room in Walk, the car's while driving
  const where = mountWhereLabel(stage, plan);
  // flat numbers and core names over Top and Orbit
  const floorLabels = createFloorLabels(viewer, plan, labelRoot);
  viewer.onView(() => floorLabels.update());
  // after every drawn frame: the walker or the car moved, or the view changed
  viewer.onRender(() => {
    if (viewer.view() === 'walk') {
      const c = viewer.camera().position;
      where.show({ x: c.x * 1000, z: c.z * 1000 });
    } else where.show(drive?.enabled() ? drive.pose() : null);
    followYou();
    floorLabels.update();
  });
  const driveLoaded = new Set<(d: Drive) => void>();
  const driveControl: DriveControl = {
    get: () => drive,
    // a failed chunk load is forgotten: the next Drive click or C tries again
    load: retryingLoad(() =>
      import('./play/drive').then((m) => {
        const d = (drive ??= m.createDrive({
          viewer,
          store,
          world,
          pointer,
          doors,
          fronts,
          hud: driveHud,
          announce: driveSay,
          // while driving, a click on a leaf opens or closes that door
          pickDoor: leaves.pick,
          toggleDoor,
        }));
        driveLoaded.forEach((f) => f(d));
        return d;
      }),
    ),
    onLoad: (fn) => void driveLoaded.add(fn),
  };

  // ---- Routes: built into the panel's Routes section the first time it opens
  let routes: Routes | null = null;
  let routesLoading: Promise<Routes> | null = null;
  const loadRoutes = (body: HTMLElement) =>
    (routesLoading ??= Promise.all([driveControl.load(), import('./play/routes')]).then(
      ([d, m]) => (routes = m.createRoutes({ viewer, store, world, drive: d, doors, fronts, panel: body, pointer, beforePick: measure.clear })),
    ));
  /** Opens (builds) the Routes section; a failed load says so there and can be tried again. */
  const openRoutes = (body: HTMLElement): Promise<Routes | null> =>
    loadRoutes(body).catch((err: unknown) => {
      console.error('planner: routes did not load', err);
      routesLoading = null;
      const msg = document.createElement('p');
      msg.className = 'hint';
      msg.textContent = "Routes couldn't load. Close and reopen this section to try again.";
      body.replaceChildren(msg);
      return null;
    });
  // Moving day needs a lift car to start in
  const movingDay = liftOf(plan, LOBBY_LIFT)
    ? (body: HTMLElement, id: string) =>
        void openRoutes(body).then((r) => r?.movingDay(id).catch((err: unknown) => console.error('planner: moving day failed', err)))
    : undefined;

  const picker = attachWallPicker(viewer, shell, furniture, measure);
  const panel = document.getElementById('panel');
  const layouts = mountLayouts({ viewer, store, storage, library: lib, bannerHost: stage, plan, storageKey, footer: options.layoutsFooter?.() });
  // phones: the navigation bar over the view, and the sheet folds down when Walk or Drive starts
  const dock = mountNavDock(stage, {
    viewer,
    loadDrive: driveControl.load,
    onDriveError: (err) => {
      console.error('planner: drive did not load', err);
      showBanner(stage, DRIVE_LOAD_FAILED);
    },
  });
  const foldSheet = () => panel?.dispatchEvent(new Event(SHEET_FOLD));
  /**
   * Drive starting pans the Top / Orbit camera so the car is in the middle (on the complete floor
   * it starts at the lifts, off screen). Once only: a camera that kept following would move the
   * point under the steering finger or cursor, and the car would never stop.
   */
  const centreOnCar = (p: { x: number; z: number }) => {
    const target = (viewer.controls() as unknown as { target?: Vector3 }).target;
    if (!target || viewer.view() === 'walk') return;
    const dx = p.x / 1000 - target.x;
    const dz = p.z / 1000 - target.z;
    target.x += dx;
    target.z += dz;
    const cam = viewer.camera();
    cam.position.x += dx;
    cam.position.z += dz;
    viewer.controls().update();
    viewer.requestRender();
  };
  viewer.onView((v) => {
    if (v === 'walk') foldSheet();
    // a new Top / Orbit camera finds the car again
    else if (drive?.enabled()) centreOnCar(drive.pose());
  });
  driveControl.onLoad((d) => {
    dock.attach(d);
    let was = d.enabled();
    d.onChange(() => {
      if (d.enabled() && !was) {
        foldSheet();
        centreOnCar(d.pose());
      }
      was = d.enabled();
    });
  });
  if (panel) mountPanel(panel, { startFlat: () => startFlatId, viewer, shell, store, world, pointer, measure, picker, top: [layouts], mood: moodControl, fronts, drive: driveControl, routes: (b) => void openRoutes(b), movingDay, movingDayNote: options.movingDayNote });
  viewer.requestRender();

  // N switches Day / Evening; in Walk, E opens or closes the door ahead
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || isEditable(ev.target)) return;
    if (ev.code === 'KeyC' && viewer.view() !== 'walk') {
      const wasOn = drive?.enabled() ?? false;
      if (!wasOn) measure.clear();
      driveControl.load().then(
        (d) => d.enable(!wasOn),
        (err: unknown) => {
          console.error('planner: drive did not load', err);
          showBanner(stage, DRIVE_LOAD_FAILED);
        },
      );
    } else if (ev.code === 'KeyN') {
      moodControl.set(mood === 'day' ? 'evening' : 'day');
    } else if (ev.code === 'KeyE' && viewer.view() === 'walk') {
      const cam = viewer.camera();
      const fwd = new Vector3();
      cam.getWorldDirection(fwd);
      const id = nearestDoor(plan, { x: cam.position.x * 1000, z: cam.position.z * 1000 }, { x: fwd.x, z: fwd.z });
      if (id) toggleDoor(id);
    }
  });

  if (import.meta.env.DEV) {
    /** Console helper for quick experiments (the panel's Add piece form is the real way). */
    const addPiece = (partial: Partial<Piece> = {}): string => {
      const p: Piece = {
        id: crypto.randomUUID(),
        name: 'Piece',
        shape: 'box',
        w: 2000,
        d: 900,
        h: 800,
        color: '#7c8796',
        x: 5029,
        z: 4865,
        rot: 0,
        elevation: 0,
        locked: false,
        ...partial,
      };
      store.set({ ...store.get(), pieces: [...store.get().pieces, p] });
      pointer.select(p.id);
      return p.id;
    };
    /** The last drawn frame's draw calls (shadow and AO passes included). */
    const stats = { drawCalls: 0 };
    viewer.onRender(() => {
      stats.drawCalls = viewer.renderer.info.render.drawCalls;
    });
    (window as unknown as { __plannerStats: unknown }).__plannerStats = stats;
    (window as unknown as { __planner: unknown }).__planner = {
      viewer,
      shell,
      store,
      world,
      furniture,
      overlays,
      pointer,
      measure,
      picker,
      layouts,
      doors,
      fronts,
      leaves,
      core,
      floorLabels,
      mood: moodControl,
      addPiece,
      frames: () => viewer.frames(),
      /** The drive once loaded (Drive click or C), or null; loadDrive() loads it. */
      get drive() {
        return drive;
      },
      loadDrive: driveControl.load,
      /** The routes once the Routes section has been opened, or null. */
      get routes() {
        return routes;
      },
    };
    console.info(`planner: ${viewer.isWebGPU ? 'WebGPU' : 'WebGL2'} backend, ${viewer.tier} tier`);
  }
}

/** Runs main and shows the no-3D message if it fails. */
export function boot(plan: Plan, options?: AppOptions): void {
  main(plan, options).catch((err: unknown) => {
    console.error(err);
    showMessage(NO_3D);
  });
}
