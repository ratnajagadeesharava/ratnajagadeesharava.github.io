import { describe, expect, it } from 'vitest';
import { FLOOR_TINT, defaultLayout, faceIds } from '../src/layout/defaults';
import { createStore } from '../src/layout/store';
import { exportLayout, importLayout, loadLibrary, saveLibrary, validateLayout } from '../src/layout/serialize';
import { MAX_LENGTH_MM } from '../src/units/length';
import fixtureV1 from './fixtures/layout-v1.json';
import fixtureV2 from './fixtures/layout-v2-own.json';
import { pointInPolygon, wallFaces } from '../src/plan/derive';
import { UNIT8 } from '../src/plan/unit8';
import { FLOOR } from '../src/plan/floor';
import { F006 } from '../src/plan/f006';
import type { Layout, Piece } from '../src/layout/types';

const piece = (o: Partial<Piece> = {}): Piece => ({
  id: 'a', name: 'Sofa', shape: 'box', w: 2000, d: 900, h: 800, color: '#888888',
  x: 1000, z: 1000, rot: 0, elevation: 0, locked: false, ...o,
});
const withPiece = (o: Partial<Piece> = {}): Layout => ({ ...defaultLayout('Plan A', FLOOR), pieces: [piece(o)] });

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

describe('defaultLayout', () => {
  it('has the contract defaults', () => {
    const l = defaultLayout('Plan A', FLOOR);
    expect(l.name).toBe('Plan A');
    expect(l.sunAngle).toBe(135);
    expect(l.units).toBe('imperial');
    expect(l.ceilingColor).toBe('#ffffff');
    expect(l.pieces).toEqual([]);
    expect(Object.values(l.wallColors).every((c) => c === '#f4f1ea')).toBe(true);
    expect(l.floors.living).toBeDefined();
  });
});

describe('store', () => {
  it('undo restores a deleted piece, redo re-deletes it', () => {
    const s = createStore(withPiece());
    s.set({ ...s.get(), pieces: [] });
    expect(s.get().pieces).toHaveLength(0);
    expect(s.undo()).toBe(true);
    expect(s.get().pieces).toHaveLength(1);
    expect(s.redo()).toBe(true);
    expect(s.get().pieces).toHaveLength(0);
    expect(s.redo()).toBe(false);
  });

  it('coalesces history:false sets into one undo step', () => {
    const s = createStore(withPiece());
    for (let i = 1; i <= 50; i++) s.set({ ...s.get(), pieces: [piece({ x: i })] }, { history: false });
    s.set({ ...s.get(), pieces: [piece({ x: 51 })] });
    expect(s.undo()).toBe(true);
    expect(s.get().pieces[0]!.x).toBe(1000);
    expect(s.undo()).toBe(false);
  });

  it('keeps at most 100 undo steps and notifies subscribers', () => {
    const s = createStore(defaultLayout('Plan A', FLOOR));
    let n = 0;
    const off = s.subscribe(() => n++);
    for (let i = 0; i < 120; i++) s.set({ ...s.get(), name: `n${i}` });
    off();
    s.set({ ...s.get(), name: 'x' });
    expect(n).toBe(120);
    let steps = 0;
    while (s.undo()) steps++;
    expect(steps).toBe(100);
  });
});

describe('loadLibrary', () => {
  it('handles non-JSON storage', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', '{not json');
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).not.toBeNull();
    expect(lib.layouts[lib.active]).toBeDefined();
  });
  it('drops invalid layouts with a warning', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', JSON.stringify({ layouts: { A: { pieces: 'x' } } }));
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).not.toBeNull();
    expect(lib.layouts.A!.pieces).toEqual([]);
  });
  it('a non-object layout is dropped, giving the default library', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', JSON.stringify({ layouts: { A: 5 } }));
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).not.toBeNull();
    expect(Object.keys(lib.layouts)).toEqual(['Plan A']);
  });
  it('migrates a version-less layout silently', () => {
    const st = new MemStorage();
    const { version: _v, ...old } = defaultLayout('Old', FLOOR);
    st.setItem('planner.v1', JSON.stringify({ active: 'Old', layouts: { Old: old } }));
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).toBeNull();
    expect(lib.layouts.Old!.version).toBe(2);
  });
  it('empty storage gives the default library; save then load round trips', () => {
    const st = new MemStorage();
    const first = loadLibrary(st, FLOOR);
    expect(first.warning).toBeNull();
    saveLibrary(st, first.lib);
    expect(loadLibrary(st, FLOOR).lib).toEqual(first.lib);
  });
});

