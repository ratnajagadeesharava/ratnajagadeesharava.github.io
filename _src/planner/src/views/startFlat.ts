/**
 * The flat the planner starts in: which one (URL, then the remembered choice, then flat 8) and
 * the box the Top and Orbit views frame for it. Pure, so it is unit-tested.
 */
import { flatOutline } from '../plan/derive';
import type { FlatInfo, Plan } from '../plan/types';
import type { Bounds } from '../render/lights';

const M = 1 / 1000;

/** localStorage key:the number of the flat last chosen to start in. */
export const START_FLAT_KEY = 'planner.startFlat';
/** The owner's flat, the default. */
export const DEFAULT_START_FLAT = 8;

/**
 * The flat number to start in: `?flat=N` in `search` beats the stored value, which beats flat 8.
 * A value that is not one of `flats`' numbers is ignored. A plan without flat 8 (one flat alone)
 * falls back to its first flat.
 */
export function resolveStartFlat(search: string, stored: string | null, flats: FlatInfo[]): number {
  const valid = (s: string | null | undefined): number | null => {
    if (!s || !/^\d+$/.test(s.trim())) return null;
    const n = Number(s.trim());
    return flats.some((f) => f.number === n) ? n : null;
  };
  let fromUrl: string | null = null;
  try {
    fromUrl = new URLSearchParams(search).get('flat');
  } catch {
    /* an odd search string: no flat in it */
  }
  const fallback = flats.some((f) => f.number === DEFAULT_START_FLAT) ? DEFAULT_START_FLAT : (flats[0]?.number ?? DEFAULT_START_FLAT);
  return valid(fromUrl) ?? valid(stored) ?? fallback;
}

/** The box (metres) of a flat's outline; the whole plan's for a flat it does not have. */
export function flatBounds(plan: Plan, flatId: string): Bounds {
  const f = plan.flats.find((x) => x.id === flatId);
  const pts = f?.poly.length ? f.poly : flatOutline(plan);
  const xs = pts.map((p) => p.x * M);
  const zs = pts.map((p) => p.z * M);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}
