// 구상성단, 성운, 은하 그리기: 눈으로 본 모습의 정직한 근사. 회색 하나, 같은 중심의 타원 여러 겹, 난수 없음, 지어낸 별 없음.
//   - 구상성단: 가운데가 진하고 가장자리로 옅어지는 회색 원(40~64겹). 낱별은 자료가 없어서 그리지 않는다.
//   - 성운과 은하: 회색 타원(24~64겹, 구상성단보다 평평하다). 긴 축의 방향은 자료의 방향각(J2000)을 screenAngleDeg 로 화면에 옮긴 것이다.
//     방향각이 없으면 가로, 짧은 축이 없으면 원이다.
//   - 보이는지, 얼마나 진한지는 fuzzyDetail(가정한 규칙. 사진이 아니라 눈으로 본 것)이 정한다.
//   - 크기는 frame.px 한 식에서만: 바깥 타원의 긴 지름 = px(긴 축), 짧은 지름 = px(짧은 축). 시야보다 크면 관측창 자르기가 자른다.
//   - 화면에서 긴 축이 2px 이 안 되면 지름 2px 의 회색 점으로 그린다. 확대해도 그린 크기가 작아지지 않는다.
// 겹의 수, 반지름, 진하기 표는 화면에 쓰려고 정한 값이다(가정). 빛무리(shadowBlur)나 그러데이션은 쓰지 않는다.
import { fuzzyDetail, type DetailStep } from './detail';
import { screenAngleDeg } from './eyepiece-geometry';
import { DOT_ENLARGED_NOTE } from './draw-saturn';
import { catalogueNotice, starsInView } from './field-stars';
import { ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { fillDot, starColor, starRadiusPx } from './star-dot';
import { stepNote } from './note-role';

const DEG = Math.PI / 180;
/** 얼룩은 회색 하나(R = G = B). 가정한 화면 색이다. */
export const FUZZY_GREY = 'rgb(200, 200, 200)';
/** 긴 축이 화면에서 이보다 작으면 점으로 그린다(지름 px). */
export const MIN_PATCH_PX = 2;

/**
 * 겹의 표(가정). 겹이 적으면 윤곽이 고리처럼 보여서(대상에 없는 구조) 겹을 많이 쌓아 부드러운 번짐으로 그린다.
 *   - 겹 수 N: 화면에서 긴 반지름(CSS px) ÷ 2 를 반올림해 [최소, 64] 로 자른다(큰 얼룩일수록 겹이 많아야 띠가 안 보인다).
 *     최소는 구상성단 40, 성운과 은하 24. 프레임이 dpr 을 알려 주지 않아 "기기 픽셀 ÷ 3" 대신 CSS px ÷ 2 를 쓴다.
 *   - i = 0 이 가장 바깥이고 반지름 비율은 r_i = (N − i) ÷ N (카탈로그 반지름에 대한 비율).
 *   - 쌓인 진하기(opacity 에 대한 비율) = (1 − r_(i+1))^p, r_N = 0. 곧 ((i + 1) ÷ N)^p 이고 가장 안쪽 겹에서 1 이다.
 *   - 한 겹의 alpha 는 "덮어 그리기" 규칙(쌓인 진하기 = 1 − Π(1 − aᵢ))에서 거꾸로 구한다: aᵢ = 1 − (1 − Aᵢ) ÷ (1 − Aᵢ₋₁), Aᵢ = cumulative[i] × opacity.
 *     그래서 가운데의 진하기가 opacity 와 정확히 같다. 겹마다의 alpha 는 opacity 에 따라 달라서 고정 표로 둘 수 없다.
 *   - 지수 p: 구상성단 2.2(가운데로 많이 모인다: 쌓인 진하기가 절반이 되는 반지름 0.27), 성운과 은하 1.3(0.41, 더 평평하다).
 *   - opacity 0.6 에서 이웃한 겹의 쌓인 진하기 차이는 가운데가 가장 크고 0.6 × (1 − (1 − 1/N)^p) 다. 구상성단 N = 40 에서 0.0325, 64 에서 0.0204,
 *     성운과 은하 N = 24 에서 0.0323, 64 에서 0.0121 로 모두 0.035 이하다(그래서 N 의 최소가 40, 24 다).
 * 이 값(겹 수, 지수)은 출처가 없는 화면용 가정이다(문서 docs/observing-reference.md 의 확인할 것).
 */
export interface LayerProfile { radius: readonly number[]; cumulative: readonly number[] }
export const MAX_LAYERS = 64;
const MIN_LAYERS = { globular: 40, extended: 24 } as const;
const EXPONENT = { globular: 2.2, extended: 1.3 } as const;
function makeProfile(layers: number, exponent: number): LayerProfile {
  const radius: number[] = [];
  const cumulative: number[] = [];
  for (let i = 0; i < layers; i++) {
    radius.push((layers - i) / layers);
    cumulative.push(i === layers - 1 ? 1 : ((i + 1) / layers) ** exponent);
  }
  return { radius, cumulative };
}
const profiles = new Map<string, LayerProfile>();
/** 종류('globular' 또는 그 밖)와 화면에서 긴 반지름(CSS px)에 따른 겹의 표. */
export function profileFor(kind: 'globular' | 'extended', semiMajorPx: number): LayerProfile {
  const n = Math.min(MAX_LAYERS, Math.max(MIN_LAYERS[kind], Number.isFinite(semiMajorPx) ? Math.round(semiMajorPx / 2) : 0));
  const key = `${kind}:${n}`;
  let p = profiles.get(key);
  if (!p) {
    p = makeProfile(n, EXPONENT[kind]);
    profiles.set(key, p);
  }
  return p;
}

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
  if (!centre) return { notes: [], drew: false };
  const detail = fuzzyDetail(t, frame.optics, { limitingMag: frame.limitingMag, skyBrightness: frame.skyBrightness }, frame.shownFieldDeg);
  const size = t.sizeArcmin;
  const majorPx = size ? frame.px(size.major / 60) : 0;
  const shown = detail.visible !== 'none' && detail.opacity > 0;
  // 점: 점처럼 보이는 것(장비가 얼룩으로 못 보여 준다)은 max(2px, 실제 크기), 그 밖에 화면에서 2px 이 안 되는 것은 2px.
  const asDot = !size || detail.pointLike || !(majorPx >= MIN_PATCH_PX);
  const notes: Note[] = [];
  // 점으로 그리면 방향과 "시야에 다 들어와."는 더할 말이 없다(점에는 안내가 둘 이하).
  const steps: DetailStep[] = asDot ? detail.steps.filter((s) => s.id !== 'fuzzy-no-orientation' && s.id !== 'fuzzy-fits') : detail.steps;
  for (const s of steps) notes.push(stepNote(s));
  if (shown && asDot) {
    if (!detail.pointLike && size && frame.zoom < 16) notes.push({ text: ZOOM_HINT, role: 'hint' });
    else if (!(majorPx >= MIN_PATCH_PX)) notes.push({ text: DOT_ENLARGED_NOTE, basis: 'assumed', role: 'enlarged' });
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
      const profile = profileFor(t.kind === 'globular' ? 'globular' : 'extended', majorPx / 2);
      const alphas = layerAlphas(profile, detail.opacity);
      // 짧은 반지름이 관측창 반지름 이상인 겹은 관측창을 통째로 덮는다. 그런 겹은 마지막(가장 안쪽으로 덮는) 겹까지 쌓인 진하기를
      // 한 번의 관측창 크기 원으로 접는다(화면은 같고, 반지름 10만 px 이 넘는 타원을 캔버스에 보내지 않는다).
      let covered = -1;
      profile.radius.forEach((f, i) => {
        if ((minorPx / 2) * f >= frame.radiusPx) covered = i;
      });
      let first = 0;
      if (covered >= 0) {
        let keep = 1;
        for (let i = 0; i <= covered; i++) keep *= 1 - alphas[i];
        ctx.globalAlpha = 1 - keep;
        ctx.beginPath();
        ctx.ellipse(cx, cy, frame.radiusPx, frame.radiusPx, 0, 0, Math.PI * 2);
        ctx.fill();
        first = covered + 1;
      }
      for (let i = first; i < profile.radius.length; i++) {
        ctx.globalAlpha = alphas[i];
        ctx.beginPath();
        ctx.ellipse(cx, cy, (majorPx / 2) * profile.radius[i], (minorPx / 2) * profile.radius[i], rotation, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 둘레의 별은 자료에 있는 그대로 얼룩 위에 그린다(얼룩이 안 보여도 둘레의 별은 진짜다).
  const shownStars = starsInView(input, centre, frame);
  for (const s of shownStars) {
    fillDot(ctx, frame.cx + frame.px(s.x), frame.cy + frame.px(s.y), starRadiusPx(s.mag, frame.limitingMag, frame.radiusPx), starColor(s.ci));
  }
  // R16: 자료가 담은 등급보다 깊이 보이면 그렇다고 한다(마지막 줄)
  const notice = catalogueNotice(t, frame);
  if (notice) notes.push(notice);
  return { notes, drew: shown };
}
