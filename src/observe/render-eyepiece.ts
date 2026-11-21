import { bodyState } from '../astro/bodies';
import { observability, type ObservabilityInfo } from '../astro/observability';
import { moonWash } from '../astro/sky-light';
import { j2000ToHorizontal, targetJ2000 } from '../astro/target-position';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import type { Equipment } from '../optics/equipment';
import { opticsOf, type OpticsResult } from '../optics/optics';
import type { Target, TargetKind } from '../targets/targets';
// 해 가까이 규칙(R22)은 이 한 곳에만 있다. sun-rule.ts 는 DOM 을 쓰지 않는 순수한 판정이라 여기서 가져와도 된다.
import { tooCloseToSunFor } from '../ui/sun-rule';
import { zenithAngleJ2000Deg } from './eyepiece-geometry';
import { DRAWERS, drawFrameBackground, makeFrame, MIN_CIRCLE_PX, type DrawInput, type DrawResult, type DrawTarget, type Note, type ObserveFrame, type Zoom } from './frame';

// 관측창 한 장을 그린다. 관측 화면과 (나중의) 비교 화면이 함께 쓴다. DOM 과 조건 저장소는 쓰지 않는다.

export interface EyepieceInput {
  target: Target;
  place: Place;
  when: Date;
  equipment: Equipment;
  zoom: Zoom;
  skyStars: readonly Star[];
  createLayer?: DrawInput['createLayer'];
  drawers?: Partial<Record<TargetKind, DrawTarget>>;
  /** 그리는 함수가 던졌을 때. 없으면 console.error. 관측 화면은 같은 오류를 거듭 남기지 않으려고 바꿔 끼운다. */
  onDrawerError?: (err: unknown) => void;
}

export interface EyepiecePlan {
  /** below: 대상이 지평선 아래. sun: 해에 너무 가깝다(R22). 둘 다 그리는 함수를 부르지 않고 빈 원만 그린다. */
  blocked: 'below' | 'sun' | null;
  frame: ObserveFrame;
  info: ObservabilityInfo;
  optics: OpticsResult;
}

export interface EyepieceResult extends EyepiecePlan {
  /** 그리는 함수가 던졌다(빈 원을 대신 그렸다). */
  failed: boolean;
  /** 그리는 함수가 돌려준 안내(역할 포함). 막혔거나 던졌으면 빈 목록. */
  notes: Note[];
  /** 그리는 함수가 대상 자체를 하나라도 그렸는가(DrawResult.drew). 막혔거나, 던졌거나, 그 종류의 그리는 함수가 없으면 false. */
  drew: boolean;
}

/**
 * 그리기 전의 계산: 광학, 판정, 막힘, 관측창의 틀. 그릴 수 없을 때(2D 그리기가 없을 때)도 화면은 수치를 쓰려고 이것을 부른다.
 * 크기가 1 보다 작으면 틀은 가장 작은 관측창(200px)으로 정한다.
 */
export function planEyepiece(size: { width: number; height: number }, input: EyepieceInput): EyepiecePlan {
  const { target: t, place, when, equipment, zoom } = input;
  const optics = opticsOf(equipment);
  // 판정은 늘 여기서 구한다(바깥에서 받지 않는다): 다른 대상이나 지난 순간의 판정으로 해 규칙을 비껴갈 수 없다.
  const info = observability(t, place, when);
  const blocked = info.state === 'below' ? 'below' : tooCloseToSunFor(info, equipment) ? 'sun' : null; // R22: 판정은 늘 실제 시야(확대 1)로
  const moon = bodyState('moon', place, when);
  const sky = { sunAltDeg: info.sunAltDeg, moonAltDeg: moon.horizontal.altDeg, moonWash: moonWash(moon.horizontal.altDeg, moon.illuminatedFraction) };
  const frameSize = size.width >= 1 && size.height >= 1 ? size : { width: MIN_CIRCLE_PX, height: MIN_CIRCLE_PX };
  const frame = makeFrame(frameSize, optics, zoom, zenithAngleJ2000Deg(targetJ2000(t, place, when), j2000ToHorizontal(place, when)), sky);
  return { blocked, frame, info, optics };
}

