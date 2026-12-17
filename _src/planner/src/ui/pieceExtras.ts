/**
 * The Selected form's extra rows: Material, Lamp (`glow`), and Front (kind, leaves, drawer
 * depth). The Front row shows only for shapes that can carry a front; a bed takes drawers only.
 */
import { DEFAULT_MATERIAL, FRONT_SHAPES, type Front, type Material, type Piece, type Shape } from '../layout/types';
import type { Units } from '../units/length';
import { el, uid } from './dom';
import { lengthField } from './fields';

type FrontKind = Front['kind'] | 'none';

const MATERIALS: { id: Material; label: string }[] = [
  { id: 'fabric', label: 'Fabric' },
  { id: 'wood', label: 'Wood' },
  { id: 'metal', label: 'Metal' },
  { id: 'plain', label: 'Plain' },
];
const KINDS: { id: FrontKind; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'hinged', label: 'Hinged' },
  { id: 'sliding', label: 'Sliding' },
  { id: 'drawers', label: 'Drawers' },
];
/** Drawers shorter than this are not worth a zone. */
export const MIN_DRAWER_DEPTH = 50;

export type Extras = Pick<Piece, 'material' | 'glow' | 'front'>;

export interface PieceExtras {
  root: HTMLElement;
  /** The front row, hidden for shapes that cannot carry a front. */
  frontRow: HTMLElement;
  /** The extra fields as a patch (absent keys mean "remove"), or null if one is invalid. */
  values(shape: Shape): Extras | null;
  set(p: Piece): void;
  refreshUnits(): void;
  setDisabled(on: boolean): void;
}

const kindsFor = (shape: Shape) => KINDS.filter((k) => shape !== 'bed' || k.id === 'none' || k.id === 'drawers');

export function pieceExtras(units: () => Units, commit: () => void, idPrefix: string): PieceExtras {
  const matId = uid(`${idPrefix}-mat`);
  const material = el('select', { id: matId, onchange: commit });
  const lampId = uid(`${idPrefix}-lamp`);
  const lamp = el('input', { id: lampId, type: 'checkbox', onchange: commit });

  const kindId = uid(`${idPrefix}-front`);
  const kind = el('select', { id: kindId });
  const leavesId = uid(`${idPrefix}-leaves`);
  const leaves = el(
    'select',
    { id: leavesId, onchange: commit },
    [1, 2, 3, 4].map((n) => el('option', { value: String(n) }, [String(n)])),
  );
  const depth = lengthField('Drawer depth', units, {
    placeholder: 'depth − 5 cm',
    extra: (mm) => (mm < MIN_DRAWER_DEPTH ? 'At least 5 cm' : null),
    onCommit: commit,
  });
  // an emptied depth goes back to the default
  depth.input.addEventListener('change', () => {
    if (!depth.input.value.trim()) commit();
  });
  const leavesField = el('div', { class: 'field' }, [el('label', { for: leavesId }, ['Leaves']), leaves]);

  let shownShape: Shape | null = null;
  const fillKinds = (shape: Shape) => {
    if (shownShape === shape) return;
    shownShape = shape;
    const keep = kind.value;
    kind.replaceChildren(...kindsFor(shape).map((k) => el('option', { value: k.id }, [k.label])));
    kind.value = kindsFor(shape).some((k) => k.id === keep) ? keep : 'none';
  };
  const fillMaterials = (shape: Shape) => {
    const keep = material.value;
    const def = MATERIALS.find((m) => m.id === DEFAULT_MATERIAL[shape])!.label;
    material.replaceChildren(
      el('option', { value: '' }, [`Default (${def.toLowerCase()})`]),
      ...MATERIALS.map((m) => el('option', { value: m.id }, [m.label])),
    );
    material.value = keep;
  };
  const syncKind = () => {
    leavesField.hidden = kind.value !== 'hinged';
    depth.root.hidden = kind.value !== 'drawers';
  };
  kind.addEventListener('change', () => {
    syncKind();
    commit();
  });

  const frontRow = el('div', { class: 'row3 front-row' }, [
    el('div', { class: 'field' }, [el('label', { for: kindId }, ['Front']), kind]),
    leavesField,
    depth.root,
  ]);
  const root = el('div', { class: 'piece-extras' }, [
    el('div', { class: 'row2' }, [
      el('div', { class: 'field' }, [el('label', { for: matId }, ['Material']), material]),
      el('label', { class: 'check', for: lampId, title: 'Glows, and lights the room in the Evening look' }, [lamp, 'Lamp']),
    ]),
    frontRow,
  ]);

  return {
    root,
    frontRow,
    values(shape) {
      const out: Extras = {};
      if (material.value) out.material = material.value as Material;
      if (lamp.checked) out.glow = true;
      const k = kind.value as FrontKind;
      if (!FRONT_SHAPES.has(shape) || k === 'none' || !kindsFor(shape).some((x) => x.id === k)) return out;
      if (k === 'hinged') out.front = { kind: 'hinged', leaves: Number(leaves.value) as 1 | 2 | 3 | 4 };
      else if (k === 'drawers') {
        out.front = { kind: 'drawers' };
        const v = depth.value();
        if (depth.input.value.trim() && v === null) return null;
        if (v !== null) out.front.depth = v;
      } else out.front = { kind: 'sliding' };
      return out;
    },
    set(p) {
      fillMaterials(p.shape);
      fillKinds(p.shape);
      material.value = p.material ?? '';
      lamp.checked = !!p.glow;
      frontRow.hidden = !FRONT_SHAPES.has(p.shape);
      const f = p.front && kindsFor(p.shape).some((k) => k.id === p.front!.kind) ? p.front : undefined;
      kind.value = f?.kind ?? 'none';
      leaves.value = String(f?.leaves ?? 1);
      if (f?.depth !== undefined) depth.set(f.depth);
      else if (document.activeElement !== depth.input) {
        depth.input.value = '';
        depth.validate();
      }
      syncKind();
    },
    refreshUnits() {
      const v = depth.value();
      if (v !== null) depth.set(v);
    },
    setDisabled(on) {
      material.disabled = lamp.disabled = kind.disabled = leaves.disabled = on;
      depth.setDisabled(on);
    },
  };
}
