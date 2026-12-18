import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLayout } from '../src/layout/defaults';
import type { Library } from '../src/layout/serialize';
import { createStore } from '../src/layout/store';
import { addLayout, cleanName, debounce, deleteLayout, nameTaken, NAME_MAX, nextPlanName, renameLayout, uniqueName } from '../src/ui/layouts';
import { fileStem, isPlannerFile, readLayoutFile } from '../src/io';
import { importLayout, validateLayout } from '../src/layout/serialize';
import { F006 } from '../src/plan/f006';

const lib = (...names: string[]): Library => ({
  active: names[0]!,
  layouts: Object.fromEntries(names.map((n) => [n, defaultLayout(n)])),
});

describe('layout names', () => {
  it('cleans whitespace, caps the length and refuses __proto__', () => {
    expect(cleanName('  my   plan \n')).toBe('my plan');
    expect(cleanName('x'.repeat(100))).toHaveLength(NAME_MAX);
    expect(cleanName('   ')).toBe('');
    expect(cleanName('__proto__')).toBe('');
  });

  it('uniqueness is case-insensitive and numbers the copies', () => {
    expect(nameTaken(['Plan A'], 'plan a')).toBe(true);
    expect(nameTaken(['Plan A'], 'plan a', 'Plan A')).toBe(false);
    expect(uniqueName('Plan A', ['Plan A'])).toBe('Plan A 2');
    expect(uniqueName('Plan A', ['Plan A', 'plan a 2'])).toBe('Plan A 3');
    expect(uniqueName('', [])).toBe('Plan');
    expect(uniqueName('x'.repeat(NAME_MAX), ['x'.repeat(NAME_MAX)])).toHaveLength(NAME_MAX);
  });

  it('new plans are lettered', () => {
    expect(nextPlanName([])).toBe('Plan A');
    expect(nextPlanName(['Plan A', 'Plan C'])).toBe('Plan B');
  });
});

describe('library operations', () => {
  it('adds under a free name and makes it active', () => {
    const l = addLayout(lib('Plan A'), defaultLayout('Plan A'), 'Plan A');
    expect(l.active).toBe('Plan A 2');
    expect(l.layouts['Plan A 2']!.name).toBe('Plan A 2');
    expect(Object.keys(l.layouts)).toEqual(['Plan A', 'Plan A 2']);
  });

  it('renames in place, refusing blanks and clashes', () => {
    const l = lib('Plan A', 'Plan B');
    expect(renameLayout(l, 'Plan A', '  ')).toBe('A layout needs a name');
    expect(renameLayout(l, 'Plan A', 'plan b')).toBe('A layout with that name already exists');
    const r = renameLayout(l, 'Plan A', 'Sofa by window') as Library;
    expect(Object.keys(r.layouts)).toEqual(['Sofa by window', 'Plan B']);
    expect(r.active).toBe('Sofa by window');
    expect(r.layouts['Sofa by window']!.name).toBe('Sofa by window');
    // a case-only rename of itself is allowed
    expect(typeof renameLayout(l, 'Plan A', 'PLAN A')).toBe('object');
  });

  it('deletes, never the last one, and picks a neighbour', () => {
    expect(deleteLayout(lib('Plan A'), 'Plan A')).toBeNull();
    const l = { ...lib('Plan A', 'Plan B', 'Plan C'), active: 'Plan B' };
    expect(deleteLayout(l, 'Plan B')!.active).toBe('Plan C');
    expect(deleteLayout({ ...l, active: 'Plan C' }, 'Plan C')!.active).toBe('Plan B');
    expect(deleteLayout(l, 'Plan A')!.active).toBe('Plan B');
  });
});

describe('autosave debounce', () => {
  afterEach(() => void vi.useRealTimers());

  it('saves once, 400 ms after the last change, and flush saves now', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const d = debounce(fn, 400);
    d.call();
    vi.advanceTimersByTime(300);
    d.call();
    vi.advanceTimersByTime(300);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
    d.call();
    d.flush();
    expect(fn).toHaveBeenCalledTimes(2);
    d.flush();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('store reset (switching layouts)', () => {
  it('replaces the layout, clears undo and redo, and keeps subscribers', () => {
    const s = createStore(defaultLayout('Plan A'));
    const seen: string[] = [];
    s.subscribe((l) => seen.push(l.name));
    s.set({ ...s.get(), sunAngle: 10 });
    s.set({ ...s.get(), sunAngle: 20 }, { history: false });
    s.reset(defaultLayout('Plan B'));
    expect(s.get().name).toBe('Plan B');
    expect(s.undo()).toBe(false);
    expect(s.redo()).toBe(false);
    expect(seen.at(-1)).toBe('Plan B');
    s.set({ ...s.get(), sunAngle: 30 });
    expect(s.undo()).toBe(true);
    expect(s.get().name).toBe('Plan B');
    expect(s.undo()).toBe(false);
  });
});

describe('import safety', () => {
  it('piece colours must be #rrggbb (they reach inline styles)', () => {
    const base = { ...defaultLayout(), pieces: [] as unknown[] };
    const p = { id: 'a', name: 'x', shape: 'box', w: 1, d: 1, h: 1, x: 0, z: 0 };
    for (const bad of ['red', '#fff', 'url(x)', '#12345g', '#123456;background:red', 7]) {
      const l = validateLayout({ ...base, pieces: [{ ...p, color: bad }] })!;
      expect(l.pieces[0]!.color).toBe('#888888');
    }
    expect(validateLayout({ ...base, pieces: [{ ...p, color: '#A1b2C3' }] })!.pieces[0]!.color).toBe('#a1b2c3');
  });

  it('an export imports back unchanged', async () => {
    const l = { ...defaultLayout('Mine'), sunAngle: 42 };
    const { exportLayout } = await import('../src/layout/serialize');
    expect(importLayout(await exportLayout(l).text())).toEqual(l);
    expect(importLayout('not json')).toBeNull();
    expect(importLayout('[1,2]')).toBeNull();
  });

  it('only planner files import; other JSON objects are refused', async () => {
    expect(isPlannerFile({ name: 'x', dependencies: {} })).toBe(false);
    expect(isPlannerFile({ pieces: [] })).toBe(false);
    expect(isPlannerFile([1])).toBe(false);
    expect(isPlannerFile({ version: 1 })).toBe(true);
    expect(isPlannerFile({ pieces: [], wallColors: {} })).toBe(true);
    const file = (t: string) => new File([t], 'f.json');
    expect(await readLayoutFile(file('{"name":"x","dependencies":{}}'))).toBeNull();
    expect(await readLayoutFile(file('not json'))).toBeNull();
    const l = { ...defaultLayout('Mine'), sunAngle: 42 };
    expect(await readLayoutFile(file(JSON.stringify(l)))).toEqual(l);
  });

  it('a file imported on the F006 page is checked against F006', async () => {
    const file = (t: string) => new File([t], 'f.json');
    const l = defaultLayout('Mine', F006);
    expect(await readLayoutFile(file(JSON.stringify(l)), F006)).toEqual(l);
    // the floor's own rooms are not added to it
    expect(Object.keys((await readLayoutFile(file(JSON.stringify(l)), F006))!.floors).sort()).toEqual(F006.rooms.map((r) => r.id).sort());
  });

  it('file names are safe', () => {
    expect(fileStem('a/b\\c:d*e?"f<g>h|i')).toBe('a-b-c-d-e-f-g-h-i');
    expect(fileStem('  ..hidden ')).toBe('hidden');
    expect(fileStem('')).toBe('plan');
  });
});
