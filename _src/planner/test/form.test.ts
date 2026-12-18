import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { defaultLayout } from '../src/layout/defaults';
import { createStore, type Store } from '../src/layout/store';
import type { Piece } from '../src/layout/types';
import type { Pointer } from '../src/interact/pointer';
import { mountSelected } from '../src/ui/selected';
import { pieceForm } from '../src/ui/pieceForm';
import { saveErrorReporter } from '../src/ui/layouts';
import { importLayout } from '../src/layout/serialize';
import { parseField } from '../src/ui/fields';
import { fieldByLabel, installFakeDom, uninstallFakeDom, type FakeElement } from './fakeDom';

const piece = (o: Partial<Piece>): Piece => ({
  id: 'p', name: 'Sofa', shape: 'box', w: 2000, d: 900, h: 800, color: '#888888',
  x: 5000, z: 5000, rot: 0, elevation: 0, locked: false, ...o,
});

function fakePointer(): Pointer {
  let sel: string | null = null;
  const subs = new Set<(id: string | null) => void>();
  return {
    selected: () => sel,
    select(id) {
      sel = id;
      subs.forEach((f) => f(id));
    },
    onSelect(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    setSnap() {},
    setEnabled() {},
    dragging: () => false,
    dispose() {},
  };
}

beforeEach(() => void installFakeDom());
afterEach(() => uninstallFakeDom());

describe('Selected form', () => {
  let store: Store;
  let pointer: Pointer;
  let root: FakeElement;
  let panel: { update(): void };

  beforeEach(() => {
    store = createStore({ ...defaultLayout('Plan A', FLOOR), units: 'metric', pieces: [piece({ id: 'a', name: 'A', w: 2000 }), piece({ id: 'b', name: 'B', w: 1500 })] });
    pointer = fakePointer();
    root = document.createElement('div') as unknown as FakeElement;
    panel = mountSelected(root as unknown as HTMLElement, { store, pointer });
    pointer.select('a');
    panel.update();
  });

  const get = (id: string) => store.get().pieces.find((p) => p.id === id)!;

  it('an edit committed after clicking another piece lands on the piece it was typed for', () => {
    const w = fieldByLabel(root, 'Width');
    w.type('180 cm');
    // the canvas selects synchronously on pointerdown; the field blurs (and fires change) after
    pointer.select('b');
    w.blur();
    expect(get('a').w).toBe(1800);
    expect(get('b')).toEqual(piece({ id: 'b', name: 'B', w: 1500 }));
    // the next panel refresh shows the new selection
    panel.update();
    expect(fieldByLabel(root, 'Name').value).toBe('B');
    expect(fieldByLabel(root, 'Width').value).toBe('150 cm');
  });

  it('a refresh for a new selection first commits the field still being edited to the old piece', () => {
    const w = fieldByLabel(root, 'Width');
    w.type('170 cm');
    pointer.select('b');
    panel.update();
    expect(get('a').w).toBe(1700);
    expect(get('b').w).toBe(1500);
    expect(fieldByLabel(root, 'Width').value).toBe('150 cm');
  });
});

describe('L-shape arms keep their exact size', () => {
  it('editing the width does not round the arm through its display text', () => {
    let units: 'imperial' | 'metric' = 'imperial';
    const form = pieceForm(() => units, { idPrefix: 't' });
    const root = form.root as unknown as FakeElement;
    form.set({ name: 'L', shape: 'lshape', w: 3000, d: 1600, h: 800, elevation: 0, color: '#888888', arm: { w: 1000, d: 700 } });
    // 1000 mm shows as 3' 3 3/8" or similar: re-parsing that text would not give 1000
    const w = fieldByLabel(root, 'Width');
    w.type("10' 0\"");
    expect(form.values()?.arm).toEqual({ w: 1000, d: 700 });
    // a unit switch while nothing is focused keeps them too
    w.blur();
    units = 'metric';
    form.refreshUnits();
    expect(form.values()?.arm).toEqual({ w: 1000, d: 700 });
  });

  it('the arm rule still applies: an arm wider than the piece is refused', () => {
    const form = pieceForm(() => 'metric', { idPrefix: 't' });
    const root = form.root as unknown as FakeElement;
    form.set({ name: 'L', shape: 'lshape', w: 3000, d: 1600, h: 800, elevation: 0, color: '#888888', arm: { w: 1000, d: 700 } });
    fieldByLabel(root, 'Width').type('90 cm');
    expect(form.values()).toBeNull();
    fieldByLabel(root, 'Width').type('300 cm');
    expect(form.values()?.arm).toEqual({ w: 1000, d: 700 });
  });
});

describe('form limits agree with what a saved plan keeps', () => {
  it('height and elevation stop at 5000 mm, with a clear message', () => {
    const form = pieceForm(() => 'metric', { idPrefix: 't' });
    const root = form.root as unknown as FakeElement;
    form.set({ name: 'X', shape: 'box', w: 1000, d: 1000, h: 800, elevation: 0, color: '#888888' });
    const h = fieldByLabel(root, 'Height');
    h.type('600 cm');
    expect(form.values()).toBeNull();
    expect(h.classList.contains('invalid')).toBe(true);
    expect((h.parent!.querySelector('small')!).textContent).toMatch(/at most/i);
    h.type('500 cm');
    expect(form.values()?.h).toBe(5000);
    const e = fieldByLabel(root, 'Elevation');
    e.type('5001 mm');
    expect(form.values()).toBeNull();
    e.type('5000 mm');
    expect(form.values()?.elevation).toBe(5000);
  });

  it('every value the form accepts survives a save and load unchanged', () => {
    const max = { name: 'X', shape: 'lshape' as const, w: 12000, d: 12000, h: 5000, elevation: 5000, color: '#888888', arm: { w: 12000, d: 12000 } };
    const p = { ...piece({}), ...max };
    const back = importLayout(JSON.stringify({ ...defaultLayout('Plan A', FLOOR), pieces: [p] }), FLOOR);
    expect(back?.pieces[0]).toMatchObject(max);
  });

  it('lengths that round to 0 mm are refused (a saved plan would drop the piece)', () => {
    expect(parseField('0.4 mm', 'metric')).toBeNull();
    expect(parseField('0.4 mm', 'metric', true)).toBe(0);
  });
});

describe('save error banner', () => {
  it('after the banner is dismissed, a later failure shows it again', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const report = saveErrorReporter(host as unknown as HTMLElement);
    const banners = () => host.all().filter((e) => e.classList.contains('banner'));
    report('Could not save: full');
    expect(banners()).toHaveLength(1);
    report('Could not save: full');
    expect(banners()).toHaveLength(1);
    banners()[0]!.querySelector('button')!.click();
    expect(banners()).toHaveLength(0);
    report('Could not save: full');
    expect(banners()).toHaveLength(1);
    report(null);
    expect(banners()).toHaveLength(0);
  });
});

