import { describe, expect, it } from 'vitest';
import horizons from '../../tests/fixtures/horizons-phase3.v1.json';
import { PLACES } from '../data/places';
import { offsetFromCentre } from '../observe/eyepiece-geometry';
import { CAPABILITIES, RING } from '../observe/reference-data';
import { bodyState } from './bodies';
import { saturnView } from './saturn-view';

const DEG = Math.PI / 180;
const place = (id: string) => {
  const p = PLACES.find((q) => q.id === id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const seoul = place('seoul');
const unit = (raDeg: number, decDeg: number) => [
  Math.cos(decDeg * DEG) * Math.cos(raDeg * DEG),
  Math.cos(decDeg * DEG) * Math.sin(raDeg * DEG),
  Math.sin(decDeg * DEG),
];
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('saturnView', () => {
  it.runIf(CAPABILITIES.ringDimensions)('고리의 긴 지름 ÷ 원판 지름 = aOuterKm ÷ saturnRadiusKm, 짧은 지름 = 긴 지름 × |sin 기울기|', () => {
    for (const iso of ['2026-11-20T12:00:00Z', '2030-06-01T00:00:00Z', '1900-06-15T12:00:00Z']) {
      const v = saturnView(seoul, new Date(iso));
      expect(v.ringMajorArcsec! / v.diskArcsec).toBeCloseTo(RING!.aOuterKm / RING!.saturnRadiusKm, 9);
      expect(v.ringMinorArcsec!).toBeCloseTo(v.ringMajorArcsec! * Math.abs(Math.sin(v.ringTiltDeg * DEG)), 9);
    }
  });

  it.skipIf(CAPABILITIES.ringDimensions)('RING 이 없으면 고리의 지름은 null', () => {
    const v = saturnView(seoul, new Date('2026-11-20T12:00:00Z'));
    expect(v.ringMajorArcsec).toBeNull();
    expect(v.ringMinorArcsec).toBeNull();
  });

  it('원판의 지름은 bodyState 와 같다', () => {
    const when = new Date('2026-11-20T12:00:00Z');
    expect(saturnView(seoul, when).diskArcsec).toBe(bodyState('saturn', seoul, when).angularDiameterArcsec);
  });

  it('2025년 3월 23일 무렵 |기울기| < 3°, 2032년 중반 |기울기| > 24°', () => {
    expect(Math.abs(saturnView(seoul, new Date('2025-03-23T12:00:00Z')).ringTiltDeg)).toBeLessThan(3);
    expect(Math.abs(saturnView(seoul, new Date('2032-07-01T12:00:00Z')).ringTiltDeg)).toBeGreaterThan(24);
  });

  it('방향각은 [0, 360)', () => {
    for (let m = 0; m < 24; m++) {
      const a = saturnView(seoul, new Date(Date.UTC(2026, m, 1))).northPolePaDeg;
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(360);
    }
  });

  it.runIf(CAPABILITIES.horizonsSaturnPole)('Horizons 기준값: |B| 가 0.2° 이내, 북극 방향각이 1° 이내 (4곳 × 6시각)', () => {
    expect(horizons.saturn).toHaveLength(24);
    let maxB = 0;
    let maxPa = 0;
    for (const r of horizons.saturn) {
      const s = unit(r.raDeg, r.decDeg);
      const p = unit(r.poleRaDeg, r.poleDecDeg);
      const bDeg = Math.asin(-(p[0] * s[0] + p[1] * s[1] + p[2] * s[2])) / DEG;
      const paDeg = offsetFromCentre({ raHours: r.raDeg / 15, decDeg: r.decDeg }, { raHours: r.poleRaDeg / 15, decDeg: r.poleDecDeg }).paDeg;
      const v = saturnView(place(r.place), new Date(r.utc));
      const label = `${r.place} ${r.utc}`;
      expect(Math.abs(Math.abs(v.ringTiltDeg) - Math.abs(bDeg)), label).toBeLessThan(0.2);
      expect(angleDiff(v.northPolePaDeg, paDeg), label).toBeLessThan(1);
      maxB = Math.max(maxB, Math.abs(Math.abs(v.ringTiltDeg) - Math.abs(bDeg)));
      maxPa = Math.max(maxPa, angleDiff(v.northPolePaDeg, paDeg));
    }
    console.info(`Horizons 대조: max |ΔB| = ${maxB.toFixed(4)}°, max Δ북극 방향각 = ${maxPa.toFixed(4)}°`);
  });
});
