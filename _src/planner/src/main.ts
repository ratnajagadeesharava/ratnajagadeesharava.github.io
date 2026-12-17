import './styles.css';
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
import { mountPanel } from './ui/panel';
import { mountLayouts, showBanner } from './ui/layouts';
import { buildFitWorld } from './fit/fit';
import type { Piece } from './layout/types';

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
  const furniture = createFurniture(viewer);
  const labelRoot = viewer.dom.parentElement ?? document.body;
  const overlays = createOverlays(viewer, world, store.get, labelRoot);
  const measure = createMeasure(viewer, UNIT8, store, labelRoot);
  viewer.scene.add(furniture.root, overlays.root, measure.root);
  const pointer = attachPointer({ viewer, store, world, furniture, overlays });
  furniture.syncFurniture(store.get());
  store.subscribe((l) => {
    furniture.syncFurniture(l);
    // while dragging only the dragged piece is re-checked; everything is on release
    if (pointer.dragging()) overlays.showFit(pointer.selected());
    else overlays.refreshAll();
  });
  overlays.refreshAll();

  const picker = attachWallPicker(viewer, shell, furniture, measure);
  const panel = document.getElementById('panel');
  const layouts = mountLayouts({ viewer, store, storage, library: lib, bannerHost: stage });
  if (panel) mountPanel(panel, { viewer, shell, store, world, pointer, measure, picker, top: [layouts] });
  viewer.requestRender();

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
      addPiece,
      frames: () => viewer.frames(),
    };
    console.info(`planner: ${viewer.isWebGPU ? 'WebGPU' : 'WebGL2'} backend, ${viewer.tier} tier`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  showMessage(NO_3D);
});
