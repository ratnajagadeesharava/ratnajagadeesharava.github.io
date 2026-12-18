/**
 * Draw calls on the whole floor in Orbit with all of it in view: every visible mesh of the shell,
 * the core and the door leaves is one draw (one material each), and the sun's shadow pass draws
 * each shadow caster once more. Counted as the worst case (no frustum culling); the browser's
 * figure (DEV: window.__plannerStats.drawCalls) is at most this plus the empty-layout overlays.
 */
import { describe, expect, it } from 'vitest';
import type { Mesh, Object3D } from 'three/webgpu';
import { FLOOR } from '../src/plan/floor';
import { defaultLayout } from '../src/layout/defaults';
import { buildShell } from '../src/render/shell';
import { buildCore } from '../src/render/core';
import { createDoorState } from '../src/play/doorState';
import { createDoorLeaves } from '../src/render/doors';
import type { Viewer } from '../src/render/renderer';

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

describe('draw calls on the whole floor', () => {
  it('stay under 150 in Orbit, shadow pass included', () => {
    const shell = buildShell(FLOOR, defaultLayout('A', FLOOR));
    const core = buildCore(FLOOR);
    const leaves = createDoorLeaves({ requestRender() {} } as unknown as Viewer, FLOOR, createDoorState(FLOOR));
    const d = draws([shell.root, core.root, leaves.root]);
    expect(d.main + d.shadow).toBeLessThan(150);
  });
});
