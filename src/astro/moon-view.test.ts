import { Body, SearchMoonPhase } from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { offsetFromCentre, screenAngleDeg, zenithAngleJ2000Deg } from '../observe/eyepiece-geometry';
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

  it('칭동은 관측자 기준(topocentric): Meeus 53장의 관측자 보정(따로 계산)과 0.05° 안에서 맞는다', async () => {
    const A = await import('astronomy-engine');
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    const D = Math.PI / 180;
    let checked = 0;
    for (const place of [seoul, sydney]) {
      for (let h = 0; h < 48; h += 3) {
        const when = new Date(Date.UTC(2026, 10, 18, h));
        const lib = A.Libration(when);
        const geo = A.EquatorFromVector(A.GeoMoon(when)); // 지구 중심, J2000
        const axis = A.RotationAxis(A.Body.Moon, when);
        const P = offsetFromCentre({ raHours: geo.ra, decDeg: geo.dec }, { raHours: axis.ra, decDeg: axis.dec }).paDeg * D;
        const lst = A.SiderealTime(when) * 15 + place.lonDeg; // 그 날짜의 춘분점 기준(세차 차이는 결과에 0.01° 아래)
        const H = (lst - geo.ra * 15) * D;
        const phi = place.latDeg * D;
        const dec = geo.dec * D;
        const Q = Math.atan2(Math.cos(phi) * Math.sin(H), Math.cos(dec) * Math.sin(phi) - Math.sin(dec) * Math.cos(phi) * Math.cos(H));
        const cosZ = Math.sin(dec) * Math.sin(phi) + Math.cos(dec) * Math.cos(phi) * Math.cos(H);
        const z = Math.acos(cosZ);
        if (z > 89 * D) continue; // 달이 지평선 아래면 관측자 보정의 뜻이 없다
        const parallax = Math.asin(6378.14 / (lib.dist_km));
        const pp = parallax * (Math.sin(z) + 0.0084 * Math.sin(2 * z));
        const b = lib.elat * D;
        const dl = (-pp * Math.sin(Q - P)) / Math.cos(b) / D;
        const db = (pp * Math.cos(Q - P)) / D;
        const got = moonView(place, when).librationDeg;
        const label = `${place.id} ${when.toISOString()}`;
        expect(Math.abs(((got.lon - (lib.elon + dl) + 540) % 360) - 180), label).toBeLessThan(0.05);
        expect(Math.abs(got.lat - (lib.elat + db)), label).toBeLessThan(0.05);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('지구 중심에 선 관측자라면 Libration() 과 같다(같은 계산의 지구 중심 값)', async () => {
    const A = await import('astronomy-engine');
    const { topocentricLibration } = await import('./moon-view');
    for (const iso of ['2026-11-20T12:00:00Z', '2027-02-03T00:00:00Z']) {
      const when = new Date(iso);
      const l = A.Libration(when);
      const g = topocentricLibration(when, A.GeoMoon(when));
      expect(Math.abs(((g.lon - l.elon + 540) % 360) - 180)).toBeLessThan(0.05);
      expect(Math.abs(g.lat - l.elat)).toBeLessThan(0.05);
    }
  });

  it('서울과 시드니의 같은 순간: 북쪽의 관측자가 달의 북쪽을 더 본다(위도 칭동이 크다). 차이는 십분의 몇 도, 달이 낮을수록 크다', () => {
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    const when = new Date('2026-11-18T10:00:00Z');
    const a = moonView(seoul, when);
    const b = moonView(sydney, when);
    const diff = a.librationDeg.lat - b.librationDeg.lat;
    expect(diff).toBeGreaterThan(0.1);
    expect(diff).toBeLessThan(2);
    // 같은 곳에서 달이 낮을수록 지구 중심 값과의 차이가 크다
    const geo = (w: Date) => moonView(seoul, w);
    let low: { d: number; alt: number } | null = null;
    let high: { d: number; alt: number } | null = null;
    for (let h = 0; h < 24; h += 0.5) {
      const w = new Date(Date.UTC(2026, 10, 18, 0, h * 60));
      const v = geo(w);
      if (v.horizontal.altDeg < 0) continue;
      const g = v.librationGeocentricDeg;
      const d = Math.hypot(v.librationDeg.lon - g.lon, v.librationDeg.lat - g.lat);
      if (!low || v.horizontal.altDeg < low.alt) low = { d, alt: v.horizontal.altDeg };
      if (!high || v.horizontal.altDeg > high.alt) high = { d, alt: v.horizontal.altDeg };
    }
    expect(low!.d).toBeGreaterThan(high!.d);
    expect(low!.d).toBeGreaterThan(0.5);
  });

  it('적경·적위는 J2000 (bodyJ2000 과 같다)', async () => {
    const { bodyJ2000 } = await import('./bodies');
    const when = new Date('2026-11-20T12:00:00Z');
    expect(moonView(seoul, when)).toMatchObject(bodyJ2000('moon', seoul, when));
    expect(Body.Moon).toBe('Moon');
  });
});
