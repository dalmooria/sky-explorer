// 행성 그리기(토성 밖의 다섯 행성: 수성, 금성, 화성, 목성, 천왕성, 해왕성)와 목성의 네 위성.
// 단계(planetDetail)가 허락한 것만 그린다: 점 / 원판(실제 크기) / 위상(밝은 부분만). 띠, 무늬, 극관은 자료가 없어 그리지 않는다.
// 색은 행성마다 한 가지(아래 표, 가정한 화면 색)이고 그러데이션, 빛무리(shadowBlur), 가장자리 어둡게 하기가 없다.
//   - 점: 별과 같은 점(starRadiusPx).
//   - 원판: 지름 = px(각지름). 화면에서 2px 보다 작으면 점으로 그리고, 확대 16 이 아니면 ZOOM_HINT.
//   - 위상: 원판이 4px 이상일 때만. 밝은 쪽은 해 쪽(밝은 쪽의 방향각은 달과 같은 식: brightLimbPaDeg),
//     명암 경계는 조명 비율 k 에서 해 쪽 축 위의 R(1 − 2k) 를 지나는 반타원. 어두운 부분은 칠하지 않는다.
//     4px 보다 작으면 점(확대 16 이 아니면 ZOOM_HINT).
// 크기는 frame.px 한 식에서만 나온다. 그림판(createLayer)은 쓰지 않는다(호 몇 개라 다시 그려도 싸다).
// 토성은 draw-saturn.ts 가 그린다. 이 파일의 drawPlanet 이 행성을 나눠 보낸다.
import { bodyState, brightLimbPaDeg } from '../astro/bodies';
import { jupiterMoons, MOON_MAG_ASSUMED, MOON_NAME_KO, type JupiterMoon } from '../astro/jupiter-moons';
import type { Place } from '../astro/types';
import { fieldGeometryBasis, planetDetail, type PlanetDetail } from './detail';
import { DOT_ENLARGED_NOTE, drawSaturn, EYE_TOO_FAINT_NOTE, planetHiddenNotes, PLANET_PENDING_NOTE, SKY_TOO_BRIGHT_NOTE, TOO_FAINT_NOTE } from './draw-saturn';
import { fieldOffsetDeg, screenAngleDeg } from './eyepiece-geometry';
import { ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame, type Zoom } from './frame';
import { fillDot, starRadiusPx } from './star-dot';
import { stepNote } from './note-role';

const DEG = Math.PI / 180;

export type OtherPlanet = 'mercury' | 'venus' | 'mars' | 'jupiter' | 'uranus' | 'neptune';

/** 행성마다 한 가지 색. 사진이나 자료에서 잰 색이 아니라 화면에 쓰려고 정한 색이다(가정). */
export const PLANET_COLORS: Record<OtherPlanet, string> = {
  mercury: 'rgb(180, 176, 170)', // 회색
  venus: 'rgb(250, 246, 228)', // 옅은 노란빛 흰색
  mars: 'rgb(226, 120, 80)', // 주황빛 빨강
  jupiter: 'rgb(228, 210, 178)', // 옅은 황갈색
  uranus: 'rgb(178, 222, 218)', // 옅은 청록(천왕성과 해왕성이 같다)
  neptune: 'rgb(178, 222, 218)',
};
export const MOON_COLOR = 'rgb(255, 255, 255)';

