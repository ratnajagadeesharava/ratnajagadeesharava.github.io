import './styles.css';
import { defaultLayout } from './layout/defaults';
import { createStore } from './layout/store';
import { UNIT8 } from './plan/unit8';
import { createViewer, type View, type Viewer } from './render/renderer';
import { setSun } from './render/lights';
import { buildShell, type Shell } from './render/shell';
import { createFurniture } from './render/furniture';
import { createOverlays } from './render/overlays';
import { attachPointer } from './interact/pointer';
import { buildFitWorld } from './fit/fit';
import type { Piece } from './layout/types';

const NO_3D = "Your browser can't show 3D (needs WebGPU or WebGL2).";

function showMessage(text: string): void {
  const el = document.getElementById('message');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

/** Minimal Top / Orbit / Walk switcher; the full panel replaces it later. */
function mountViewSwitcher(root: HTMLElement, viewer: Viewer, shell: Shell, ceilingColor: () => string): void {
  const views: { id: View; label: string; disabled?: boolean }[] = [
    { id: 'top', label: 'Top' },
    { id: 'orbit', label: 'Orbit' },
    { id: 'walk', label: 'Walk', disabled: true },
  ];
  const buttons = views.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = v.label;
    b.dataset.view = v.id;
    if (v.disabled) {
      b.disabled = true;
      b.title = 'Coming soon';
    }
    b.addEventListener('click', async () => {
      await viewer.setView(v.id);
      sync();
    });
    root.append(b);
    return b;
  });
  const sync = () => {
    const cur = viewer.view();
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.view === cur));
    // the ceiling shows only when walking
    shell.setCeiling(ceilingColor(), cur === 'walk');
    viewer.requestRender();
  };
  sync();
}

async function main(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  const viewer = canvas ? await createViewer(canvas, UNIT8) : null;
  if (!viewer) {
    showMessage(NO_3D);
    return;
  }

  const store = createStore(defaultLayout());
  const shell = buildShell(UNIT8, store.get(), viewer.requestRender);
  viewer.scene.add(shell.root);
  setSun(store.get().sunAngle);

  const world = buildFitWorld(UNIT8);
  const furniture = createFurniture(viewer);
  const overlays = createOverlays(viewer, world, store.get, viewer.dom.parentElement ?? document.body);
  viewer.scene.add(furniture.root, overlays.root);
  const pointer = attachPointer({ viewer, store, world, furniture, overlays });
  furniture.syncFurniture(store.get());
  store.subscribe((l) => {
    furniture.syncFurniture(l);
    // while dragging only the dragged piece is re-checked; everything is on release
    if (pointer.dragging()) overlays.showFit(pointer.selected());
    else overlays.refreshAll();
  });
  overlays.refreshAll();

  const views = document.getElementById('views');
  if (views) mountViewSwitcher(views, viewer, shell, () => store.get().ceilingColor);
  viewer.requestRender();

  if (import.meta.env.DEV) {
    /** Temporary console helper until the panel's Add piece form exists. */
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
