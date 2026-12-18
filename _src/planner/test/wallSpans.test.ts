import { describe, expect, it } from 'vitest';
import { flatOutline, pointInPolygon } from '../src/plan/derive';
import type { Plan, Vec2, Wall } from '../src/plan/types';
import { UNIT8 } from '../src/plan/unit8';
import { wallSpans } from '../src/plan/wallSpans';

const wall = (id: string, a: Vec2, b: Vec2, thickness = 200): Wall => ({ id, a, b, thickness, height: 2750, exterior: true });
const plan = (walls: Wall[]): Plan => ({ rooms: [], walls, openings: [], obstacles: [], slabs: [], context: [], ceiling: 2750, flats: [], core: [] });

/** The rectangle a wall's faces cover after spans, as a polygon. */
function spanRect(w: Wall, s0: number, s1: number): Vec2[] {
  const len = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
  const u = { x: (w.b.x - w.a.x) / len, z: (w.b.z - w.a.z) / len };
  const l = { x: u.z, z: -u.x };
  const h = w.thickness / 2;
  const at = (s: number, c: number) => ({ x: w.a.x + u.x * s + l.x * c, z: w.a.z + u.z * s + l.z * c });
  return [at(s0, -h), at(s1, -h), at(s1, h), at(s0, h)];
}

describe('wallSpans', () => {
  it('closes an L-corner: one wall runs to the far face with a cap, the other stops at the near face', () => {
    const p = plan([wall('a', { x: 0, z: 0 }, { x: 3000, z: 0 }), wall('b', { x: 0, z: 0 }, { x: 0, z: 3000 })]);
    const [a, b] = wallSpans(p);
    expect(a).toEqual({ s0: -100, s1: 3000, cap0: true, cap1: true });
    expect(b).toEqual({ s0: 100, s1: 3000, cap0: false, cap1: true });
  });

  it('stops a T at the through wall face, without a cap', () => {
    const p = plan([
      wall('a', { x: -2000, z: 0 }, { x: 2000, z: 0 }),
      wall('t', { x: 0, z: 0 }, { x: 0, z: 2000 }, 100),
    ]);
    const [a, t] = wallSpans(p);
    expect(a).toEqual({ s0: 0, s1: 4000, cap0: true, cap1: true });
    expect(t).toMatchObject({ s0: 100, cap0: false });
  });

  it('treats two collinear walls meeting a third as a through wall', () => {
    const p = plan([
      wall('a1', { x: -2000, z: 0 }, { x: 0, z: 0 }),
      wall('a2', { x: 0, z: 0 }, { x: 2000, z: 0 }),
      wall('t', { x: 0, z: 0 }, { x: 0, z: 2000 }, 100),
    ]);
    const [a1, a2, t] = wallSpans(p);
    expect(a1).toMatchObject({ s1: 2000, cap1: false });
    expect(a2).toMatchObject({ s0: 0, cap0: false });
    expect(t).toMatchObject({ s0: 100, cap0: false });
  });

  const spans = wallSpans(UNIT8);
  const rects = UNIT8.walls.map((w, i) => spanRect(w, spans[i]!.s0, spans[i]!.s1));

  it('covers every bit of the flat that is not a room floor (no corner notches)', () => {
    const fill = [...UNIT8.rooms.map((r) => r.poly), ...UNIT8.slabs.filter((s) => s.kind === 'balcony').map((s) => s.poly)];
    const outline = flatOutline(UNIT8);
    const miss: string[] = [];
    for (let x = -300; x < 12000; x += 10)
      for (let z = -300; z < 10400; z += 10) {
        const p = { x: x + 0.5, z: z + 0.5 };
        if (!pointInPolygon(p, outline) || fill.some((f) => pointInPolygon(p, f)) || rects.some((r) => pointInPolygon(p, r))) continue;
        miss.push(`${p.x},${p.z}`);
      }
    expect(miss).toEqual([]);
  });

  it('leaves no two walls overlapping (no buried or coplanar faces), except the 13 mm label-rounding jog', () => {
    const box = (r: Vec2[]) => ({
      x0: Math.min(...r.map((p) => p.x)),
      x1: Math.max(...r.map((p) => p.x)),
      z0: Math.min(...r.map((p) => p.z)),
      z1: Math.max(...r.map((p) => p.z)),
    });
    const boxes = rects.map(box);
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        if (ox > 0.5 && oz > 0.5) overlaps.push(`${UNIT8.walls[i]!.id}/${UNIT8.walls[j]!.id}`);
      }
    expect(overlaps).toEqual(['right-kitchen/right-utility']);
  });
});
