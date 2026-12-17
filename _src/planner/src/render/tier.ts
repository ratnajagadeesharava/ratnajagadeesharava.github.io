export type Tier = 'low' | 'high';

export interface TierInput {
  webgpu: boolean;
  dpr: number;
  cores: number;
  mobile: boolean;
}

/** High tier only on a WebGPU backend with 6+ cores on a non-mobile device. */
export function pickTier(i: TierInput): Tier {
  return i.webgpu && i.cores >= 6 && !i.mobile ? 'high' : 'low';
}

/** Device pixel ratio cap per tier. */
export const DPR_CAP: Record<Tier, number> = { high: 2, low: 1.5 };
/** Shadow map size per tier. */
export const SHADOW_SIZE: Record<Tier, number> = { high: 2048, low: 1024 };
