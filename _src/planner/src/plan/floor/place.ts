/**
 * Placing a flat's plan elsewhere on the floor.
 *
 * `placeFlat` copies a plan fragment, optionally rearranged as the brochure draws the flat's
 * twins, then prefixes every id with the new flat's id and moves every point. Ids inside the
 * source (`living`, `left-living`, `door-main`, …) stay recognisable after the prefix, so a
 * flat's own drawing differences can be patched by id. Without options any Plan can be placed.
 *
 * The options assume a UNIT8-shaped fragment (UNIT8 itself, or one traced the same way):
 * - `swapLiving` (the flats across the corridor): needs the main door on a vertical wall
 *   (entry wall, on the left) and a French door on a vertical wall in the same row (balcony
 *   wall), with exterior walls on the outer line beyond the balcony. As `typeA(…, 'right')` in
 *   the earlier floor (test/fixtures/brochure-floor.ts) did, only the entry wall moves (onto that outer line) and the balcony
 *   wall moves (to its mirrored place near the old entry); every other wall stays where it is.
 *   Their openings keep their offsets and swings. The living room's row part follows the two
 *   walls, and the balcony room and slab are mirrored to the entry side.
 * - `topBalcony` (the far-end flats): needs a room `bed2` with an exterior wall along its top
 *   face; adds a balcony beyond that wall the room's full width, with a French door centred on it.
 */
import { DOOR_H } from '../constants';
import { flatOutline } from '../derive';
import type { Opening, Plan, Room, Slab, Vec2, Wall } from '../types';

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
const clone = (p: Plan): Plan => structuredClone(p);

export function placeFlat(src: Plan, o: PlaceOptions): Plan {
  let p = clone(src);
  const entry = p.flats[0]?.entry ?? 'door-main';
  if (o.swapLiving) swapLivingRow(p, entry);
  if (o.topBalcony) addTopBalcony(p);

  const P = (s: string) => `${o.id}-${s}`;
  const R = P;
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
  // the outer wall line on the balcony side: the nearest vertical exterior wall past the balcony
  // wall that meets the row (the rooms above and below the recess)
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
  const newEntrySide = xB2 + (dir * B.thickness) / 2;
  const newBalcSide = xR - (dir * E.thickness) / 2;
  const inRow = (z: number) => z >= rowT - EPS && z <= rowB + EPS;
  const between = (x: number, a: number, b: number) => x >= Math.min(a, b) - EPS && x <= Math.max(a, b) + EPS;

  // the living room: the room holding the middle of the row between the entry and the balcony wall
  const mid = v((entryFace + balcFace) / 2, (rowT + rowB) / 2);
  const living = p.rooms.find((r) => {
    const b = bbox(r.poly);
    return between(mid.x, b.x0, b.x1) && between(mid.z, b.z0, b.z1);
  });
  // balcony rooms and slabs: past the balcony wall, in the row
  const pastB = (poly: Vec2[]) => {
    const b = bbox(poly);
    return inRow((b.z0 + b.z1) / 2) && poly.every((q) => dir * (q.x - xB) >= -EPS);
  };
  const balconies = p.rooms.filter((r) => r !== living && pastB(r.poly));
  const balcSlabs = p.slabs.filter((s) => s.kind === 'balcony' && pastB(s.poly));

  // the two walls move; their openings keep offsets (same direction, same z)
  E.a = v(xR, E.a.z);
  E.b = v(xR, E.b.z);
  B.a = v(xB2, B.a.z);
  B.b = v(xB2, B.b.z);

  if (living) {
    // row vertices on the entry / balcony faces follow the moved walls; a vertex on the balcony
    // face outside the row (e.g. the open kitchen's threshold) stays, joined by a step on the row's face
    const rowZ = living.poly.filter((q) => inRow(q.z)).map((q) => q.z);
    const faceT = Math.min(...rowZ);
    const faceB = Math.max(...rowZ);
    const snap = (q: Vec2): Vec2 =>
      !inRow(q.z) ? q : near(q.x, entryFace) ? v(newEntrySide, q.z) : near(q.x, balcFace) ? v(newBalcSide, q.z) : q;
    const out: Vec2[] = [];
    const n = living.poly.length;
    for (let i = 0; i < n; i++) {
      const q = living.poly[i]!;
      const r = living.poly[(i + 1) % n]!;
      const sq = snap(q);
      const sr = snap(r);
      out.push(sq);
      // an edge that left its old line at one end only: step across on the row's face
      if (near(q.x, r.x) && !near(sq.x, sr.x)) {
        const zf = inRow(q.z) ? (r.z > q.z ? faceB : faceT) : q.z > r.z ? faceB : faceT;
        out.push(v(sq.x, zf), v(sr.x, zf));
      }
    }
    living.poly = out.filter((q, i) => {
      const prev = out[(i + out.length - 1) % out.length]!;
      return !(near(q.x, prev.x) && near(q.z, prev.z));
    });
    const shift = newEntrySide - entryFace;
    for (const ob of p.obstacles.filter((b) => b.room === living.id)) ob.poly = ob.poly.map((q) => v(q.x + shift, q.z));
  }
  const flip = (poly: Vec2[]) => poly.map((q) => v(mirror(q.x), q.z)).reverse();
  for (const r of balconies) r.poly = flip(r.poly);
  for (const s of balcSlabs) s.poly = flip(s.poly);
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
    id: 'balconyTop',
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