describe('repair and robustness', () => {
  it('repairs cosmetic fields per field and re-ids duplicate pieces', () => {
    const v = validateLayout({
      ...defaultLayout('Plan A', FLOOR), ceilingColor: 'red', sunAngle: 'x', units: 'cubits', name: 5,
      floors: { living: { finish: 'lava', tint: 'z' } },
      wallColors: { 'w1:L': 'nope' },
      pieces: [piece({ id: 'a' }), piece({ id: 'a' }), 'junk'],
    }, FLOOR)!;
    expect(v.ceilingColor).toBe('#ffffff');
    expect(v.sunAngle).toBe(135);
    expect(v.units).toBe('imperial');
    expect(v.name).toBe('Plan A');
    expect(v.pieces).toHaveLength(2);
    expect(new Set(v.pieces.map((p) => p.id)).size).toBe(2);
  });
  it('backs up the raw string when it repaired something', () => {
    const st = new MemStorage();
    const raw = JSON.stringify({ layouts: { A: { pieces: 'x' } } });
    st.setItem('planner.v1', raw);
    loadLibrary(st, FLOOR);
    expect(st.getItem('planner.v1.bak')).toBe(raw);
  });
  it('does not back up clean data', () => {
    const st = new MemStorage();
    saveLibrary(st, loadLibrary(st, FLOOR).lib);
    loadLibrary(st, FLOOR);
    expect(st.getItem('planner.v1.bak')).toBeNull();
  });
  it('a failing backup write does not throw', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', '{bad');
    st.setItem = (k: string) => { if (k.endsWith('.bak')) throw new Error('full'); };
    expect(loadLibrary(st, FLOOR).warning).not.toBeNull();
  });
  it('active "constructor" falls back to the first layout', () => {
    const st = new MemStorage();
    saveLibrary(st, { active: 'Plan A', layouts: { 'Plan A': defaultLayout('Plan A', FLOOR) } });
    const o = JSON.parse(st.getItem('planner.v1')!);
    o.active = 'constructor';
    st.setItem('planner.v1', JSON.stringify(o));
    const { lib } = loadLibrary(st, FLOOR);
    expect(lib.active).toBe('Plan A');
    expect(typeof lib.layouts[lib.active]).toBe('object');
  });
  it('a __proto__ key never corrupts the layouts object', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', '{"active":"__proto__","layouts":{"__proto__":' + JSON.stringify(defaultLayout('P', FLOOR)) + ',"B":' + JSON.stringify(defaultLayout('B', FLOOR)) + '}}');
    const { lib } = loadLibrary(st, FLOOR);
    expect(Object.getPrototypeOf(lib.layouts)?.name).toBeUndefined();
    expect(lib.layouts[lib.active]!.pieces).toEqual([]);
    expect(lib.layouts.B).toBeDefined();
  });
  it('getItem throwing gives the default library and a warning', () => {
    const st = new MemStorage();
    st.getItem = () => { throw new Error('denied'); };
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).not.toBeNull();
    expect(lib.layouts[lib.active]).toBeDefined();
  });
  it('array and null roots give the default library and a warning', () => {
    for (const raw of ['[]', 'null']) {
      const st = new MemStorage();
      st.setItem('planner.v1', raw);
      const { lib, warning } = loadLibrary(st, FLOOR);
      expect(warning).not.toBeNull();
      expect(lib.layouts[lib.active]).toBeDefined();
    }
  });
  it('saveLibrary returns an error message instead of throwing', () => {
    const st = new MemStorage();
    st.setItem = () => { throw new Error('quota'); };
    const lib = loadLibrary(new MemStorage(), FLOOR).lib;
    expect(typeof saveLibrary(st, lib)).toBe('string');
    expect(saveLibrary(new MemStorage(), lib)).toBeNull();
  });
});