export const JUPITER_BANDS_NOTE = '띠무늬는 이 화면에 그리지 않았어.';
export const MARS_MARKINGS_NOTE = '표면의 무늬는 이 화면에 그리지 않았어.';
/** 장비의 진짜 시야(optics.trueFovDeg ÷ 2) 밖의 위성. */
export const moonsOutOfFieldNote = (names: string[]) => `위성 ${names.join(', ')}는 시야 밖에 있어.`;
/** 진짜 시야 안이지만 확대한 화면(보이는 시야) 밖의 위성. */
export const moonsOffScreenNote = (names: string[]) => `위성 ${names.join(', ')}는 확대한 화면 밖에 있어.`;
export { DOT_ENLARGED_NOTE, EYE_TOO_FAINT_NOTE, SKY_TOO_BRIGHT_NOTE, TOO_FAINT_NOTE };
/** 원판 단계(각지름 ≥ d)를 화면에서 점으로 그렸을 때. 원판·위상·둥근 모양의 단계 문장과 "점은 실제 크기보다…" 대신 이 한 문장. */
export const DOT_FOR_DISK_NOTE = '이 장비로는 작은 원판으로 보이지만, 이 화면에서는 점으로 그렸어.';
/** 그린 모양에 맞지 않으면 화면에 쓰지 않는 단계 문장. */
const SHAPE_STEP_IDS = new Set(['planet-disk', 'planet-phase', 'planet-round']);
export const MOONS_TOO_CLOSE_NOTE = '위성이 목성에 너무 가까워서 이 화면에서는 따로 그릴 수 없어.';
/** 화면에 그린 위성의 수. 따로 알아볼 수 있는 수(planetDetail)가 아니라 실제로 그린 점의 수다. */
export const moonsCountNote = (n: number) => `목성 곁에 위성 ${n}개가 보여.`;
export const moonsHiddenNote = (names: string[]) => `${names.join(', ')}는 지금 목성 앞이나 뒤에 있어서 안 보여.`;

/** 원판이 화면에서 이보다 작으면(지름 px) 점으로 그린다. */
const MIN_DISK_PX = 2;
/** 위상은 원판이 화면에서 이 지름(px) 이상일 때만 그린다(가정). */
const MIN_PHASE_PX = 4;
/** 위성의 점과 목성의 가장자리 사이가 이보다 좁으면(px) 위성을 따로 그리지 않는다. */
const MOON_MIN_GAP_PX = 1;

export interface PlanetViewInput {
  body: OtherPlanet;
  angularDiameterArcsec: number;
  illuminatedFraction: number;
  magnitude: number;
  /** 밝은 쪽(해 쪽)의 방향각(J2000) */
  brightLimbPaDeg: number;
  /** 목성만 */
  moons?: JupiterMoon[];
}

export function planetView(body: OtherPlanet, place: Place, when: Date): PlanetViewInput {
  const s = bodyState(body, place, when);
  return {
    body,
    angularDiameterArcsec: s.angularDiameterArcsec,
    illuminatedFraction: s.illuminatedFraction,
    magnitude: s.magnitude,
    brightLimbPaDeg: brightLimbPaDeg(body, place, when),
    ...(body === 'jupiter' ? { moons: jupiterMoons(place, when) } : {}),
  };
}

/**
 * 무엇을 그릴지: 단계, 화면의 지름(px), 확대, 같은 행성을 점으로 그릴 때의 지름(px)에서.
 * 원판(위상)은 화면 지름이 max(2px(위상은 4px), 점의 지름) 이상일 때만 실제 크기로 그린다. 아니면 점이다.
 * 그래서 그린 크기는 max(점, 실제)이고 확대할수록 작아지지 않는다.
 * hint: ZOOM_HINT 를 붙이는가(원판 단계를 점으로 그렸고 확대 16 이 아닐 때). enlarged: 점이 실제 원판보다 큰가.
 */
export function planetShape(
  detail: PlanetDetail,
  diameterPx: number,
  zoom: Zoom,
  dotDiameterPx: number,
): { shape: 'dot' | 'disk' | 'phase'; hint: boolean; enlarged: boolean } {
  if (detail.disk === 'point') return { shape: 'dot', hint: false, enlarged: false };
  const need = Math.max(detail.phase ? MIN_PHASE_PX : MIN_DISK_PX, dotDiameterPx);
  if (!(diameterPx >= need)) return { shape: 'dot', hint: zoom < 16, enlarged: dotDiameterPx > diameterPx };
  return { shape: detail.phase ? 'phase' : 'disk', hint: false, enlarged: false };
}

