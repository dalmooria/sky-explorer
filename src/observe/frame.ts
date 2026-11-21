// 관측창의 틀. 모든 대상 그리는 함수가 함께 쓴다.
// 크기는 한 식에서만 나온다: 화면 길이 = 관측창 지름 × 각도 ÷ 보이는 시야(`px`). 배율을 다시 곱하지 않는다.
import { skyLimitLoss } from '../astro/observability';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import type { OpticsResult, Basis } from '../optics/optics';
import type { Target, TargetKind } from '../targets/targets';

/** R5: 확대 단계. 장비와 상관없이 같다. */
export const ZOOM_STEPS = [1, 4, 16] as const;
export type Zoom = (typeof ZOOM_STEPS)[number];
/** 관측창(원)의 지름이 이보다 작아지면 안 된다. */
export const MIN_CIRCLE_PX = 200;
/** 원과 캔버스 가장자리 사이의 여백(px). */
const MARGIN_PX = 4;

export interface ObserveFrame {
  cx: number;
  cy: number;
  radiusPx: number;
  zoom: Zoom;
  /** optics.trueFovDeg ÷ zoom */
  shownFieldDeg: number;
  optics: OpticsResult;
  zenithAngleDeg: number;
  /** 하늘 밝기를 뺀 한계 등급(R7). */
  limitingMag: number;
  /** 0(어두운 밤)~1(한낮). 관측창의 바탕색과 얼룩의 진하기에 쓴다. */
  skyBrightness: number;
  /** 각거리(도) → 픽셀. 한 식으로만. */
  px(angleDeg: number): number;
}

export interface SkyState {
  sunAltDeg: number;
  moonAltDeg: number;
  moonWash: number;
}

const SKY_DARK_SUN_ALT_DEG = -18;
const SKY_DAY_SUN_ALT_DEG = 6;
const MOON_BRIGHTNESS = 0.15;

/**
 * 하늘 밝기 0(어두운 밤)~1(한낮). 가정한 근사다(R7): 해 고도 −18° 이하에서 0, +6° 이상에서 1, 그 사이는 직선.
 * 달이 지평선 위에 있으면 0.15 × moonWash 를 더하고 1 에서 멈춘다. 측정값이 아니라 보기에 맞춘 값이다.
 */
export function skyBrightnessOf(sky: SkyState): number {
  const sun = (sky.sunAltDeg - SKY_DARK_SUN_ALT_DEG) / (SKY_DAY_SUN_ALT_DEG - SKY_DARK_SUN_ALT_DEG);
  const moon = sky.moonAltDeg > 0 ? MOON_BRIGHTNESS * sky.moonWash : 0;
  return Math.min(1, Math.max(0, sun) + moon);
}

/** 하늘이 밝아서 줄어든 한계 등급(R7). */
export function limitingMagIn(optics: OpticsResult, sky: SkyState): number {
  return optics.limitingMag - skyLimitLoss(sky.sunAltDeg, sky.moonAltDeg, sky.moonWash);
}

export function makeFrame(
  size: { width: number; height: number },
  optics: OpticsResult,
  zoom: Zoom,
  zenithAngleDeg: number,
  sky: SkyState,
): ObserveFrame {
  const radiusPx = Math.min(size.width, size.height) / 2 - MARGIN_PX;
  const shownFieldDeg = optics.trueFovDeg / zoom;
  return {
    cx: size.width / 2,
    cy: size.height / 2,
    radiusPx,
    zoom,
    shownFieldDeg,
    optics,
    zenithAngleDeg,
    limitingMag: limitingMagIn(optics, sky),
    skyBrightness: skyBrightnessOf(sky),
    px: (angleDeg) => (angleDeg / shownFieldDeg) * 2 * radiusPx,
  };
}

export interface DrawInput {
  target: Target;
  place: Place;
  when: Date;
  skyStars: readonly Star[];
}
export interface Note {
  text: string;
  basis?: Basis;
}
export interface DrawResult {
  notes: Note[];
}
export type DrawTarget = (ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput) => DrawResult;

/** 밤 바탕(거의 검정)과 낮 바탕(밝은 푸른 회색). */
const NIGHT_RGB = [6, 8, 16] as const;
const DAY_RGB = [128, 160, 200] as const;

function skyColour(brightness: number): string {
  const c = NIGHT_RGB.map((n, i) => Math.round(n + (DAY_RGB[i] - n) * brightness));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** 확대 단계마다 다른 테두리: 1 은 실선, 4 와 16 은 간격이 다른 점선(화면만 보고도 단계를 안다). */
const BORDER_DASH: Record<Zoom, number[]> = { 1: [], 4: [10, 6], 16: [2, 6] };

/**
 * 바탕, 관측창의 테두리, 관측창으로 자르기. 자르기는 이 호출 뒤에 걸려 있다:
 * 부르는 쪽이 `ctx.save()` 로 감싸고 그린 뒤 `ctx.restore()` 로 풀어야 한다.
 */
export function drawFrameBackground(ctx: CanvasRenderingContext2D, frame: ObserveFrame): void {
  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, frame.radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = skyColour(frame.skyBrightness);
  ctx.fill();

  ctx.save();
  ctx.setLineDash(BORDER_DASH[frame.zoom]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#8a93a8';
  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, frame.radiusPx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, frame.radiusPx, 0, Math.PI * 2);
  ctx.clip();
}

/** 작업 12, 14~16 이 종류마다 채운다. 해는 TargetKind 에 없으므로 그릴 길이 없다. */
export const DRAWERS: Partial<Record<TargetKind, DrawTarget>> = {};

/** 이 크기에서 화면이 눈보다 거칠어 보여 줄 수 없는 세부가 있을 때의 안내. */
export const ZOOM_HINT = '화면이 눈보다 거칠어서 이 크기에서는 안 보여. 가까이 보기를 눌러 봐.';
