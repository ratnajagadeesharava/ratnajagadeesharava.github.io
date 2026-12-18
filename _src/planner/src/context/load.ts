/**
 * The complete floor's shell (a lazy chunk, in every build), and the flats' numbers for the
 * where-am-I label: those come only from the git-ignored reference/flat-labels.ts, in mode
 * "full" (`npm run dev:full` / `build:full`). The public build has none and shows no numbers.
 */
import type { ContextShell } from './types';

/** Flat key (an area's `key`, or 'own' for the flat itself) to the number shown for it. */
export type FlatLabels = Record<string, string>;

export async function loadContext(): Promise<ContextShell> {
  return (await import('./floor')).default;
}

export async function loadFlatLabels(): Promise<FlatLabels> {
  if (import.meta.env.MODE !== 'full') return {};
  const mods = import.meta.glob<{ default: FlatLabels }>('../../reference/flat-labels.ts');
  const load = Object.values(mods)[0];
  return load ? (await load()).default : {};
}