export function drawPlanetView(ctx: CanvasRenderingContext2D, frame: ObserveFrame, v: PlanetViewInput): DrawResult {
  const isEye = frame.optics.kind === 'eye';
  const hiddenNotes = planetHiddenNotes(v.magnitude, frame);
  if (hiddenNotes) return { notes: hiddenNotes, drew: false };

  const detail = planetDetail({ ...v, limitingMag: frame.limitingMag }, frame.optics);
  // 위성의 수는 그린 점에서 센다(아래 drawMoons). 따로 알아볼 수 있는 위성이 있으면 단계의 수 문장은 화면에 쓰지 않는다.
  const { cx, cy } = frame;
  const color = PLANET_COLORS[v.body];
  const diameterPx = frame.px(v.angularDiameterArcsec / 3600);
  const dotR = starRadiusPx(v.magnitude, frame.limitingMag, frame.radiusPx);
  const { shape, hint } = planetShape(detail, diameterPx, frame.zoom, 2 * dotR);
  // 안내는 그린 모양을 말한다: 원판 단계를 점으로 그렸으면 원판·위상·둥근 모양의 문장 대신 DOT_FOR_DISK_NOTE 하나,
  // 위상 문장은 밝은 부분의 모양을 그렸을 때만.
  const diskAsDot = detail.disk === 'disk' && shape === 'dot';
  const notes: Note[] = detail.steps
    .filter((s) => !(s.id === 'planet-moons' && detail.moonsShown.length > 0))
    .filter((s) => !(diskAsDot && SHAPE_STEP_IDS.has(s.id)))
    .filter((s) => !(s.id === 'planet-phase' && shape !== 'phase'))
    .map(stepNote);
  const addNote = (n: Note) => {
    if (!notes.some((m) => m.text === n.text)) notes.push(n);
  };
  if (diskAsDot) addNote({ text: DOT_FOR_DISK_NOTE, basis: 'assumed', role: 'enlarged' });
  if (hint) addNote({ text: ZOOM_HINT, role: 'hint' });

  let drawnR: number;
  if (shape === 'dot') {
    drawnR = dotR;
    fillDot(ctx, cx, cy, drawnR, color);
  } else {
    drawnR = diameterPx / 2;
    if (shape === 'disk') fillDot(ctx, cx, cy, drawnR, color);
    else fillPhase(ctx, frame, drawnR, v.illuminatedFraction, v.brightLimbPaDeg, color);
    // 원판이 4px 이상으로 보일 때만: 점일 때 이 말은 군더더기다
    if (diameterPx >= MIN_PHASE_PX) {
      if (v.body === 'jupiter') addNote({ text: JUPITER_BANDS_NOTE, basis: 'assumed', role: 'other' });
      if (v.body === 'mars') addNote({ text: MARS_MARKINGS_NOTE, basis: 'assumed', role: 'other' });
    }
  }

  if (v.body === 'jupiter' && v.moons && !isEye) drawMoons(ctx, frame, v.moons, detail, drawnR, addNote);
  return { notes, drew: true };
}

