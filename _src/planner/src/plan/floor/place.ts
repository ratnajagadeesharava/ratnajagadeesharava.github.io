/**
 * Placing a flat's plan elsewhere on the floor.
 *
 * `placeFlat` copies a plan fragment (any Plan, e.g. UNIT8 or a traced smaller flat), optionally
 * rearranged as the brochure draws the flat's twins, then prefixes every id with the new flat's
 * id and moves every point. Ids inside the source (`living`, `left-living`, `door-main`, …) stay
 * recognisable after the prefix, so a flat's own drawing differences can be patched by id.
 *
 * Options, applied in the source's frame before the move:
 * - `swapLiving`: the living row's entry and balcony change sides (the flats across the
 *   corridor). The entry wall (the wall of the source's main door) moves onto the outer wall
 *   line on the balcony side, and the balcony wall (the wall of the French door in that row)
 *   moves to the mirrored place on the entry side, with the balcony mirrored outside it. Their
 *   openings keep their offsets and swings. This is `typeA(…, 'right')` in src/context/floor.ts.
 * - `topBalcony`: a balcony over Bedroom-II (room `bed2`) beyond its top outer wall, the full
 *   width of the room, with a French door centred on that wall.
 */
import { DOOR_H } from '../constants';
import { flatOutline } from '../derive';
import type { Opening, Plan, Room, RoomId, Slab, Vec2, Wall } from '../types';

export interface PlaceOptions {
  /** New flat id; every id in the fragment becomes `${id}-${old id}`. */
  id: string;
  /** The flat's number on the drawing. */
  number: number;
  /** Move, mm. */
  dx: number;
  dz: number;
  swapLiving?: boolean;
  topBalcony?: boolean;
}

/** The top balcony: 10'11" x 3'11", as drawn over Bedroom-II. */
export const TOP_BALCONY = { w: 3327, d: 1194 };
/** The French door from Bedroom-II to the top balcony (read off the drawing). */
export const TOP_FRENCH_W = 2000;

const EPS = 1;
const near = (a: number, b: number, tol = EPS) => Math.abs(a - b) <= tol;
const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];
const bbox = (poly: Vec2[]) => {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
};
const isVertical = (w: Wall) => near(w.a.x, w.b.x);
const isHorizontal = (w: Wall) => near(w.a.z, w.b.z);
const wallLen = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z);
const clone = (p: Plan): Plan => structuredClone(p);

export function placeFlat(src: Plan, o: PlaceOptions): Plan {
  let p = clone(src);
  const entry = p.flats[0]?.entry ?? 'door-main';
  if (o.swapLiving) swapLivingRow(p, entry);
  if (o.topBalcony) addTopBalcony(p);

  const P = (s: string) => `${o.id}-${s}`;
  const R = (s: string) => P(s) as RoomId;
  const m = (q: Vec2): Vec2 => v(q.x + o.dx, q.z + o.dz);
  const rooms: Room[] = p.rooms.map((r) => ({ ...r, id: R(r.id), poly: r.poly.map(m), flat: o.id }));
  const walls: Wall[] = p.walls.map((w) => ({ ...w, id: P(w.id), a: m(w.a), b: m(w.b) }));
  const openings: Opening[] = p.openings.map((q) => {
    const out: Opening = { ...q, id: P(q.id), wallId: P(q.wallId) };
    if (q.swing) out.swing = { hinge: q.swing.hinge, into: R(q.swing.into) };
    return out;
  });
  const obstacles = p.obstacles.map((b) => ({ ...b, id: P(b.id), room: R(b.room), poly: b.poly.map(m) }));
  const slabs: Slab[] = p.slabs.map((s) => ({ ...s, id: P(s.id), poly: s.poly.map(m) }));
  p = { rooms, walls, openings, obstacles, slabs, context: [], ceiling: p.ceiling, flats: [], core: [] };
  p.flats = [{ id: o.id, number: o.number, poly: flatOutline(p), entry: P(entry) }];
  return p;
}

