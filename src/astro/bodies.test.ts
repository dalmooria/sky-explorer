import { describe, expect, test } from 'vitest';
import { bodyState } from './bodies';
import horizons from '../../tests/fixtures/horizons.v1.json';
import type { BodyId, Place } from './types';

interface Row {
  body: BodyId;
  place: string;
  utc: string;
  azDeg: number;
  altDeg: number;
  mag: number;
  illumPct: number;
  diamArcsec: number;
}

const fixture = horizons as unknown as { rows: Row[] };

// 기준값 장소 좌표 (동경 +, 고도는 km 단위 기준값을 m 로 환산)
const places: Record<string, Place> = {
  seoul: { id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' },
  quito: { id: 'quito', nameKo: '키토', latDeg: -0.18, lonDeg: -78.47, elevationM: 2850, timeZone: 'America/Guayaquil' },
  sydney: { id: 'sydney', nameKo: '시드니', latDeg: -33.87, lonDeg: 151.21, elevationM: 50, timeZone: 'Australia/Sydney' },
  tromso: { id: 'tromso', nameKo: '트롬쇠', latDeg: 69.65, lonDeg: 18.96, elevationM: 50, timeZone: 'Europe/Oslo' },
};

const rad = Math.PI / 180;
function sepDeg(az1: number, alt1: number, az2: number, alt2: number): number {
  let d = Math.abs(az1 - az2) % 360;
  if (d > 180) d = 360 - d;
  const dAz = d * Math.cos(((alt1 + alt2) / 2) * rad);
  return Math.hypot(dAz, alt1 - alt2);
}

describe('bodyState vs Horizons fixture', () => {
  test('fixture has 168 rows', () => {
    expect(fixture.rows).toHaveLength(168);
  });

  for (const row of fixture.rows) {
    const isMoon = row.body === 'moon';
    test(`${row.body} ${row.place} ${row.utc}`, () => {
      const s = bodyState(row.body, places[row.place], new Date(row.utc));
      expect(sepDeg(s.horizontal.azDeg, s.horizontal.altDeg, row.azDeg, row.altDeg)).toBeLessThan(
        isMoon ? 0.1 : 0.05,
      );
      expect(Math.abs(s.illuminatedFraction * 100 - row.illumPct)).toBeLessThanOrEqual(
        isMoon ? 2 : 1,
      );
      expect(Math.abs(s.angularDiameterArcsec / row.diamArcsec - 1)).toBeLessThanOrEqual(0.05);
    });
  }
});
