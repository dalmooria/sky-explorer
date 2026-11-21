import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { fitMap, fromMap, toMap, type MapRect } from './projection';

const rect: MapRect = { x: 10, y: 20, width: 360, height: 180 };

describe('projection', () => {
  it('왕복: 위도·경도 표본 20개가 1e-9 이내로 돌아온다', () => {
    for (let i = 0; i < 20; i++) {
      const latDeg = -90 + (180 * i) / 19;
      const lonDeg = -180 + (360 * ((i * 7) % 20)) / 19;
      const p = toMap(rect, latDeg, lonDeg);
      const back = fromMap(rect, p.x, p.y);
      expect(back).not.toBeNull();
      expect(Math.abs(back!.latDeg - latDeg)).toBeLessThan(1e-9);
      expect(Math.abs(back!.lonDeg - lonDeg)).toBeLessThan(1e-9);
    }
  });

  it('모서리: 왼쪽 위와 오른쪽 아래', () => {
    expect(toMap(rect, 90, -180)).toEqual({ x: rect.x, y: rect.y });
    expect(toMap(rect, -90, 180)).toEqual({ x: rect.x + rect.width, y: rect.y + rect.height });
  });

  it('30곳 모두 rect 안, 오클랜드는 98%, 호놀룰루는 6% 근처', () => {
    for (const p of PLACES) {
      const m = toMap(rect, p.latDeg, p.lonDeg);
      expect(m.x).toBeGreaterThanOrEqual(rect.x);
      expect(m.x).toBeLessThanOrEqual(rect.x + rect.width);
      expect(m.y).toBeGreaterThanOrEqual(rect.y);
      expect(m.y).toBeLessThanOrEqual(rect.y + rect.height);
    }
    const auckland = PLACES.find((p) => p.id === 'auckland')!;
    const honolulu = PLACES.find((p) => p.id === 'honolulu')!;
    expect((toMap(rect, auckland.latDeg, auckland.lonDeg).x - rect.x) / rect.width).toBeCloseTo(0.98, 1);
    expect((toMap(rect, honolulu.latDeg, honolulu.lonDeg).x - rect.x) / rect.width).toBeCloseTo(0.06, 1);
  });

  it('맞춤: 2:1 비율을 지키며 가운데에 놓는다', () => {
    const a = fitMap(360, 640);
    expect(a.width).toBe(360);
    expect(a.height).toBe(180);
    expect(a.x).toBe(0);
    expect(a.y).toBe(230);
    const b = fitMap(1280, 400);
    expect(b.height).toBe(400);
    expect(b.width).toBe(800);
    expect(b.x).toBe(240);
    expect(b.y).toBe(0);
  });

  it('지도 밖은 null', () => {
    expect(fromMap(rect, rect.x - 1, rect.y)).toBeNull();
    expect(fromMap(rect, rect.x, rect.y + rect.height + 1)).toBeNull();
  });
});
