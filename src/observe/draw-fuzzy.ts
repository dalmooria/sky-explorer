// 구상성단, 성운, 은하 그리기: 눈으로 본 모습의 정직한 근사. 회색 하나, 같은 중심의 타원 여러 겹, 난수 없음, 지어낸 별 없음.
//   - 구상성단: 가운데가 진하고 가장자리로 옅어지는 회색 원(여덟 겹). 낱별은 자료가 없어서 그리지 않는다.
//   - 성운과 은하: 회색 타원(다섯 겹, 구상성단보다 평평하다). 긴 축의 방향은 자료의 방향각(J2000)을 screenAngleDeg 로 화면에 옮긴 것이다.
//     방향각이 없으면 가로, 짧은 축이 없으면 원이다.
//   - 보이는지, 얼마나 진한지는 fuzzyDetail(가정한 규칙. 사진이 아니라 눈으로 본 것)이 정한다.
//   - 크기는 frame.px 한 식에서만: 바깥 타원의 긴 지름 = px(긴 축), 짧은 지름 = px(짧은 축). 시야보다 크면 관측창 자르기가 자른다.
//   - 화면에서 긴 축이 2px 이 안 되면 지름 2px 의 회색 점으로 그린다. 확대해도 그린 크기가 작아지지 않는다.
// 겹의 반지름과 진하기 표는 화면에 쓰려고 정한 값이다(가정). 빛무리(shadowBlur)나 그러데이션은 쓰지 않는다.
import { fuzzyDetail, type DetailStep } from './detail';
import { screenAngleDeg } from './eyepiece-geometry';
import { DOT_ENLARGED_NOTE } from './draw-saturn';
import { starsInView } from './field-stars';
import { ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { fillDot, starColor, starRadiusPx } from './star-dot';

const DEG = Math.PI / 180;
/** 얼룩은 회색 하나(R = G = B). 가정한 화면 색이다. */
export const FUZZY_GREY = 'rgb(200, 200, 200)';
/** 긴 축이 화면에서 이보다 작으면 점으로 그린다(지름 px). */
export const MIN_PATCH_PX = 2;

/**
 * 겹의 표(가정). 바깥 겹부터 안쪽으로. radius: 카탈로그 반지름(긴 축 ÷ 2)에 대한 비율.
 * cumulative: 그 겹까지 덮어 그렸을 때 쌓인 진하기(opacity 에 대한 비율). 마지막(가장 안쪽) 겹에서 1 이라서 가운데의 진하기가 opacity 와 정확히 같다.
 * 한 겹의 alpha 는 "덮어 그리기" 규칙(쌓인 진하기 = 1 − Π(1 − aᵢ))에서 거꾸로 구한다: aᵢ = 1 − (1 − Aᵢ) ÷ (1 − Aᵢ₋₁), Aᵢ = cumulative[i] × opacity.
 * 겹마다의 alpha 는 opacity 에 따라 달라서 고정 표로 둘 수 없다(고정 표로는 모든 opacity 에서 "정확히 opacity" 가 되지 않는다). 아래는 opacity 0.6 일 때의 값이다.
 *
 *   구상성단(여덟 겹, 가운데가 가파르다)
 *     겹    1     2     3     4     5     6     7     8
 *     radius 1.00  0.80  0.62  0.47  0.34  0.23  0.14  0.07
 *     쌓인  0.048 0.096 0.156 0.228 0.312 0.408 0.504 0.600   (= cumulative × 0.6)
 *     alpha 0.048 0.050 0.066 0.085 0.109 0.140 0.162 0.194   (겹 하나의 globalAlpha)
 *   성운과 은하(다섯 겹, 더 평평하다)
 *     겹    1     2     3     4     5
 *     radius 1.00  0.75  0.50  0.30  0.15
 *     쌓인  0.180 0.300 0.408 0.504 0.600
 *     alpha 0.180 0.146 0.154 0.162 0.194
 * 이 값은 출처가 없는 가정이다(문서 docs/observing-reference.md 의 확인할 것).
 */
export interface LayerProfile { radius: readonly number[]; cumulative: readonly number[] }
export const GLOBULAR_PROFILE: LayerProfile = {
  radius: [1, 0.8, 0.62, 0.47, 0.34, 0.23, 0.14, 0.07],
  cumulative: [0.08, 0.16, 0.26, 0.38, 0.52, 0.68, 0.84, 1],
};
export const EXTENDED_PROFILE: LayerProfile = {
  radius: [1, 0.75, 0.5, 0.3, 0.15],
  cumulative: [0.3, 0.5, 0.68, 0.84, 1],
};

/** 겹마다의 globalAlpha. 쌓인 진하기가 cumulative × opacity 가 되도록 한다. */
export function layerAlphas(profile: LayerProfile, opacity: number): number[] {
  let previous = 0;
  return profile.cumulative.map((c) => {
    const accumulated = c * opacity;
    const a = 1 - (1 - accumulated) / (1 - previous);
    previous = accumulated;
    return a;
  });
}

export function drawFuzzy(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  const t = input.target;
  const centre = t.position;
  if (!centre) return { notes: [] };
  const detail = fuzzyDetail(t, frame.optics, { limitingMag: frame.limitingMag, skyBrightness: frame.skyBrightness }, frame.shownFieldDeg);
  const size = t.sizeArcmin;
  const majorPx = size ? frame.px(size.major / 60) : 0;
  const shown = detail.visible !== 'none' && detail.opacity > 0;
  // 점: 점처럼 보이는 것(장비가 얼룩으로 못 보여 준다)은 max(2px, 실제 크기), 그 밖에 화면에서 2px 이 안 되는 것은 2px.
  const asDot = !size || detail.pointLike || !(majorPx >= MIN_PATCH_PX);
  const notes: Note[] = [];
  const steps: DetailStep[] = asDot ? detail.steps.filter((s) => s.id !== 'fuzzy-no-orientation') : detail.steps;
  for (const s of steps) notes.push({ text: s.textKo, basis: s.basis });
  if (shown && asDot) {
    if (!detail.pointLike && size && frame.zoom < 16) notes.push({ text: ZOOM_HINT });
    else if (!(majorPx >= MIN_PATCH_PX)) notes.push({ text: DOT_ENLARGED_NOTE, basis: 'assumed' });
  }

  if (shown) {
    ctx.save();
    ctx.fillStyle = FUZZY_GREY;
    const { cx, cy } = frame;
    if (asDot) {
      const diameter = detail.pointLike ? Math.max(MIN_PATCH_PX, majorPx) : MIN_PATCH_PX;
      ctx.globalAlpha = detail.opacity;
      ctx.beginPath();
      ctx.ellipse(cx, cy, diameter / 2, diameter / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const minorPx = size!.minor === null ? majorPx : Math.min(majorPx, frame.px(size!.minor / 60));
      const circle = minorPx === majorPx;
      // 긴 축의 화면 각도(위에서 시계 방향). 방향각(J2000)이 없으면 가로(90°). 캔버스의 rotation 은 가로에서 시계 방향이라 90° 를 뺀다.
      const theta = size!.paDeg === null || circle ? 90 : screenAngleDeg(size!.paDeg, frame.zenithAngleDeg, frame.optics.orientation);
      const rotation = (theta - 90) * DEG;
      const profile = t.kind === 'globular' ? GLOBULAR_PROFILE : EXTENDED_PROFILE;
      const alphas = layerAlphas(profile, detail.opacity);
      profile.radius.forEach((f, i) => {
        ctx.globalAlpha = alphas[i];
        ctx.beginPath();
        ctx.ellipse(cx, cy, (majorPx / 2) * f, (minorPx / 2) * f, rotation, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  // 둘레의 별은 자료에 있는 그대로 얼룩 위에 그린다(얼룩이 안 보여도 둘레의 별은 진짜다).
  for (const s of starsInView(input, centre, frame)) {
    fillDot(ctx, frame.cx + frame.px(s.x), frame.cy + frame.px(s.y), starRadiusPx(s.mag, frame.limitingMag, frame.radiusPx), starColor(s.ci));
  }
  return { notes };
}
