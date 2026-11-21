import { describe, expect, test } from 'vitest';
import { NAKED_EYE, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { createFakeContext } from './fake-context';
import { drawFrameBackground, makeFrame, MIN_CIRCLE_PX, ZOOM_STEPS } from './frame';

const SIZE = { width: 304, height: 304 }; // 반지름 148 + 여백 4
const NIGHT = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const scope = (scopeId: string, eyepieceId: string): Equipment => ({ kind: 'scope', scopeId, eyepieceId });

/** 실제 시야가 정확히 1°가 되는 가짜 광학(배율은 달라도 된다). */
const optics = (trueFovDeg: number, magnification = 10) => ({ ...opticsOf(scope('astromaster-70az', 'astromaster-20mm')), trueFovDeg, magnification });

describe('makeFrame: 크기 식', () => {
  test('실제 시야 1°, 반지름 150 px 이면 px(0.5) === 150', () => {
    const f = makeFrame({ width: 308, height: 400 }, optics(1), 1, 0, NIGHT);
    expect(f.radiusPx).toBe(150);
    expect(f.px(0.5)).toBe(150);
    expect(f.shownFieldDeg).toBe(1);
  });
  test('확대 4 면 px(0.5) === 600 이고 shownFieldDeg === 0.25', () => {
    const f = makeFrame({ width: 308, height: 400 }, optics(1), 4, 0, NIGHT);
    expect(f.px(0.5)).toBe(600);
    expect(f.shownFieldDeg).toBe(0.25);
    expect(makeFrame({ width: 308, height: 400 }, optics(1), 16, 0, NIGHT).shownFieldDeg).toBe(1 / 16);
  });
  test('배율이 달라도 실제 시야가 같으면 px 가 같다', () => {
    const a = makeFrame(SIZE, optics(1, 5), 1, 0, NIGHT);
    const b = makeFrame(SIZE, optics(1, 90), 1, 0, NIGHT);
    for (const deg of [0.01, 0.5, 2]) expect(a.px(deg)).toBe(b.px(deg));
  });
  test('원은 캔버스 가운데에 있고 안에 든다', () => {
    const f = makeFrame({ width: 500, height: 300 }, optics(1), 1, 0, NIGHT);
    expect(f.cx).toBe(250);
    expect(f.cy).toBe(150);
    expect(f.radiusPx).toBe(146);
    expect(f.cx - f.radiusPx).toBeGreaterThanOrEqual(0);
    expect(f.cy - f.radiusPx).toBeGreaterThanOrEqual(0);
  });
  test('맨눈은 보이는 폭 60°, 시차각과 광학을 그대로 담는다', () => {
    const o = opticsOf(NAKED_EYE);
    const f = makeFrame(SIZE, o, 1, -12.5, NIGHT);
    expect(f.shownFieldDeg).toBe(60);
    expect(f.zenithAngleDeg).toBe(-12.5);
    expect(f.optics).toBe(o);
    expect(f.zoom).toBe(1);
  });
  test('ZOOM_STEPS 와 MIN_CIRCLE_PX', () => {
    expect([...ZOOM_STEPS]).toEqual([1, 4, 16]);
    expect(MIN_CIRCLE_PX).toBe(200);
  });
});

describe('makeFrame: 하늘 밝기 (R7)', () => {
  test('해 고도 −20°, 달 없음: 한계 등급 그대로, 밝기 0', () => {
    const o = opticsOf(scope('astromaster-70az', 'astromaster-20mm'));
    const f = makeFrame(SIZE, o, 1, 0, { sunAltDeg: -20, moonAltDeg: -10, moonWash: 0 });
    expect(f.limitingMag).toBe(o.limitingMag);
    expect(f.skyBrightness).toBe(0);
  });
  test('해 고도 +10°: 한계 등급이 12 줄고 밝기 0.8 이상', () => {
    const o = opticsOf(scope('astromaster-70az', 'astromaster-20mm'));
    const f = makeFrame(SIZE, o, 1, 0, { sunAltDeg: 10, moonAltDeg: -10, moonWash: 0 });
    expect(f.limitingMag).toBe(o.limitingMag - 12);
    expect(f.skyBrightness).toBeGreaterThanOrEqual(0.8);
  });
  test('밝기는 해 고도에 직선: −18° 에서 0, −6° 에서 0.5, +6° 이상 1. 달이 위에 있으면 0.15 × wash 를 더하고 1 에서 멈춘다', () => {
    const o = opticsOf(NAKED_EYE);
    const b = (sunAltDeg: number, moonAltDeg = -10, moonWash = 0) => makeFrame(SIZE, o, 1, 0, { sunAltDeg, moonAltDeg, moonWash }).skyBrightness;
    expect(b(-18)).toBe(0);
    expect(b(-6)).toBeCloseTo(0.5, 12);
    expect(b(6)).toBe(1);
    expect(b(-18, 40, 1)).toBeCloseTo(0.15, 12);
    expect(b(-18, -5, 1)).toBe(0); // 달이 지평선 아래면 더하지 않는다
    expect(b(5, 40, 1)).toBe(1);
  });
  test('한계 등급은 skyLimitLoss 를 뺀다(달 포함)', () => {
    const o = opticsOf(NAKED_EYE);
    const f = makeFrame(SIZE, o, 1, 0, { sunAltDeg: -30, moonAltDeg: 40, moonWash: 0.8 });
    expect(f.limitingMag).toBeCloseTo(o.limitingMag - 1.5 * 0.8, 12);
  });
});

describe('drawFrameBackground', () => {
  const frame = (zoom: 1 | 4 | 16, sky = NIGHT) => makeFrame(SIZE, opticsOf(NAKED_EYE), zoom, 0, sky);
  const border = (zoom: 1 | 4 | 16) => {
    const { ctx, log } = createFakeContext();
    drawFrameBackground(ctx, frame(zoom));
    return log.strokes()[0].style;
  };

  test('원은 캔버스 안, 바탕과 테두리는 원 밖으로 나가지 않는다', () => {
    const f = frame(1);
    const { ctx, log } = createFakeContext();
    drawFrameBackground(ctx, f);
    expect(log.drawnOutside(f.cx, f.cy, f.radiusPx + 1e-6)).toEqual([]);
    const disc = log.filledCircles()[0];
    expect(disc).toMatchObject({ cx: f.cx, cy: f.cy, r: f.radiusPx });
    expect(f.cx - f.radiusPx).toBeGreaterThanOrEqual(0);
    expect(f.cx + f.radiusPx).toBeLessThanOrEqual(SIZE.width);
  });
  test('확대 단계마다 테두리가 다르다: 1 은 실선, 4 와 16 은 서로 다른 간격의 점선', () => {
    const [b1, b4, b16] = [border(1), border(4), border(16)];
    expect(b1.lineDash).toEqual([]);
    expect(b4.lineDash.length).toBeGreaterThan(0);
    expect(b16.lineDash.length).toBeGreaterThan(0);
    expect(b4.lineDash).not.toEqual(b16.lineDash);
  });
  test('그 뒤의 모든 그리기는 관측창으로 잘린 상태다', () => {
    const f = frame(4);
    const { ctx, log } = createFakeContext();
    ctx.save();
    drawFrameBackground(ctx, f);
    expect(log.clipActive()).toBe(true);
    ctx.fillRect(0, 0, 999, 999);
    ctx.beginPath();
    ctx.arc(1, 1, 5, 0, 7);
    ctx.fill();
    const after = log.draws().slice(2); // 바탕, 테두리 다음
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((c) => c.clipActive)).toBe(true);
    // 바탕과 테두리는 자르기 전이라도 원 안에 있다
    expect(log.draws().slice(0, 2).every((c) => !c.clipActive)).toBe(true);
    ctx.restore();
    expect(log.clipActive()).toBe(false);
  });
  test('낮에는 바탕이 검지 않고 밤에는 거의 검다', () => {
    const lum = (sky: { sunAltDeg: number; moonAltDeg: number; moonWash: number }) => {
      const { ctx, log } = createFakeContext();
      drawFrameBackground(ctx, frame(1, sky));
      const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(log.filledCircles()[0].fillStyle)!;
      return (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3;
    };
    const night = lum(NIGHT);
    const day = lum({ sunAltDeg: 10, moonAltDeg: -10, moonWash: 0 });
    expect(night).toBeLessThan(20);
    expect(day).toBeGreaterThan(90);
  });
});

describe('makeFrame: 어긋난 입력', () => {
  test('아주 작은 캔버스에서도 반지름이 음수가 아니다', () => {
    expect(makeFrame({ width: 0, height: 0 }, optics(1), 1, 0, NIGHT).radiusPx).toBe(0);
    expect(makeFrame({ width: 5, height: 5 }, optics(1), 1, 0, NIGHT).radiusPx).toBe(0);
  });
  test('보이는 시야가 0 이하이거나 끝없으면 px 는 0', () => {
    expect(makeFrame(SIZE, optics(0), 1, 0, NIGHT).px(0.5)).toBe(0);
    expect(makeFrame(SIZE, optics(-1), 1, 0, NIGHT).px(0.5)).toBe(0);
    expect(makeFrame(SIZE, optics(Infinity), 1, 0, NIGHT).px(0.5)).toBe(0);
    expect(makeFrame(SIZE, optics(NaN), 1, 0, NIGHT).px(0.5)).toBe(0);
  });
  test('해 고도나 달빛이 NaN 이면 밝다고 보고(1) 한계 등급은 유한하다', () => {
    const o = opticsOf(scope('astromaster-70az', 'astromaster-20mm'));
    for (const sky of [
      { sunAltDeg: NaN, moonAltDeg: -10, moonWash: 0 },
      { sunAltDeg: -40, moonAltDeg: 20, moonWash: NaN },
      { sunAltDeg: Infinity, moonAltDeg: NaN, moonWash: NaN },
    ]) {
      const f = makeFrame(SIZE, o, 1, 0, sky);
      expect(f.skyBrightness).toBe(1);
      expect(Number.isFinite(f.limitingMag)).toBe(true);
      expect(f.limitingMag).toBeLessThanOrEqual(o.limitingMag);
    }
  });
});
