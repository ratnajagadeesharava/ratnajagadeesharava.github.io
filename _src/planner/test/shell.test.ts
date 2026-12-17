import { describe, expect, it, vi } from 'vitest';
import type { BufferAttribute } from 'three/webgpu';
import { defaultLayout } from '../src/layout/defaults';
import { UNIT8 } from '../src/plan/unit8';
import { buildShell } from '../src/render/shell';

describe('buildShell', () => {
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
});
