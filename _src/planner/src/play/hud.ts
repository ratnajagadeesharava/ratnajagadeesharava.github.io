/** The drive HUD line: body label and size, and the run's narrowest gap, in the current units. */
import { formatLength, type Units } from '../units/length';
import type { Body } from './sweep';

export interface Narrowest {
  width: number;
  left: string;
  right: string;
}

export function bodyText(b: Body, units: Units): string {
  const f = (mm: number) => formatLength(mm, units);
  return `${b.label} ${f(b.w)} × ${f(b.d)} × ${f(b.h)}`;
}

export function narrowestText(n: Narrowest | null, units: Units): string {
  if (!n) return 'Narrowest so far —';
  return `Narrowest so far ${formatLength(n.width, units)} · ${n.left || 'open'} ↔ ${n.right || 'open'}`;
}

export function hudText(b: Body, n: Narrowest | null, units: Units): string {
  return `${bodyText(b, units)} · ${narrowestText(n, units)}`;
}
