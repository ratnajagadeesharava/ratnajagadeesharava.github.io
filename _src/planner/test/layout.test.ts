import { describe, expect, it } from 'vitest';
import { defaultLayout } from '../src/layout/defaults';
import { createStore } from '../src/layout/store';
import { exportLayout, importLayout, loadLibrary, saveLibrary, validateLayout } from '../src/layout/serialize';
import type { Layout, Piece } from '../src/layout/types';

const piece = (o: Partial<Piece> = {}): Piece => ({
  id: 'a', name: 'Sofa', shape: 'box', w: 2000, d: 900, h: 800, color: '#888888',
  x: 1000, z: 1000, rot: 0, elevation: 0, locked: false, ...o,
});
const withPiece = (o: Partial<Piece> = {}): Layout => ({ ...defaultLayout(), pieces: [piece(o)] });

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
    const l = defaultLayout();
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
    const s = createStore(defaultLayout());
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
    const { lib, warning } = loadLibrary(st);
    expect(warning).not.toBeNull();
    expect(lib.layouts[lib.active]).toBeDefined();
  });
  it('drops invalid layouts with a warning', () => {
    const st = new MemStorage();
    st.setItem('planner.v1', JSON.stringify({ layouts: { A: { pieces: 'x' } } }));
    const { lib, warning } = loadLibrary(st);
    expect(warning).not.toBeNull();
    expect(Object.keys(lib.layouts)).toEqual(['Plan A']);
  });
  it('migrates a version-less layout silently', () => {
    const st = new MemStorage();
    const { version: _v, ...old } = defaultLayout('Old');
    st.setItem('planner.v1', JSON.stringify({ active: 'Old', layouts: { Old: old } }));
    const { lib, warning } = loadLibrary(st);
    expect(warning).toBeNull();
    expect(lib.layouts.Old!.version).toBe(1);
  });
  it('empty storage gives the default library; save then load round trips', () => {
    const st = new MemStorage();
    const first = loadLibrary(st);
    expect(first.warning).toBeNull();
    saveLibrary(st, first.lib);
    expect(loadLibrary(st).lib).toEqual(first.lib);
  });
});

describe('validate / import / export', () => {
  it('rejects a negative width and non-objects', () => {
    expect(importLayout(JSON.stringify(withPiece({ w: -5 })))).toBeNull();
    expect(importLayout('42')).toBeNull();
    expect(importLayout('nope')).toBeNull();
    expect(validateLayout(null)).toBeNull();
  });
  it('drops unknown face ids and clamps numbers', () => {
    const l = { ...defaultLayout(), sunAngle: 725, wallColors: { bogus: '#000000' }, pieces: [piece({ w: 99999 })] };
    const v = validateLayout(l)!;
    expect(v.wallColors.bogus).toBeUndefined();
    expect(v.sunAngle).toBe(5);
    expect(v.pieces[0]!.w).toBe(12000);
  });
  it('round trips through export and import', async () => {
    const l = { ...withPiece({ shape: 'lshape', arm: { w: 900, d: 1500 } }), sunAngle: 200, units: 'metric' as const };
    expect(importLayout(await exportLayout(l).text())).toEqual(l);
  });
});
