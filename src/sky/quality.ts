/**
 * 품질 단계. `?quality=low` 는 빛무리 반지름을 절반으로, 픽셀 비율 상한을 1.5로 낮추고, 별자리 그림을 긴 변 256 으로,
 * 은하수 그림을 512×256 으로 줄여 올린다. 별의 개수와 위치는 어느 단계에서도 같다.
 */
export type Quality = 'high' | 'low';

export interface QualitySettings {
  glowScale: number;
  maxPixelRatio: number;
  /** 별자리 그림의 긴 변 상한(픽셀). 넘으면 보관소가 줄인다. */
  artMaxSide: number;
  /** 은하수 그림의 크기 상한(가로, 세로). 넘으면 줄여 올린다(지금 그림은 1024×512 라 high 에서는 그대로). */
  milkyWayMaxSize: readonly [number, number];
}

export const QUALITY_SETTINGS: Record<Quality, QualitySettings> = {
  high: { glowScale: 1, maxPixelRatio: 2, artMaxSide: 1024, milkyWayMaxSize: [1024, 512] },
  low: { glowScale: 0.5, maxPixelRatio: 1.5, artMaxSide: 256, milkyWayMaxSize: [512, 256] },
};

export function qualityFromSearch(search: string): Quality {
  return new URLSearchParams(search).get('quality') === 'low' ? 'low' : 'high';
}
