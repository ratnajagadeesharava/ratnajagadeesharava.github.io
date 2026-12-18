/**
 * Saved layouts: the library of named plans in localStorage, autosaved 400 ms after the last
 * change; create, rename, duplicate, delete and switch; export, import and screenshot (the
 * file code is a lazy chunk, io.ts). Switching resets the store, so undo never crosses into
 * another layout.
 *
 * The library key is the source of truth for a layout's name: the store's copy of `name` is
 * overwritten with it whenever the layout is saved or exported.
 */
import { defaultLayout } from '../layout/defaults';
import type { Library } from '../layout/serialize';
import { saveLibrary } from '../layout/serialize';
import type { Store } from '../layout/store';
import type { Layout } from '../layout/types';
import type { Plan } from '../plan/types';
import type { Viewer } from '../render/renderer';
import { el, section, uid } from './dom';

export const NAME_MAX = 60;
export const SAVE_DELAY = 400;
export const NOT_A_LAYOUT = "That file isn't a planner layout";

// ---- pure library helpers (unit-tested) ------------------------------------

/** Trims, collapses whitespace and caps the length. '' means "no usable name". */
export function cleanName(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  // a plain object key that would change the prototype instead of adding a layout
  return s === '__proto__' ? '' : s;
}

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** Is `name` used by a layout other than `except` (case-insensitive)? */
export function nameTaken(names: string[], name: string, except?: string): boolean {
  return names.some((n) => n !== except && same(n, name));
}

