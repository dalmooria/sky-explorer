import { describe, expect, test } from 'vitest';
import { targetHorizontal } from '../astro/target-position';
import { PLACES } from '../data/places';
import { targetById } from '../targets/targets';
import { fieldOffsetDeg, offsetFromCentre, screenAngleDeg, zenithAngleDeg } from './eyepiece-geometry';

/** 각도 차이(−180..180]. 180° 와 −180° 는 같은 방향이다. */
const diff = (a: number, b: number) => ((((a - b) % 360) + 540) % 360) - 180;
const place = (id: string) => PLACES.find((p) => p.id === id)!;

describe('zenithAngleDeg (시차각)', () => {
  test('자오선(방위 180°)의 대상은 북반구에서 0', () => {
    for (const alt of [10, 45, 80]) expect(Math.abs(zenithAngleDeg({ azDeg: 180, altDeg: alt }, 37.5))).toBeLessThan(1e-6);
  });
  test('북반구: 동쪽 하늘은 음수, 서쪽 하늘은 양수', () => {
    expect(zenithAngleDeg({ azDeg: 90, altDeg: 40 }, 37.5)).toBeLessThan(0);
    expect(zenithAngleDeg({ azDeg: 60, altDeg: 20 }, 37.5)).toBeLessThan(0);
    expect(zenithAngleDeg({ azDeg: 270, altDeg: 40 }, 37.5)).toBeGreaterThan(0);
    expect(zenithAngleDeg({ azDeg: 300, altDeg: 20 }, 37.5)).toBeGreaterThan(0);
  });
  test('손으로 계산한 값: 위도 0°, 방위 90°, 고도 0° → 천정은 북에서 서쪽으로 90°(-90)', () => {
    expect(zenithAngleDeg({ azDeg: 90, altDeg: 0 }, 0)).toBeCloseTo(-90, 9);
    expect(zenithAngleDeg({ azDeg: 270, altDeg: 0 }, 0)).toBeCloseTo(90, 9);
  });
  test('서울에서 남중한 M42(방위 180°)는 0°, 시드니에서 남중한 M42(방위 0°, 천정의 북쪽)는 180°', () => {
    const m42 = targetById('orion-nebula')!;
    expect(m42).toBeDefined();
    // 남중: 방위가 180° 또는 0° 인 순간을 훑어 찾는다.
    const transit = (p: ReturnType<typeof place>, wantAz: number) => {
      let best: { az: number; alt: number; err: number } | null = null;
      const t0 = Date.UTC(2026, 11, 20, 0, 0, 0);
      for (let m = 0; m < 24 * 60; m++) {
        const h = targetHorizontal(m42, p, new Date(t0 + m * 60000));
        const err = Math.abs(diff(h.azDeg, wantAz));
        if (h.altDeg > 0 && (!best || err < best.err)) best = { az: h.azDeg, alt: h.altDeg, err };
      }
      return best!;
    };
    const seoul = transit(place('seoul'), 180);
    expect(seoul.err).toBeLessThan(1);
    expect(Math.abs(zenithAngleDeg({ azDeg: seoul.az, altDeg: seoul.alt }, place('seoul').latDeg))).toBeLessThan(1);
    const sydney = transit(place('sydney'), 0);
    expect(sydney.err).toBeLessThan(1);
    expect(Math.abs(diff(zenithAngleDeg({ azDeg: sydney.az, altDeg: sydney.alt }, place('sydney').latDeg), 180))).toBeLessThan(1);
    // 정확히 남북 자오선: 서울 0°, 시드니 ±180°
    expect(zenithAngleDeg({ azDeg: 180, altDeg: 55 }, 37.5)).toBeCloseTo(0, 9);
    expect(zenithAngleDeg({ azDeg: 0, altDeg: 61.5 }, -33.9)).toBeCloseTo(180, 9);
  });
  test('천정과 천구의 극에서도 NaN 이 아니다(0)', () => {
    expect(zenithAngleDeg({ azDeg: 123, altDeg: 90 }, 37.5)).toBe(0);
    // 서울에서 북극(고도 = 위도, 방위 0°)
    const pole = zenithAngleDeg({ azDeg: 0, altDeg: 37.5 }, 37.5);
    expect(Number.isFinite(pole)).toBe(true);
    expect(pole).toBe(0);
    expect(zenithAngleDeg({ azDeg: 0, altDeg: 0 }, 90)).toBe(0);
    for (const az of [0, 90, 180, 270]) for (const alt of [-5, 0, 90]) for (const lat of [-90, 0, 90]) expect(Number.isNaN(zenithAngleDeg({ azDeg: az, altDeg: alt }, lat))).toBe(false);
  });
});