describe('store extras', () => {
  it('undo after only history:false sets reverts to the pre-drag state', () => {
    const s = createStore(withPiece());
    s.set({ ...s.get(), pieces: [piece({ x: 5 })] }, { history: false });
    s.set({ ...s.get(), pieces: [piece({ x: 6 })] }, { history: false });
    expect(s.undo()).toBe(true);
    expect(s.get().pieces[0]!.x).toBe(1000);
    expect(s.undo()).toBe(false);
  });
  it('a new set clears redo', () => {
    const s = createStore(defaultLayout('Plan A', FLOOR));
    s.set({ ...s.get(), name: 'b' });
    s.undo();
    s.set({ ...s.get(), name: 'c' });
    expect(s.redo()).toBe(false);
  });
  it('notifies subscribers on undo and redo', () => {
    const s = createStore(defaultLayout('Plan A', FLOOR));
    s.set({ ...s.get(), name: 'b' });
    let n = 0;
    s.subscribe(() => n++);
    s.undo();
    s.redo();
    expect(n).toBe(2);
  });
});

describe('validate / import / export', () => {
  it('drops a piece with a negative width, keeps the layout; rejects non-objects', () => {
    const l = importLayout(JSON.stringify({ ...withPiece({ w: -5 }), pieces: [piece({ w: -5 }), piece({ id: 'b' })] }), FLOOR);
    expect(l!.pieces.map((p) => p.id)).toEqual(['b']);
    expect(importLayout('42', FLOOR)).toBeNull();
    expect(importLayout('nope', FLOOR)).toBeNull();
    expect(validateLayout(null, FLOOR)).toBeNull();
  });
  it('drops unknown face ids and clamps numbers', () => {
    const l = { ...defaultLayout('Plan A', FLOOR), sunAngle: 725, wallColors: { bogus: '#000000' }, pieces: [piece({ w: 99999 })] };
    const v = validateLayout(l, FLOOR)!;
    expect(v.wallColors.bogus).toBeUndefined();
    expect(v.sunAngle).toBe(5);
    expect(v.pieces[0]!.w).toBe(12000);
  });
  it('round trips through export and import', async () => {
    const l = { ...withPiece({ shape: 'lshape', arm: { w: 900, d: 1500 } }), sunAngle: 200, units: 'metric' as const };
    expect(importLayout(await exportLayout(l).text(), FLOOR)).toEqual(l);
  });
});

describe('layout v2', () => {
  const fixture = JSON.stringify(fixtureV1);
  const front = (shape: Piece['shape'], f: unknown) => {
    const l = validateLayout({ ...defaultLayout('Plan A', FLOOR), pieces: [{ ...piece({ shape }), front: f }] }, FLOOR)!;
    return l.pieces[0]!.front;
  };

  it('migrates v1 to v2', () => {
    const l = importLayout(fixture, FLOOR)!;
    expect(l.version).toBe(2);
    expect(l.routes).toEqual([]);
    expect(l.pieces).toEqual(JSON.parse(fixture).pieces);
  });
  it('repairs front', () => {
    expect(front('box', { kind: 'hinged', leaves: 7 })).toEqual({ kind: 'hinged', leaves: 4 });
    expect(front('box', { kind: 'hinged', leaves: 0 })).toEqual({ kind: 'hinged', leaves: 1 });
    expect(front('box', { kind: 'drawers', depth: -5 })).toEqual({ kind: 'drawers' });
    expect(front('box', { kind: 'drawers', depth: 1e9 })).toEqual({ kind: 'drawers', depth: MAX_LENGTH_MM });
    expect(front('box', { kind: 'nope' })).toBeUndefined();
    expect(front('cylinder', { kind: 'hinged' })).toBeUndefined();
    expect(front('bed', { kind: 'hinged' })).toEqual({ kind: 'drawers' });
    expect(front('rounded', { kind: 'sliding' })).toEqual({ kind: 'sliding' });
  });
  it('repairs routes', () => {
    const r = (id: unknown, from: unknown, extra: object = {}) => ({ id, name: 'N', from, to: { x: 1, z: 2 }, ...extra });
    const l = validateLayout({
      ...defaultLayout('Plan A', FLOOR),
      routes: [
        r('a', { x: 0, z: 0 }),
        r('a', { x: 5, z: 5 }),
        r('b', { x: Infinity, z: 0 }),
        r('c', { x: null, z: 0 }),
        { id: 'd', from: { x: 0, z: 0 }, to: { x: 3, z: 3 } },
      ],
    }, FLOOR)!;
    expect(l.routes.map((x) => x.id)).toEqual(['a', 'd']);
    expect(l.routes[1]!.name).toBe('Route');
    expect(validateLayout({ ...defaultLayout('Plan A', FLOOR), routes: 5 }, FLOOR)!.routes).toEqual([]);
  });
  it('exports v2', async () => {
    expect(JSON.parse(await exportLayout(defaultLayout('Plan A', FLOOR)).text()).version).toBe(2);
  });
  it('keeps glow and material, drops a bad material', () => {
    const l = validateLayout({ ...defaultLayout('Plan A', FLOOR), pieces: [
      { ...piece({ id: 'a' }), glow: true, material: 'fabric' },
      { ...piece({ id: 'b' }), glow: 'yes', material: 'gold' },
    ] }, FLOOR)!;
    expect(l.pieces[0]).toMatchObject({ glow: true, material: 'fabric' });
    expect(l.pieces[1]!.glow).toBeUndefined();
    expect(l.pieces[1]!.material).toBeUndefined();
  });
});

