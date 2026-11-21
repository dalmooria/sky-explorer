import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { starHorizontal } from '../astro/stars';
import type { Horizontal, Place } from '../astro/types';
import { loadSkyData, type Constellation, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import {
  allConstellationSkies,
  bearingFromUpDeg,
  constellationOfHip,
  constellationSky,
  positionSentence,
  starConversionCount,
  type ConstellationSky,
} from './constellation-geometry';

const DEG = Math.PI / 180;

// 앱과 같은 불러오기(loadSkyData)로 실제 자료를 읽는다.
const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const place = (id: string): Place => {
  const p = placeById(id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const con = (iau: string): Constellation => {
  const c = data.constellations.find((x) => x.iau === iau);
  if (!c) throw new Error(`no constellation ${iau}`);
  return c;
};
const angleDiff = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * 따로 적은 기울기: 가운데 C 에서 접평면의 두 단위 벡터(위 = 고도가 느는 쪽, 오른쪽 = 방위가 느는 쪽)를 만들고
 * 가장 밝은 별 B 의 단위 벡터를 그 둘에 투영해 atan2(오른쪽, 위). 좌표는 (북, 동, 천정).
 */
function independentTilt(c: Horizontal, b: Horizontal): number {
  const vec = (h: Horizontal) => {
    const a = h.altDeg * DEG;
    const z = h.azDeg * DEG;
    return [Math.cos(a) * Math.cos(z), Math.cos(a) * Math.sin(z), Math.sin(a)];
  };
  const a = c.altDeg * DEG;
  const z = c.azDeg * DEG;
  const up = [-Math.sin(a) * Math.cos(z), -Math.sin(a) * Math.sin(z), Math.cos(a)];
  const right = [-Math.sin(z), Math.cos(z), 0];
  const v = vec(b);
  const dot = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  return ((Math.atan2(dot(v, right), dot(v, up)) / DEG) % 360 + 360) % 360;
}

function brightest(sky: ConstellationSky) {
  return [...sky.stars].sort((p, q) => p.mag - q.mag || p.hip - q.hip)[0];
}

const T0 = new Date('2026-01-15T12:00:00Z');

describe('constellationSky', () => {
  test('오리온자리, 서울 2026-01-15 21:00: 가운데 방위 143.7°, 고도 53.4°, 모두 위', () => {
    const sky = constellationSky(con('Ori'), data, place('seoul'), T0);
    expect(sky.iau).toBe('Ori');
    expect(sky.nameKo).toBe(con('Ori').nameKo);
    expect(Math.abs(sky.centre.azDeg - 143.7)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(sky.centre.altDeg - 53.4)).toBeLessThanOrEqual(0.5);
    expect(sky.visibility).toBe('up');
    const joins = con('Ori').lines.reduce((s, l) => s + l.length - 1, 0);
    expect(sky.segments.length).toBe(joins);
    expect(sky.stars.length).toBe(new Set(con('Ori').lines.flat()).size);
  });

  test('별의 지평 좌표는 고유운동을 넣은 starHorizontal 과 같다', () => {
    const sky = constellationSky(con('Ori'), data, place('seoul'), T0);
    for (const s of sky.stars) {
      expect(s.h).toEqual(starHorizontal(data.byHip.get(s.hip)!, place('seoul'), T0));
      expect(s.mag).toBe(data.byHip.get(s.hip)!.mag);
    }
  });

  test('가운데는 별들의 단위 벡터 평균의 방향이다(이름표와 같은 규칙)', () => {
    const sky = constellationSky(con('Cas'), data, place('seoul'), T0);
    const sum = [0, 0, 0];
    for (const s of sky.stars) {
      const a = s.h.altDeg * DEG;
      const z = s.h.azDeg * DEG;
      sum[0] += Math.cos(a) * Math.cos(z);
      sum[1] += Math.cos(a) * Math.sin(z);
      sum[2] += Math.sin(a);
    }
    const n = Math.hypot(...sum);
    expect(sky.centre.altDeg).toBeCloseTo(Math.asin(sum[2] / n) / DEG, 9);
    expect(angleDiff(sky.centre.azDeg, (Math.atan2(sum[1], sum[0]) / DEG + 360) % 360)).toBeLessThan(1e-9);
  });

  test('작은곰자리, 우수아이아: below (가장 높은 별이 약 −36.5°)', () => {
    const sky = constellationSky(con('UMi'), data, place('ushuaia'), T0);
    expect(sky.visibility).toBe('below');
    const top = Math.max(...sky.stars.map((s) => s.h.altDeg));
    expect(Math.abs(top - -36.5)).toBeLessThanOrEqual(0.5);
  });

  test('작은곰자리, 싱가포르: partial (가운데는 약 −8.3° 지만 가장 높은 별은 지평선 위)', () => {
    const sky = constellationSky(con('UMi'), data, place('singapore'), T0);
    expect(sky.visibility).toBe('partial');
    expect(Math.abs(sky.centre.altDeg - -8.3)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...sky.stars.map((s) => s.h.altDeg))).toBeGreaterThanOrEqual(0);
  });

  test('byHip 에 없는 HIP 는 빠지고 그 HIP 가 든 선분도 빠진다. 던지지 않는다', () => {
    const fake: Constellation = { iau: 'Xxx', nameKo: '시험', lines: [[27989, 999999999, 26727, 24436]] };
    const sky = constellationSky(fake, data, place('seoul'), T0);
    expect(sky.stars.map((s) => s.hip).sort()).toEqual([24436, 26727, 27989]);
    expect(sky.segments.length).toBe(1);
  });

  test('별이 하나도 없으면 가운데는 천저, below, 기울기 null', () => {
    const fake: Constellation = { iau: 'Xxx', nameKo: '시험', lines: [[999999998, 999999999]] };
    const sky = constellationSky(fake, data, place('seoul'), T0);
    expect(sky.stars).toEqual([]);
    expect(sky.segments).toEqual([]);
    expect(sky.centre).toEqual({ azDeg: 0, altDeg: -90 });
    expect(sky.visibility).toBe('below');
    expect(sky.tiltDeg).toBeNull();
  });

  test('별이 하나뿐이면 가운데는 그 별이고 기울기는 null', () => {
    const fake: Constellation = { iau: 'Xxx', nameKo: '시험', lines: [[27989]] };
    const sky = constellationSky(fake, data, place('seoul'), T0);
    expect(sky.centre.altDeg).toBeCloseTo(sky.stars[0].h.altDeg, 9);
    expect(sky.tiltDeg).toBeNull();
  });
});

describe('tiltDeg', () => {
  test('방향 각의 손 계산 사례: 위 0°, 방위가 느는 쪽 90°, 아래 180°, 방위가 주는 쪽 270°', () => {
    const c = { azDeg: 180, altDeg: 30 };
    const b90 = bearingFromUpDeg(c, { azDeg: 190, altDeg: 30 })!;
    expect(b90).toBeGreaterThan(80);
    expect(b90).toBeLessThan(90);
    const b270 = bearingFromUpDeg(c, { azDeg: 170, altDeg: 30 })!;
    expect(b270).toBeGreaterThan(270);
    expect(b270).toBeLessThan(280);
    expect(bearingFromUpDeg(c, { azDeg: 180, altDeg: 40 })).toBeCloseTo(0, 9);
    expect(bearingFromUpDeg(c, { azDeg: 180, altDeg: 20 })).toBeCloseTo(180, 9);
    const wrap = bearingFromUpDeg({ azDeg: 359, altDeg: 10 }, { azDeg: 1, altDeg: 10 })!;
    expect(Math.abs(wrap - 90)).toBeLessThan(1);
    expect(bearingFromUpDeg(c, c)).toBeNull();
    expect(bearingFromUpDeg({ azDeg: 0, altDeg: 89.6 }, c)).toBeNull();
  });

  test('constellationSky 의 기울기는 따로 적은 식(접평면 투영)과 같다', () => {
    for (const id of ['seoul', 'sydney', 'singapore']) {
      for (const iau of ['Ori', 'UMa', 'Cru', 'Cas', 'Sco']) {
        const sky = constellationSky(con(iau), data, place(id), T0);
        if (sky.tiltDeg === null) continue;
        expect(sky.tiltDeg).toBeGreaterThanOrEqual(0);
        expect(sky.tiltDeg).toBeLessThan(360);
        expect(angleDiff(sky.tiltDeg, independentTilt(sky.centre, brightest(sky).h))).toBeLessThan(1e-6);
      }
    }
  });

  test('서울과 시드니의 오리온자리: 2026-01-15T12Z 에 차이 156°±3', () => {
    const a = constellationSky(con('Ori'), data, place('seoul'), T0);
    const b = constellationSky(con('Ori'), data, place('sydney'), T0);
    expect(Math.abs(angleDiff(a.tiltDeg!, b.tiltDeg!) - 156)).toBeLessThanOrEqual(3);
    // 기대값은 따로 적은 식으로도 같은 범위다
    const ia = independentTilt(a.centre, brightest(a).h);
    const ib = independentTilt(b.centre, brightest(b).h);
    expect(Math.abs(angleDiff(ia, ib) - 156)).toBeLessThanOrEqual(3);
  });

  test('2026-11-21T12Z 에는 둘 다 up, 차이 60°~120°; 2026-11-15T15Z 에는 약 124°', () => {
    const w1 = new Date('2026-11-21T12:00:00Z');
    const a = constellationSky(con('Ori'), data, place('seoul'), w1);
    const b = constellationSky(con('Ori'), data, place('sydney'), w1);
    expect(a.visibility).toBe('up');
    expect(b.visibility).toBe('up');
    const d1 = angleDiff(a.tiltDeg!, b.tiltDeg!);
    expect(d1).toBeGreaterThanOrEqual(60);
    expect(d1).toBeLessThanOrEqual(120);
    const w2 = new Date('2026-11-15T15:00:00Z');
    const d2 = angleDiff(
      constellationSky(con('Ori'), data, place('seoul'), w2).tiltDeg!,
      constellationSky(con('Ori'), data, place('sydney'), w2).tiltDeg!,
    );
    expect(Math.abs(d2 - 124)).toBeLessThanOrEqual(3);
  });
});

describe('88개 × 4곳 × 6순간', () => {
  const places = ['seoul', 'sydney', 'singapore', 'ushuaia'].map(place);
  const instants = [
    '1900-01-01T12:00:00Z',
    '2026-01-15T12:00:00Z',
    '2026-04-01T00:00:00Z',
    '2026-07-15T18:30:00Z',
    '2026-11-21T12:00:00Z',
    '2100-12-30T06:00:00Z',
  ].map((s) => new Date(s));

  test('던지지 않고 수는 유한하며, visibility 는 별 고도를 직접 센 것과 같다', () => {
    for (const p of places) {
      for (const w of instants) {
        const skies = allConstellationSkies(data, p, w);
        expect(skies.length).toBe(88);
        skies.forEach((sky, i) => {
          expect(sky.iau).toBe(data.constellations[i].iau);
          expect(Number.isFinite(sky.centre.azDeg) && Number.isFinite(sky.centre.altDeg)).toBe(true);
          expect(sky.centre.azDeg).toBeGreaterThanOrEqual(0);
          expect(sky.centre.azDeg).toBeLessThan(360);
          if (sky.tiltDeg !== null) expect(Number.isFinite(sky.tiltDeg)).toBe(true);
          for (const s of sky.stars) expect(Number.isFinite(s.h.azDeg) && Number.isFinite(s.h.altDeg)).toBe(true);
          const up = sky.stars.filter((s) => s.h.altDeg >= 0).length;
          const expected = up === sky.stars.length ? 'up' : up === 0 ? 'below' : 'partial';
          expect(sky.visibility).toBe(expected);
          expect(typeof positionSentence(sky)).toBe('string');
        });
      }
    }
  });
});

describe('allConstellationSkies', () => {
  test('같은 인자로 두 번 부르면 같은 배열이고 별 계산을 더 하지 않는다. 서로 다른 별은 한 번씩만 계산한다', () => {
    const w = new Date('2026-03-03T03:03:03Z');
    const before = starConversionCount();
    const first = allConstellationSkies(data, place('seoul'), w);
    const distinct = new Set(data.constellations.flatMap((c) => c.lines.flat())).size;
    expect(starConversionCount() - before).toBe(distinct);
    const mid = starConversionCount();
    const again = allConstellationSkies(data, { ...place('seoul') }, new Date(w.getTime()));
    expect(again).toBe(first);
    expect(starConversionCount()).toBe(mid);
    // 다른 순간이면 새로 계산한다
    const other = allConstellationSkies(data, place('seoul'), new Date(w.getTime() + 1));
    expect(other).not.toBe(first);
  });

  test('기억한 배열과 그 원소는 얼어 있어 호출자가 바꿀 수 없다', () => {
    const skies = allConstellationSkies(data, place('seoul'), T0);
    expect(Object.isFrozen(skies)).toBe(true);
    for (const s of skies) expect(Object.isFrozen(s)).toBe(true);
    expect(() => (skies as ConstellationSky[]).sort()).toThrow();
    expect(() => {
      (skies[0] as { visibility: string }).visibility = 'up';
    }).toThrow();
    expect(allConstellationSkies(data, place('seoul'), T0)[0].iau).toBe(data.constellations[0].iau);
  });

  test('각 별자리의 결과는 constellationSky 와 같다', () => {
    const skies = allConstellationSkies(data, place('sydney'), T0);
    for (const iau of ['Ori', 'And', 'Peg', 'Car']) {
      expect(skies.find((s) => s.iau === iau)).toEqual(constellationSky(con(iau), data, place('sydney'), T0));
    }
  });

  test('다른 자료(같은 장소·순간)는 기억한 결과를 쓰지 않는다', () => {
    const real = allConstellationSkies(data, place('seoul'), T0);
    const small = { byHip: data.byHip, constellations: [con('Ori')] };
    const s = allConstellationSkies(small, place('seoul'), T0);
    expect(s).not.toBe(real);
    expect(s.length).toBe(1);
  });
});

describe('constellationOfHip', () => {
  test('27989(베텔게우스)는 Ori, 선에 없는 HIP 는 null', () => {
    expect(constellationOfHip(27989, data.constellations)).toBe('Ori');
    expect(constellationOfHip(32349, data.constellations)).toBe('CMa');
    expect(constellationOfHip(1, data.constellations)).toBeNull();
  });

  test('두 별자리에 함께 든 별은 넷이고, 자료 순서에서 먼저 나오는 별자리다', () => {
    const owners = new Map<number, string[]>();
    for (const c of data.constellations) {
      for (const hip of new Set(c.lines.flat())) owners.set(hip, [...(owners.get(hip) ?? []), c.iau]);
    }
    const shared = [...owners].filter(([, v]) => v.length > 1);
    expect(shared.length).toBe(4);
    for (const [hip, v] of shared) expect(constellationOfHip(hip, data.constellations)).toBe(v[0]);
    expect(constellationOfHip(677, data.constellations)).toBe('And');
    expect(constellationOfHip(25428, data.constellations)).toBe('Aur');
    expect(constellationOfHip(31685, data.constellations)).toBe('Car');
    expect(constellationOfHip(39429, data.constellations)).toBe('Car');
  });
});

describe('positionSentence', () => {
  const sky = (azDeg: number, altDeg: number, visibility: ConstellationSky['visibility'] = 'up'): ConstellationSky => ({
    iau: 'Xxx',
    nameKo: '시험',
    stars: [],
    segments: [],
    centre: { azDeg, altDeg },
    visibility,
    tiltDeg: null,
  });

  test('세 고도 구간', () => {
    expect(positionSentence(sky(180, 10))).toBe('지금 남쪽 하늘에 낮게 떠 있어.');
    expect(positionSentence(sky(180, 29.99))).toBe('지금 남쪽 하늘에 낮게 떠 있어.');
    expect(positionSentence(sky(180, 30))).toBe('지금 남쪽 하늘에 떠 있어.');
    expect(positionSentence(sky(180, 59.99))).toBe('지금 남쪽 하늘에 떠 있어.');
    expect(positionSentence(sky(180, 60))).toBe('지금 남쪽 하늘에 높이 떠 있어.');
    expect(positionSentence(sky(180, 79.99))).toBe('지금 남쪽 하늘에 높이 떠 있어.');
  });

  test('80° 이상이면 머리 위 가까이', () => {
    expect(positionSentence(sky(180, 80))).toBe('지금 머리 위 가까이에 떠 있어.');
    expect(positionSentence(sky(0, 89.9))).toBe('지금 머리 위 가까이에 떠 있어.');
  });

  test('8방위: 45° 칸의 가운데가 그 방위', () => {
    const names = ['북쪽', '북동쪽', '동쪽', '남동쪽', '남쪽', '남서쪽', '서쪽', '북서쪽'];
    names.forEach((n, i) => {
      expect(positionSentence(sky(i * 45, 40))).toBe(`지금 ${n} 하늘에 떠 있어.`);
      expect(positionSentence(sky((i * 45 + 22.4 + 360) % 360, 40))).toBe(`지금 ${n} 하늘에 떠 있어.`);
      expect(positionSentence(sky((i * 45 - 22.4 + 360) % 360, 40))).toBe(`지금 ${n} 하늘에 떠 있어.`);
    });
    expect(positionSentence(sky(22.5, 40))).toBe('지금 북동쪽 하늘에 떠 있어.');
    expect(positionSentence(sky(337.5, 40))).toBe('지금 북쪽 하늘에 떠 있어.');
    expect(positionSentence(sky(359.9, 40))).toBe('지금 북쪽 하늘에 떠 있어.');
  });

  test('partial 과 below', () => {
    expect(positionSentence(sky(180, -5, 'partial'))).toBe('지금 일부만 땅 위에 있어.');
    expect(positionSentence(sky(180, 50, 'partial'))).toBe('지금 일부만 땅 위에 있어.');
    expect(positionSentence(sky(180, -40, 'below'))).toBe('지금은 땅 아래에 있어.');
  });

  test('실제 자료: 서울 오리온자리', () => {
    expect(positionSentence(constellationSky(con('Ori'), data, place('seoul'), T0))).toBe('지금 남동쪽 하늘에 떠 있어.');
  });
});