describe('상의 방향 (R20)', () => {
  const near = (v: { x: number; y: number }, x: number, y: number) => {
    expect(v.x).toBeCloseTo(x, 9);
    expect(v.y).toBeCloseTo(y, 9);
  };
  test('시차각 0, 동쪽(방향각 90°), 간격 1°', () => {
    near(fieldOffsetDeg(1, 90, 0, 'upright'), -1, 0);
    near(fieldOffsetDeg(1, 90, 0, 'mirrored'), 1, 0);
    near(fieldOffsetDeg(1, 90, 0, 'rotated180'), 1, 0);
  });
  test('시차각 0, 북쪽(방향각 0°)', () => {
    near(fieldOffsetDeg(1, 0, 0, 'upright'), 0, -1);
    near(fieldOffsetDeg(1, 0, 0, 'mirrored'), 0, -1);
    near(fieldOffsetDeg(1, 0, 0, 'rotated180'), 0, 1);
  });
  test('mirrored 와 rotated180 은 x 가 같고 y 가 반대다', () => {
    for (const pa of [0, 33, 90, 200, 300]) {
      const m = fieldOffsetDeg(0.7, pa, 25, 'mirrored');
      const r = fieldOffsetDeg(0.7, pa, 25, 'rotated180');
      expect(m.x).toBeCloseTo(r.x, 9);
      expect(m.y).toBeCloseTo(-r.y, 9);
    }
  });
  test('시차각만큼 돌린다: 천정 쪽(방향각 = 시차각)은 위', () => {
    near(fieldOffsetDeg(1, 30, 30, 'upright'), 0, -1);
    near(fieldOffsetDeg(1, -50, -50, 'upright'), 0, -1);
  });
  test('간격은 방향과 상관없이 그대로다', () => {
    for (const o of ['upright', 'mirrored', 'rotated180'] as const) {
      const v = fieldOffsetDeg(2.5, 123, -40, o);
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(2.5, 9);
    }
  });
  test('screenAngleDeg 는 같은 벡터를 위에서 시계 방향으로 잰 각도다', () => {
    expect(screenAngleDeg(0, 0, 'upright')).toBeCloseTo(0, 9);
    expect(screenAngleDeg(90, 0, 'upright')).toBeCloseTo(270, 9); // 동쪽 = 왼쪽
    expect(screenAngleDeg(90, 0, 'mirrored')).toBeCloseTo(90, 9);
    expect(screenAngleDeg(0, 0, 'rotated180')).toBeCloseTo(180, 9);
    for (const o of ['upright', 'mirrored', 'rotated180'] as const) {
      for (const [pa, q] of [[10, 0], [100, 30], [250, -70]] as const) {
        const a = (screenAngleDeg(pa, q, o) * Math.PI) / 180;
        const v = fieldOffsetDeg(1, pa, q, o);
        expect(v.x).toBeCloseTo(Math.sin(a), 9);
        expect(v.y).toBeCloseTo(-Math.cos(a), 9);
        const s = screenAngleDeg(pa, q, o);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThan(360);
      }
    }
  });
});

describe('offsetFromCentre (중심에서의 간격)', () => {
  test('적위 0°에서 적경이 4초(시간) 큰 별: 간격 1′, 방향각 90°', () => {
    const r = offsetFromCentre({ raHours: 5, decDeg: 0 }, { raHours: 5 + 4 / 3600, decDeg: 0 });
    expect(r.sepDeg * 60).toBeCloseTo(1, 6);
    expect(r.paDeg).toBeCloseTo(90, 6);
  });
  test('적위 60°에서 같은 적경 차: 간격 0.5′', () => {
    const r = offsetFromCentre({ raHours: 5, decDeg: 60 }, { raHours: 5 + 4 / 3600, decDeg: 60 });
    expect(r.sepDeg * 60).toBeCloseTo(0.5, 5);
    // 자오선이 모이는 만큼(약 0.007°) 90°보다 작다: 90° − Δα·sin δ / 2
    expect(r.paDeg).toBeCloseTo(90 - ((4 / 3600) * 15 * Math.sin((60 * Math.PI) / 180)) / 2, 4);
  });
  test('방향각: 북 0°, 동 90°, 남 180°, 서 270°, 범위는 [0, 360)', () => {
    const c = { raHours: 10, decDeg: 20 };
    expect(offsetFromCentre(c, { raHours: 10, decDeg: 20.1 }).paDeg).toBeCloseTo(0, 6);
    expect(offsetFromCentre(c, { raHours: 10, decDeg: 19.9 }).paDeg).toBeCloseTo(180, 6);
    expect(offsetFromCentre(c, { raHours: 10 - 0.01, decDeg: 20 }).paDeg).toBeGreaterThan(269);
    const w = offsetFromCentre(c, { raHours: 10 - 0.01, decDeg: 20 }).paDeg;
    expect(w).toBeLessThan(360);
    expect(w).toBeCloseTo(270, 0);
  });
  test('자리가 같으면 간격 0', () => {
    expect(offsetFromCentre({ raHours: 3, decDeg: 4 }, { raHours: 3, decDeg: 4 }).sepDeg).toBe(0);
  });
  test('적경이 24시를 넘나들어도 맞다', () => {
    const r = offsetFromCentre({ raHours: 23.9999, decDeg: 0 }, { raHours: 0.0001, decDeg: 0 });
    expect(r.sepDeg).toBeCloseTo(0.0002 * 15, 6);
    expect(r.paDeg).toBeCloseTo(90, 6);
  });
});