/** Mutates p: the living row's entry and balcony change sides (see the file comment). */
function swapLivingRow(p: Plan, entryId: string): void {
  const door = p.openings.find((q) => q.id === entryId);
  const E = door && p.walls.find((w) => w.id === door.wallId);
  if (!E || !isVertical(E)) throw new Error(`swapLiving: no vertical entry wall for ${entryId}`);
  const rowT = Math.min(E.a.z, E.b.z);
  const rowB = Math.max(E.a.z, E.b.z);
  const B = p.openings
    .filter((q) => q.kind === 'french')
    .map((q) => p.walls.find((w) => w.id === q.wallId)!)
    .find((w) => isVertical(w) && Math.min(w.a.z, w.b.z) < rowB && Math.max(w.a.z, w.b.z) > rowT);
  if (!B) throw new Error('swapLiving: no balcony wall (a French door) in the living row');
  const xL = E.a.x;
  const xB = B.a.x;
  const dir = Math.sign(xB - xL);
  // the outer wall line on the balcony side: the nearest vertical exterior wall past the balcony wall
  // that meets the row (the rooms above and below the recess)
  const outer = p.walls.filter(
    (w) =>
      w !== E &&
      w !== B &&
      w.exterior &&
      isVertical(w) &&
      dir * (w.a.x - xB) > EPS &&
      Math.min(w.a.z, w.b.z) <= rowB + E.thickness &&
      Math.max(w.a.z, w.b.z) >= rowT - E.thickness,
  );
  if (!outer.length) throw new Error('swapLiving: no outer wall beyond the balcony');
  const xR = outer.map((w) => w.a.x).sort((a, b) => dir * (a - b))[0]!;
  const mirror = (x: number) => xL + xR - x;
  const xB2 = mirror(xB);
  const entryFace = xL + (dir * E.thickness) / 2;
  const balcFace = xB - (dir * B.thickness) / 2;
  const shift = xB2 + (dir * B.thickness) / 2 - entryFace;
  const inRow = (z: number) => z >= rowT - EPS && z <= rowB + EPS;
  const between = (x: number, a: number, b: number) => x >= Math.min(a, b) - EPS && x <= Math.max(a, b) + EPS;

  // the living room: the room holding the middle of the row between the entry and the balcony wall
  const mid = v((entryFace + balcFace) / 2, (rowT + rowB) / 2);
  const living = p.rooms.find((r) => {
    const b = bbox(r.poly);
    return between(mid.x, b.x0, b.x1) && between(mid.z, b.z0, b.z1);
  });
  // horizontal walls on the row's two lines
  const onRow = p.walls.filter((w) => w !== E && w !== B && isHorizontal(w) && (near(w.a.z, rowT) || near(w.a.z, rowB)));
  const caps = onRow.filter((w) => {
    const lo = Math.min(w.a.x, w.b.x);
    const hi = Math.max(w.a.x, w.b.x);
    // the recess caps: reach past the balcony wall towards the outer line
    return between(xB, lo, hi) && (dir > 0 ? hi > xB + EPS : lo < xB - EPS);
  });
  // balcony rooms and slabs: past the balcony wall, in the row
  const pastB = (poly: Vec2[]) => {
    const b = bbox(poly);
    return inRow((b.z0 + b.z1) / 2) && poly.every((q) => dir * (q.x - xB) >= -EPS);
  };

  E.a = v(xR, E.a.z);
  E.b = v(xR, E.b.z);
  B.a = v(xB2, B.a.z);
  B.b = v(xB2, B.b.z);
  // openings on a moved wall keep their place (or their mirrored place on a recess cap)
  const at = (w: Wall, q: Opening) => {
    const l = wallLen(w);
    return v(w.a.x + ((w.b.x - w.a.x) * q.offset) / l, w.a.z + ((w.b.z - w.a.z) * q.offset) / l);
  };
  const along = (w: Wall, c: Vec2) => {
    const l = wallLen(w);
    return ((c.x - w.a.x) * (w.b.x - w.a.x) + (c.z - w.a.z) * (w.b.z - w.a.z)) / l;
  };
  const move = (w: Wall, a: Vec2, b: Vec2, place: (c: Vec2) => Vec2, flipHinge: boolean) => {
    const qs = p.openings.filter((x) => x.wallId === w.id).map((q) => ({ q, c: place(at(w, q)) }));
    w.a = a;
    w.b = b;
    for (const { q, c } of qs) {
      q.offset = along(w, c);
      if (flipHinge && q.swing) q.swing = { ...q.swing, hinge: q.swing.hinge === 'start' ? 'end' : 'start' };
    }
  };
  const clamp = (x: number) => (dir > 0 ? Math.min(Math.max(x, xL), xB2) : Math.max(Math.min(x, xL), xB2));
  for (const w of caps) {
    // mirrored over the recess on the entry side; ends swapped so the wall keeps its direction
    const a = v(clamp(mirror(w.b.x)), w.b.z);
    const b = v(clamp(mirror(w.a.x)), w.a.z);
    move(w, a, b, (c) => v(mirror(c.x), c.z), true);
  }
  for (const w of onRow.filter((x) => !caps.includes(x))) {
    // an end on the entry line now stops at the moved balcony wall; one on the old balcony line runs on to the outer line
    const end = (q: Vec2) => (near(q.x, xL) ? v(xB2, q.z) : near(q.x, xB) ? v(xR, q.z) : q);
    move(w, end(w.a), end(w.b), (c) => c, false);
  }
  if (living) {
    living.poly = living.poly.map((q) =>
      near(q.x, entryFace) ? v(q.x + shift, q.z) : near(q.x, balcFace) ? v(xR - (dir * E.thickness) / 2, q.z) : q,
    );
    for (const ob of p.obstacles.filter((b) => b.room === living.id)) ob.poly = ob.poly.map((q) => v(q.x + shift, q.z));
  }
  const flip = (poly: Vec2[]) => poly.map((q) => v(mirror(q.x), q.z)).reverse();
  for (const r of p.rooms) if (r !== living && pastB(r.poly)) r.poly = flip(r.poly);
  for (const s of p.slabs) if (s.kind === 'balcony' && pastB(s.poly)) s.poly = flip(s.poly);
}

