/**
 * Flats 1, 4 and 5: the large flats of flat 8's type, each as its own drawing shows it.
 *
 * They are copies of UNIT8 (the drawing is not mirrored between columns) at the offsets
 * test/fixtures/brochure-floor.ts used: flat 1 = `sw`, 4 = `nw`, 5 = `ne`. Flats 1 and 4, across the
 * corridor, have the living row swapped; flats 4 and 5, at the far end, have the top balcony.
 * Everything else that their drawings show differently from flat 8 is patched below by id, in
 * the flat's own frame (UNIT8's coordinates before the move), with the values read off
 * reference/floor-plan.jpg at 19.05 mm per px.
 */
import type { Opening, Plan, Vec2, Wall } from '../types';
import { UNIT8 } from '../unit8';
import { placeFlat } from './place';

const K = 19.05;

// ---- flat 8's lines, read from UNIT8 ----------------------------------------------------
const box = (poly: Vec2[]) => {
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
};
const u8room = (id: string) => box(UNIT8.rooms.find((r) => r.id === id)!.poly);
const u8wall = (id: string) => UNIT8.walls.find((w) => w.id === id)!;
const u8open = (id: string) => UNIT8.openings.find((o) => o.id === id)!;
const toiletM = u8room('toiletM');
const kitchen = u8room('kitchen');
const foyer = u8room('foyer');
const LIV_B = u8room('balcony').z1;
const TOP = u8wall('top-bed1').a.z; // top wall centre line
const LEFT_A = u8wall('bot-master').a.x; // the bottom and top walls start at the outer corner
const X_T2_BED2 = u8wall('top-bed2').a.x;
const Z_LIV_B = u8wall('left-master').a.z;
const ledgeTop = box(UNIT8.slabs.find((s) => s.id === 'ledge-top')!.poly);
const ledgeBot = box(UNIT8.slabs.find((s) => s.id === 'ledge-bottom')!.poly);

// ---- patching a placed flat in its own frame ----------------------------------------------
function edit(f: Plan, id: string, dx: number, dz: number) {
  const P = (s: string) => `${id}-${s}`;
  const m = (x: number, z: number): Vec2 => ({ x: x + dx, z: z + dz });
  const rect = (x0: number, z0: number, x1: number, z1: number) => [m(x0, z0), m(x1, z0), m(x1, z1), m(x0, z1)];
  const wall = (w: string): Wall => {
    const found = f.walls.find((x) => x.id === P(w));
    if (!found) throw new Error(`no wall ${P(w)}`);
    return found;
  };
  const opening = (o: string): Opening => {
    const found = f.openings.find((x) => x.id === P(o));
    if (!found) throw new Error(`no opening ${P(o)}`);
    return found;
  };
  return {
    P,
    m,
    rect,
    wall,
    opening,
    room: (r: string) => f.rooms.find((x) => x.id === P(r))!,
    slab: (s: string) => f.slabs.find((x) => x.id === P(s))!,
    dropWall(w: string) {
      wall(w);
      f.walls = f.walls.filter((x) => x.id !== P(w));
      f.openings = f.openings.filter((o) => o.wallId !== P(w));
    },
    dropOpening(o: string) {
      opening(o);
      f.openings = f.openings.filter((x) => x.id !== P(o));
    },
    /** Moves (or adds) a window: centre `offset` mm along the wall from its a end. */
    window(o: string, w: string, offset: number, width: number) {
      const existing = f.openings.find((x) => x.id === P(o));
      const base = existing ?? { ...u8open('win-living'), id: P(o) };
      const next: Opening = { ...base, wallId: wall(w).id, offset, width };
      f.openings = existing ? f.openings.map((x) => (x === existing ? next : x)) : [...f.openings, next];
    },
  };
}
type Edit = ReturnType<typeof edit>;

/**
 * Flats 1 and 4 (across the corridor), as drawn: the kitchen is walled off from the living room
 * and opens off the lobby instead; Bedroom-I and the master bedroom have windows on the left
 * outer wall; the store and the kitchen have none.
 */
