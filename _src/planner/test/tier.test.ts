import { describe, expect, it } from 'vitest';
import { pickTier } from '../src/render/tier';

const base = { webgpu: true, dpr: 2, cores: 8, mobile: false };

describe('pickTier', () => {
  it('is high with WebGPU, 6+ cores and a desktop', () => {
    expect(pickTier(base)).toBe('high');
    expect(pickTier({ ...base, cores: 6 })).toBe('high');
  });
  it('is low without WebGPU (WebGL2 fallback)', () => {
    expect(pickTier({ ...base, webgpu: false })).toBe('low');
  });
  it('is low with fewer than 6 cores', () => {
    expect(pickTier({ ...base, cores: 4 })).toBe('low');
  });
  it('is low on mobile', () => {
    expect(pickTier({ ...base, mobile: true })).toBe('low');
  });
});
