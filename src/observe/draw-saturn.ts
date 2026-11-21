// 토성 그리기. 단계(saturnDetail)가 허락한 것만 그린다: 점 / 길쭉한 점(귀) / 고리와 원판 / 카시니 간극.
// 색은 옅은 노란빛 하나이고 띠, 그림자, 빛무리를 그리지 않는다.
// 고리는 B 고리 안쪽 가장자리부터 A 고리 바깥 가장자리까지의 띠(타원 둘 사이)다. 먼 쪽 절반 → 원판 → 가까운 쪽 절반 순서로 칠해서
// 원판이 고리의 먼 쪽을 가리고, 가까운 쪽은 원판 앞을 지난다. 가까운 쪽은 고리의 열림각 B 의 부호로 정한다:
// B > 0(북쪽 면이 보임)이면 북극이 투영된 쪽의 반대편, B < 0 이면 북극 쪽이다.
import { bodyState } from '../astro/bodies';
import { saturnView, type SaturnView } from '../astro/saturn-view';
import { planetHiddenReason, saturnDetail } from './detail';
import { screenAngleDeg } from './eyepiece-geometry';
import { ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { RING } from './reference-data';
import { fillDot, starRadiusPx } from './star-dot';
import { stepNote } from './note-role';

const DEG = Math.PI / 180;
export const SATURN_COLOR = 'rgb(232, 220, 170)';
export const RING_NOT_DRAWN_NOTE = '고리는 이 화면에 그리지 않았어.';
export const CASSINI_THINNER_NOTE = '간극은 실제로는 이보다 가늘어.';
export const PLANET_PENDING_NOTE = '이 대상의 관측 화면은 아직 준비 중이야.';
/** 점 단계가 아닌 모양(행성의 원판, 토성의 귀)을 실제보다 크게(점 크기까지) 그렸을 때. 행성 그리기도 쓴다. */
export const DOT_ENLARGED_NOTE = '점은 실제 크기보다 크게 그렸어.';
/** 점이 아닌 길쭉한 모양(토성의 귀)을 실제보다 크게 그렸을 때. */
export const ENLARGED_SHAPE_NOTE = '실제 크기보다 크게 그렸어.';
export const EYE_TOO_FAINT_NOTE = '맨눈으로는 안 보여.';
/** 장비(맨눈 밖)의 한계보다 어두운 행성. 지금의 장비와 행성으로는 일어나지 않는다(가장 어두운 해왕성 7.8등급 < 쌍안경의 한계). */
export const TOO_FAINT_NOTE = '이 장비로는 너무 어두워서 안 보여.';
export const SKY_TOO_BRIGHT_NOTE = '하늘이 밝아서 안 보여.';

/**
 * 행성(토성 포함)이 보이지 않으면 그 까닭의 안내 한 문장, 보이면 null. 모양이나 단계 문장보다 먼저 본다.
 * 장비의 한계 등급보다 어두우면 장비 탓, 장비로는 보이는데 하늘 밝기로 줄어든 한계보다 어두우면 하늘 탓이다.
 */
export function planetHiddenNotes(magnitude: number, frame: ObserveFrame): Note[] | null {
  const hidden = planetHiddenReason(magnitude, frame.optics.limitingMag, frame.limitingMag);
  if (hidden === 'instrument') return [{ text: frame.optics.kind === 'eye' ? EYE_TOO_FAINT_NOTE : TOO_FAINT_NOTE, basis: 'assumed', role: 'visibility' }];
  if (hidden === 'sky') return [{ text: SKY_TOO_BRIGHT_NOTE, basis: 'assumed', role: 'visibility' }];
  return null;
}
/** 화면에서 이보다 가는 틈과 간극은 화면이 거칠어 그릴 수 없다(px). */
const MIN_GAP_PX = 2;

export type SaturnViewInput = Pick<SaturnView, 'diskArcsec' | 'ringMajorArcsec' | 'ringMinorArcsec' | 'ringTiltDeg' | 'northPolePaDeg'> & {
  magnitude: number;
};

export function drawSaturnView(ctx: CanvasRenderingContext2D, frame: ObserveFrame, v: SaturnViewInput): DrawResult {
  // 다른 행성과 같다: 보이지 않으면 아무것도 그리지 않고 그 까닭만 말한다.
  const hiddenNotes = planetHiddenNotes(v.magnitude, frame);
  if (hiddenNotes) return { notes: hiddenNotes, drew: false };
  const detail = saturnDetail({ ringMajorArcsec: v.ringMajorArcsec, ringTiltDeg: v.ringTiltDeg }, frame.optics);
  const notes: Note[] = detail.steps.map(stepNote);
  const addNote = (n: Note) => {
    if (!notes.some((m) => m.text === n.text)) notes.push(n);
  };
  const { cx, cy } = frame;
  const pxArcsec = (arcsec: number) => frame.px(arcsec / 3600);
  const dotR = starRadiusPx(v.magnitude, frame.limitingMag, frame.radiusPx);
  const diskR = pxArcsec(v.diskArcsec) / 2;
  ctx.fillStyle = SATURN_COLOR;

  if (v.ringMajorArcsec === null || !RING) {
    addNote({ text: RING_NOT_DRAWN_NOTE, basis: 'assumed', role: 'other' });
    fillDot(ctx, cx, cy, Math.max(diskR, dotR), SATURN_COLOR);
    return { notes, drew: true };
  }
  if (detail.ring === 'none') {
    fillDot(ctx, cx, cy, Math.max(diskR, dotR), SATURN_COLOR);
    return { notes, drew: true };
  }

  // 고리의 긴 축: 북극의 방향각 + 90°. canvas 의 ellipse 회전(지역 x 축)으로 옮긴다.
  const q = frame.zenithAngleDeg;
  const orient = frame.optics.orientation;
  const ringAngle = screenAngleDeg(v.northPolePaDeg + 90, q, orient);
  const rot = (ringAngle - 90) * DEG;
  const poleAngle = screenAngleDeg(v.northPolePaDeg, q, orient) * DEG;
  // 지역 y 축(−sin rot, cos rot) 이 투영된 북극 쪽인가
  const poleSign = -Math.sin(rot) * Math.sin(poleAngle) + Math.cos(rot) * -Math.cos(poleAngle) >= 0 ? 1 : -1;
  const nearSign = v.ringTiltDeg > 0 ? -poleSign : poleSign;

  const majorPx = pxArcsec(v.ringMajorArcsec);
  const minorPx = pxArcsec(v.ringMinorArcsec ?? 0);
  const gapPx = pxArcsec(detail.gapArcsec);
  const edgeOn = detail.steps.some((s) => s.id === 'saturn-ring-edge-on');

  if (edgeOn) {
    fillDot(ctx, cx, cy, Math.max(diskR, dotR), SATURN_COLOR);
    if (minorPx >= 1) {
      ctx.save();
      ctx.strokeStyle = SATURN_COLOR;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - (Math.cos(rot) * majorPx) / 2, cy - (Math.sin(rot) * majorPx) / 2);
      ctx.lineTo(cx + (Math.cos(rot) * majorPx) / 2, cy + (Math.sin(rot) * majorPx) / 2);
      ctx.stroke();
      ctx.restore();
    }
    return { notes, drew: true };
  }

  if (detail.ring === 'ears' || gapPx < MIN_GAP_PX) {
    // 고리와 원판이 하나로 붙은 길쭉한 모양. 화면에서 너무 작으면 실제 모양의 가로세로 비를 지킨 채 점 크기까지 키운다.
    if (detail.ring !== 'ears' && frame.zoom < 16) addNote({ text: ZOOM_HINT, role: 'hint' });
    const trueA = majorPx / 2;
    const trueB = Math.max(diskR, minorPx / 2);
    const ratio = trueB > 0 ? trueA / trueB : 1;
    const b = Math.max(trueB, dotR);
    const a = Math.max(trueA, b * ratio);
    // 확대해도 작아지지 않는다(긴 끝 a 는 실제 크기 이상이고 다음 단계의 실제 크기는 4배). 실제보다 크게 그렸으면 그렇다고 말한다.
    if (b > trueB) addNote({ text: ENLARGED_SHAPE_NOTE, basis: 'assumed', role: 'enlarged' });
    ctx.beginPath();
    ctx.ellipse(cx, cy, a, b, rot, 0, Math.PI * 2);
    ctx.fill();
    return { notes, drew: true };
  }

  // 고리가 따로 보인다: 띠의 경계(km). 카시니 간극은 'cassini' 단계에서만 비운다.
  const kmPx = majorPx / 2 / RING.aOuterKm;
  let bands: [number, number][] = [[RING.bInnerKm, RING.aOuterKm]];
  if (detail.ring === 'cassini') {
    const cassiniPx = pxArcsec(detail.cassiniArcsec);
    if (cassiniPx >= MIN_GAP_PX) {
      bands = [[RING.bInnerKm, RING.cassiniInnerKm], [RING.cassiniOuterKm, RING.aOuterKm]];
    } else if (frame.zoom === 16) {
      const mid = (RING.cassiniInnerKm + RING.cassiniOuterKm) / 2;
      const halfKm = 0.5 / kmPx;
      bands = [[RING.bInnerKm, mid - halfKm], [mid + halfKm, RING.aOuterKm]];
      addNote({ text: CASSINI_THINNER_NOTE, basis: 'assumed', role: 'enlarged' });
    } else {
      addNote({ text: ZOOM_HINT, role: 'hint' });
    }
  }
  const aspect = majorPx > 0 ? minorPx / majorPx : 0;
  const half = (near: boolean) => {
    const start = (near ? nearSign > 0 : nearSign < 0) ? 0 : Math.PI;
    for (const [inKm, outKm] of bands) {
      const ao = outKm * kmPx;
      const ai = inKm * kmPx;
      ctx.beginPath();
      ctx.ellipse(cx, cy, ao, ao * aspect, rot, start, start + Math.PI, false);
      ctx.ellipse(cx, cy, ai, ai * aspect, rot, start + Math.PI, start, true);
      ctx.closePath();
      ctx.fill();
    }
  };
  half(false);
  fillDot(ctx, cx, cy, diskR, SATURN_COLOR);
  half(true);
  return { notes, drew: true };
}

/** 행성 그리기(draw-planet.ts 의 drawPlanet)의 토성 갈래: 그 순간의 토성. 토성이 아닌 대상은 그리지 않고 "준비 중". */
export function drawSaturn(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  if (input.target.body !== 'saturn') return { notes: [{ text: PLANET_PENDING_NOTE, role: 'other' }], drew: false };
  const v = saturnView(input.place, input.when);
  return drawSaturnView(ctx, frame, { ...v, magnitude: bodyState('saturn', input.place, input.when).magnitude });
}