function acrossTheCorridor(e: Edit): void {
  // the wall over the kitchen runs from the master toilet's corner to the entry wall: the stub
  // runs on to the recess cap kept from flat 8 (which reaches the entry wall)
  const cap = e.wall('kit-top-balc');
  const stub = e.wall('stub');
  stub.b = { x: Math.min(cap.a.x, cap.b.x), z: stub.b.z };
  e.dropWall('tm-foyer-kit');
  // the living room is its label rectangle; the lobby reaches the kitchen
  const liv = box(e.room('living').poly);
  e.room('living').poly = [
    { x: liv.x0, z: liv.z0 },
    { x: liv.x1, z: liv.z0 },
    { x: liv.x1, z: e.m(0, LIV_B).z },
    { x: liv.x0, z: e.m(0, LIV_B).z },
  ];
  e.room('foyer').poly = [
    e.m(toiletM.x0, foyer.z0),
    e.m(toiletM.x1, foyer.z0),
    e.m(toiletM.x1, kitchen.z0),
    e.m(kitchen.x0, kitchen.z0),
    e.m(kitchen.x0, foyer.z1),
    e.m(toiletM.x0, foyer.z1),
  ];
  // Bedroom-I's window on the left wall, where flat 8's Bedroom-II window is on the right
  e.window('win-bed1', 'left-bed1', u8open('win-bed2').offset, 1500);
  // the master bedroom: a window on the left wall (centre z 7500) and a narrower one at the bottom (centre x 3815)
  e.window('win-master-side', 'left-master', 7500 - Z_LIV_B, 1200);
  e.window('win-master', 'bot-master', 3815 - LEFT_A, 900);
  e.dropOpening('win-store');
  e.dropOpening('win-kitchen');
}

/** Flats 4 and 5 (the far end): the ledges run over the toilets only, and under the master bedroom too. */
function farEndLedges(e: Edit): void {
  e.slab('ledge-top').poly = e.rect(3420, ledgeTop.z0, ledgeTop.x1, ledgeTop.z1);
  e.slab('ledge-bottom').poly = e.rect(1660, ledgeBot.z0, ledgeBot.x1, ledgeBot.z1);
}

function flat(
  id: string,
  number: number,
  dx: number,
  dz: number,
  opts: { swapLiving?: boolean; topBalcony?: boolean },
  patch: (e: Edit) => void,
): Plan {
  const f = placeFlat(UNIT8, { id, number, dx, dz, ...opts });
  patch(edit(f, id, dx, dz));
  return f;
}

/** Flat 1: across the corridor from flat 8, same row. */
export const FLAT1: Plan = flat('f1', 1, (51 - 916) * K, 0, { swapLiving: true }, (e) => {
  acrossTheCorridor(e);
  // Bedroom-II's window is on the top wall (centre x 9030): its right wall backs onto the lift
  e.window('win-bed2', 'top-bed2', 9030 - X_T2_BED2, 1500);
  // the top ledge runs over the toilets and Bedroom-II
  e.slab('ledge-top').poly = e.rect(3420, ledgeTop.z0, 9955, ledgeTop.z1);
});

/** Flat 4: across the corridor from flat 5, at the far end. */
export const FLAT4: Plan = flat('f4', 4, (77.5 - 916) * K, (75 - 2129) * K, { swapLiving: true, topBalcony: true }, (e) => {
  acrossTheCorridor(e);
  // Bedroom-II opens onto the top balcony and has no window
  e.dropOpening('win-bed2');
  farEndLedges(e);
});

/** Flat 5: flat 8's column, at the far end. */
export const FLAT5: Plan = flat('f5', 5, 0, (75 - 2129) * K, { topBalcony: true }, (e) => {
  // Bedroom-I's window sits further left (centre x 1705)
  e.window('win-bed1', 'top-bed1', 1705 - LEFT_A, 1500);
  // Bedroom-II's window is narrower and lower (centre z 2081), beside the top balcony
  e.window('win-bed2', 'right-bed2', 2081 - TOP, 900);
  e.dropOpening('win-store');
  e.dropOpening('win-kitchen');
  farEndLedges(e);
});
