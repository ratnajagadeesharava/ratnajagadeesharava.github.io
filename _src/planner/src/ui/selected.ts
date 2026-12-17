/** Selected: edit every field of the selected piece; rotate, duplicate, delete, lock. */
import { newId, replacePiece, type Pointer } from '../interact/pointer';
import type { Piece } from '../layout/types';
import type { Store } from '../layout/store';
import { el, isFocused, uid } from './dom';
import { pieceForm } from './pieceForm';

const DUPLICATE_OFFSET = 200;
const mod360 = (a: number) => Math.round((((a % 360) + 360) % 360) * 1e6) / 1e6;

export function mountSelected(root: HTMLElement, ctx: { store: Store; pointer: Pointer }): { update(): void } {
  const { store, pointer } = ctx;
  const current = (): Piece | undefined => {
    const id = pointer.selected();
    return id ? store.get().pieces.find((p) => p.id === id) : undefined;
  };
  /**
   * The piece the form is showing. Edits commit to it, not to the current selection: a click on
   * another piece selects it on pointerdown, before the edited field blurs and fires change.
   */
  let shownId: string | null = null;
  const shown = (): Piece | undefined => (shownId ? store.get().pieces.find((p) => p.id === shownId) : undefined);
  /** A colour drag in progress has put history-less previews in the store. */
  let previewing = false;

  const form = pieceForm(() => store.get().units, {
    idPrefix: 'sel',
    onCommit({ colorPreview }) {
      const p = shown();
      const spec = form.values();
      if (!p || !spec || p.locked) return;
      const next: Piece = { ...p, ...spec };
      if (spec.shape !== 'lshape') delete next.arm;
      if (colorPreview) {
        if (next.color === p.color) return;
        previewing = true;
        store.set(replacePiece(store.get(), next), { history: false });
        return;
      }
      if (!previewing && JSON.stringify(next) === JSON.stringify(p)) return;
      previewing = false;
      store.set(replacePiece(store.get(), next));
    },
  });

  const rotId = uid('sel-rot');
  const rot = el('input', { id: rotId, type: 'number', min: 0, max: 359, step: 15 });
  rot.addEventListener('change', () => {
    const p = shown();
    const v = Number(rot.value);
    if (!p || p.locked || !Number.isFinite(v)) return;
    store.set(replacePiece(store.get(), { ...p, rot: mod360(v) }));
  });
  const turn = (deg: number) => () => {
    const p = current();
    if (!p || p.locked) return;
    store.set(replacePiece(store.get(), { ...p, rot: mod360(p.rot + deg) }));
  };
  const rotL = el('button', { type: 'button', class: 'btn', title: 'Turn 15° anticlockwise', onclick: turn(-15) }, ['−15°']);
  const rotR = el('button', { type: 'button', class: 'btn', title: 'Turn 15° clockwise', onclick: turn(15) }, ['+15°']);
  const rot90 = el('button', { type: 'button', class: 'btn', title: 'Turn 90° (R)', onclick: turn(90) }, ['90°']);

  const dup = el('button', { type: 'button', class: 'btn', title: 'Duplicate (Ctrl+D)' }, ['Duplicate']);
  dup.addEventListener('click', () => {
    const p = current();
    if (!p) return;
    const copy: Piece = { ...p, id: newId(), x: p.x + DUPLICATE_OFFSET, z: p.z + DUPLICATE_OFFSET, locked: false };
    store.set({ ...store.get(), pieces: [...store.get().pieces, copy] });
    pointer.select(copy.id);
  });
  const del = el('button', { type: 'button', class: 'btn danger', title: 'Delete (Del)' }, ['Delete']);
  del.addEventListener('click', () => {
    const p = current();
    if (!p || p.locked) return;
    store.set({ ...store.get(), pieces: store.get().pieces.filter((q) => q.id !== p.id) });
    pointer.select(null);
  });
  const lockId = uid('sel-lock');
  const lock = el('input', { id: lockId, type: 'checkbox' });
  lock.addEventListener('change', () => {
    const p = current();
    if (!p) return;
    store.set(replacePiece(store.get(), { ...p, locked: lock.checked }));
  });

  const empty = el('p', { class: 'muted' }, ['Click a piece in the view, or in the Rooms list.']);
  const body = el('div', { class: 'selected-body' }, [
    form.root,
    el('div', { class: 'field' }, [
      el('label', { for: rotId }, ['Rotation (°)']),
      el('div', { class: 'inline' }, [rot, rotL, rotR, rot90]),
    ]),
    el('div', { class: 'actions' }, [
      el('label', { class: 'check', for: lockId }, [lock, 'Locked']),
      dup,
      del,
    ]),
  ]);
  root.append(empty, body);

  function update(): void {
    // switching pieces: a field still being edited commits (on blur) to the piece it was typed for
    if (shownId !== (pointer.selected() ?? null)) {
      const active = document.activeElement as HTMLElement | null;
      if (active && body.contains(active)) active.blur();
    }
    const p = current();
    empty.hidden = !!p;
    body.hidden = !p;
    if (!p) {
      shownId = null;
      return;
    }
    if (shownId !== p.id) previewing = false;
    shownId = p.id;
    form.set(p);
    form.refreshUnits();
    form.setDisabled(p.locked);
    if (!isFocused(rot)) rot.value = String(Math.round(p.rot * 100) / 100);
    rot.disabled = rotL.disabled = rotR.disabled = rot90.disabled = p.locked;
    lock.checked = p.locked;
    del.disabled = p.locked;
    del.title = p.locked ? 'Unlock to delete' : 'Delete (Del)';
  }
  update();
  return { update };
}
