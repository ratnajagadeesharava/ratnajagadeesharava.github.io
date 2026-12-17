/**
 * The complete floor's shell, from the git-ignored reference/ folder, in mode "full" only
 * (`npm run dev:full` / `build:full`). Everywhere else, the public build included, it is null.
 */
import type { ContextShell } from './types';

export async function loadContext(): Promise<ContextShell | null> {
  if (import.meta.env.MODE !== 'full') return null;
  const mods = import.meta.glob<{ default: ContextShell }>('../../reference/floor-context.ts');
  const load = Object.values(mods)[0];
  return load ? (await load()).default : null;
}
