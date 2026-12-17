/** The piece fields shared by Add piece and Selected: name, shape, sizes, L-shape arm, elevation, colour. */
import type { Piece, Shape } from '../layout/types';
import { MAX_HEIGHT_MM, type Units } from '../units/length';
import { el, isFocused, uid } from './dom';
import { lengthField, type LengthField } from './fields';

export type PieceSpec = Pick<Piece, 'name' | 'shape' | 'w' | 'd' | 'h' | 'elevation' | 'color'> & { arm?: { w: number; d: number } };

export const SHAPES: { id: Shape; label: string }[] = [
  { id: 'box', label: 'Box' },
  { id: 'rounded', label: 'Rounded box' },
  { id: 'cylinder', label: 'Round / oval' },
  { id: 'lshape', label: 'L-shape' },
  { id: 'bed', label: 'Bed' },
];

/** A sensible chaise leg for a w x d L-shape. */
export function defaultArm(w: number, d: number): { w: number; d: number } {
  return { w: Math.round(Math.min(900, w / 2)), d: Math.round(d / 2) };
}

export interface PieceForm {
  root: HTMLElement;
  /** The fields as a piece, or null if any is invalid. */
  values(): PieceSpec | null;
  set(p: PieceSpec): void;
  /** Empty sizes, elevation 0, a box. */
  clear(): void;
  /** Re-validates and re-shows lengths after a unit change. */
  refreshUnits(): void;
  setDisabled(on: boolean): void;
}

export interface PieceFormOpts {
  /** Every keystroke (to enable or disable an Add button). */
  onInput?: () => void;
  /** A field was committed (change event); `colorPreview` is true for colour drags still in progress. */
  onCommit?: (opts: { colorPreview: boolean }) => void;
  idPrefix: string;
}

export function pieceForm(units: () => Units, opts: PieceFormOpts): PieceForm {
  const commit = () => opts.onCommit?.({ colorPreview: false });
  const input = () => opts.onInput?.();

  const nameId = uid(`${opts.idPrefix}-name`);
  const name = el('input', { id: nameId, type: 'text', maxlength: 40, placeholder: 'Sofa', autocomplete: 'off', oninput: input, onchange: commit });
  const shapeId = uid(`${opts.idPrefix}-shape`);
  const shape = el(
    'select',
    { id: shapeId },
    SHAPES.map((s) => el('option', { value: s.id }, [s.label])),
  );

  const lf = (label: string, extra?: Parameters<typeof lengthField>[2]) => lengthField(label, units, { onInput: input, onCommit: commit, ...extra });
  const w = lf('Width');
  const d = lf('Depth');
  // a saved plan keeps heights and elevations up to MAX_HEIGHT_MM, so the form stops there too
  const h = lf('Height', { max: MAX_HEIGHT_MM });
  const armW = lf('Arm width', { extra: (mm) => (w.value() !== null && mm > w.value()! ? 'Arm is wider than the piece' : null) });
  const armD = lf('Arm depth', { extra: (mm) => (d.value() !== null && mm > d.value()! ? 'Arm is deeper than the piece' : null) });
  const elev = lf('Elevation', { allowZero: true, max: MAX_HEIGHT_MM });
  const lengths: LengthField[] = [w, d, h, armW, armD, elev];

  const colorId = uid(`${opts.idPrefix}-color`);
  const color = el('input', {
    id: colorId,
    type: 'color',
    value: '#7c8796',
    oninput: () => opts.onCommit?.({ colorPreview: true }),
    onchange: commit,
  });

  const armRow = el('div', { class: 'row2' }, [armW.root, armD.root]);
  const syncShape = () => {
    armRow.hidden = shape.value !== 'lshape';
    if (shape.value === 'lshape' && w.value() !== null && d.value() !== null && armW.input.value.trim() === '' && armD.input.value.trim() === '') {
      const a = defaultArm(w.value()!, d.value()!);
      armW.set(a.w);
      armD.set(a.d);
    }
  };
  shape.addEventListener('change', () => {
    syncShape();
    input();
    commit();
  });
  // arm limits depend on the piece's width and depth
  for (const f of [w, d]) f.input.addEventListener('input', () => (armW.validate(), armD.validate()));

  const root = el('div', { class: 'piece-form' }, [
    el('div', { class: 'row2' }, [
      el('div', { class: 'field' }, [el('label', { for: nameId }, ['Name']), name]),
      el('div', { class: 'field' }, [el('label', { for: shapeId }, ['Shape']), shape]),
    ]),
    el('div', { class: 'row3' }, [w.root, d.root, h.root]),
    armRow,
    el('div', { class: 'row2' }, [elev.root, el('div', { class: 'field' }, [el('label', { for: colorId }, ['Colour']), color])]),
  ]);
  syncShape();

  return {
    root,
    values() {
      const sh = shape.value as Shape;
      const [W, D, H, E] = [w.value(), d.value(), h.value(), elev.value()];
      if (W === null || D === null || H === null || E === null) return null;
      const spec: PieceSpec = { name: name.value.trim() || 'Piece', shape: sh, w: W, d: D, h: H, elevation: E, color: color.value };
      if (sh === 'lshape') {
        const [aw, ad] = [armW.value(), armD.value()];
        if (aw === null || ad === null) return null;
        spec.arm = { w: aw, d: ad };
      }
      return spec;
    },
    set(p) {
      if (!isFocused(name)) name.value = p.name;
      shape.value = p.shape;
      w.set(p.w);
      d.set(p.d);
      h.set(p.h);
      elev.set(p.elevation);
      if (p.arm) {
        armW.set(p.arm.w);
        armD.set(p.arm.d);
      } else {
        armW.input.value = '';
        armD.input.value = '';
      }
      syncShape();
      color.value = p.color;
    },
    clear() {
      name.value = '';
      shape.value = 'box';
      for (const f of [w, d, h, armW, armD]) {
        f.input.value = '';
        f.validate();
      }
      elev.input.value = '0';
      elev.validate();
      syncShape();
    },
    refreshUnits() {
      for (const f of lengths) {
        const v = f.value();
        if (v !== null && !isFocused(f.input)) f.set(v);
        else f.validate();
      }
    },
    setDisabled(on) {
      for (const f of lengths) f.setDisabled(on);
      name.disabled = shape.disabled = color.disabled = on;
    },
  };
}