/** `base`, or `base 2`, `base 3`… whichever is free. */
export function uniqueName(base: string, names: string[]): string {
  const b = cleanName(base) || 'Plan';
  if (!nameTaken(names, b)) return b;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const c = `${b.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!nameTaken(names, c)) return c;
  }
}

/** The next free "Plan A", "Plan B"… name. */
export function nextPlanName(names: string[]): string {
  for (let i = 0; i < 26; i++) {
    const c = `Plan ${String.fromCharCode(65 + i)}`;
    if (!nameTaken(names, c)) return c;
  }
  return uniqueName('Plan', names);
}

/** Adds a layout under a free name built from `name`, and makes it active. */
export function addLayout(lib: Library, layout: Layout, name: string): Library {
  const n = uniqueName(name, Object.keys(lib.layouts));
  return { active: n, layouts: { ...lib.layouts, [n]: { ...layout, name: n } } };
}

/** Renames a layout, keeping its place in the list; an error message when the name is unusable. */
export function renameLayout(lib: Library, from: string, raw: string): Library | string {
  const to = cleanName(raw);
  if (!to) return 'A layout needs a name';
  if (!Object.hasOwn(lib.layouts, from)) return 'That layout no longer exists';
  if (nameTaken(Object.keys(lib.layouts), to, from)) return 'A layout with that name already exists';
  const layouts = Object.fromEntries(
    Object.entries(lib.layouts).map(([k, v]) => (k === from ? [to, { ...v, name: to }] : [k, v])),
  );
  return { active: lib.active === from ? to : lib.active, layouts };
}

/** Removes a layout; the last one cannot be removed (null). The next layout becomes active. */
export function deleteLayout(lib: Library, name: string): Library | null {
  const keys = Object.keys(lib.layouts);
  if (keys.length <= 1 || !keys.includes(name)) return null;
  const i = keys.indexOf(name);
  const layouts = Object.fromEntries(Object.entries(lib.layouts).filter(([k]) => k !== name));
  const rest = Object.keys(layouts);
  const active = lib.active === name ? rest[Math.min(i, rest.length - 1)]! : lib.active;
  return { active, layouts };
}

/** Runs `fn` once, `ms` after the last call; `flush` runs a pending call now. */
export function debounce(fn: () => void, ms: number): { call(): void; flush(): void } {
  let t: ReturnType<typeof setTimeout> | null = null;
  return {
    call() {
      if (t !== null) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        fn();
      }, ms);
    },
    flush() {
      if (t === null) return;
      clearTimeout(t);
      t = null;
      fn();
    },
  };
}

// ---- banners -----------------------------------------------------------------

/** A dismissible notice over the view. Returns a function that removes it; onDismiss runs when its × is clicked. */
export function showBanner(host: HTMLElement, text: string, onDismiss?: () => void): () => void {
  let stack = host.querySelector<HTMLElement>(':scope > .banners');
  if (!stack) {
    stack = el('div', { class: 'banners' });
    host.append(stack);
  }
  const close = el('button', { type: 'button', class: 'btn icon', 'aria-label': 'Dismiss' }, ['×']);
  const banner = el('div', { class: 'banner', role: 'alert' }, [el('span', {}, [text]), close]);
  const remove = () => banner.remove();
  close.addEventListener('click', () => {
    remove();
    onDismiss?.();
  });
  stack.append(banner);
  return remove;
}

/**
 * Shows one banner while saving fails and removes it once a save works. Dismissing the banner
 * forgets it, so the next failure shows a fresh one instead of failing silently.
 */
export function saveErrorReporter(host: HTMLElement): (err: string | null) => void {
  let shown: (() => void) | null = null;
  return (err) => {
    if (err && !shown) shown = showBanner(host, err, () => (shown = null));
    else if (!err && shown) {
      shown();
      shown = null;
    }
  };
}

// ---- the Layouts section -----------------------------------------------------

export interface LayoutsContext {
  viewer: Viewer;
  store: Store;
  storage: Storage;
  library: Library;
  /** Where banners go (the stage, over the view). */
  bannerHost: HTMLElement;
  /** The plan new and imported layouts are made for (the page's plan). */
  plan: Plan;
  /** The localStorage key the library is saved under (default: the floor page's). */
  storageKey?: string;
  /** A line at the foot of the section (the floor page links to the F006 page here). */
  footer?: HTMLElement;
}

export function mountLayouts(ctx: LayoutsContext): HTMLDetailsElement {
  const { viewer, store, storage, bannerHost, plan, storageKey } = ctx;
  let lib: Library = ctx.library;
  const io = () => import('../io');

  // ---- saving
  const reportSave = saveErrorReporter(bannerHost);
  const save = () => reportSave(saveLibrary(storage, lib, storageKey));
  const autosave = debounce(save, SAVE_DELAY);
  store.subscribe((l) => {
    lib = { ...lib, layouts: { ...lib.layouts, [lib.active]: { ...l, name: lib.active } } };
    autosave.call();
  });
  addEventListener('pagehide', autosave.flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') autosave.flush();
  });

  /** Installs a new library: saves it and, if the active layout changed, loads it with fresh history. */
  const commit = (next: Library, load: boolean) => {
    autosave.flush();
    lib = next;
    if (load) store.reset(lib.layouts[lib.active]!);
    save();
    refresh();
  };

  // ---- controls
  const status = el('p', { class: 'hint', role: 'status' });
  const say = (t: string) => (status.textContent = t);

  const pickId = uid('layout');
  const pick = el('select', { id: pickId });
  pick.addEventListener('change', () => {
    if (pick.value === lib.active || !Object.hasOwn(lib.layouts, pick.value)) return;
    say('');
    commit({ ...lib, active: pick.value }, true);
  });

  const nameId = uid('lname');
  const name = el('input', { id: nameId, type: 'text', maxlength: NAME_MAX, autocomplete: 'off', spellcheck: 'false' });
  name.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') name.blur();
    if (ev.key === 'Escape') {
      name.value = lib.active;
      name.blur();
    }
  });
  name.addEventListener('change', () => {
    const r = renameLayout(lib, lib.active, name.value);
    if (typeof r === 'string') {
      say(r);
      name.value = lib.active;
      return;
    }
    say('');
    commit(r, false);
  });

  const btn = (label: string, title: string, onclick: () => void) =>
    el('button', { type: 'button', class: 'btn', title, onclick }, [label]);

  const newBtn = btn('New', 'Start a new, empty layout', () => {
    const names = Object.keys(lib.layouts);
    const n = nextPlanName(names);
    const blank: Layout = { ...defaultLayout(n, plan), units: store.get().units };
    commit(addLayout(lib, blank, n), true);
    say(`Created ${lib.active}`);
  });
  const dupBtn = btn('Duplicate', 'Copy this layout', () => {
    commit(addLayout(lib, store.get(), `${lib.active} copy`), true);
    say(`Created ${lib.active}`);
  });
  const delBtn = btn('Delete', 'Delete this layout', () => {
    const gone = lib.active;
    if (!confirm(`Delete the layout "${gone}"? This can't be undone.`)) return;
    const next = deleteLayout(lib, gone);
    if (!next) return;
    commit(next, true);
    say(`Deleted ${gone}`);
  });

  const exportBtn = btn('Export', 'Download this layout as a .planner.json file', async () => {
    (await io()).downloadLayout({ ...store.get(), name: lib.active });
  });

  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const importBtn = btn('Import', 'Load a .planner.json file as a new layout', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    const m = await io();
    const l = await m.readLayoutFile(f, plan);
    if (!l) {
      say(NOT_A_LAYOUT);
      return;
    }
    // pieces that stand outside this plan (a file from the other page) are left out, and named
    const { layout, dropped } = m.dropOutside(l, plan);
    commit(addLayout(lib, layout, layout.name), true);
    say(m.importedNote(lib.active, dropped));
  });

  const shotBtn = btn('Screenshot', 'Save the current view as a PNG at twice the resolution', async () => {
    shotBtn.disabled = true;
    try {
      const ok = await (await io()).screenshot(viewer, lib.active);
      say(ok ? '' : "Couldn't take the screenshot");
    } finally {
      shotBtn.disabled = false;
    }
  });

  function refresh(): void {
    const names = Object.keys(lib.layouts);
    pick.replaceChildren(...names.map((n) => el('option', { value: n }, [n])));
    pick.value = lib.active;
    if (document.activeElement !== name) name.value = lib.active;
    delBtn.disabled = names.length <= 1;
    delBtn.title = names.length <= 1 ? 'The last layout cannot be deleted' : 'Delete this layout';
  }
  refresh();

  return section('Layouts', [
    el('div', { class: 'field' }, [el('label', { for: pickId }, ['Layout']), pick]),
    el('div', { class: 'field' }, [el('label', { for: nameId }, ['Name']), name]),
    el('div', { class: 'actions' }, [newBtn, dupBtn, delBtn]),
    el('div', { class: 'actions' }, [exportBtn, importBtn, shotBtn, file]),
    status,
    ...(ctx.footer ? [ctx.footer] : []),
  ]);
}