describe('a layout saved before the whole floor (Review Focus 1)', () => {
  // the floor default as it was: the owner's faces and rooms only
  const ownFaces = wallFaces(UNIT8).map((f) => f.id);
  const before = (): Layout => {
    const wallColors: Record<string, string> = {};
    for (const id of ownFaces) wallColors[id] = '#f4f1ea';
    const floors: Layout['floors'] = {};
    for (const r of UNIT8.rooms) floors[r.id] = { finish: r.floor, tint: FLOOR_TINT[r.floor] };
    return { version: 2, name: 'Plan A', pieces: [], wallColors, ceilingColor: '#ffffff', floors, sunAngle: 135, units: 'imperial', routes: [] };
  };

  it("every owner's face and room is still a key of the floor's", () => {
    for (const id of ownFaces) expect(faceIds(FLOOR).has(id), id).toBe(true);
    const l = defaultLayout('Plan A', FLOOR);
    for (const r of UNIT8.rooms) expect(l.floors[r.id], r.id).toEqual({ finish: r.floor, tint: FLOOR_TINT[r.floor] });
    for (const id of ownFaces) expect(l.wallColors[id], id).toBe('#f4f1ea');
  });

  it('the default covers every face and room of the floor', () => {
    const l = defaultLayout('Plan A', FLOOR);
    expect(Object.keys(l.wallColors).sort()).toEqual(wallFaces(FLOOR).map((f) => f.id).sort());
    expect(Object.keys(l.floors).sort()).toEqual(FLOOR.rooms.map((r) => r.id).sort());
  });

  it('the old default validates against the floor and keeps every key and value', () => {
    const old = before();
    const v = validateLayout(JSON.parse(JSON.stringify(old)), FLOOR)!;
    for (const [k, c] of Object.entries(old.wallColors)) expect(v.wallColors[k], k).toBe(c);
    for (const [k, f] of Object.entries(old.floors)) expect(v.floors[k], k).toEqual(f);
  });

  it('a saved v2 layout (a wall colour, a floor, a piece in the living room) loads unchanged', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', JSON.stringify({ active: 'Before the floor', layouts: { 'Before the floor': fixtureV2 } }));
    const { lib, warning } = loadLibrary(st, FLOOR);
    expect(warning).toBeNull();
    const l = lib.layouts['Before the floor']!;
    for (const [k, c] of Object.entries(fixtureV2.wallColors)) expect(l.wallColors[k], k).toBe(c);
    expect(l.wallColors['top-bed1:L']).toBe('#aa5533');
    for (const [k, f] of Object.entries(fixtureV2.floors)) expect(l.floors[k], k).toEqual(f);
    expect(l.floors.living).toEqual({ finish: 'wood', tint: '#a0703c' });
    expect(l.pieces).toEqual(fixtureV2.pieces);
    expect(l.sunAngle).toBe(200);
    expect(l.units).toBe('metric');
    // the piece is in the owner's living room
    const living = FLOOR.rooms.find((r) => r.id === 'living')!;
    expect(pointInPolygon({ x: l.pieces[0]!.x, z: l.pieces[0]!.z }, living.poly)).toBe(true);
  });

  it("keeps another flat's and the corridor's keys", () => {
    const v = validateLayout({
      ...defaultLayout('Plan A', FLOOR),
      wallColors: { 'f3-top-bed1:L': '#112233' },
      floors: { 'f3-bed1': { finish: 'wood', tint: '#445566' }, 'core-corridor': { finish: 'tile', tint: '#778899' } },
    }, FLOOR)!;
    expect(v.wallColors['f3-top-bed1:L']).toBe('#112233');
    expect(v.floors['f3-bed1']).toEqual({ finish: 'wood', tint: '#445566' });
    expect(v.floors['core-corridor']).toEqual({ finish: 'tile', tint: '#778899' });
  });
});

