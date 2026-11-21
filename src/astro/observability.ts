import type { Target, TargetKind } from '../targets/targets';
import { bodyState } from './bodies';
import { moonWash } from './sky-light';
import { separationDeg, targetHorizontal } from './target-position';
import type { Place } from './types';

export type Observability = 'below' | 'tooBright' | 'ok' | 'good';
export const GOOD_ALT_DEG = 20;
export const MOON_BRIGHT_WASH = 0.3;
/** R6: 해 고도 기준 0°, −12°, −18°. */
export type SkyClass = 'bright' | 'stellar' | 'faint';

/** R6: 이 값보다 해가 높으면 그 종류는 보이지 않는다(같으면 어두운 쪽). */
export const SUN_LIMIT_DEG: Record<SkyClass, number> = { bright: 0, stellar: -12, faint: -18 };

export function skyClassOf(t: Target): SkyClass {
  if (t.kind === 'moon') return 'bright';
  if (t.kind === 'planet') return t.body === 'uranus' || t.body === 'neptune' ? 'stellar' : 'bright';
  if (t.kind === 'nebula' || t.kind === 'galaxy') return 'faint';
  return 'stellar';
}

/** 순수한 판정. 테스트는 이 함수에 값을 직접 넣는다. */
export function classify(input: {
  skyClass: SkyClass;
  altDeg: number;
  sunAltDeg: number;
  moonAltDeg: number;
  moonWash: number;
  isMoon: boolean;
}): { state: Observability; moonlit: boolean } {
  if (input.altDeg < 0) return { state: 'below', moonlit: false };
  if (input.sunAltDeg > SUN_LIMIT_DEG[input.skyClass]) return { state: 'tooBright', moonlit: false };
  const moonlit =
    input.skyClass === 'faint' && !input.isMoon && input.moonAltDeg > 0 && input.moonWash >= MOON_BRIGHT_WASH;
  if (input.altDeg >= GOOD_ALT_DEG && !moonlit) return { state: 'good', moonlit: false };
  return { state: 'ok', moonlit };
}

export interface ObservabilityInfo {
  state: Observability;
  moonlit: boolean;
  altDeg: number;
  azDeg: number;
  sunAltDeg: number;
  sunSeparationDeg: number;
}

export function observability(t: Target, place: Place, when: Date): ObservabilityInfo {
  const hor = targetHorizontal(t, place, when);
  const sun = bodyState('sun', place, when);
  const moon = bodyState('moon', place, when);
  const { state, moonlit } = classify({
    skyClass: skyClassOf(t),
    altDeg: hor.altDeg,
    sunAltDeg: sun.horizontal.altDeg,
    moonAltDeg: moon.horizontal.altDeg,
    moonWash: moonWash(moon.horizontal.altDeg, moon.illuminatedFraction),
    isMoon: t.kind === 'moon',
  });
  return {
    state,
    moonlit,
    altDeg: hor.altDeg,
    azDeg: hor.azDeg,
    sunAltDeg: sun.horizontal.altDeg,
    sunSeparationDeg: separationDeg(hor, sun.horizontal),
  };
}

/** R22: 해 고도가 이 값보다 높을 때만 해 가까이를 따진다. */
export const SUN_PROXIMITY_SUN_ALT_DEG = -1;
/** 해가 R22 를 따질 만큼 높은가(해 가까이 판정의 첫 조건). 제안의 훑기가 해의 자리를 계산하기 전에 쓴다. */
export function sunHighEnoughForProximity(sunAltDeg: number): boolean {
  return sunAltDeg > SUN_PROXIMITY_SUN_ALT_DEG;
}

/** R22. */
export function tooCloseToSun(info: Pick<ObservabilityInfo, 'sunAltDeg' | 'sunSeparationDeg'>, shownFieldDeg: number): boolean {
  return sunHighEnoughForProximity(info.sunAltDeg) && info.sunSeparationDeg < Math.max(15, shownFieldDeg / 2 + 5);
}

const LOSS_KNOTS: readonly (readonly [number, number])[] = [
  [-18, 0],
  [-6, 3],
  [0, 8],
];
const LOSS_DAYLIGHT = 12;
const MOON_LOSS_MAG = 1.5;

/** R7. 하늘이 밝아서 줄어드는 등급. */
export function skyLimitLoss(sunAltDeg: number, moonAltDeg: number, moonWashValue: number): number {
  let sun: number;
  if (sunAltDeg <= LOSS_KNOTS[0][0]) sun = LOSS_KNOTS[0][1];
  else if (sunAltDeg > 0) sun = LOSS_DAYLIGHT;
  else {
    sun = LOSS_KNOTS[LOSS_KNOTS.length - 1][1];
    for (let i = 1; i < LOSS_KNOTS.length; i++) {
      const [x0, y0] = LOSS_KNOTS[i - 1];
      const [x1, y1] = LOSS_KNOTS[i];
      if (sunAltDeg <= x1) {
        sun = y0 + ((y1 - y0) * (sunAltDeg - x0)) / (x1 - x0);
        break;
      }
    }
  }
  return sun + (moonAltDeg > 0 ? MOON_LOSS_MAG * moonWashValue : 0);
}

/** 그 한계 등급에서 보이는 정도(assumed). */
export type Detectability = 'none' | 'faint' | 'clear' | 'unknown';
export const EXTENDED_PENALTY_MAG = 1;
/** 퍼진 대상이 또렷이 보이려면 한계 등급보다 이만큼 밝아야 한다. */
const EXTENDED_CLEAR_MARGIN_MAG = 4;

export function detectability(kind: TargetKind, mag: number | null, limitingMag: number): Detectability {
  if (mag === null) return 'unknown';
  if (kind === 'globular' || kind === 'nebula' || kind === 'galaxy') {
    if (mag > limitingMag - EXTENDED_PENALTY_MAG) return 'none';
    if (mag <= limitingMag - EXTENDED_CLEAR_MARGIN_MAG) return 'clear';
    return 'faint';
  }
  return mag <= limitingMag ? 'clear' : 'none';
}

const ORDER: Record<Observability, number> = { good: 0, ok: 1, tooBright: 2, below: 3 };

/** 목록의 순서: good, ok, tooBright, below. 같은 상태 안에서는 고도가 높은 순. */
export function sortByObservability<T extends { info: ObservabilityInfo }>(items: T[]): T[] {
  return [...items].sort((a, b) => ORDER[a.info.state] - ORDER[b.info.state] || b.info.altDeg - a.info.altDeg);
}
