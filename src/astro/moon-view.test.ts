import { Body, SearchMoonPhase } from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { screenAngleDeg, zenithAngleJ2000Deg } from '../observe/eyepiece-geometry';
import { bodyState } from './bodies';
import { moonView } from './moon-view';
import { j2000ToHorizontal } from './target-position';

const seoul = PLACES.find((p) => p.id === 'seoul')!;

/** 초승달 무렵 저녁: 삭에서 2~4일 뒤, 해가 진 뒤(−6° 아래) 달이 서쪽 하늘 5° 위에 있는 첫 순간. */
function crescentEvening(searchFrom: Date): Date {
  const nm = SearchMoonPhase(0, searchFrom, 40);
  if (!nm) throw new Error('no new moon');
  const start = nm.date.getTime() + 2 * 86400000;
  for (let t = start; t < start + 2 * 86400000; t += 10 * 60000) {
    const when = new Date(t);
    const sun = bodyState('sun', seoul, when).horizontal;
    const moon = bodyState('moon', seoul, when).horizontal;
    if (sun.altDeg < -6 && moon.altDeg > 5 && moon.azDeg > 200 && moon.azDeg < 340) return when;
  }
  throw new Error('no crescent evening found');
}

describe('moonView', () => {
  it('조명 비율과 각지름이 bodyState 와 같다', () => {
    for (const iso of ['2026-11-20T12:00:00Z', '2027-03-10T18:00:00Z', '1900-06-15T12:00:00Z']) {
      const when = new Date(iso);
      const v = moonView(seoul, when);
      const s = bodyState('moon', seoul, when);
      expect(v.illuminatedFraction).toBe(s.illuminatedFraction);
      expect(v.angularDiameterDeg).toBeCloseTo(s.angularDiameterArcsec / 3600, 12);
      expect(v.horizontal).toEqual(s.horizontal);
    }
  });

  it('초승달 무렵 저녁의 서쪽 하늘에서 밝은 쪽이 지평선 쪽(화면의 아래 반)이다', () => {
    let from = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 6; i++) {
      const when = crescentEvening(from);
      const v = moonView(seoul, when);
      expect(v.illuminatedFraction).toBeLessThan(0.3);
      const q = zenithAngleJ2000Deg({ raHours: v.raHours, decDeg: v.decDeg }, j2000ToHorizontal(seoul, when));
      const a = screenAngleDeg(v.brightLimbPaDeg, q, 'upright');
      expect(a, when.toISOString()).toBeGreaterThan(90);
      expect(a, when.toISOString()).toBeLessThan(270);
      // 저녁의 초승달은 해 쪽(서쪽, 방향각 약 270°)이 밝다
      expect(Math.abs(((v.brightLimbPaDeg - 270 + 540) % 360) - 180)).toBeLessThan(40);
      from = new Date(when.getTime() + 10 * 86400000);
    }
  });

  it('방향각은 [0, 360) 이고, 달의 북극은 하늘의 북쪽에서 30° 안이다', () => {
    for (let d = 0; d < 30; d++) {
      const v = moonView(seoul, new Date(Date.UTC(2026, 10, 1 + d, 12)));
      for (const a of [v.brightLimbPaDeg, v.northPolePaDeg]) {
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThan(360);
      }
      expect(Math.min(v.northPolePaDeg, 360 - v.northPolePaDeg)).toBeLessThan(30);
    }
  });

  it('칭동은 astronomy-engine Libration 의 elon, elat (지구 중심)', async () => {
    const { Libration } = await import('astronomy-engine');
    for (const iso of ['2026-11-20T12:00:00Z', '2027-02-03T00:00:00Z']) {
      const when = new Date(iso);
      const l = Libration(when);
      expect(moonView(seoul, when).librationDeg).toEqual({ lon: l.elon, lat: l.elat });
    }
  });

  it('적경·적위는 J2000 (bodyJ2000 과 같다)', async () => {
    const { bodyJ2000 } = await import('./bodies');
    const when = new Date('2026-11-20T12:00:00Z');
    expect(moonView(seoul, when)).toMatchObject(bodyJ2000('moon', seoul, when));
    expect(Body.Moon).toBe('Moon');
  });
});
