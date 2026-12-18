import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../src/layout/store';
import { mountDrive, retryingLoad, type DriveControl, type PanelContext } from '../src/ui/panel';
import type { Drive } from '../src/play/drive';
import { installFakeDom, uninstallFakeDom, type FakeElement } from './fakeDom';
import { UNIT8 } from '../src/plan/unit8';
import { polygonArea, roomArea, wallFaces } from '../src/plan/derive';
import { defaultLayout, DEFAULT_WALL } from '../src/layout/defaults';
import type { Piece } from '../src/layout/types';
import { buildRoomGroups, footprintArea, formatArea, groupRoomsByFlat, roomOfPiece, roomsSignature, roomStats } from '../src/ui/rooms';
import type { Plan, Room } from '../src/plan/types';
import { facesInRoom, pushRecent, RECENT_MAX, shellChanges } from '../src/ui/paint';
import { measureCorners, snapToCorner, SNAP_MM } from '../src/interact/measure';
import { parseField } from '../src/ui/fields';
import { defaultRoom, roomCentre } from '../src/ui/addPiece';
import { F006 } from '../src/plan/f006';
import { FLOOR } from '../src/plan/floor/index';
import { defaultArm } from '../src/ui/pieceForm';
import { pointInPolygon } from '../src/plan/derive';
import { formatLength } from '../src/units/length';

const plan = UNIT8;
const living = plan.rooms.find((r) => r.id === 'living')!;
const xs = living.poly.map((p) => p.x);
const zs = living.poly.map((p) => p.z);
const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };

const livingObstacles = plan.obstacles.filter((o) => o.room === 'living').reduce((s, o) => s + Math.abs(polygonArea(o.poly)), 0);

const piece = (o: Partial<Piece>): Piece => ({
  id: 'p', name: 'Sofa', shape: 'box', w: 2134, d: 914, h: 838, color: '#888',
  x: centre.x, z: centre.z, rot: 0, elevation: 0, locked: false, ...o,
});

describe('room stats', () => {
  it('lists a piece in the room containing its centre and subtracts its footprint', () => {
    const l = { ...defaultLayout('Plan A', FLOOR), pieces: [piece({})] };
    const s = roomStats(plan, l).find((r) => r.id === 'living')!;
    expect(s.pieces.map((p) => p.id)).toEqual(['p']);
    expect(s.area).toBeCloseTo(roomArea(living));
    expect(s.free).toBeCloseTo(roomArea(living) - livingObstacles - 2134 * 914);
  });

  it('rugs do not take floor space', () => {
    const l = { ...defaultLayout('Plan A', FLOOR), pieces: [piece({ h: 8 })] };
    const s = roomStats(plan, l).find((r) => r.id === 'living')!;
    expect(s.pieces).toHaveLength(1);
    expect(s.free).toBeCloseTo(roomArea(living) - livingObstacles);
  });

  it('a piece straddling two rooms counts once, in the room holding its centre', () => {
    // centre just inside the living room's top edge, footprint crossing the wall above
    const minZ = Math.min(...zs);
    const p = piece({ z: minZ + 100, d: 600 });
    const l = { ...defaultLayout('Plan A', FLOOR), pieces: [p] };
    const stats = roomStats(plan, l);
    expect(roomOfPiece(plan, p)).toBe('living');
    expect(stats.filter((s) => s.pieces.length).map((s) => s.id)).toEqual(['living']);
  });

  it('obstacles come off the free area, which never goes negative', () => {
    const kitchen = plan.obstacles.find((o) => o.room === 'kitchen');
    const stats = roomStats(plan, defaultLayout('Plan A', FLOOR));
    if (kitchen) {
      const s = stats.find((r) => r.id === 'kitchen')!;
      expect(s.free).toBeLessThan(s.area);
    }
    const huge = piece({ w: 11000, d: 11000 });
    const s2 = roomStats(plan, { ...defaultLayout('Plan A', FLOOR), pieces: [huge] }).find((r) => r.id === 'living')!;
    expect(s2.free).toBe(0);
  });

  it('an L-shape footprint is both of its parts', () => {
    expect(footprintArea(piece({ shape: 'lshape', w: 3000, d: 1600, arm: { w: 900, d: 700 } }))).toBeCloseTo(3000 * 900 + 900 * 700);
  });

  it('formats areas in both units, the chosen one first', () => {
    const a = 304.8 * 304.8 * 100;
    expect(formatArea(a, 'imperial')).toBe('100 sq ft · 9.3 m²');
    expect(formatArea(a, 'metric')).toBe('9.3 m² · 100 sq ft');
  });
});