describe('a layout for another plan (the F006 page)', () => {
  const f006Faces = wallFaces(F006).map((f) => f.id).sort();

  it('defaultLayout(name, F006) covers the F006 faces and rooms only', () => {
    const l = defaultLayout('Plan A', F006);
    expect(Object.keys(l.wallColors).sort()).toEqual(f006Faces);
    expect(Object.keys(l.floors).sort()).toEqual(F006.rooms.map((r) => r.id).sort());
    expect(l.floors.toilet1).toEqual({ finish: 'tile', tint: FLOOR_TINT.tile });
    expect([...faceIds(F006)].sort()).toEqual(f006Faces);
    // the floor's own default still covers every floor face
    expect(Object.keys(defaultLayout('Plan A', FLOOR).wallColors).length).toBe(faceIds(FLOOR).size);
  });

  it('validateLayout(x, F006) keeps F006 keys and drops ones it does not have', () => {
    const v = validateLayout(
      {
        ...defaultLayout('P', F006),
        wallColors: { [f006Faces[0]!]: '#123456', 'f3-top-bed1:L': '#112233' },
        floors: { toilet1: { finish: 'marble', tint: '#abcdef' }, 'core-corridor': { finish: 'tile', tint: '#778899' } },
      },
      F006,
    )!;
    expect(v.wallColors[f006Faces[0]!]).toBe('#123456');
    expect(v.wallColors['f3-top-bed1:L']).toBeUndefined();
    expect(v.floors.toilet1).toEqual({ finish: 'marble', tint: '#abcdef' });
    expect(v.floors['core-corridor']).toBeUndefined();
    expect(importLayout(JSON.stringify(v), F006)).toEqual(v);
  });

  it('loads and saves under its own key and never touches planner.v1', () => {
    const st = new MemStorage();
    const mine = JSON.stringify({ active: 'Plan A', layouts: { 'Plan A': defaultLayout('Plan A', FLOOR) } });
    st.setItem('planner.v1', mine);
    const { lib, warning } = loadLibrary(st, F006, 'planner.f006');
    expect(warning).toBeNull();
    expect(Object.keys(lib.layouts['Plan A']!.floors).sort()).toEqual(F006.rooms.map((r) => r.id).sort());
    expect(saveLibrary(st, { ...lib, layouts: { 'Plan A': { ...lib.layouts['Plan A']!, sunAngle: 10 } } }, 'planner.f006')).toBeNull();
    expect(st.getItem('planner.v1')).toBe(mine);
    expect(st.getItem('planner.f006.bak')).toBeNull();
    expect(loadLibrary(st, F006, 'planner.f006').lib.layouts['Plan A']!.sunAngle).toBe(10);
    // the floor page still reads its own
    expect(loadLibrary(st, FLOOR).lib.layouts['Plan A']!.sunAngle).toBe(135);
  });

  it('a broken F006 library is backed up under its own key', () => {
    const st = new MemStorage();
    st.setItem('planner.f006', '{nope');
    expect(loadLibrary(st, F006, 'planner.f006').warning).not.toBeNull();
    expect(st.getItem('planner.f006.bak')).toBe('{nope');
    expect(st.getItem('planner.v1.bak')).toBeNull();
  });
});
