import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { targetById, TARGETS, type Target } from '../targets/targets';
import { bodyState } from './bodies';
import { moonWash } from './sky-light';
import {
  classify,
  detectability,
  GOOD_ALT_DEG,
  observability,
  skyClassOf,
  skyLimitLoss,
  sortByObservability,
  tooCloseToSun,
  type ObservabilityInfo,
  type SkyClass,
} from './observability';

const place = (id: string) => PLACES.find((q) => q.id === id)!;
const target = (id: string): Target => targetById(id)!;

const base = { moonAltDeg: -30, moonWash: 0, isMoon: false };
const c = (skyClass: SkyClass, altDeg: number, sunAltDeg: number, extra: Partial<Parameters<typeof classify>[0]> = {}) =>
  classify({ skyClass, altDeg, sunAltDeg, ...base, ...extra });

describe('classify', () => {
  it('고도 −0.1° 는 below', () => {
    expect(c('bright', -0.1, -30).state).toBe('below');
    expect(c('faint', -0.1, -30).state).toBe('below');
  });

  it('bright: 해 +5° tooBright, −1° good, 고도 10° ok', () => {
    expect(c('bright', 30, 5).state).toBe('tooBright');
    expect(c('bright', 30, -1).state).toBe('good');
    expect(c('bright', 10, -1).state).toBe('ok');
  });

  it('stellar: 해 −10° tooBright, −13° good', () => {
    expect(c('stellar', 30, -10).state).toBe('tooBright');
    expect(c('stellar', 30, -13).state).toBe('good');
  });

  it('faint: 해 −17° tooBright, −19° good', () => {
    expect(c('faint', 40, -17).state).toBe('tooBright');
    expect(c('faint', 40, -19).state).toBe('good');
  });

  it('경계: 고도 0° 는 ok, 20° 는 good', () => {
    expect(GOOD_ALT_DEG).toBe(20);
    expect(c('bright', 0, -30).state).toBe('ok');
    expect(c('bright', 19.999, -30).state).toBe('ok');
    expect(c('bright', 20, -30).state).toBe('good');
  });

  it('경계: 해 고도가 기준과 정확히 같으면 어두운 쪽', () => {
    expect(c('bright', 30, 0).state).toBe('good');
    expect(c('stellar', 30, -12).state).toBe('good');
    expect(c('faint', 30, -18).state).toBe('good');
  });

  it('달빛: faint 는 달 고도 +10°, wash 0.3 이면 ok 이고 moonlit', () => {
    const r = c('faint', 40, -30, { moonAltDeg: 10, moonWash: 0.3 });
    expect(r).toEqual({ state: 'ok', moonlit: true });
  });

  it('달빛: 달 고도 −1° 면 wash 1 이어도 good', () => {
    const r = c('faint', 40, -30, { moonAltDeg: -1, moonWash: 1 });
    expect(r).toEqual({ state: 'good', moonlit: false });
  });

  it('달빛: wash 0.3 미만이면 good', () => {
    expect(c('faint', 40, -30, { moonAltDeg: 10, moonWash: 0.29 }).state).toBe('good');
  });

  it('달빛: stellar 와 bright 는 달빛으로 바뀌지 않는다', () => {
    expect(c('stellar', 40, -30, { moonAltDeg: 60, moonWash: 1 })).toEqual({ state: 'good', moonlit: false });
    expect(c('bright', 40, -30, { moonAltDeg: 60, moonWash: 1 })).toEqual({ state: 'good', moonlit: false });
  });

  it('isMoon 이면 moonlit 은 거짓', () => {
    expect(c('faint', 40, -30, { moonAltDeg: 60, moonWash: 1, isMoon: true }).moonlit).toBe(false);
  });
});

describe('skyClassOf', () => {
  it.each([
    ['moon', 'bright'],
    ['saturn', 'bright'],
    ['mercury', 'bright'],
    ['uranus', 'stellar'],
    ['neptune', 'stellar'],
    ['albireo', 'stellar'],
    ['m13', 'stellar'],
    ['pleiades', 'stellar'],
    ['omega-centauri', 'stellar'],
    ['orion-nebula', 'faint'],
    ['andromeda', 'faint'],
  ])('%s 는 %s', (id, cls) => {
    expect(skyClassOf(target(id))).toBe(cls);
  });

  it('모든 대상이 분류된다', () => {
    for (const t of TARGETS) expect(['bright', 'stellar', 'faint']).toContain(skyClassOf(t));
  });
});

describe('observability (실제 순간)', () => {
  it('서울 2026-11-21T12:00Z 의 토성: good 또는 ok, 해 < −18°, 고도는 bodyState 와 같다', () => {
    const seoul = place('seoul');
    const when = new Date('2026-11-21T12:00:00Z');
    const info = observability(target('saturn'), seoul, when);
    expect(['good', 'ok']).toContain(info.state);
    expect(info.sunAltDeg).toBeLessThan(-18);
    const hor = bodyState('saturn', seoul, when).horizontal;
    expect(info.altDeg).toBe(hor.altDeg);
    expect(info.azDeg).toBe(hor.azDeg);
    expect(info.sunSeparationDeg).toBeGreaterThan(0);
  });
});

