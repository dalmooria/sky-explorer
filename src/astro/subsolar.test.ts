import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { bodyState } from './bodies';
import { subsolarPoint, sunAltitudeFrom } from './subsolar';

describe('subsolarPoint', () => {
  test('천정: 해 바로 아래 지점에서 고도는 90도', () => {
    const p = subsolarPoint(new Date('2026-11-20T12:00:00Z'));
    expect(sunAltitudeFrom(p, p.latDeg, p.lonDeg)).toBeCloseTo(90, 4);
  });

  test('임의의 지점 1,000개에서 NaN이 없다', () => {
    const p = subsolarPoint(new Date('2026-11-20T12:00:00Z'));
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1000; i++) {
      const alt = sunAltitudeFrom(p, rnd() * 180 - 90, rnd() * 360 - 180);
      expect(Number.isNaN(alt)).toBe(false);
    }
  });

  test('반대편: 대척점에서 고도는 -90도', () => {
    const p = subsolarPoint(new Date('2026-11-20T12:00:00Z'));
    const lon = p.lonDeg > 0 ? p.lonDeg - 180 : p.lonDeg + 180;
    expect(sunAltitudeFrom(p, -p.latDeg, lon)).toBeCloseTo(-90, 4);
  });

  test('춘분 무렵 위도는 0', () => {
    const p = subsolarPoint(new Date('2026-03-20T14:46:00Z'));
    expect(Math.abs(p.latDeg)).toBeLessThan(0.1);
  });

  test('하지 무렵 위도는 23.44', () => {
    const p = subsolarPoint(new Date('2026-06-21T08:25:00Z'));
    expect(Math.abs(p.latDeg - 23.44)).toBeLessThan(0.05);
  });

  test('경도의 기준: 정오 UTC 는 그리니치 근처, 한 시간 뒤 15도 서쪽', () => {
    const a = subsolarPoint(new Date('2026-03-20T12:00:00Z'));
    const b = subsolarPoint(new Date('2026-03-20T13:00:00Z'));
    expect(Math.abs(a.lonDeg)).toBeLessThan(3);
    expect(Math.abs(b.lonDeg - (a.lonDeg - 15))).toBeLessThan(0.1);
  });

  test('경도 범위: 1900~2100년 표본 20개에서 [-180, 180]', () => {
    for (let i = 0; i < 20; i++) {
      const t = Date.UTC(1900, 0, 1) + ((Date.UTC(2100, 0, 1) - Date.UTC(1900, 0, 1)) * i) / 19 + i * 3_700_000;
      const p = subsolarPoint(new Date(t));
      expect(p.lonDeg).toBeGreaterThanOrEqual(-180);
      expect(p.lonDeg).toBeLessThanOrEqual(180);
    }
  });

  test('bodyState 와 일치: PLACES 전체 x 시각 4개에서 0.05도 이하', () => {
    expect(PLACES.length).toBe(30);
    const times = ['2026-11-20T12:00:00Z', '2026-06-21T00:00:00Z', '1900-06-15T12:00:00Z', '2100-06-15T12:00:00Z'];
    for (const iso of times) {
      const when = new Date(iso);
      const p = subsolarPoint(when);
      for (const place of PLACES) {
        const mine = sunAltitudeFrom(p, place.latDeg, place.lonDeg);
        const ref = bodyState('sun', place, when).horizontal.altDeg;
        expect(Math.abs(mine - ref), `${place.id} ${iso}`).toBeLessThanOrEqual(0.05);
      }
    }
  });
});
