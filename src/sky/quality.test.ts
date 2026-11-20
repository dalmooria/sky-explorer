import { describe, expect, test } from 'vitest';
import { QUALITY_SETTINGS, qualityFromSearch } from './quality';

describe('quality', () => {
  test('?quality=low selects the low quality, anything else the high one', () => {
    expect(qualityFromSearch('?quality=low')).toBe('low');
    expect(qualityFromSearch('?debug=1&quality=low')).toBe('low');
    expect(qualityFromSearch('')).toBe('high');
    expect(qualityFromSearch('?quality=ultra')).toBe('high');
  });

  test('low quality halves the glow and caps the pixel ratio at 1.5', () => {
    expect(QUALITY_SETTINGS.low.glowScale).toBe(QUALITY_SETTINGS.high.glowScale / 2);
    expect(QUALITY_SETTINGS.low.maxPixelRatio).toBe(1.5);
    expect(QUALITY_SETTINGS.high.maxPixelRatio).toBe(2);
  });
});