describe('Selected form: material, lamp and front', () => {
  let store: Store;
  let pointer: Pointer;
  let root: FakeElement;
  let panel: { update(): void };
  const get = () => store.get().pieces.find((p) => p.id === 'a')!;
  const change = (e: FakeElement, value: string | boolean) => {
    if (typeof value === 'boolean') e.checked = value;
    else e.value = value;
    e.dispatchEvent(new Event('change'));
  };
  const frontRow = () => root.all().find((e) => e.classList.contains('front-row'))!;

  function mount(p: Piece): void {
    store = createStore({ ...defaultLayout('Plan A', FLOOR), units: 'metric', pieces: [p] });
    pointer = fakePointer();
    root = document.createElement('div') as unknown as FakeElement;
    panel = mountSelected(root as unknown as HTMLElement, { store, pointer });
    pointer.select(p.id);
    panel.update();
  }

  it('the Front row is hidden for a cylinder and shown for a box', () => {
    mount(piece({ id: 'a', shape: 'cylinder' }));
    expect(frontRow().hidden).toBe(true);
    mount(piece({ id: 'a', shape: 'box' }));
    expect(frontRow().hidden).toBe(false);
  });

  it('a bed offers only None and Drawers', () => {
    mount(piece({ id: 'a', shape: 'bed' }));
    expect(frontRow().hidden).toBe(false);
    const kind = fieldByLabel(root, 'Front');
    expect(kind.children.map((o) => o.value)).toEqual(['none', 'drawers']);
    change(kind, 'drawers');
    expect(get().front).toEqual({ kind: 'drawers' });
  });

  it('choosing Hinged with 2 leaves commits front {kind: hinged, leaves: 2}', () => {
    mount(piece({ id: 'a', shape: 'box' }));
    const kind = fieldByLabel(root, 'Front');
    expect(kind.children.map((o) => o.value)).toEqual(['none', 'hinged', 'sliding', 'drawers']);
    change(kind, 'hinged');
    change(fieldByLabel(root, 'Leaves'), '2');
    expect(get().front).toEqual({ kind: 'hinged', leaves: 2 });
    // leaves are only 1 to 4
    expect(fieldByLabel(root, 'Leaves').children.map((o) => o.value)).toEqual(['1', '2', '3', '4']);
    change(kind, 'none');
    expect(get().front).toBeUndefined();
  });

  it('drawer depth must be at least 50 mm', () => {
    mount(piece({ id: 'a', shape: 'box' }));
    change(fieldByLabel(root, 'Front'), 'drawers');
    const depth = fieldByLabel(root, 'Drawer depth');
    depth.type('3 cm');
    depth.blur();
    expect(get().front).toEqual({ kind: 'drawers' });
    depth.type('40 cm');
    depth.blur();
    expect(get().front).toEqual({ kind: 'drawers', depth: 400 });
  });

  it('Lamp commits glow: true, and Material commits the material', () => {
    mount(piece({ id: 'a', shape: 'box' }));
    change(fieldByLabel(root, 'Lamp'), true);
    expect(get().glow).toBe(true);
    change(fieldByLabel(root, 'Lamp'), false);
    expect(get().glow).toBeUndefined();
    change(fieldByLabel(root, 'Material'), 'wood');
    expect(get().material).toBe('wood');
  });
});
