/**
 * Draw calls on the whole floor in Orbit with all of it in view, counted as the worst case (no
 * frustum culling): every visible mesh of the shell, the core, the door leaves and the furniture
 * is one draw per material, and the sun's shadow pass draws each shadow caster once more. The
 * overlays, the wall highlight and the evening light discs add at most EXTRA. The browser's
 * figure is DEV `window.__plannerStats.drawCalls`.
 */
import { describe, expect, it } from 'vitest';
import type { Mesh, Object3D } from 'three/webgpu';
import { FLOOR } from '../src/plan/floor';
import { defaultLayout } from '../src/layout/defaults';
import type { Piece } from '../src/layout/types';
import { buildShell } from '../src/render/shell';
import { buildCore } from '../src/render/core';
import { createDoorState } from '../src/play/doorState';
import { createDoorLeaves } from '../src/render/doors';
import { createFurniture } from '../src/render/furniture';
import type { Viewer } from '../src/render/renderer';

const EXTRA = 4;

function draws(roots: Object3D[]): { main: number; shadow: number } {
  let main = 0;
  let shadow = 0;
  for (const r of roots)
    r.traverseVisible((o) => {
      const m = o as Mesh;
      if (!m.isMesh && !(o as { isLine?: boolean }).isLine) return;
      const n = Array.isArray(m.material) ? m.material.length : 1;
      main += n;
      if (m.castShadow) shadow += n;
    });
  return { main, shadow };
}

const viewer = {
  requestRender() {},
  dom: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
  camera: () => null,
} as unknown as Viewer;

/** An owner-sized layout: six pieces, each with a front, all opened (hinged and drawers add a mesh). */
function sixPieces(): Piece[] {
  const kinds = ['hinged', 'sliding', 'drawers'] as const;
  return Array.from({ length: 6 }, (_, i) => ({
    id: `p${i}`,
    name: `Piece ${i}`,
    shape: 'box' as const,
    w: 1200,
    d: 600,
    h: 1800,
    color: ['#888888', '#aa7744', '#334455'][i % 3]!,
    material: (['wood', 'fabric', 'metal'] as const)[i % 3],
    x: 3000 + i * 400,
    z: 5000,
    rot: 0,
    elevation: 0,
    locked: false,
    front: { kind: kinds[i % 3]! },
  }));
}

describe('draw calls on the whole floor', () => {
  it('stay under 150 in Orbit with a six-piece layout, shadow pass included', () => {
    const layout = { ...defaultLayout('A', FLOOR), pieces: sixPieces() };
    const shell = buildShell(FLOOR, layout);
    const core = buildCore(FLOOR);
    const leaves = createDoorLeaves(viewer, FLOOR, createDoorState(FLOOR));
    const furniture = createFurniture(viewer);
    furniture.syncFurniture(layout);
    furniture.syncFronts(layout, () => 1);
    const parts = {
      shell: draws([shell.root]),
      core: draws([core.root]),
      leaves: draws([leaves.root]),
      furniture: draws([furniture.root]),
    };
    const d = draws([shell.root, core.root, leaves.root, furniture.root]);
    const total = d.main + d.shadow + EXTRA;
    (globalThis as { process?: { stdout: { write(s: string): void } } }).process?.stdout.write(`\ndraw calls (worst case): ${JSON.stringify({ ...parts, extra: EXTRA, total })}\n`);
    expect(parts.furniture.main).toBeGreaterThan(6);
    expect(total).toBeLessThan(150);
  });
});