/**
 * 관측창 한 장. below 나 sun 이면 3단계와 같은 빈 원만 그린다. 그리는 함수가 던지면 failed. save/restore 는 안에서 맞춘다.
 *
 * 부르는 쪽과의 약속:
 * - 캔버스의 크기(화소 비율 포함)와 변환은 부르는 쪽이 맞춘다. 이 함수는 지금의 사용자 좌표에서 (0, 0, size) 를 지우고 그 안에 그린다.
 * - 칸(pane)으로 자르지 않는다. 한 캔버스에 두 칸을 그리는 쪽은 먼저 칸의 왼쪽 위로 옮기고(translate) 칸으로 잘라야(clip) 한다.
 * - 그리는 함수가 남긴 save 는 던졌든 정상으로 돌아왔든 모두 푼다(부르는 쪽의 save 는 건드리지 않는다). 던졌으면 빈 원을 그린다.
 */
export function renderEyepiece(ctx: CanvasRenderingContext2D, size: { width: number; height: number }, input: EyepieceInput): EyepieceResult {
  const plan = planEyepiece(size, input);
  const { frame } = plan;
  const drawer = plan.blocked ? undefined : (input.drawers ?? DRAWERS)[input.target.kind];
  ctx.clearRect(0, 0, size.width, size.height);
  if (!drawer) {
    drawEmptyCircle(ctx, frame);
    return { ...plan, failed: false, notes: [], drew: false };
  }
  // 그리는 함수가 던져도 save/restore 가 맞고, 깨진 그림 대신 빈 원을 그린다.
  let result: DrawResult = { notes: [] };
  let failed = false;
  const guarded = guardSaves(ctx);
  ctx.save();
  try {
    drawFrameBackground(ctx, frame);
    result = drawer(guarded.ctx, frame, { target: input.target, place: input.place, when: input.when, skyStars: input.skyStars, createLayer: input.createLayer });
  } catch (err) {
    failed = true;
    (input.onDrawerError ?? ((e: unknown) => console.error(e)))(err);
  } finally {
    guarded.unwind(); // 그리는 함수가 풀지 못한 save 만(던졌을 때도, 정상으로 돌아왔을 때도)
    ctx.restore();
  }
  if (failed) {
    ctx.clearRect(0, 0, size.width, size.height);
    drawEmptyCircle(ctx, frame);
    return { ...plan, failed, notes: [], drew: false };
  }
  return { ...plan, failed, notes: result.notes, drew: result.drew === true };
}

/**
 * 그리는 함수에 넘기는 컨텍스트: 호출은 그대로 넘기고, 그 함수가 한 save 와 restore 의 차이만 센다.
 * 그리기가 끝나면(던졌든 아니든) 그 차이만큼 restore 해서, 부르는 쪽의 save 는 건드리지 않고 그리는 함수가 남긴 상태(변환, 자르기, 스타일)를 푼다.
 */
function guardSaves(ctx: CanvasRenderingContext2D): { ctx: CanvasRenderingContext2D; unwind(): void } {
  let depth = 0;
  const bound = new Map<PropertyKey, unknown>();
  const proxy = new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'save') return () => { depth++; target.save(); };
      if (prop === 'restore') return () => { if (depth > 0) { depth--; target.restore(); } };
      const v: unknown = Reflect.get(target, prop, target);
      if (typeof v !== 'function') return v;
      let f = bound.get(prop);
      if (!f) bound.set(prop, (f = (v as (...a: unknown[]) => unknown).bind(target)));
      return f;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
  return {
    ctx: proxy,
    unwind() {
      for (; depth > 0; depth--) ctx.restore();
    },
  };
}

/** 테두리만 있는 빈 원(바탕을 채우지 않는다). 볼 수 없을 때와 그리기가 깨졌을 때. */
export function drawEmptyCircle(ctx: CanvasRenderingContext2D, frame: ObserveFrame): void {
  ctx.save();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#3a4358';
  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, frame.radiusPx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