describe('tooCloseToSun (R22)', () => {
  it('해 +10°, 12° 떨어진 수성: 시야 60°, 6.6°, 1° 모두 참', () => {
    const info = { sunAltDeg: 10, sunSeparationDeg: 12 };
    for (const f of [60, 6.6, 1]) expect(tooCloseToSun(info, f)).toBe(true);
  });

  it('20° 떨어져 있으면 시야 6.6° 거짓, 시야 60° 참', () => {
    const info = { sunAltDeg: 10, sunSeparationDeg: 20 };
    expect(tooCloseToSun(info, 6.6)).toBe(false);
    expect(tooCloseToSun(info, 60)).toBe(true);
  });

  it('해 고도 −2° 면 어떤 경우에도 거짓', () => {
    for (const f of [60, 6.6, 1]) expect(tooCloseToSun({ sunAltDeg: -2, sunSeparationDeg: 1 }, f)).toBe(false);
  });

  it('해 고도가 정확히 −1° 면 거짓(> −1° 만 해당)', () => {
    expect(tooCloseToSun({ sunAltDeg: -1, sunSeparationDeg: 1 }, 60)).toBe(false);
  });
});

describe('skyLimitLoss (R7)', () => {
  it('매듭: 해 −20° 0, −18° 0, −6° 3, 0° 8, +10° 12', () => {
    expect(skyLimitLoss(-20, -30, 0)).toBe(0);
    expect(skyLimitLoss(-18, -30, 0)).toBe(0);
    expect(skyLimitLoss(-6, -30, 0)).toBe(3);
    expect(skyLimitLoss(0, -30, 0)).toBe(8);
    expect(skyLimitLoss(10, -30, 0)).toBe(12);
  });

  it('매듭 사이는 직선', () => {
    expect(skyLimitLoss(-12, -30, 0)).toBeCloseTo(1.5, 12);
    expect(skyLimitLoss(-3, -30, 0)).toBeCloseTo(5.5, 12);
  });

  it('달: 고도 30°, wash 1 이면 1.5 더하고 달이 지평선 아래면 0', () => {
    expect(skyLimitLoss(-20, 30, 1)).toBeCloseTo(1.5, 12);
    expect(skyLimitLoss(-20, -5, 1)).toBe(0);
    expect(skyLimitLoss(-20, 30, moonWash(30, 0.5))).toBeCloseTo(0.75, 12);
  });

  it('해 고도에 대해 줄어들지 않는다', () => {
    let prev = -Infinity;
    for (let s = -40; s <= 40; s += 0.25) {
      const v = skyLimitLoss(s, -30, 0);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('detectability', () => {
  const limit = 6.5;
  it('퍼진 빛: 안드로메다 faint, 대마젤란 clear, 오메가 센타우리 faint', () => {
    expect(detectability('galaxy', 3.44, limit)).toBe('faint');
    expect(detectability('galaxy', 0.29, limit)).toBe('clear');
    expect(detectability('galaxy', 0.3, limit)).toBe('clear');
    expect(detectability('globular', 5.33, limit)).toBe('faint');
  });

  // 안내서의 표는 용골자리 성운(B 3.0)을 clear 로 적었으나, 규칙(등급 ≤ 한계 − 4 = 2.5)으로는 3.0 이 faint 이다.
  // 규칙대로 단언한다. 보고서의 Concerns 참조.
  it('용골자리 성운(3.0)은 규칙상 faint', () => {
    expect(detectability('nebula', 3.0, limit)).toBe('faint');
    expect(detectability('nebula', 2.5, limit)).toBe('clear');
  });

  it('M13·석호성운·M57·M81 은 none', () => {
    expect(detectability('globular', 5.8, limit)).toBe('none');
    expect(detectability('nebula', 5.8, limit)).toBe('none');
    expect(detectability('nebula', 8.8, limit)).toBe('none');
    expect(detectability('galaxy', 6.92, limit)).toBe('none');
  });

  it('등급이 한계 − 1 과 같으면 faint(> 만 none)', () => {
    expect(detectability('galaxy', 5.5, limit)).toBe('faint');
  });

  it('등급 null 은 unknown', () => {
    expect(detectability('openCluster', null, limit)).toBe('unknown');
    expect(detectability('galaxy', null, limit)).toBe('unknown');
  });

  it('행성: 해왕성 7.9 none, 천왕성 5.7 clear. 달·이중성·산개성단도 점광원 규칙', () => {
    expect(detectability('planet', 7.9, limit)).toBe('none');
    expect(detectability('planet', 5.7, limit)).toBe('clear');
    expect(detectability('double', 6.5, limit)).toBe('clear');
    expect(detectability('openCluster', 6.6, limit)).toBe('none');
    expect(detectability('moon', -12, limit)).toBe('clear');
  });
});

describe('sortByObservability', () => {
  const mk = (state: ObservabilityInfo['state'], altDeg: number, name: string) => ({
    name,
    info: { state, moonlit: false, altDeg, azDeg: 0, sunAltDeg: -30, sunSeparationDeg: 90 },
  });
  it('good, ok, tooBright, below 순이고 같은 상태에서는 고도가 높은 순', () => {
    const items = [mk('below', -20, 'b1'), mk('ok', 5, 'o1'), mk('good', 30, 'g1'), mk('tooBright', 50, 't1'), mk('good', 60, 'g2'), mk('ok', 15, 'o2'), mk('below', -5, 'b2')];
    expect(sortByObservability(items).map((i) => i.name)).toEqual(['g2', 'g1', 'o2', 'o1', 't1', 'b2', 'b1']);
  });
  it('입력 배열을 바꾸지 않는다', () => {
    const items = [mk('below', -20, 'b'), mk('good', 30, 'g')];
    sortByObservability(items);
    expect(items[0].name).toBe('b');
  });
});
