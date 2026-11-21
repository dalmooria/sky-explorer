import { tooCloseToSun, type ObservabilityInfo } from '../astro/observability';
import type { Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';

/**
 * R22 을 화면에서 쓰는 단 하나의 길: 대상이 해에 너무 가까운가. 판정은 장비의 실제 시야(확대 1)로 한다.
 * 관측 화면, 대상 시트, 대상 목록이 모두 이 함수를 쓴다(기준값은 `tooCloseToSun` 한 곳에만 있다).
 */
export function sunFieldDeg(equipment: Equipment): number {
  return opticsOf(equipment).trueFovDeg;
}

export function tooCloseToSunFor(info: Pick<ObservabilityInfo, 'sunAltDeg' | 'sunSeparationDeg'>, equipment: Equipment): boolean {
  return tooCloseToSun(info, sunFieldDeg(equipment));
}

/** 대상 목록의 줄에 쓰는 상태 문장(해 가까이). */
export const SUN_CLOSE_ROW_TEXT = '해 가까이에 있어서 볼 수 없어.';
