import { describe, expect, test } from 'vitest';
import { starHorizontal } from '../astro/stars';
import { j2000ToHorizontal, targetHorizontal, targetJ2000 } from '../astro/target-position';
import type { Horizontal } from '../astro/types';
import { PLACES } from '../data/places';
import { targetById } from '../targets/targets';
import { fieldOffsetDeg, offsetFromCentre, screenAngleDeg, zenithAngleDeg, zenithAngleJ2000Deg } from './eyepiece-geometry';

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
  test('부호를 거꾸로 해도 통과하지 않는 값: 자오선에서 조금 동쪽(서울)은 음수, 시드니의 북쪽 자오선에서 조금 동쪽은 −180° 쪽', () => {
    expect(zenithAngleDeg({ azDeg: 170, altDeg: 50 }, 37.5)).toBeCloseTo(-7.92, 1);
    expect(zenithAngleDeg({ azDeg: 190, altDeg: 50 }, 37.5)).toBeCloseTo(7.92, 1);
    expect(zenithAngleDeg({ azDeg: 10, altDeg: 60 }, -33.9)).toBeCloseTo(-171.7, 1);
    expect(zenithAngleDeg({ azDeg: 350, altDeg: 60 }, -33.9)).toBeCloseTo(171.7, 1);
  });
  test('교과서 식 tan q = sin H / (tan φ cos δ − sin δ cos H) 와 격자에서 일치한다(독립 계산)', () => {
    const R = Math.PI / 180;
    for (const lat of [-60, -33.9, 0, 37.5, 52]) {
      for (let az = 5; az < 360; az += 37) {
        for (const alt of [5, 30, 60, 85]) {
          const phi = lat * R;
          const sinD = Math.sin(phi) * Math.sin(alt * R) + Math.cos(phi) * Math.cos(alt * R) * Math.cos(az * R);
          const cosD = Math.sqrt(1 - sinD * sinD);
          const sinH = (-Math.sin(az * R) * Math.cos(alt * R)) / cosD;
          const cosH = (Math.sin(alt * R) - Math.sin(phi) * sinD) / (Math.cos(phi) * cosD);
          if (Math.abs(Math.cos(phi)) < 1e-9 || cosD < 1e-6) continue;
          const want = Math.atan2(sinH, Math.tan(phi) * cosD - sinD * cosH) / R;
          expect(Math.abs(diff(zenithAngleDeg({ azDeg: az, altDeg: alt }, lat), want)), `lat ${lat} az ${az} alt ${alt}`).toBeLessThan(1e-6);
        }
      }
    }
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
  test('시차각 +30°(서쪽 하늘)에서 북쪽(방향각 0°): upright 는 오른쪽 위(+0.5, −0.866)', () => {
    near(fieldOffsetDeg(1, 0, 30, 'upright'), 0.5, -Math.sqrt(3) / 2);
    near(fieldOffsetDeg(1, 0, 30, 'mirrored'), -0.5, -Math.sqrt(3) / 2);
    near(fieldOffsetDeg(1, 0, 30, 'rotated180'), -0.5, Math.sqrt(3) / 2);
    near(fieldOffsetDeg(2, 0, 30, 'upright'), 1, -Math.sqrt(3));
    // 시차각 −30°(동쪽 하늘)이면 왼쪽 위
    near(fieldOffsetDeg(1, 0, -30, 'upright'), -0.5, -Math.sqrt(3) / 2);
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

describe('zenithAngleJ2000Deg (J2000 의 북쪽 기준)', () => {
  const R = Math.PI / 180;
  /** 세차 없는 변환: 위도 lat, 지방 항성시 lstHours 일 때 (적경, 적위) → (방위, 고도). */
  const plain = (latDeg: number, lstHours: number) => (raHours: number, decDeg: number): Horizontal => {
    const phi = latDeg * R;
    const d = decDeg * R;
    const H = (lstHours - raHours) * 15 * R;
    const sinAlt = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H);
    const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(phi) - Math.cos(d) * Math.cos(H) * Math.sin(phi));
    return { azDeg: ((az / R) + 360) % 360, altDeg: Math.asin(sinAlt) / R };
  };
  test('세차가 없는 변환이면 zenithAngleDeg 와 같다(동쪽, 서쪽, 자오선, 남반구)', () => {
    for (const lat of [37.5, -33.9, 0, 60]) {
      for (const [ra, dec, lst] of [[5, 10, 3], [5, 10, 7], [5, 10, 5.2], [12, -20, 9], [20, 55, 18], [3, -60, 4]] as const) {
        const toH = plain(lat, lst);
        const h = toH(ra, dec);
        if (h.altDeg < 5 || h.altDeg > 85) continue;
        const a = zenithAngleJ2000Deg({ raHours: ra, decDeg: dec }, toH);
        const b = zenithAngleDeg(h, lat);
        expect(Math.abs(diff(a, b)), `lat ${lat} ra ${ra} dec ${dec} lst ${lst}`).toBeLessThan(1e-3);
      }
    }
  });
  test('J2000 의 극 가까이에서도 NaN 이 없고, 천정에서는 0', () => {
    const toH = plain(37.5, 3);
    const q = zenithAngleJ2000Deg({ raHours: 2, decDeg: 89.9 }, toH);
    expect(Number.isFinite(q)).toBe(true);
    expect(Math.abs(diff(q, zenithAngleDeg(toH(2, 89.9), 37.5)))).toBeLessThan(1e-2);
    expect(zenithAngleJ2000Deg({ raHours: 3, decDeg: 37.5 }, toH)).toBe(0); // 천정
  });
  test('진짜 천문 계산: LMC, 시드니, 1900·2026·2100 — 1° 북쪽 점의 화면 방향이 지평 좌표의 진짜 방향과 0.05° 안에서 맞고, 옛 함수는 1900년에 1° 넘게 틀린다', () => {
    const lmc = targetById('lmc')!;
    const sydney = place('sydney');
    const centre = lmc.position!;
    const bearingOf = (a: Horizontal, b: Horizontal) => {
      const p1 = a.altDeg * R, p2 = b.altDeg * R, dAz = (b.azDeg - a.azDeg) * R;
      return Math.atan2(Math.sin(dAz) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dAz)) / R;
    };
    const errors: Record<number, { fresh: number; old: number }> = {};
    for (const year of [1900, 2026, 2100]) {
      // 그 해 11월 20일, 하루 가운데 LMC 가 가장 높은 순간
      let best: { when: Date; alt: number } | null = null;
      for (let m = 0; m < 24 * 60; m += 10) {
        const when = new Date(Date.UTC(year, 10, 20, 0, 0) + m * 60000);
        const alt = starHorizontal({ ...centre, pmRaMasYr: 0, pmDecMasYr: 0 }, sydney, when).altDeg;
        if (!best || alt > best.alt) best = { when, alt };
      }
      const when = best!.when;
      expect(best!.alt).toBeGreaterThan(20);
      const toH = j2000ToHorizontal(sydney, when);
      const truth = bearingOf(toH(centre.raHours, centre.decDeg), toH(centre.raHours, centre.decDeg + 1)); // 위에서 시계 방향
      const screen = (q: number) => screenAngleDeg(0, q, 'upright'); // 북쪽(방향각 0°)이 놓이는 화면 각도, 위에서 시계 방향
      const fresh = zenithAngleJ2000Deg(targetJ2000(lmc, sydney, when), toH);
      const old = zenithAngleDeg(starHorizontal({ ...centre, pmRaMasYr: 0, pmDecMasYr: 0 }, sydney, when), sydney.latDeg);
      errors[year] = { fresh: Math.abs(diff(screen(fresh), truth)), old: Math.abs(diff(screen(old), truth)) };
      expect(errors[year].fresh, `year ${year}`).toBeLessThan(0.05);
    }
    expect(errors[1900].old).toBeGreaterThan(1);
    expect(errors[2100].old).toBeGreaterThan(1);
    expect(errors[2026].old).toBeGreaterThan(0.2); // 2026 에도 0.4° 쯤 틀린다
  });
});
