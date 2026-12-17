import { describe, expect, it, vi } from 'vitest';
import type { BufferAttribute } from 'three/webgpu';
import { defaultLayout } from '../src/layout/defaults';
import { UNIT8 } from '../src/plan/unit8';
import { buildShell, darker } from '../src/render/shell';
import { Box3, Color, type Mesh } from 'three/webgpu';

describe('buildShell', () => {
  it('renders the neighbouring context as flat, opaque, shadowless footprints with an outline', () => {
    const onChange = vi.fn();
    const shell = buildShell(UNIT8, defaultLayout(), onChange);
    const ctx = shell.root.getObjectByName('context') as Mesh;
    const outline = shell.root.getObjectByName('context-outline')!;
    expect(ctx).toBeDefined();
    expect(outline).toBeDefined();
    const box = new Box3().setFromObject(ctx);
    expect(box.max.y - box.min.y).toBeLessThanOrEqual(0.02);
    expect(ctx.castShadow).toBe(false);
    expect((ctx.material as { transparent: boolean }).transparent).toBe(false);
    shell.setContextVisible(false);
    expect(ctx.visible).toBe(false);
    expect(outline.visible).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    shell.setContextVisible(true);
    expect(ctx.visible && outline.visible).toBe(true);
  });

  it('keeps every painted face pending until the next upload, and asks for a frame', () => {
    const onChange = vi.fn();
    const shell = buildShell(UNIT8, defaultLayout(), onChange);
    const attr = shell.walls.geometry.getAttribute('color') as BufferAttribute;
    attr.clearUpdateRanges();
    shell.setWallColor('left-living:L', '#2f4f4f');
    shell.setWallColor('top-bed1:R', '#aa3322');
    expect(attr.updateRanges).toHaveLength(2);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('maps triangles back to their face', () => {
    const shell = buildShell(UNIT8, defaultLayout());
    const attr = shell.walls.geometry.getAttribute('color') as BufferAttribute;
    const triangles = attr.count / 3;
    const ids = new Set<string>();
    for (let t = 0; t < triangles; t++) {
      const id = shell.faceOfTriangle(t);
      if (id) ids.add(id);
    }
    expect(ids.has('left-living:L')).toBe(true);
    expect(ids.size).toBe(UNIT8.walls.length * 2);
  });

  it('skirting takes its face colour, 10% darker, and follows a repaint', () => {
    expect(darker('#ffffff')).toBe('#e6e6e6');
    const shell = buildShell(UNIT8, defaultLayout());
    const attr = shell.walls.geometry.getAttribute('color') as BufferAttribute;
    const pos = shell.walls.geometry.getAttribute('position') as BufferAttribute;
    const has = (hex: string, below: number) => {
      const c = new Color(hex);
      for (let i = 0; i < attr.count; i++)
        if (pos.getY(i) <= below && Math.abs(attr.getX(i) - c.r) < 1e-4 && Math.abs(attr.getY(i) - c.g) < 1e-4 && Math.abs(attr.getZ(i) - c.b) < 1e-4) return true;
      return false;
    };
    shell.setWallColor('left-living:L', '#2f6f4f');
    // skirting tops out at 100 mm
    expect(has(darker('#2f6f4f'), 0.1 + 1e-6)).toBe(true);
    expect(has('#2f6f4f', 3)).toBe(true);
  });
});
