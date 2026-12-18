/**
 * "Start in": a compact flat picker at the top of the view. Choosing a flat remembers it
 * (localStorage `planner.startFlat`) and moves there: Top and Orbit frame the flat, Walk stands
 * just inside its main door. Hidden when the plan has a single flat.
 */
import type { FlatInfo } from '../plan/types';
import { START_FLAT_KEY } from '../views/startFlat';

export interface StartInOptions {
  flats: FlatInfo[];
  /** The flat number chosen now. */
  value: number;
  storage: Pick<Storage, 'setItem'>;
  /** Moves to the chosen flat (its id). */
  onPick(flatId: string): void;
}

/** The owner's flat. */
const OWN = 'own';

export function mountStartIn(host: HTMLElement, o: StartInOptions): { root: HTMLElement; select: HTMLSelectElement } {
  const root = document.createElement('div');
  root.className = 'start-in';
  const label = document.createElement('label');
  label.className = 'start-in-label';
  label.setAttribute('for', 'start-in-flat');
  label.textContent = 'Start in';
  const select = document.createElement('select');
  select.setAttribute('id', 'start-in-flat');
  select.title = 'The flat Top and Orbit show and Walk starts in';
  const sorted = [...o.flats].sort((a, b) => a.number - b.number);
  for (const f of sorted) {
    const opt = document.createElement('option');
    opt.setAttribute('value', String(f.number));
    opt.textContent = f.id === OWN ? `Flat ${f.number} (yours)` : `Flat ${f.number}`;
    select.append(opt);
  }
  select.value = String(o.value);
  select.addEventListener('change', () => {
    const f = sorted.find((x) => String(x.number) === select.value);
    if (!f) return;
    try {
      o.storage.setItem(START_FLAT_KEY, String(f.number));
    } catch {
      /* storage refused: the choice lasts this visit */
    }
    o.onPick(f.id);
    // let go of focus, so the arrow keys walk again instead of changing the flat
    select.blur();
  });
  root.append(label, select);
  root.hidden = sorted.length <= 1;
  host.append(root);
  return { root, select };
}
