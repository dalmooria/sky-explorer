// 이중성 그리기. 관측창의 가운데는 주별이다. 짝별마다 그 짝별을 잰 기준(from)과의 단계(doubleDetail)를 본다:
//   single    — 기준 별의 묶음에 합친다(등급은 빛의 양으로 더하고, 자리는 밝기 중심, 색은 더 밝은 별의 색).
//   elongated — 겹친 두 점(화면에서 떨어져 보이면 밝기 중심을 지킨 채 겹치는 거리까지 당긴다).
//   split     — 따로 그린다. 두 점의 가장자리 사이에 1px 이상의 틈이 있어야 한다. 모자라면 확대 16 이 아닐 때는 그대로(겹친 모습)
//               두고 ZOOM_HINT, 확대 16 에서는 두 점을 같은 비율로 줄여(반지름 0.5px 아래로는 안 줄인다) 틈을 1px 로 만들고 안내한다.
//               확대 16 에서 2px 보다 가까우면(그렇게 줄여도 틈을 못 낸다) 한 점으로 그리고 그렇다고 안내한다.
// 기준이 다른 짝별이면 그 짝별의 묶음에 합친다(거문고자리 엡실론의 D 는 C 에 합쳐지고 A 에 합쳐지지 않는다).
// 둘레의 별은 starsInView 의 별(데이터에 있는 별)만 그린다.
// 밝기: 묶음의 등급이 지금의 한계 등급(하늘 밝기를 뺀 값)보다 어두우면 그리지 않는다. 안내는 그린 묶음만 말한다:
//   그리지 않은 짝별은 단계 문장 대신 한 문장("하늘이 밝아서 짝별 ○○는 안 보여." 또는 장비의 한계 때문이면
//   "이 장비로는 짝별 ○○가 너무 어두워서 안 보여."), 하나도 그리지 못하면 그 까닭 한 문장만 말한다.
//   한쪽이 안 보이는 쌍은 당기기, 틈 재기(ZOOM_HINT), 점 줄이기, 합치기를 하지 않는다.
//   화면(시야) 밖인 짝별은 밝기보다 자리를 먼저 말한다.
import { starAtEpoch } from '../astro/stars';
import { doubleDetail, fieldGeometryBasis } from './detail';
import { EYE_TOO_FAINT_NOTE, SKY_TOO_BRIGHT_NOTE, TOO_FAINT_NOTE } from './draw-saturn';
import { fieldOffsetDeg } from './eyepiece-geometry';
import { catalogueNotice, componentOffsetsArcsec, starsInView } from './field-stars';
import { ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { fillDot, starColor, starRadiusPx } from './star-dot';
import { stepNote } from './note-role';

const PRIMARY = 'primary';
/** 겹친 두 점: 가운데 사이의 거리를 두 반지름의 합의 이 비율 이하로 둔다. 0.8 은 가정이다(분해능 아래의 간격에서만 쓰인다). */
const OVERLAP_FRACTION = 0.8;
/** 갈라진 쌍의 가장자리 사이에 있어야 할 틈(px). */
const SPLIT_MIN_GAP_PX = 1;
/** 갈라진 쌍을 떼려고 점을 줄일 때의 가장 작은 반지름(px). */
const MIN_DOT_PX = 0.5;
/** 관측창의 안내는 다섯 줄까지. */
const MAX_NOTES = 5;
/** 단계 문장이 말한 것을 안내 자료로 다시 말하는 문장(다섯 줄을 넘으면 먼저 뺀다). */
const REPEATS_A_STEP = /^double-(alcor-cited|epsilon-cited|.+-nasa)$/;
export const SMALLER_DOTS_NOTE = '별의 점은 실제 보이는 것보다 작게 그렸어.';
export const CANNOT_SPLIT_NOTE = '이 화면에서는 두 별을 갈라 그릴 수 없어.';

interface Member {
  label: string;
  /** 주별에서 본 자리(동쪽, 북쪽, ″) */
  east: number;
  north: number;
  mag: number;
  ci: number | null;
}
interface Group {
  root: string;
  east: number;
  north: number;
  mag: number;
  ci: number | null;
  inField: boolean;
  inTrueField: boolean;
}

/** 장비의 진짜 시야(optics.trueFovDeg ÷ 2) 밖. */
export const outOfFieldNote = (label: string) => `짝별 ${label}는 시야 밖에 있어.`;
/** 지금의 하늘에서 한계 등급보다 어두워 그리지 않은 짝별(장비로는 보일 밝기). */
export const skyHidesCompanionsNote = (labels: string[]) => `하늘이 밝아서 짝별 ${labels.join(', ')}는 안 보여.`;
/** 장비의 한계 등급보다 어두워 그리지 않은 짝별. 맨눈이면 "맨눈으로는"(행성의 "맨눈으로는 안 보여."와 같다). */
export const tooFaintCompanionsNote = (labels: string[], isEye: boolean) => `${isEye ? '맨눈으로는' : '이 장비로는'} 짝별 ${labels.join(', ')}가 너무 어두워서 안 보여.`;
/** 진짜 시야 안이지만 확대한 화면(보이는 시야) 밖. */
export const offScreenNote = (label: string) => `짝별 ${label}는 확대한 화면 밖에 있어.`;

const flux = (mag: number) => Math.pow(10, -0.4 * mag);

export function drawDouble(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  const t = input.target;
  const extra: Note[] = [];
  const addNote = (n: Note) => {
    if (!extra.some((m) => m.text === n.text)) extra.push(n);
  };
  if (!t.star || !t.double) return { notes: extra, drew: false };
  const detail = doubleDetail(t, frame.optics, frame.shownFieldDeg);
  /** 갈라 그릴 수 없어 한 점으로 합친 짝별: 그 짝의 "갈라져 보여." 단계 문장은 보이지 않는다(안내 하나만). */
  const mergedLabels = new Set<string>();

  const centre = starAtEpoch(t.star, input.when);
  const comps = t.double.components;
  const offsets = componentOffsetsArcsec(t);
  const members: Member[] = [
    { label: PRIMARY, east: 0, north: 0, mag: t.double.primaryMag, ci: t.double.primaryCi },
    ...comps.map((c, i) => ({ label: c.label, east: offsets[i].east, north: offsets[i].north, mag: c.mag, ci: c.ci })),
  ];
  const tierOf = new Map(detail.components.map((c) => [c.label, c]));

  // 묶음: single 인 짝별은 기준(from) 별의 묶음으로 간다
  const parent = new Map<string, string>(members.map((m) => [m.label, m.label]));
  const find = (l: string): string => {
    let x = l;
    for (let guard = 0; parent.get(x) !== x && guard <= members.length; guard++) x = parent.get(x)!;
    return x;
  };
  for (const c of comps) {
    if (tierOf.get(c.label)?.tier !== 'single') continue;
    const a = find(c.label);
    const b = find(c.from);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map<string, Group>();
  for (const m of members) {
    const root = find(m.label);
    const info = tierOf.get(m.label);
    const inField = m.label === PRIMARY ? true : info?.inField ?? false;
    const inTrueField = m.label === PRIMARY ? true : info?.inTrueField ?? false;
    const g = groups.get(root);
    if (!g) {
      groups.set(root, { root, east: m.east, north: m.north, mag: m.mag, ci: m.ci, inField, inTrueField });
      continue;
    }
    const fa = flux(g.mag);
    const fb = flux(m.mag);
    g.east = (g.east * fa + m.east * fb) / (fa + fb);
    g.north = (g.north * fa + m.north * fb) / (fa + fb);
    if (m.mag < g.mag) g.ci = m.ci;
    g.mag = -2.5 * Math.log10(fa + fb);
    g.inField = g.inField || inField;
    g.inTrueField = g.inTrueField || inTrueField;
  }

  // 화면 자리(px)와 반지름
  const placed = new Map<
    string,
    {
      x: number; y: number; r: number; mag: number; ci: number | null; inField: boolean; inTrueField: boolean;
      /** 화면 안이지만 한계 등급보다 어두워 그리지 않는다(합치기 전의 등급으로 정한다) */
      faint: boolean;
      mergedAway?: boolean; trueX?: number; trueY?: number; trueR?: number;
    }
  >();
  for (const g of groups.values()) {
    const sepDeg = Math.hypot(g.east, g.north) / 3600;
    const paDeg = (Math.atan2(g.east, g.north) * 180) / Math.PI;
    const v = fieldOffsetDeg(sepDeg, paDeg, frame.zenithAngleDeg, frame.optics.orientation);
    placed.set(g.root, {
      x: frame.cx + frame.px(v.x),
      y: frame.cy + frame.px(v.y),
      r: starRadiusPx(g.mag, frame.limitingMag, frame.radiusPx),
      mag: g.mag,
      ci: g.ci,
      inField: g.inField,
      inTrueField: g.inTrueField,
      faint: g.inField && !(g.mag <= frame.limitingMag),
    });
  }
  // 겹친 두 점: 떨어져 보이면 밝기 중심을 지킨 채 당긴다
  for (const c of comps) {
    if (tierOf.get(c.label)?.tier !== 'elongated') continue;
    const a = placed.get(find(c.label));
    const b = placed.get(find(c.from));
    if (!a || !b || a === b || a.faint || b.faint) continue;
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const d = Math.hypot(dx, dy);
    const max = OVERLAP_FRACTION * (a.r + b.r);
    if (d <= max || d === 0) continue;
    const fa = flux(a.mag);
    const fb = flux(b.mag);
    const mx = (a.x * fa + b.x * fb) / (fa + fb);
    const my = (a.y * fa + b.y * fb) / (fa + fb);
    const k = max / d;
    a.x = mx + (a.x - mx) * k;
    a.y = my + (a.y - my) * k;
    b.x = mx + (b.x - mx) * k;
    b.y = my + (b.y - my) * k;
  }
  // 갈라진 쌍: 틈이 1px 보다 작으면 확대 16 이 아닐 때는 ZOOM_HINT, 확대 16 에서는 점을 줄인다
  for (const c of comps) {
    const info = tierOf.get(c.label);
    if (info?.tier !== 'split' || !info.inField) continue;
    const a = placed.get(find(c.label));
    const b = placed.get(find(c.from));
    if (!a || !b || a === b || a.faint || b.faint) continue;
    // 앞서 합쳐진 별은 합친 자리가 아니라 그 별의 참 자리와 크기로 잰다
    const ax = a.trueX ?? a.x;
    const ay = a.trueY ?? a.y;
    const bx = b.trueX ?? b.x;
    const by = b.trueY ?? b.y;
    const d = Math.hypot(ax - bx, ay - by);
    if (d >= (a.trueR ?? a.r) + (b.trueR ?? b.r) + SPLIT_MIN_GAP_PX) continue;
    if (frame.zoom < 16) {
      addNote({ text: ZOOM_HINT, role: 'hint' });
      continue;
    }
    if (d < 2 * MIN_DOT_PX + SPLIT_MIN_GAP_PX) {
      // 0.5px 점으로도 1px 틈을 낼 수 없다: 이 화면에서는 한 점(밝기 중심, 빛을 더한 등급, 더 밝은 별의 색)으로 그린다
      const fa = flux(a.mag);
      const fb = flux(b.mag);
      b.trueX ??= b.x;
      b.trueY ??= b.y;
      b.trueR ??= b.r;
      b.x = (a.x * fa + b.x * fb) / (fa + fb);
      b.y = (a.y * fa + b.y * fb) / (fa + fb);
      if (a.mag < b.mag) b.ci = a.ci;
      b.mag = -2.5 * Math.log10(fa + fb);
      b.r = starRadiusPx(b.mag, frame.limitingMag, frame.radiusPx);
      a.mergedAway = true;
      mergedLabels.add(c.label);
      addNote({ text: CANNOT_SPLIT_NOTE, basis: 'assumed', role: 'enlarged' });
      continue;
    }
    const f = Math.max(0, (d - SPLIT_MIN_GAP_PX) / (a.r + b.r));
    a.r = Math.max(MIN_DOT_PX, Math.min(a.r, a.r * f));
    b.r = Math.max(MIN_DOT_PX, Math.min(b.r, b.r * f));
    addNote({ text: SMALLER_DOTS_NOTE, basis: 'assumed', role: 'enlarged' });
  }
  // 시야 밖의 짝별은 그리지 않는다(그 짝별이 홀로 묶음일 때). 장비의 진짜 시야 밖이면 "시야 밖", 진짜 시야 안인데
  // 확대한 화면 밖이면 "확대한 화면 밖"이라고 한다. 둘 다 시야(가정이면 근사)에서 나온 계산이다.
  for (const c of comps) {
    const g = placed.get(find(c.label));
    if (g && !g.inField) addNote({ text: g.inTrueField ? offScreenNote(c.label) : outOfFieldNote(c.label), basis: fieldGeometryBasis(frame.optics), role: 'offscreen' });
  }

  // 둘레의 별, 그다음 이중성(어두운 것부터)
  const fieldStars = starsInView(input, centre, frame);
  for (const s of fieldStars) {
    fillDot(ctx, frame.cx + frame.px(s.x), frame.cy + frame.px(s.y), starRadiusPx(s.mag, frame.limitingMag, frame.radiusPx), starColor(s.ci));
  }
  const order = [...placed.values()].filter((g) => g.inField && !g.mergedAway && !g.faint).sort((a, b) => b.mag - a.mag);
  for (const g of order) fillDot(ctx, g.x, g.y, g.r, starColor(g.ci));
  const isEye = frame.optics.kind === 'eye';
  if (order.length === 0) {
    // 하나도 그리지 못했다: 가장 밝은 묶음도 장비의 한계보다 어두우면 장비 탓, 아니면 하늘 탓. 그 한 문장만.
    const brightest = Math.min(...[...placed.values()].filter((g) => g.inField).map((g) => g.mag));
    const instrument = brightest > frame.optics.limitingMag;
    return { notes: [{ text: instrument ? (isEye ? EYE_TOO_FAINT_NOTE : TOO_FAINT_NOTE) : SKY_TOO_BRIGHT_NOTE, basis: 'assumed', role: 'visibility' }], drew: false };
  }
  // 단계 문장(합친 짝은 뺀다), 그다음 이 그림이 덧붙인 안내
  // 시야 밖의 짝별도 뺀다: 그 짝별에 대해서는 "시야 밖에 있어." 한 문장만 말한다.
  const quiet = new Set<string>(mergedLabels);
  for (const c of comps) if (!placed.get(find(c.label))?.inField) quiet.add(c.label);
  // 어두워서 그리지 않은 짝별(과 그 짝별에서 잰 짝별)도 단계 문장을 말하지 않는다. 그리지 않은 짝별은 한 문장으로 모은다.
  const skyHidden: string[] = [];
  const faintHidden: string[] = [];
  for (const c of comps) {
    if (quiet.has(c.label)) continue;
    const g = placed.get(find(c.label));
    if (g?.faint) {
      quiet.add(c.label);
      (g.mag > frame.optics.limitingMag ? faintHidden : skyHidden).push(c.label);
    } else if (placed.get(find(c.from))?.faint) quiet.add(c.label);
  }
  if (skyHidden.length > 0) addNote({ text: skyHidesCompanionsNote(skyHidden), basis: 'assumed', role: 'visibility' });
  if (faintHidden.length > 0) addNote({ text: tooFaintCompanionsNote(faintHidden, isEye), basis: 'assumed', role: 'visibility' });
  const hidden = new Set<string>();
  for (const l of quiet) {
    hidden.add(`double-${l}`);
    hidden.add(`double-${l}-nasa`);
  }
  if (quiet.has('Alcor')) hidden.add('double-alcor-cited');
  if (quiet.has('ε² C')) hidden.add('double-epsilon-cited');
  const notes: (Note & { stepId?: string })[] = [];
  for (const st of detail.steps) {
    if (hidden.has(st.id) || notes.some((m) => m.text === st.textKo)) continue;
    notes.push({ ...stepNote(st), stepId: st.id });
  }
  for (const n of extra) if (!notes.some((m) => m.text === n.text)) notes.push(n);
  // R16: 자료가 담은 등급보다 깊이 보이면 그렇다고 한다(마지막 줄). 안내가 다섯 줄을 넘게 되면 단계 문장을 거듭 말하는
  // 안내 자료의 문장(같은 갈라짐을 출처로 다시 말한다)을 뒤에서부터 뺀다. 지금은 거문고자리 엡실론의 쌍안경 확대 1 에서만 일어난다.
  const notice = catalogueNotice(t, frame);
  if (notice) {
    for (let i = notes.length - 1; i >= 0 && notes.length + 1 > MAX_NOTES; i--) {
      if (REPEATS_A_STEP.test(notes[i].stepId ?? '')) notes.splice(i, 1);
    }
    notes.push(notice);
  }
  return { notes: notes.map(({ stepId: _id, ...n }) => n), drew: true };
}