/** Mutates p: adds the top balcony over `bed2` with its French door. */
function addTopBalcony(p: Plan): void {
  const bed2 = p.rooms.find((r) => r.id === 'bed2');
  if (!bed2) throw new Error('topBalcony: no bed2 room');
  const b = bbox(bed2.poly);
  const cx = (b.x0 + b.x1) / 2;
  const W = p.walls.find(
    (w) =>
      w.exterior &&
      isHorizontal(w) &&
      near(w.a.z + w.thickness / 2, b.z0) &&
      cx > Math.min(w.a.x, w.b.x) &&
      cx < Math.max(w.a.x, w.b.x),
  );
  if (!W) throw new Error('topBalcony: no outer wall over bed2');
  const outerFace = W.a.z - W.thickness / 2;
  const poly = rect(b.x0, outerFace - TOP_BALCONY.d, b.x1, outerFace);
  p.rooms.push({
    id: 'balconyTop' as RoomId,
    name: 'Balcony',
    label: { a: TOP_BALCONY.w, b: TOP_BALCONY.d },
    poly,
    floor: 'wood',
    flat: bed2.flat,
  });
  p.slabs.push({ id: 'balconyTop', kind: 'balcony', poly: rect(b.x0, outerFace - TOP_BALCONY.d, b.x1, outerFace) });
  p.openings.push({
    id: 'french-top',
    wallId: W.id,
    kind: 'french',
    offset: Math.abs(cx - W.a.x),
    width: TOP_FRENCH_W,
    height: DOOR_H,
    sill: 0,
  });
}
