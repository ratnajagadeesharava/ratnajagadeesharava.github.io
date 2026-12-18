import { describe, expect, it, vi } from 'vitest';
import type { BufferAttribute } from 'three/webgpu';
import { defaultLayout, FLOOR_TINT } from '../src/layout/defaults';
import { FLOOR } from '../src/plan/floor';
import { pointInPolygon } from '../src/plan/derive';
import type { Vec2 } from '../src/plan/types';
import { floorFinishOf } from '../src/render/floors';
import { UNIT8 } from '../src/plan/unit8';
import { buildShell, darker } from '../src/render/shell';
import { Box3, Color, type Mesh, type MeshStandardNodeMaterial, type Object3D } from 'three/webgpu';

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

// ---- the whole floor: floors merged by finish, nothing over the open-to-sky voids

describe('buildShell on FLOOR', () => {
  const floorMeshes = (root: Object3D) => {
    const out: Mesh[] = [];
    root.traverse((o) => {
      if ((o as Mesh).isMesh && o.name.startsWith('floors:')) out.push(o as Mesh);
    });
    return out;
  };
  /** Does a horizontal mesh's triangle cover plan point p (mm)? */
  const covers = (m: Mesh, p: Vec2) => {
    const pos = m.geometry.getAttribute('position');
    const idx = m.geometry.getIndex();
    const n = idx ? idx.count : pos.count;
    const v = (k: number) => {
      const i = idx ? idx.getX(k) : k;
      return { x: pos.getX(i) * 1000, z: pos.getZ(i) * 1000 };
    };
    for (let t = 0; t < n; t += 3) if (pointInPolygon(p, [v(t), v(t + 1), v(t + 2)])) return true;
    return false;
  };
  const voids = FLOOR.core.filter((o) => o.kind === 'void');
  /** A point well inside each void (its bounding box centre is inside for these). */
  const inVoid = voids.map((o) => {
    const xs = o.poly.map((p) => p.x);
    const zs = o.poly.map((p) => p.z);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: Math.min(...zs) + 300 };
  });

  it('draws every room floor in at most 10 meshes', () => {
    const shell = buildShell(FLOOR, defaultLayout('A', FLOOR));
    const ms = floorMeshes(shell.root);
    expect(ms.length).toBeGreaterThan(0);
    expect(ms.length).toBeLessThanOrEqual(10);
    // every room is in exactly one of them
    const ids = ms.flatMap((m) => m.userData.rooms as string[]);
    expect(ids.sort()).toEqual(FLOOR.rooms.map((r) => r.id).sort());
  });

  it('has no floor, ceiling or plinth over an open-to-sky void', () => {
    expect(voids).toHaveLength(2);
    const shell = buildShell(FLOOR, defaultLayout('A', FLOOR));
    inVoid.forEach((p, i) => expect(pointInPolygon(p, voids[i]!.poly)).toBe(true));
    const flat = [...floorMeshes(shell.root), shell.root.getObjectByName('ceiling') as Mesh];
    for (const m of flat) for (const p of inVoid) expect(covers(m, p), m.name).toBe(false);
    // the plinth's top face
    const plinth = shell.root.getObjectByName('plinth') as Mesh;
    for (const p of inVoid) expect(covers(plinth, p)).toBe(false);
    // ... but they still cover the rooms
    const kitchen = FLOOR.rooms.find((r) => r.id === 'kitchen')!;
    const k = { x: (kitchen.poly[0]!.x + kitchen.poly[2]!.x) / 2, z: (kitchen.poly[0]!.z + kitchen.poly[2]!.z) / 2 };
    expect(covers(shell.root.getObjectByName('ceiling') as Mesh, k)).toBe(true);
  });

  it('a new floor moves only that room, rebuilding only the groups it left and joined', () => {
    const onChange = vi.fn();
    const shell = buildShell(FLOOR, defaultLayout('A', FLOOR), onChange);
    const before = floorMeshes(shell.root);
    const wood = before.find((m) => (m.userData.rooms as string[]).includes('master'))!;
    const untouched = before.filter((m) => m !== wood);
    const geos = new Map(untouched.map((m) => [m, m.geometry]));
    shell.setFloor('master', 'marble', '#123456');
    expect(onChange).toHaveBeenCalledTimes(1);
    const after = floorMeshes(shell.root);
    const now = after.find((m) => (m.userData.rooms as string[]).includes('master'))!;
    expect(now).not.toBe(wood);
    expect(now.userData.rooms).toEqual(['master']);
    expect(floorFinishOf(now.material as MeshStandardNodeMaterial)).toBe('marble');
    expect((wood.userData.rooms as string[]).includes('master')).toBe(false);
    for (const [m, g] of geos) expect(m.geometry).toBe(g);
    expect(after.length).toBe(before.length + 1);
    // back to its own: the one-room group goes away
    shell.setFloor('master', 'wood', FLOOR_TINT.wood);
    expect(floorMeshes(shell.root).length).toBe(before.length);
    expect(floorMeshes(shell.root).find((m) => (m.userData.rooms as string[]).includes('master'))).toBe(wood);
  });

  it("a room alone in its group that only changes tint is retinted in place, not rebuilt", () => {
    const shell = buildShell(FLOOR, defaultLayout('A', FLOOR));
    shell.setFloor('master', 'marble', '#123456');
    const own = floorMeshes(shell.root).find((m) => (m.userData.rooms as string[]).includes('master'))!;
    const geo = own.geometry;
    const mat = own.material as MeshStandardNodeMaterial;
    const count = floorMeshes(shell.root).length;
    shell.setFloor('master', 'marble', '#654321');
    const now = floorMeshes(shell.root).find((m) => (m.userData.rooms as string[]).includes('master'))!;
    expect(now).toBe(own);
    expect(now.geometry).toBe(geo);
    expect(now.material).toBe(mat);
    expect(now.name).toBe('floors:marble:#654321');
    expect(floorMeshes(shell.root).length).toBe(count);
    const tint = (mat.userData as { tint: { value: Color } }).tint.value;
    expect(tint.getHexString()).toBe(new Color('#654321').getHexString());
    // and a later room with that finish and tint joins it
    shell.setFloor('kitchen', 'marble', '#654321');
    expect(now.userData.rooms).toEqual(expect.arrayContaining(['master', 'kitchen']));
    expect(floorMeshes(shell.root).length).toBe(count);
  });
});
