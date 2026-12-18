import './styles.css';
import { Vector3 } from 'three/webgpu';
import { loadLibrary } from './layout/serialize';
import { createStore } from './layout/store';
import { UNIT8 } from './plan/unit8';
import { createViewer } from './render/renderer';
import { setSun } from './render/lights';
import { buildShell } from './render/shell';
import { createFurniture } from './render/furniture';
import { createOverlays } from './render/overlays';
import { attachPointer } from './interact/pointer';
import { createMeasure } from './interact/measure';
import { attachWallPicker } from './ui/paint';
import { DRIVE_LOAD_FAILED, mountPanel, retryingLoad, SHEET_FOLD, type DriveControl, type MoodControl } from './ui/panel';
import { mountLayouts, showBanner } from './ui/layouts';
import { buildFitWorld } from './fit/fit';
import type { Piece } from './layout/types';
import { applyMood, loadMood, saveMood, syncMoodPieces, type Mood } from './render/mood';
import { attachWalkDoorPick, createDoorLeaves } from './render/doors';
import { createDoorState, nearestDoor, roomName } from './play/doorState';
import { createFrontState } from './play/frontState';
import { DOOR_H } from './plan/constants';
import { doorHinge } from './fit/fronts';
import type { Drive } from './play/drive';
import type { Routes } from './play/routes';
import type { ContextWorld } from './context/types';
import type { FlatLabels } from './context/load';
import { mountWhereLabel } from './ui/whereAmI';
import { mountNavDock } from './ui/navDock';

/** Typing in a form field must not switch looks or doors. */
function isEditable(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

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

async function main(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  const viewer = canvas ? await createViewer(canvas, UNIT8) : null;
  if (!viewer) {
    showMessage(NO_3D);
    return;
  }

  const storage = browserStorage();
  const { lib, warning } = loadLibrary(storage);
  const store = createStore(lib.layouts[lib.active]!);
  const stage = viewer.dom.parentElement ?? document.body;
  if (warning) showBanner(stage, warning);
  const shell = buildShell(UNIT8, store.get(), viewer.requestRender);
  viewer.scene.add(shell.root);
  setSun(store.get().sunAngle);

  const world = buildFitWorld(UNIT8);

  // ---- the complete floor (lazy chunks): the corridor, the other flats, the lifts and stairs
  let context: ContextWorld | null = null;
  let flatLabels: FlatLabels = {};
  try {
    const [{ loadContext, loadFlatLabels }, { contextWorld }, { buildContextShell }] = await Promise.all([
      import('./context/load'),
      import('./context/world'),
      import('./context/shell'),
    ]);
    const s = await loadContext();
    context = contextWorld(s, UNIT8);
    viewer.scene.add(buildContextShell(s).root);
    // the real shell replaces the neighbouring footprints
    shell.setContextVisible(false);
    // Walk crosses the whole floor: the floor's walls, and no flat outline
    viewer.setWalkWorld({ solids: context.solids.flatMap((x) => x.polys), outline: false });
    flatLabels = await loadFlatLabels();
  } catch (err) {
    console.error('planner: the complete floor did not load', err);
  }
  const furniture = createFurniture(viewer);

  // ---- looks: Day / Evening (kept apart from layouts, not part of undo)
  let mood: Mood = loadMood(storage);
  const moodSubs = new Set<(m: Mood) => void>();
  const moodCtx = () => ({ scene: viewer.scene, plan: UNIT8, layout: store.get(), requestRender: viewer.requestRender, renderer: viewer.renderer });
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

  // ---- doors and fronts: session state, animated under a viewer hold
  const doors = createDoorState(UNIT8, viewer);
  const fronts = createFrontState(viewer);
  // pieces (and their open fronts) and the walls hide a leaf behind them from the pointer
  const leaves = createDoorLeaves(viewer, UNIT8, doors, () => [shell.walls, ...furniture.root.children]);
  // Walk collides with every leaf, fully open ones too (they stand in the room)
  const syncWalkLeaves = () => viewer.setWalkSolids(doors.leaves(UNIT8).flatMap((s) => s.polys));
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
  const measure = createMeasure(viewer, UNIT8, store, labelRoot);
  viewer.scene.add(furniture.root, overlays.root, measure.root);
  const toggleDoor = (id: string) => {
    const { stoppedAt, blocker } = doors.toggle(id, store.get().pieces);
    if (stoppedAt === null) return;
    const h = doorHinge(UNIT8, id);
    const at = h ? { x: h.hinge.x + (h.open.x * h.width) / 2, z: h.hinge.z + (h.open.z * h.width) / 2, y: DOOR_H } : { x: 0, z: 0, y: DOOR_H };
    overlays.flash(`${roomName(UNIT8, id)} door can only open ${stoppedAt}°`, at, blocker ? [blocker] : []);
  };
  // a leaf held short by the drive car says so, as one held by a piece does
  doors.onStop((id, a) => {
    const h = doorHinge(UNIT8, id);
    const at = h ? { x: h.hinge.x + (h.open.x * h.width) / 2, z: h.hinge.z + (h.open.z * h.width) / 2, y: DOOR_H } : { x: 0, z: 0, y: DOOR_H };
    overlays.flash(`${roomName(UNIT8, id)} door stops at the car (${Math.round(a)}°)`, at, []);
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
  let drive: Drive | null = null;
  // where-am-I, top centre: the walker's room in Walk, the car's while driving
  const where = mountWhereLabel(stage, UNIT8, () => context?.shell.areas ?? [], () => flatLabels);
  // after every drawn frame: the walker or the car moved, or the view changed
  viewer.onRender(() => {
    if (viewer.view() === 'walk') {
      const c = viewer.camera().position;
      where.show({ x: c.x * 1000, z: c.z * 1000 });
    } else where.show(drive?.enabled() ? drive.pose() : null);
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
          context,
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
      ([d, m]) => (routes = m.createRoutes({ viewer, store, world, drive: d, doors, fronts, panel: body, pointer, beforePick: measure.clear, context })),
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
  const movingDay = context
    ? (body: HTMLElement, id: string) =>
        void openRoutes(body).then((r) => r?.movingDay(id).catch((err: unknown) => console.error('planner: moving day failed', err)))
    : undefined;

  const picker = attachWallPicker(viewer, shell, furniture, measure);
  const panel = document.getElementById('panel');
  const layouts = mountLayouts({ viewer, store, storage, library: lib, bannerHost: stage });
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
  if (panel) mountPanel(panel, { viewer, shell, store, world, pointer, measure, picker, top: [layouts], mood: moodControl, fronts, drive: driveControl, routes: (b) => void openRoutes(b), movingDay });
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
      const id = nearestDoor(UNIT8, { x: cam.position.x * 1000, z: cam.position.z * 1000 }, { x: fwd.x, z: fwd.z });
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
      context,
    };
    console.info(`planner: ${viewer.isWebGPU ? 'WebGPU' : 'WebGL2'} backend, ${viewer.tier} tier`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  showMessage(NO_3D);
});
