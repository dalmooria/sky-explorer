// 관측창의 틀. 모든 대상 그리는 함수가 함께 쓴다.
// 크기는 한 식에서만 나온다: 화면 길이 = 관측창 지름 × 각도 ÷ 보이는 시야(`px`). 배율을 다시 곱하지 않는다.
import { skyLimitLoss } from '../astro/observability';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import type { OpticsResult, Basis } from '../optics/optics';
import type { Target, TargetKind } from '../targets/targets';
import { drawCluster } from './draw-cluster';
import { drawDouble } from './draw-double';
import { drawFuzzy } from './draw-fuzzy';
import { drawMoon } from './draw-moon';
import { drawPlanet } from './draw-planet';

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
  // 값이 NaN 이거나 끝없으면 밝다고 본다(조심스러운 쪽: 해가 높을 수 있다고 가정).
  if (!Number.isFinite(sky.sunAltDeg) || !Number.isFinite(sky.moonWash)) return 1;
  const sun = (sky.sunAltDeg - SKY_DARK_SUN_ALT_DEG) / (SKY_DAY_SUN_ALT_DEG - SKY_DARK_SUN_ALT_DEG);
  const moon = sky.moonAltDeg > 0 ? MOON_BRIGHTNESS * sky.moonWash : 0;
  return Math.min(1, Math.max(0, sun) + moon);
}

/** 하늘이 밝아서 줄어든 한계 등급(R7). */
export function limitingMagIn(optics: OpticsResult, sky: SkyState): number {
  // 값이 NaN 이거나 끝없으면 가장 많이 줄어든 쪽(한낮, 달이 높고 밝음)으로 본다.
  const sun = Number.isFinite(sky.sunAltDeg) ? sky.sunAltDeg : 90;
  const wash = Number.isFinite(sky.moonWash) ? sky.moonWash : 1;
  const moonAlt = Number.isFinite(sky.moonAltDeg) ? sky.moonAltDeg : Number.isFinite(sky.moonWash) ? -90 : 90;
  return optics.limitingMag - skyLimitLoss(sun, moonAlt, wash);
}

export function makeFrame(
  size: { width: number; height: number },
  optics: OpticsResult,
  zoom: Zoom,
  zenithAngleDeg: number,
  sky: SkyState,
): ObserveFrame {
  const radiusPx = Math.max(0, Math.min(size.width, size.height) / 2 - MARGIN_PX);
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
    // 보이는 시야가 0 이하이거나 끝없으면 0 (크기를 정할 수 없다)
    px: (angleDeg) => (shownFieldDeg > 0 && Number.isFinite(shownFieldDeg) ? (angleDeg / shownFieldDeg) * 2 * radiusPx : 0),
  };
}

export interface DrawInput {
  target: Target;
  place: Place;
  when: Date;
  skyStars: readonly Star[];
  /**
   * 화면 밖 그림판(레이어)을 만든다. 달은 원판을 한 번 그려 두고 다시 쓴다(drawImage 는 변환과 자르기를 따른다).
   * 없으면(시험, 캔버스가 없는 곳) 관측창에 직접 칠한다. 그리는 함수는 DOM 을 직접 쓰지 않는다.
   */
  createLayer?: (width: number, height: number) => { ctx: CanvasRenderingContext2D; source: CanvasImageSource };
}
/**
 * 안내의 역할. 그리는 함수가 안내를 만들 때 정한다. 화면은 다섯 줄을 넘을 때 이 역할로 뺄 것을 고른다(글로 고르지 않는다).
 * - visibility: 보이지 않는 까닭(하늘, 장비). 빼지 않는다.
 * - tier: 장비로 보이는 정도(단계 문장). 빼지 않는다.
 * - catalogue: 자료가 담은 등급의 안내(R16). 빼지 않는다.
 * - other: 그 밖(그리지 않은 무늬, 위성 수 등). 빼지 않는다.
 * - size: 시야에 들어오는가, 넘치는가.
 * - offscreen: 확대한 화면 밖, 시야 밖.
 * - enlarged: 그림이 실제와 다르게 그려진 점(크게, 작게, 하나로 합침).
 * - cited-extra: 단계 문장을 출처로 다시 말하는 문장.
 * - hint: "가까이 보기를 눌러 봐".
 */
export type NoteRole = 'visibility' | 'tier' | 'catalogue' | 'other' | 'size' | 'offscreen' | 'enlarged' | 'cited-extra' | 'hint';
export interface Note {
  text: string;
  basis?: Basis;
  role?: NoteRole;
}
export interface DrawResult {
  notes: Note[];
  /**
   * 대상 자체(별, 원판, 얼룩)를 하나라도 그렸는가. 하늘이나 장비 때문에 아무것도 그리지 못했으면 false 이고, 그때의 안내는
   * 보이지 않는 까닭 한 문장이다. 화면은 이 값을 보고 그린 것에 대한 문장(이중성의 잰 해)을 덧붙일지 정한다.
   */
  drew?: boolean;
}
export type DrawTarget = (ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput) => DrawResult;

/** 밤 바탕(거의 검정)과 낮 바탕(밝은 푸른 회색). */
const NIGHT_RGB = [6, 8, 16] as const;
const DAY_RGB = [128, 160, 200] as const;

/** 관측창 바탕의 색(0~255 세 값). `drawFrameBackground` 가 칠하는 색과 같다. */
export function skyRgb(brightness: number): [number, number, number] {
  const c = NIGHT_RGB.map((n, i) => Math.round(n + (DAY_RGB[i] - n) * brightness));
  return [c[0], c[1], c[2]];
}

function skyColour(brightness: number): string {
  const c = skyRgb(brightness);
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** 테두리의 굵기(px). 관측창보다 큰 대상(달)은 테두리를 덮지 않게 이만큼 안쪽까지만 그린다. */
export const BORDER_WIDTH_PX = 2;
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

  // 테두리는 원 안쪽에 그린다: 굵기의 절반만큼 들여서 선이 자르기 원 밖으로 나가지 않게 한다.
  ctx.save();
  ctx.setLineDash(BORDER_DASH[frame.zoom]);
  ctx.lineWidth = BORDER_WIDTH_PX;
  ctx.strokeStyle = '#8a93a8';
  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, Math.max(0, frame.radiusPx - BORDER_WIDTH_PX / 2), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, frame.radiusPx, 0, Math.PI * 2);
  ctx.clip();
}

/** 작업 12, 14~16 이 종류마다 채운다(구상성단, 성운, 은하는 작업 16). 해는 TargetKind 에 없으므로 그릴 길이 없다. */
export const DRAWERS: Partial<Record<TargetKind, DrawTarget>> = {
  moon: drawMoon,
  planet: drawPlanet,
  double: drawDouble,
  openCluster: drawCluster,
  globular: drawFuzzy,
  nebula: drawFuzzy,
  galaxy: drawFuzzy,
};

/** 이 크기에서 화면이 눈보다 거칠어 보여 줄 수 없는 세부가 있을 때의 안내. */
export const ZOOM_HINT = '화면이 눈보다 거칠어서 이 크기에서는 안 보여. 가까이 보기를 눌러 봐.';
