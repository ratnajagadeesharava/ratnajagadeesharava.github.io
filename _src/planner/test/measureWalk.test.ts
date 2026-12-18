import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FLOOR } from '../src/plan/floor';
import { createMeasure } from '../src/interact/measure';
import { createStore } from '../src/layout/store';
import { defaultLayout } from '../src/layout/defaults';
import { UNIT8 } from '../src/plan/unit8';
import type { View, Viewer } from '../src/render/renderer';
import { installFakeDom, uninstallFakeDom, type FakeElement } from './fakeDom';

let win: EventTarget;
beforeEach(() => {
  installFakeDom();
  win = new EventTarget();
  (globalThis as unknown as { window: EventTarget }).window = win;
});
afterEach(() => {
  uninstallFakeDom();
  delete (globalThis as unknown as { window?: EventTarget }).window;
});

const keyM = () => Object.assign(new Event('keydown'), { code: 'KeyM', ctrlKey: false, metaKey: false, altKey: false });

describe('measuring tape and Walk', () => {
  it('M turns the tape on in Orbit, but not in Walk', () => {
    let view: View = 'walk';
    const canvas = document.createElement('canvas') as unknown as FakeElement;
    const viewer = { dom: canvas, view: () => view, onRender: () => () => {}, requestRender() {} } as unknown as Viewer;
    const m = createMeasure(viewer, UNIT8, createStore(defaultLayout('Plan A', FLOOR)), document.createElement('div') as unknown as HTMLElement);
    win.dispatchEvent(keyM());
    expect(m.active()).toBe(false);
    m.setActive(true);
    expect(m.active()).toBe(false);
    view = 'orbit';
    win.dispatchEvent(keyM());
    expect(m.active()).toBe(true);
  });
});