describe('rooms list signature', () => {
  const base = { ...defaultLayout('Plan A', FLOOR), pieces: [piece({})] };
  const sig = roomsSignature(plan, base);

  it('is stable for the same content, and ignores selection-only changes', () => {
    expect(roomsSignature(plan, { ...base, pieces: [piece({})] })).toBe(sig);
    // selection lives outside the layout; a history-only copy or a sun change shows nothing new
    expect(roomsSignature(plan, { ...base, sunAngle: 10 })).toBe(sig);
  });

  it('changes on rename, recolour, a move to another room, a resize or a unit change', () => {
    const master = plan.rooms.find((r) => r.id === 'master')!;
    const mx = master.poly.map((p) => p.x);
    const mz = master.poly.map((p) => p.z);
    const inMaster = { x: (Math.min(...mx) + Math.max(...mx)) / 2, z: (Math.min(...mz) + Math.max(...mz)) / 2 };
    for (const l of [
      { ...base, pieces: [piece({ name: 'Couch' })] },
      { ...base, pieces: [piece({ color: '#123456' })] },
      { ...base, pieces: [piece(inMaster)] },
      { ...base, pieces: [piece({ w: 1800 })] },
      { ...base, units: 'metric' as const },
    ]) expect(roomsSignature(plan, l)).not.toBe(sig);
  });
});

describe('paint helpers', () => {
  it('recent colours: newest first, no duplicates, at most 8', () => {
    let r: string[] = [];
    for (let i = 0; i < 10; i++) r = pushRecent(r, `#00000${i}`);
    expect(r).toHaveLength(RECENT_MAX);
    expect(r[0]).toBe('#000009');
    r = pushRecent(r, '#000005');
    expect(r[0]).toBe('#000005');
    expect(r.filter((c) => c === '#000005')).toHaveLength(1);
    expect(pushRecent(r, '#2F4F4F')[0]).toBe('#2f4f4f');
    expect(pushRecent(r, 'red')).toEqual(r);
  });

  it('every face looking into the living room, and only those', () => {
    const faces = wallFaces(plan);
    const ids = facesInRoom(faces, 'living');
    expect(ids.length).toBeGreaterThan(3);
    for (const id of ids) expect(faces.find((f) => f.id === id)!.room).toBe('living');
  });

  it('shellChanges finds changed faces, ceiling and floors', () => {
    const a = defaultLayout('Plan A', FLOOR);
    expect(shellChanges(a, { ...a })).toEqual({ walls: [], ceiling: false, floors: [] });
    const id = Object.keys(a.wallColors)[0]!;
    const b = {
      ...a,
      wallColors: { ...a.wallColors, [id]: '#2f4f4f' },
      ceilingColor: '#eeeeee',
      floors: { ...a.floors, master: { finish: 'marble' as const, tint: '#e6e2da' } },
    };
    expect(shellChanges(a, b)).toEqual({ walls: [id], ceiling: true, floors: ['master'] });
    expect(a.wallColors[id]).toBe(DEFAULT_WALL);
  });
});

describe('measuring tape', () => {
  const corners = measureCorners(plan);

  it('snaps to a corner within 50 mm, not beyond', () => {
    const c = { x: Math.min(...xs), z: Math.min(...zs) };
    expect(snapToCorner({ x: c.x + 20, z: c.z + 10 }, corners)).toEqual(c);
    const far = { x: c.x + SNAP_MM + 5, z: c.z };
    expect(snapToCorner(far, corners)).not.toEqual(c);
    expect(snapToCorner({ x: 5000, z: 5000 }, [c])).toEqual({ x: 5000, z: 5000 });
  });

  it("the living room's long wall measures 33' 0\"", () => {
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const z = Math.min(...zs);
    const a = snapToCorner({ x: minX + 20, z: z + 20 }, corners);
    const b = snapToCorner({ x: maxX - 20, z: z + 20 }, corners);
    expect(formatLength(Math.hypot(b.x - a.x, b.z - a.z), 'imperial')).toBe(`33' 0"`);
  });
});

describe('form helpers', () => {
  it('elevation accepts 0; other lengths do not', () => {
    expect(parseField('0', 'imperial', true)).toBe(0);
    expect(parseField('0 cm', 'metric', true)).toBe(0);
    expect(parseField('0', 'imperial')).toBeNull();
    expect(parseField(`2'9"`, 'imperial')).toBe(838);
    expect(parseField('abc', 'imperial', true)).toBeNull();
  });

  it('a new piece goes inside its room', () => {
    for (const r of plan.rooms) expect(pointInPolygon(roomCentre(r.poly, r.poly[0]!), r.poly) || roomCentre(r.poly, r.poly[0]!) === r.poly[0]).toBe(true);
  });

  it('a default L-shape arm fits its piece', () => {
    const a = defaultArm(3000, 1600);
    expect(a.w).toBeLessThanOrEqual(3000);
    expect(a.d).toBeLessThan(1600);
  });
});

