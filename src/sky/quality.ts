/**
 * 품질 단계. `?quality=low` 는 빛무리 반지름을 절반으로, 픽셀 비율 상한을 1.5로 낮춘다.
 * 별의 개수와 위치는 어느 단계에서도 같다.
 */
export type Quality = 'high' | 'low';

export const QUALITY_SETTINGS: Record<Quality, { glowScale: number; maxPixelRatio: number }> = {
  high: { glowScale: 1, maxPixelRatio: 2 },
  low: { glowScale: 0.5, maxPixelRatio: 1.5 },
};

export function qualityFromSearch(search: string): Quality {
  return new URLSearchParams(search).get('quality') === 'low' ? 'low' : 'high';
}
