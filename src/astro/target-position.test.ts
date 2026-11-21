import { describe, expect, it } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { PLACES } from '../data/places';
import { targetById, type Target } from '../targets/targets';
import { bodyState } from './bodies';
import { starHorizontal, type StarPosition } from './stars';
import { separationDeg, targetHorizontal } from './target-position';

const place = (id: string) => {
  const p = PLACES.find((q) => q.id === id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const target = (id: string): Target => {
  const t = targetById(id);
  if (!t) throw new Error(`no target ${id}`);
  return t;
};

describe('targetHorizontal', () => {
  const seoul = place('seoul');

  it('행성은 bodyState 의 지평 좌표와 같다', () => {
    const when = new Date('2026-11-21T12:00:00Z');
    expect(targetHorizontal(target('saturn'), seoul, when)).toEqual(bodyState('saturn', seoul, when).horizontal);
  });

  it('달도 bodyState 와 같다', () => {
    const when = new Date('2026-11-21T12:00:00Z');
    expect(targetHorizontal(target('moon'), seoul, when)).toEqual(bodyState('moon', seoul, when).horizontal);
  });

  it('고정 대상(M13)은 고유운동 0 인 같은 좌표를 starHorizontal 에 넣은 값과 같다', () => {
    const t = target('m13');
    const pos = t.position!;
    const star: StarPosition = { raHours: pos.raHours, decDeg: pos.decDeg, pmRaMasYr: 0, pmDecMasYr: 0 };
    for (const iso of ['1900-06-01T00:00:00Z', '2026-11-21T12:00:00Z', '2100-03-01T00:00:00Z']) {
      const when = new Date(iso);
      const a = targetHorizontal(t, seoul, when);
      const b = starHorizontal(star, seoul, when);
      expect(Math.abs(a.altDeg - b.altDeg)).toBeLessThan(1e-9);
      expect(Math.abs(a.azDeg - b.azDeg)).toBeLessThan(1e-9);
    }
  });

  it('알비레오는 하늘의 별 목록에 있는 같은 HIP 의 별과 1900·2026·2100년 모두 어긋나지 않는다', () => {
    const fields = shippedStars.fields as string[];
    const iHip = fields.indexOf('hip');
    const row = (shippedStars.stars as (number | null)[][]).find((r) => r[iHip] === target('albireo').star!.hip);
    expect(row).toBeDefined();
    const sky: StarPosition = {
      raHours: row![fields.indexOf('raHours')] as number,
      decDeg: row![fields.indexOf('decDeg')] as number,
      pmRaMasYr: row![fields.indexOf('pmRaMasYr')] as number,
      pmDecMasYr: row![fields.indexOf('pmDecMasYr')] as number,
    };
    const t = target('albireo');
    for (const iso of ['1900-06-01T00:00:00Z', '2026-06-01T00:00:00Z', '2100-06-01T00:00:00Z']) {
      const when = new Date(iso);
      const a = targetHorizontal(t, seoul, when);
      // 같은 경로: 대상의 주별을 그대로 starHorizontal 에 넣은 값과 정확히 같다
      const own = starHorizontal(t.star!, seoul, when);
      expect(Math.abs(a.altDeg - own.altDeg)).toBeLessThan(1e-9);
      expect(Math.abs(a.azDeg - own.azDeg)).toBeLessThan(1e-9);
      // 하늘의 별 목록과는 1e-9° 가 아니라 약 3e-4°(1″) 어긋난다: 작업 2 의 대상 자료는 적경을 19.51202 시,
      // 고유운동을 −7.1 mas/년으로 적었고 하늘의 별 목록은 19.512 시, −7.09 mas/년이다(자릿수 차이).
      // 어긋남은 세 시기에 거의 같고(고도 2.2e-4°, 방위 1.5e-4°) 시간에 따라 벌어지지 않는다. 보고서의 Concerns 참조.
      const b = starHorizontal(sky, seoul, when);
      expect(Math.abs(a.altDeg - b.altDeg)).toBeLessThan(3e-4);
      expect(Math.abs(a.azDeg - b.azDeg)).toBeLessThan(3e-4);
    }
  });
});

describe('targetHorizontal: 해는 대상이 될 수 없다', () => {
  it('body 가 sun 인 대상은 던진다', () => {
    const sun = { ...target('saturn'), id: 'sun', body: 'sun' as const };
    expect(() => targetHorizontal(sun, place('seoul'), new Date('2026-11-21T12:00:00Z'))).toThrow(/sun/i);
  });
});

describe('separationDeg 작은 간격', () => {
  const ARCSEC = 1 / 3600;
  const cases: [string, number, number][] = [
    ['천정 근처', 89.9, 0],
    ['지평선 근처', 0.2, 123],
  ];
  for (const [label, alt, az] of cases) {
    for (const arc of [0.5, 5]) {
      it(`${label}: ${arc}″`, () => {
        const d = separationDeg({ azDeg: az, altDeg: alt }, { azDeg: az, altDeg: alt + arc * ARCSEC });
        expect(Math.abs(d - arc * ARCSEC) / (arc * ARCSEC)).toBeLessThan(1e-3);
      });
    }
  }
  it('방위가 0°/360° 를 넘는 경계: 359.9999° 와 0.0001° 는 0.0002°(지평선에서)', () => {
    const d = separationDeg({ azDeg: 359.9999, altDeg: 0 }, { azDeg: 0.0001, altDeg: 0 });
    expect(Math.abs(d - 0.0002) / 0.0002).toBeLessThan(1e-3);
  });
  it('1e-6° 떨어진 두 점은 약 1e-6°', () => {
    const d = separationDeg({ azDeg: 10, altDeg: 30 }, { azDeg: 10, altDeg: 30 + 1e-6 });
    expect(Math.abs(d - 1e-6) / 1e-6).toBeLessThan(1e-3);
  });
});

describe('separationDeg', () => {
  it('같은 점 0, 지평선 위 90° 떨어진 점 90°, 방위 180° 차이 지평선 점은 180°', () => {
    expect(separationDeg({ azDeg: 10, altDeg: 20 }, { azDeg: 10, altDeg: 20 })).toBeCloseTo(0, 9);
    expect(separationDeg({ azDeg: 0, altDeg: 0 }, { azDeg: 90, altDeg: 0 })).toBeCloseTo(90, 9);
    expect(separationDeg({ azDeg: 0, altDeg: 0 }, { azDeg: 180, altDeg: 0 })).toBeCloseTo(180, 9);
    expect(separationDeg({ azDeg: 33, altDeg: 90 }, { azDeg: 200, altDeg: 0 })).toBeCloseTo(90, 9);
  });
});
