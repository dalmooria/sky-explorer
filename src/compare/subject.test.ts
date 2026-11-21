import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { bodyState } from '../astro/bodies';
import { suggest } from '../astro/suggest';
import { targetHorizontal } from '../astro/target-position';
import type { Place } from '../astro/types';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { constellationSky } from '../sky/constellation-geometry';
import { targetById } from '../targets/targets';
import { clampInstant, instantToLocal, localToInstant } from '../time/zoned';
import { aimAtSubject, lastSuggestEvaluations, subjectSky, suggestForSubject } from './subject';

const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const place = (id: string): Place => {
  const p = placeById(id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const con = (iau: string) => data.constellations.find((c) => c.iau === iau)!;
const T0 = new Date('2026-01-15T12:00:00Z');
const DAY = 86_400_000;
const MIN = 60_000;

/** 따로 적은 판정: 해 ≤ −12° 이고 별자리가 below 가 아니면 그 별자리, 아니면 null. */
function visibleSky(iau: string, p: Place, ms: number) {
  const when = new Date(ms);
  if (bodyState('sun', p, when).horizontal.altDeg > -12) return null;
  const sky = constellationSky(con(iau), data, p, when);
  return sky.visibility === 'below' ? null : sky;
}
const visibleAt = (iau: string, p: Place, ms: number): boolean => visibleSky(iau, p, ms) !== null;

/** 별자리의 제안 순간을 실제 별자리로 다시 본다. */
function verifyConstellation(iau: string, p: Place, when: Date): void {
  const sky = constellationSky(con(iau), data, p, when);
  expect(sky.visibility).not.toBe('below');
  expect(bodyState('sun', p, when).horizontal.altDeg).toBeLessThanOrEqual(-12);
}

describe('subjectSky', () => {
  test('별자리: 가운데·visibility·기울기는 constellationSky 의 것, 해 고도는 bodyState', () => {
    const s = subjectSky({ type: 'constellation', iau: 'Ori' }, place('seoul'), T0, data);
    const sky = constellationSky(con('Ori'), data, place('seoul'), T0);
    expect(s.h).toEqual(sky.centre);
    expect(s.visibility).toBe(sky.visibility);
    expect(s.tiltDeg).toBe(sky.tiltDeg);
    expect(s.sunAltDeg).toBe(bodyState('sun', place('seoul'), T0).horizontal.altDeg);
  });

  test('대상: targetHorizontal, up 또는 below, 기울기 null', () => {
    const s = subjectSky({ type: 'target', id: 'saturn' }, place('seoul'), T0, data);
    const h = targetHorizontal(targetById('saturn')!, place('seoul'), T0);
    expect(s.h).toEqual(h);
    expect(s.visibility).toBe(h.altDeg >= 0 ? 'up' : 'below');
    expect(s.tiltDeg).toBeNull();
    const below = subjectSky({ type: 'target', id: 'saturn' }, place('seoul'), new Date('2026-01-15T20:00:00Z'), data);
    expect(below.visibility).toBe(below.h.altDeg >= 0 ? 'up' : 'below');
  });

  test('모르는 별자리·대상은 분명한 오류를 던진다', () => {
    expect(() => subjectSky({ type: 'constellation', iau: 'Zzz' }, place('seoul'), T0, data)).toThrow(/Zzz/);
    expect(() => subjectSky({ type: 'target', id: 'nope' }, place('seoul'), T0, data)).toThrow(/nope/);
  });
});

describe('aimAtSubject', () => {
  test('위에 있으면 주제의 방위·고도, 시야각은 그대로', () => {
    const r = aimAtSubject({ type: 'constellation', iau: 'Ori' }, place('seoul'), T0, data, 60);
    const sky = constellationSky(con('Ori'), data, place('seoul'), T0);
    expect(r.below).toBe(false);
    expect(r.view).toEqual({ azDeg: sky.centre.azDeg, altDeg: sky.centre.altDeg, fovDeg: 60 });
  });

  test('아래에 있으면 그 방위의 고도 0° 와 below: true', () => {
    const r = aimAtSubject({ type: 'constellation', iau: 'UMi' }, place('ushuaia'), T0, data, 50);
    const sky = constellationSky(con('UMi'), data, place('ushuaia'), T0);
    expect(r.below).toBe(true);
    expect(r.view).toEqual({ azDeg: sky.centre.azDeg, altDeg: 0, fovDeg: 50 });
  });

  test('partial 인데 가운데가 지평선 아래면 고도 0°, below 는 false', () => {
    const r = aimAtSubject({ type: 'constellation', iau: 'UMi' }, place('singapore'), T0, data, 50);
    expect(r.below).toBe(false);
    expect(r.view.altDeg).toBe(0);
  });

  test('고도 88° 인 주제는 85° 로', () => {
    // 오리온자리 가운데가 천정 가까이 오는 곳·순간을 자료로 찾는다(적위 ≈ 위도인 곳에서 남중할 때).
    const p: Place = { ...place('singapore'), id: 'x', latDeg: 0, lonDeg: 0 };
    let best: { when: Date; alt: number; lat: number } | null = null;
    for (let lat = -5; lat <= 15; lat += 0.5) {
      const q = { ...p, latDeg: lat };
      for (let h = 0; h < 24; h += 0.25) {
        const w = new Date(Date.UTC(2026, 0, 15) + h * 3600_000);
        const alt = constellationSky(con('Ori'), data, q, w).centre.altDeg;
        if (alt < 89 && alt > 87.5 && (!best || Math.abs(alt - 88) < Math.abs(best.alt - 88))) best = { when: w, alt, lat };
      }
    }
    expect(best).not.toBeNull();
    const r = aimAtSubject({ type: 'constellation', iau: 'Ori' }, { ...p, latDeg: best!.lat }, best!.when, data, 40);
    expect(r.view.altDeg).toBe(85);
    expect(r.below).toBe(false);
  });

  test('대상도 같다: 아래면 고도 0° 와 below', () => {
    const w = new Date('2026-01-15T03:00:00Z');
    const h = targetHorizontal(targetById('saturn')!, place('seoul'), w);
    const r = aimAtSubject({ type: 'target', id: 'saturn' }, place('seoul'), w, data, 30);
    expect(r.below).toBe(h.altDeg < 0);
    expect(r.view.azDeg).toBe(h.azDeg);
    expect(r.view.altDeg).toBe(h.altDeg < 0 ? 0 : Math.min(85, h.altDeg));
  });
});

describe('suggestForSubject', () => {
  test('대상은 suggest 그대로: 서울 2026-01-15T12Z 의 토성(지금 ok)은 null 이 아니다', () => {
    const t = targetById('saturn')!;
    const r = suggestForSubject({ type: 'target', id: 'saturn' }, place('seoul'), T0, data);
    expect(r).not.toBeNull();
    expect(r).toEqual(suggest(t, place('seoul'), T0));
  });

  test('별자리가 지금 보이면(below 가 아니고 해 ≤ −12°) null', () => {
    expect(suggestForSubject({ type: 'constellation', iau: 'Ori' }, place('seoul'), T0, data)).toBeNull();
    // partial 이어도 null
    const late = new Date('2026-01-15T14:00:00Z'); // 싱가포르 22시
    expect(constellationSky(con('UMi'), data, place('singapore'), late).visibility).toBe('partial');
    expect(bodyState('sun', place('singapore'), late).horizontal.altDeg).toBeLessThanOrEqual(-12);
    expect(suggestForSubject({ type: 'constellation', iau: 'UMi' }, place('singapore'), late, data)).toBeNull();
  });

  test('서울 7월 21시의 오리온자리 → goTo, 그 순간에 below 가 아니고 해 ≤ −12°', () => {
    const from = new Date('2026-07-15T12:00:00Z');
    const r = suggestForSubject({ type: 'constellation', iau: 'Ori' }, place('seoul'), from, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind !== 'goTo') return;
    expect(r.instant.getTime()).toBeGreaterThan(from.getTime());
    verifyConstellation('Ori', place('seoul'), r.instant);
    expect(r.withinDay).toBe(r.instant.getTime() - from.getTime() <= DAY);
    const sky = constellationSky(con('Ori'), data, place('seoul'), r.instant);
    expect(r.quality).toBe(sky.stars.every((s) => s.h.altDeg >= 20) ? 'good' : 'ok');
    expect(lastSuggestEvaluations()).toBeLessThanOrEqual(481);
  });

  test('우수아이아의 작은곰자리 → neverRises', () => {
    expect(suggestForSubject({ type: 'constellation', iau: 'UMi' }, place('ushuaia'), T0, data)).toEqual({ kind: 'neverRises' });
  });

  test('위도 −12°, 경도 126.98° 의 작은곰자리는 neverRises 가 아니다(2026-07-15T12Z 에 일부가 떠 있다)', () => {
    const p: Place = { ...place('seoul'), id: 'x', latDeg: -12, lonDeg: 126.98 };
    const w = new Date('2026-07-15T12:00:00Z');
    expect(constellationSky(con('UMi'), data, p, w).visibility).toBe('partial');
    const r = suggestForSubject({ type: 'constellation', iau: 'UMi' }, p, w, data);
    expect(r).not.toEqual({ kind: 'neverRises' });
    if (r?.kind === 'goTo') verifyConstellation('UMi', p, r.instant);
  });

  test('가운데로는 neverRises 지만 별 하나가 오르는 곳: 낮에 찾아도 확인된 goTo', () => {
    // 위도 −14°: 작은곰자리의 가운데는 오르지 않지만 가장 남쪽 별은 지평선 위로 오른다.
    const p: Place = { ...place('seoul'), id: 'x', latDeg: -14, lonDeg: 126.98 };
    const t0 = new Date('2026-07-15T03:00:00Z'); // 그곳의 한낮
    const r = suggestForSubject({ type: 'constellation', iau: 'UMi' }, p, t0, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind === 'goTo') verifyConstellation('UMi', p, r.instant);
    expect(lastSuggestEvaluations()).toBeLessThanOrEqual(481);
  });

  test('트롬쇠의 전갈자리(가운데는 오르지 않고 가장 북쪽 별만 0.5° 쯤 오른다): 확인된 goTo', () => {
    const p = place('tromso');
    const from = new Date('2026-01-15T03:00:00Z');
    const r = suggestForSubject({ type: 'constellation', iau: 'Sco' }, p, from, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind === 'goTo') verifyConstellation('Sco', p, r.instant);
    expect(lastSuggestEvaluations()).toBeLessThanOrEqual(481);
  });

  test('트롬쇠 한여름: 지금 떠 있지만 하늘이 어두워지지 않으면 "지금"이라 하지 않는다', () => {
    const p = place('tromso');
    const from = new Date('2026-06-21T22:00:00Z'); // 현지 자정
    expect(bodyState('sun', p, from).horizontal.altDeg).toBeGreaterThan(-12);
    const upNow = data.constellations.find((c) => constellationSky(c, data, p, from).visibility === 'up')!;
    expect(upNow).toBeTruthy();
    // 따로 훑기: 30분 간격으로 1년 동안 처음 볼 수 있는 때
    let first: number | null = null;
    for (let ms = from.getTime(); ms <= from.getTime() + 366 * DAY; ms += 30 * MIN) {
      if (visibleAt(upNow.iau, p, ms)) {
        first = ms;
        break;
      }
    }
    expect(first).not.toBeNull();
    expect(first! - from.getTime()).toBeGreaterThan(30 * DAY);
    const r = suggestForSubject({ type: 'constellation', iau: upNow.iau }, p, from, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind !== 'goTo') return;
    expect(r.instant.getTime() - from.getTime()).toBeGreaterThan(30 * DAY);
    expect(r.withinDay).toBe(false);
    verifyConstellation(upNow.iau, p, r.instant);
  });

  test('날짜 범위의 끝: 남은 밤에 보이지 않으면 none (범위 밖의 순간을 돌려주지 않는다)', () => {
    const p = place('seoul');
    const from = new Date('2100-12-31T03:00:00Z'); // 현지 2100-12-31 12:00
    expect(instantToLocal(p.timeZone, from).year).toBe(2100);
    const max = clampInstant(p.timeZone, new Date(8.64e15)).getTime();
    // 따로 훑기: 범위의 끝까지 10분 간격으로 볼 수 있는 때가 없다
    let any = false;
    for (let ms = from.getTime(); ms <= max; ms += 10 * MIN) any ||= visibleAt('Sco', p, ms);
    expect(any).toBe(false);
    expect(suggestForSubject({ type: 'constellation', iau: 'Sco' }, p, from, data)).toEqual({ kind: 'none' });
  });

  test('범위 밖의 from 은 범위 안으로 잘라 찾는다', () => {
    const p = place('seoul');
    const from = new Date('1800-01-01T00:00:00Z'); // 서울 오전 9시: 자르지 않으면 지금 볼 수 없다
    const clamped = clampInstant(p.timeZone, from); // 현지 1900-01-01 00:00
    expect(instantToLocal(p.timeZone, clamped)).toMatchObject({ year: 1900, month: 1, day: 1, hour: 0 });
    expect(visibleAt('Ori', p, from.getTime())).toBe(false);
    expect(visibleAt('Ori', p, clamped.getTime())).toBe(true);
    expect(suggestForSubject({ type: 'constellation', iau: 'Ori' }, p, from, data)).toBeNull();
  });

  test('24시간 안에 볼 수 있으면 먼 날로 보내지 않는다: 시드니의 작은사자자리, 2026-06-21 현지 정오', () => {
    const p = place('sydney');
    const from = new Date('2026-06-21T02:00:00Z');
    const r = suggestForSubject({ type: 'constellation', iau: 'LMi' }, p, from, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind !== 'goTo') return;
    expect(r.withinDay).toBe(true);
    expect(r.instant.getTime() - from.getTime()).toBeLessThanOrEqual(DAY);
    verifyConstellation('LMi', p, r.instant);
  });

  test('24시간 안에 볼 수 있으면 먼 날로 보내지 않는다: 트롬쇠의 토끼자리, 2026-03-20 현지 정오', () => {
    const p = place('tromso');
    const from = localToInstant(p.timeZone, { year: 2026, month: 3, day: 20, hour: 12, minute: 0 });
    const r = suggestForSubject({ type: 'constellation', iau: 'Lep' }, p, from, data);
    expect(r?.kind).toBe('goTo');
    if (r?.kind !== 'goTo') return;
    expect(r.withinDay).toBe(true);
    expect(r.instant.getTime() - from.getTime()).toBeLessThanOrEqual(DAY);
    verifyConstellation('Lep', p, r.instant);
  });

  test('성질: 30분 간격 24시간 훑기에 볼 수 있는 때가 있으면 하루 안의 goTo (88 × 4곳 × 4순간)', () => {
    const places = ['seoul', 'sydney', 'tromso', 'ushuaia'].map(place);
    const days: [number, number][] = [[3, 20], [6, 21], [9, 23], [12, 21]];
    let checked = 0;
    let maxEvals = 0;
    for (const p of places) {
      for (const [month, day] of days) {
        const from = localToInstant(p.timeZone, { year: 2026, month, day, hour: 12, minute: 0 });
        const t0 = from.getTime();
        for (const c of data.constellations) {
          let firstValid: number | null = null;
          let firstGood = false;
          for (let k = 0; k <= 48; k++) {
            const ms = t0 + k * 30 * MIN;
            const sky = visibleSky(c.iau, p, ms);
            if (sky) {
              firstValid = ms;
              firstGood = sky.stars.every((s) => s.h.altDeg >= 20);
              break;
            }
          }
          if (firstValid === null) continue;
          checked++;
          const r = suggestForSubject({ type: 'constellation', iau: c.iau }, p, from, data);
          maxEvals = Math.max(maxEvals, lastSuggestEvaluations());
          if (firstValid === t0) {
            expect(r).toBeNull();
            continue;
          }
          expect(r?.kind, `${c.iau} ${p.id} ${month}-${day}`).toBe('goTo');
          if (r?.kind !== 'goTo') continue;
          expect(r.withinDay, `${c.iau} ${p.id} ${month}-${day}`).toBe(true);
          expect(r.instant.getTime()).toBeLessThanOrEqual(firstGood ? firstValid : t0 + DAY);
          expect(r.instant.getTime()).toBeGreaterThanOrEqual(t0);
          verifyConstellation(c.iau, p, r.instant);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(maxEvals).toBeLessThanOrEqual(481);
  }, 120_000);

  test('모르는 주제는 오류', () => {
    expect(() => suggestForSubject({ type: 'constellation', iau: 'Zzz' }, place('seoul'), T0, data)).toThrow(/Zzz/);
    expect(() => suggestForSubject({ type: 'target', id: 'nope' }, place('seoul'), T0, data)).toThrow(/nope/);
  });
});
