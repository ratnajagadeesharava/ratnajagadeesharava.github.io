import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeDom, uninstallFakeDom, type FakeElement } from './fakeDom';
import { mountNavDock } from '../src/ui/navDock';
import type { View } from '../src/views/views';

function fakeViewer(start: View = 'orbit') {
  let view = start;
  const subs = new Set<(v: View) => void>();
  return {
    view: () => view,
    async setView(v: View) {
      view = v;
      subs.forEach((f) => f(v));
    },
    onView(fn: (v: View) => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

function fakeDrive() {
  let on = false;
  const subs = new Set<() => void>();
  return {
    enabled: () => on,
    enable(v: boolean) {
      on = v;
      subs.forEach((f) => f());
    },
    onChange(fn: () => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

const buttons = (root: FakeElement) => root.children.filter((c) => c.tagName === 'BUTTON');
const byLabel = (root: FakeElement, text: string) => buttons(root).find((b) => b.textContent === text)!;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the navigation bar (phones)', () => {
  beforeEach(() => void installFakeDom());
  afterEach(() => uninstallFakeDom());

  it('has Top, Orbit, Walk and Drive, and shows which one is on', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const viewer = fakeViewer('orbit');
    const dock = mountNavDock(host as unknown as HTMLElement, { viewer, loadDrive: async () => fakeDrive() });
    const root = dock.root as unknown as FakeElement;
    expect(buttons(root).map((b) => b.textContent)).toEqual(['Top', 'Orbit', 'Walk', 'Drive']);
    expect(byLabel(root, 'Orbit').getAttribute('aria-pressed')).toBe('true');
    expect(byLabel(root, 'Walk').getAttribute('aria-pressed')).toBe('false');
  });

  it('switches the view, and Walk turns Drive off', async () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const viewer = fakeViewer('orbit');
    const drive = fakeDrive();
    const dock = mountNavDock(host as unknown as HTMLElement, { viewer, loadDrive: async () => drive });
    const root = dock.root as unknown as FakeElement;
    byLabel(root, 'Drive').dispatchEvent(new Event('click'));
    await tick();
    expect(drive.enabled()).toBe(true);
    expect(byLabel(root, 'Drive').getAttribute('aria-pressed')).toBe('true');
    byLabel(root, 'Walk').dispatchEvent(new Event('click'));
    await tick();
    expect(viewer.view()).toBe('walk');
    expect(drive.enabled()).toBe(false);
    expect(byLabel(root, 'Walk').getAttribute('aria-pressed')).toBe('true');
    expect(byLabel(root, 'Drive').getAttribute('aria-pressed')).toBe('false');
  });

  it('Drive from Walk goes back to Orbit first (driving is not in Walk); a second tap stops it', async () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const viewer = fakeViewer('walk');
    const drive = fakeDrive();
    const dock = mountNavDock(host as unknown as HTMLElement, { viewer, loadDrive: async () => drive });
    const root = dock.root as unknown as FakeElement;
    byLabel(root, 'Drive').dispatchEvent(new Event('click'));
    await tick();
    expect(viewer.view()).toBe('orbit');
    expect(drive.enabled()).toBe(true);
    byLabel(root, 'Drive').dispatchEvent(new Event('click'));
    await tick();
    expect(drive.enabled()).toBe(false);
  });

  it('Top and Orbit keep driving (the car drives in either)', async () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const viewer = fakeViewer('orbit');
    const drive = fakeDrive();
    const dock = mountNavDock(host as unknown as HTMLElement, { viewer, loadDrive: async () => drive });
    const root = dock.root as unknown as FakeElement;
    byLabel(root, 'Drive').dispatchEvent(new Event('click'));
    await tick();
    byLabel(root, 'Top').dispatchEvent(new Event('click'));
    await tick();
    expect(viewer.view()).toBe('top');
    expect(drive.enabled()).toBe(true);
    expect(byLabel(root, 'Top').getAttribute('aria-pressed')).toBe('true');
    expect(byLabel(root, 'Drive').getAttribute('aria-pressed')).toBe('true');
  });

  it('follows a drive loaded elsewhere (the panel, C)', () => {
    const host = document.createElement('div') as unknown as FakeElement;
    const drive = fakeDrive();
    const dock = mountNavDock(host as unknown as HTMLElement, { viewer: fakeViewer('orbit'), loadDrive: async () => drive });
    dock.attach(drive);
    drive.enable(true);
    expect(byLabel(dock.root as unknown as FakeElement, 'Drive').getAttribute('aria-pressed')).toBe('true');
  });
});