/** 밝은 부분: 해 쪽 반원(가장자리) + 명암 경계의 반타원. 화면의 해 쪽 축에 대칭이라 상의 방향(뒤집기)에 상관없다. */
function fillPhase(ctx: CanvasRenderingContext2D, frame: ObserveFrame, R: number, fraction: number, limbPaDeg: number, color: string): void {
  const k = Math.min(1, Math.max(0, fraction));
  // 화면에서 해 쪽 방향의 canvas 각도(x 오른쪽에서 아래로 도는 쪽이 +)
  const a = screenAngleDeg(limbPaDeg, frame.zenithAngleDeg, frame.optics.orientation) * DEG;
  const phi = a - Math.PI / 2;
  const b = R * Math.abs(2 * k - 1);
  ctx.beginPath();
  ctx.arc(frame.cx, frame.cy, R, phi - Math.PI / 2, phi + Math.PI / 2, false);
  // 반타원의 지역 x 축 = 해 쪽. t = +90° (가장자리의 끝)에서 −90° 로 돌아간다:
  // 초승달(k < 0.5)은 해 쪽(t = 0)을, 볼록한 모양(k > 0.5)은 반대쪽(t = 180°)을 지난다.
  if (k < 0.5) ctx.ellipse(frame.cx, frame.cy, b, R, phi, Math.PI / 2, -Math.PI / 2, true);
  else ctx.ellipse(frame.cx, frame.cy, b, R, phi, Math.PI / 2, (3 * Math.PI) / 2, false);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawMoons(
  ctx: CanvasRenderingContext2D,
  frame: ObserveFrame,
  moons: JupiterMoon[],
  detail: PlanetDetail,
  jupiterR: number,
  addNote: (n: Note) => void,
): void {
  const q = frame.zenithAngleDeg;
  const orient = frame.optics.orientation;
  const r = starRadiusPx(MOON_MAG_ASSUMED, frame.limitingMag, frame.radiusPx);
  const outside: string[] = [];
  const offScreen: string[] = [];
  const drawn: { x: number; y: number }[] = [];
  let merged = 0;
  for (const m of moons) {
    if (!detail.moonsShown.includes(m.id)) continue;
    if (m.sepArcsec / 3600 > frame.shownFieldDeg / 2) {
      (m.sepArcsec / 3600 > frame.optics.trueFovDeg / 2 ? outside : offScreen).push(MOON_NAME_KO[m.id]);
      continue;
    }
    const o = fieldOffsetDeg(m.sepArcsec / 3600, m.paDeg, q, orient);
    const x = frame.cx + frame.px(o.x);
    const y = frame.cy + frame.px(o.y);
    // 목성의 그린 가장자리와 1px 보다 가까우면 목성에 합친다(따로 그리지 않고 안내도 없다)
    if (Math.hypot(x - frame.cx, y - frame.cy) - jupiterR - r < MOON_MIN_GAP_PX) {
      merged++;
      continue;
    }
    fillDot(ctx, x, y, r, MOON_COLOR);
    drawn.push({ x, y });
  }
  // 화면의 수는 그린 점의 수. 하나도 못 그렸으면 그 까닭(목성에 합쳐짐 / 시야 밖)만 말한다.
  // 서로 1px 보다 가까이 붙은 점들은 화면에서 한 덩어리로 보이므로 하나로 센다.
  const seen = visibleGroups(drawn, 2 * r + MOON_MIN_GAP_PX);
  if (seen > 0) addNote({ text: moonsCountNote(seen), basis: 'assumed', role: 'other' });
  else if (merged > 0) addNote(frame.zoom < 16 ? { text: ZOOM_HINT, role: 'hint' } : { text: MOONS_TOO_CLOSE_NOTE, basis: 'assumed', role: 'enlarged' });
  if (offScreen.length > 0) addNote({ text: moonsOffScreenNote(offScreen), basis: fieldGeometryBasis(frame.optics), role: 'offscreen' });
  if (outside.length > 0) addNote({ text: moonsOutOfFieldNote(outside), basis: fieldGeometryBasis(frame.optics), role: 'offscreen' });
  const hidden = moons.filter((m) => m.state !== 'visible').map((m) => MOON_NAME_KO[m.id]);
  if (hidden.length > 0) addNote({ text: moonsHiddenNote(hidden), basis: 'calculated', role: 'visibility' });
}

/** 점들을 가운데 사이가 linkPx 보다 가까운 것끼리 이어 묶었을 때 묶음의 수. */
export function visibleGroups(points: readonly { x: number; y: number }[], linkPx: number): number {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < linkPx) parent[find(i)] = find(j);
    }
  }
  return new Set(points.map((_, i) => find(i))).size;
}

const OTHER: ReadonlySet<string> = new Set<OtherPlanet>(['mercury', 'venus', 'mars', 'jupiter', 'uranus', 'neptune']);

/** 행성: 토성은 토성 그리기로, 나머지는 위의 그리기로 보낸다. */
export function drawPlanet(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  const body = input.target.body;
  if (body === 'saturn') return drawSaturn(ctx, frame, input);
  if (body && OTHER.has(body)) return drawPlanetView(ctx, frame, planetView(body as OtherPlanet, input.place, input.when));
  return { notes: [{ text: PLANET_PENDING_NOTE, role: 'other' }], drew: false };
}