describe('Drive section (review)', () => {
  beforeEach(() => void installFakeDom());
  afterEach(() => uninstallFakeDom());

  const driveStub = (calls: [string | null, unknown][]) =>
    ({
      carry: (id: string | null, o?: unknown) => (calls.push([id, o]), true),
      enable() {},
      enabled: () => false,
      body: () => ({ key: 'person', w: 600, d: 450, h: 1700, label: 'Person' }),
      narrowest: () => null,
      setBody() {},
      onChange: () => () => {},
    }) as unknown as Drive;

  function mount(dc: DriveControl, pieces: Piece[], extra: Partial<PanelContext> = {}) {
    const store = createStore({ ...defaultLayout('Plan A', FLOOR), pieces });
    const ctx = {
      store,
      pointer: { selected: () => pieces[0]?.id ?? null },
      measure: { clear() {} },
      viewer: { view: () => 'top' },
      ...extra,
    } as unknown as PanelContext;
    const sec = mountDrive(dc, ctx);
    const root = sec.root as unknown as FakeElement;
    const button = (t: string) => root.all().find((e) => e.tagName === 'BUTTON' && e.textContent === t)!;
    return { root, button };
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('Carry selected piece carries a long piece lengthwise, like Moving day', async () => {
    const calls: [string | null, unknown][] = [];
    const d = driveStub(calls);
    const m = mount({ get: () => d, load: async () => d, onLoad() {} }, [piece({ id: 'p', w: 2000, d: 900 })]);
    m.button('Carry selected piece').click();
    await flush();
    expect(calls).toEqual([['p', { lengthwise: true }]]);
    // already long side first: as it stands
    const calls2: [string | null, unknown][] = [];
    const d2 = driveStub(calls2);
    const m2 = mount({ get: () => d2, load: async () => d2, onLoad() {} }, [piece({ id: 'q', w: 900, d: 2000 })]);
    m2.button('Carry selected piece').click();
    await flush();
    expect(calls2).toEqual([['q', { lengthwise: false }]]);
  });

  it('without a lift (the F006 page) there is no Moving day, and a note says why', () => {
    const d = driveStub([]);
    const note = 'Moving day needs the lift: it is on the whole-floor page.';
    const m = mount({ get: () => d, load: async () => d, onLoad() {} }, [piece({ id: 'p' })], { movingDayNote: note });
    expect(m.button('Moving day')).toBeUndefined();
    expect(m.root.all().some((e) => e.tagName === 'P' && e.textContent === note)).toBe(true);
    // the floor page (Moving day present) shows no note
    const m2 = mount({ get: () => d, load: async () => d, onLoad() {} }, [piece({ id: 'p' })]);
    expect(m2.root.all().some((e) => e.tagName === 'P' && e.textContent === note)).toBe(false);
  });

  it('a Drive that fails to load says so, and the next click tries again', async () => {
    const calls: [string | null, unknown][] = [];
    const d = driveStub(calls);
    let tries = 0;
    const load = retryingLoad(async () => {
      if (++tries === 1) throw new Error('chunk failed');
      return d;
    });
    const err = console.error;
    console.error = () => {};
    try {
      const m = mount({ get: () => null, load, onLoad() {} }, [piece({ id: 'p' })]);
      m.button('Carry selected piece').click();
      await flush();
      expect(m.root.textContent).toContain("Drive couldn't load. Try again.");
      m.button('Drive (C)').click();
      await flush();
      expect(tries).toBe(2);
      expect(m.root.textContent).not.toContain("couldn't load");
    } finally {
      console.error = err;
    }
  });
});

/** A tiny building: the owner's flat (8), flats 3 and 1 (listed out of order), a corridor room. */
function flatsPlan(): Plan {
  const sq = (x: number): Room['poly'] => [
    { x, z: 0 }, { x: x + 1000, z: 0 }, { x: x + 1000, z: 1000 }, { x, z: 1000 },
  ];
  const room = (id: string, flat: string | null, x: number): Room => ({
    id, name: id, label: null, poly: sq(x), floor: 'tile', flat,
  });
  return {
    ...UNIT8,
    rooms: [
      room('f3-bed', 'f3', 3000), room('own-living', 'own', 0), room('hall', null, 9000),
      room('f1-bed', 'f1', 5000), room('own-bed', 'own', 1000), room('f3-kitchen', 'f3', 4000),
    ],
    flats: [
      { id: 'f3', number: 3, poly: sq(3000), entry: 'd3' },
      { id: 'own', number: 8, poly: sq(0), entry: 'd8' },
      { id: 'f1', number: 1, poly: sq(5000), entry: 'd1' },
    ],
  };
}

describe('groupRoomsByFlat', () => {
  it('owner first, then flats by number, then the corridor and core', () => {
    const g = groupRoomsByFlat(flatsPlan());
    expect(g.map((x) => x.title)).toEqual(['Flat 8 (yours)', 'Flat 1', 'Flat 3', 'Corridor and core']);
    expect(g[0]!.rooms.map((r) => r.id)).toEqual(['own-living', 'own-bed']);
    expect(g[2]!.rooms.map((r) => r.id)).toEqual(['f3-bed', 'f3-kitchen']);
    expect(g[3]!.rooms.map((r) => r.id)).toEqual(['hall']);
  });

  it('with only UNIT8 there is one group, Flat 8 (yours), holding every room', () => {
    const g = groupRoomsByFlat(UNIT8);
    expect(g.map((x) => x.title)).toEqual(['Flat 8 (yours)']);
    expect(g[0]!.rooms).toEqual(UNIT8.rooms);
  });
});

describe('room groups in the rooms list', () => {
  beforeEach(() => void installFakeDom());
  afterEach(() => uninstallFakeDom());

  it('one <details> per flat, only the owner\'s open', () => {
    const p = flatsPlan();
    const list = buildRoomGroups(p, roomStats(p, defaultLayout('Plan A', FLOOR)), 'metric', () => {}) as unknown as FakeElement;
    const groups = list.all().filter((e) => e.tagName === 'DETAILS');
    expect(groups.length).toBe(4);
    expect(groups.map((d) => d.getAttribute('open') !== null)).toEqual([true, false, false, false]);
    expect(groups[0]!.querySelector('summary')!.textContent).toBe('Flat 8 (yours)');
  });

  it('UNIT8 alone: a single open group', () => {
    const list = buildRoomGroups(UNIT8, roomStats(UNIT8, defaultLayout('Plan A', FLOOR)), 'metric', () => {}) as unknown as FakeElement;
    const groups = list.all().filter((e) => e.tagName === 'DETAILS');
    expect(groups.length).toBe(1);
    expect(groups[0]!.getAttribute('open')).not.toBeNull();
  });
});

describe('group titles and the open group', () => {
  it("a flat's label is its title; the owner's group is open by its id", () => {
    const p = flatsPlan();
    const labelled = { ...p, flats: p.flats.map((f) => (f.id === 'f3' ? { ...f, label: 'F003' } : f)) };
    const g = groupRoomsByFlat(labelled);
    expect(g.map((x) => x.title)).toEqual(['Flat 8 (yours)', 'Flat 1', 'F003', 'Corridor and core']);
    expect(g.map((x) => x.open)).toEqual([true, false, false, false]);
  });

  it('F006 alone: one open group titled F006', () => {
    const g = groupRoomsByFlat(F006);
    expect(g.map((x) => [x.title, x.open])).toEqual([['F006', true]]);
  });

  it('the F006 page opens its single group in the rooms list', () => {
    installFakeDom();
    try {
      const list = buildRoomGroups(F006, roomStats(F006, defaultLayout('Plan A', FLOOR)), 'metric', () => {}) as unknown as FakeElement;
      const groups = list.all().filter((e) => e.tagName === 'DETAILS');
      expect(groups.map((d) => d.getAttribute('open') !== null)).toEqual([true]);
    } finally {
      uninstallFakeDom();
    }
  });
});

describe('add piece: the default room', () => {
  it('the room at the focus wins', () => {
    expect(defaultRoom(FLOOR, 'f3-kitchen', 'f1').id).toBe('f3-kitchen');
  });
  it("outside any room: the start-in flat's living room", () => {
    expect(defaultRoom(FLOOR, null, 'f3').id).toBe('f3-living');
    expect(defaultRoom(FLOOR, null, 'own').id).toBe('living');
    expect(defaultRoom(F006, null, 'f006').id).toBe('living');
  });
  it("no start flat (or an unknown one, or a stale room id): the plan's first room", () => {
    expect(defaultRoom(FLOOR, null, null).id).toBe(FLOOR.rooms[0]!.id);
    expect(defaultRoom(FLOOR, 'nope', 'nope').id).toBe(FLOOR.rooms[0]!.id);
  });
});
