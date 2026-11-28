import { bodyState } from '../astro/bodies';
import { observability, type Observability } from '../astro/observability';
import { createSkyTable, suggest, suggestClearOfSun, type SkyTable } from '../astro/suggest';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import { DRAWERS, ZOOM_STEPS, type DrawInput, type Note, type NoteRole, type Zoom } from '../observe/frame';
import { planEyepiece, renderEyepiece, type EyepieceInput, type EyepieceResult } from '../observe/render-eyepiece';
import { equipmentLabel, type ImageOrientation } from '../optics/equipment';
import { EYE_PUPIL_MM, opticsOf, type Basis, type OpticsResult } from '../optics/optics';
import { PHOTO_BUTTON, photoFor } from '../photos/photos';
import type { Conditions, ConditionStore } from '../state/conditions';
import { instantToLocal } from '../time/zoned';
import { SUN_WARNING } from '../targets/descriptions.ko';
import { targetById, type Target } from '../targets/targets';
import { button, div } from './dom';
import { meaningOf } from './glossary.ko';
import { isWideViewport, observeLayout, shortFallback, type LayoutInput } from './observe-layout';
import type { JournalStore, SaveResult } from '../journal/journal-store';
import type { CloseReason, Overlays } from './overlays';
import { sunFieldDeg, tooCloseToSunFor } from './sun-rule';
import { createSuggestionCache, defaultNow, defaultSchedule, liveClearOfSun, liveSuggestion, type SuggestionCacheDeps } from './suggestion-memo';
import { STATE_TEXT, suggestionText } from './target-sheet';

/**
 * 관측 화면: 접안경으로 본 모습을 그리는 전체 화면. 지도·목록처럼 위 왼쪽 판과 아래 판 사이를 채운다.
 * 관측창(캔버스)과 글은 이 파일이 배치하고, 대상을 그리는 일은 `drawers`(종류별)가 맡는다.
 * 조건(순간, 장소, 장비, 대상)이나 확대가 바뀌면 다음 애니메이션 프레임에 한 번만 다시 그린다. 닫혀 있으면 그리지 않는다.
 * 제안(suggest)은 0.1초쯤 걸릴 수 있어서 대상 시트와 같은 규칙(suggestion-memo.ts)으로 기억해 두고, 맞지 않게 된 때에만 다시 구한다.
 */

export const APPROX_LABEL = '눈으로 보는 모습(근사)';
export const REAL_DATA_NOTE = '별이 있는 자리와 밝기는 실제 별 목록에서 왔어. 흐림과 선명함은 근사야.';
const PENDING_TEXT = '이 대상의 관측 화면은 아직 준비 중이야.';
const CLEAR_OF_SUN_BUTTON = '해에서 멀어진 때로 이동';
const CITY_BUTTON = '다른 도시 살펴보기';
const RECORD_BUTTON = '도감에 기록';
const RECORD_HINT = '보일 때 기록할 수 있어.';
const RECORD_DONE = '도감에 기록했어!';
const RECORD_AGAIN = '방금 기록했어.';
export const RECORD_FAIL: Record<Extract<SaveResult, { ok: false }>['reason'], string> = {
  full: '도감이 가득 찼어. 내보낸 뒤 오래된 기록을 지워 줘.',
  storage: '저장하지 못했어. 브라우저의 저장 공간을 확인해 줘.',
  newer: '더 새로운 앱의 도감이라 여기서는 기록할 수 없어.',
  duplicate: '저장하지 못했어. 브라우저의 저장 공간을 확인해 줘.', // 같은 id 가 이미 있다: 아이에게는 저장 실패와 같은 문장
};
const WIDE_EXIT_PUPIL_NOTE = '눈동자보다 넓어서 일부는 눈에 들어오지 않아.';
const NO_SIZE_TEXT = '이 대상은 크기 자료가 없어';
/** 한 줄에 쓰는 달의 지름(도). 쉬운 설명에서 시야의 폭을 "달 몇 개"로 말한다. */
const MOON_WIDTH_DEG = 0.5;

export const BASIS_TEXT: Record<Basis, string> = { calculated: '계산', cited: '출처 있음', derived: '근사', assumed: '가정' };
const ORIENTATION_TEXT: Record<ImageOrientation, string> = {
  upright: '바로 선 상',
  mirrored: '좌우가 뒤집힌 상',
  rotated180: '위아래와 좌우가 모두 뒤집힌 상',
};
/**
 * 뒤집혀 보이는 상의 안내와 그 이유 한 문장(설계 9절, 9-24). 이유는 설계가 적은 일반 사실(뉴턴식은 180° 회전, 대각 거울은 좌우 반전)과
 * 장비 자료의 orientation 에 기댄다. 125mm 복합 망원경을 대각 거울과 함께 쓴다는 출처는 저장소에 없다(확인 필요).
 * 바로 선 상(맨눈, 쌍안경, 바로 선 상을 주는 대각 프리즘의 굴절 망원경)은 문장이 없다. 이유 문장은 새 문구, 사용자 확인 필요.
 */
const ORIENTATION_NOTE: Partial<Record<ImageOrientation, string>> = {
  mirrored: '이 망원경은 좌우가 뒤집혀 보여. 비스듬한 거울에 한 번 비치면 좌우가 바뀌거든.',
  rotated180: '이 망원경은 위아래와 좌우가 모두 뒤집혀 보여. 거울이 빛을 모으면 위아래와 좌우가 함께 뒤집히거든.',
};
const ZOOM_BUTTON: Record<Zoom, string> = { 1: '가까이 보기', 4: '더 가까이', 16: '실제 크기로' };


/** 마지막으로 다 그린 장면: 그때의 네 조건(사본), 확대, 그리는 함수가 대상을 그렸는가. */
export interface ObserveSnapshot {
  conditions: Conditions;
  zoom: Zoom;
  drew: boolean;
}

export interface ObserveScreen {
  /** zoom 이 없으면 1 에서 연다. */
  open(opts?: { zoom?: Zoom }): void;
  /** 기본 까닭은 'user'. 앱이 다른 일(다시 보기)을 위해 닫을 때는 'parent'(초점을 옮기지 않고 돌아가기도 하지 않는다). */
  close(reason?: CloseReason): void;
  isOpen(): boolean;
  /** 마지막으로 그린 장면. 닫혀 있거나, 아직 그리지 않았거나, 조건이나 확대가 바뀐 뒤 아직 다시 그리지 않았으면 null. */
  snapshot(): ObserveSnapshot | null;
  /** 지금의 확대(다시 그리기 전에도 맞다: 장비나 대상이 바뀌면 바로 1). 닫혀 있으면 마지막 값. */
  zoom(): Zoom;
  /** "눈으로 보는 모습(근사)" 바로 아래 고정 줄의 한 줄(글로만 넣는다). null 이나 빈 글이면 줄이 없다. 닫으면 지워진다. */
  setHint(text: string | null): void;
  destroy(): void;
}

export interface ObserveScreenDeps {
  container: HTMLElement;
  store: ConditionStore;
  overlays: Pick<Overlays, 'register'>;
  skyStars: readonly Star[];
  /** 앱이 재생을 멈추고 순간을 옮긴다. */
  onGoTo: (instant: Date) => void;
  onOpenMap: () => void;
  onOpenList: () => void;
  /** 관측창(캔버스)의 CSS 크기. 기본은 배치가 정한 한 변. jsdom 에서는 배치가 없으므로 시험이 바꿔 끼운다. */
  canvasSize?: () => { width: number; height: number };
  createContext?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null;
  /**
   * 화면 밖 그림판을 만드는 곳(달이 원판을 그려 두고 다시 쓴다). 없으면 진짜 캔버스일 때 document 의 canvas 로 만든다.
   * `createContext` 를 바꿔 낀 시험에서는(캔버스 없음) 주지 않는다.
   */
  createLayer?: DrawInput['createLayer'];
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  drawers?: typeof DRAWERS;
  /** 배치에 쓸 크기를 잰다(없으면 DOM 에서 잰다). 재지 못하면 null. 시험이 바꿔 끼운다. */
  measure?: () => Omit<LayoutInput, 'numbersOpen'> | null;
  /** 배치 결정(없으면 `observeLayout`). 시험이 바꿔 끼운다. */
  layout?: typeof observeLayout;
  /** 사용자가 닫았을 때 초점을 돌려줄 곳(보통 3D 캔버스). 다른 화면에 밀려 닫힌 때는 옮기지 않는다. */
  returnFocus?: () => HTMLElement | null;
  /** 제안을 다시 구하는 간격을 재는 시계(ms)와 예약. 시험이 바꿔 끼운다. */
  now?: SuggestionCacheDeps['now'];
  schedule?: SuggestionCacheDeps['schedule'];
  /** 다 그릴 때마다 한 번(닫혀 있어 건너뛴 때는 부르지 않는다). 받는 것은 사본이다. */
  onRendered?(s: ObserveSnapshot): void;
  /** 없으면 "도감에 기록" 단추를 만들지 않는다. 마지막으로 그린 장면(snapshot)으로 부르고, 저장 결과를 돌려준다. */
  onRecord?(snapshot: ObserveSnapshot): SaveResult & { id?: string };
  /** 기록한 것이 아직 도감에 있는지 본다(id 를 돌려주는 onRecord 와 함께). 지워졌으면 같은 장면도 다시 기록한다. */
  journal?: Pick<JournalStore, 'all' | 'subscribe'>;
  /**
   * 없으면 "장비 비교" 단추를 만들지 않는다. 마지막으로 그린 장면(snapshot)으로 한 번 부른다.
   * 단추는 그린 장면이 있고 대상이 정해져 있을 때만 켜진다(대상이 안 보여도 켜진다: 다른 장비로는 보일 수 있다).
   */
  onCompareEquipment?(snapshot: ObserveSnapshot): void;
  /**
   * "실제 사진 보기". 주면 단추 줄의 마지막에 단추가 생기고, 사진이 있는 대상일 때만 보인다. 앱은 사진 화면(modal)을 연다:
   * 이 화면 위에 뜨므로 이 화면은 열린 채다. 함께 넘기는 returnFocus 는 초점을 이 단추로 돌린다(사용자가 사진 화면을 닫았을 때 부른다).
   */
  onRealPhoto?(targetId: string, returnFocus: () => void): void;
}

const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;
const setText = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};
const setHidden = (el: HTMLElement, hidden: boolean): void => {
  if (el.hidden !== hidden) el.hidden = hidden;
};
const minus = (s: string) => s.replace('-', '−');
const copySnapshot = (s: ObserveSnapshot): ObserveSnapshot => ({
  conditions: { ...s.conditions, place: { ...s.conditions.place }, instant: new Date(s.conditions.instant.getTime()), equipment: { ...s.conditions.equipment } },
  zoom: s.zoom,
  drew: s.drew,
});

/** 각도(″). 작을수록 소수 자릿수를 남긴다. */
function arcsecText(v: number): string {
  if (v < 10) return `${v.toFixed(2)}″`;
  if (v < 100) return `${v.toFixed(1)}″`;
  return `${Math.round(v)}″`;
}
const trim = (v: number) => String(Number(v.toFixed(1)));

/**
 * 쉬운 설명: 배율과, 보이는 하늘의 폭이 달 몇 개쯤인지. 폭은 장비의 실제 시야다(확대해도 바뀌지 않는다: 확대는 `zoomSentence`).
 */
export function easySentence(o: OpticsResult, isEye: boolean): string {
  if (isEye) return '맨눈으로 본 하늘이야.';
  const head = `${Math.round(o.magnification)}배로 보고 있어. 보이는 하늘의 폭은`;
  if (o.trueFovDeg < MOON_WIDTH_DEG) return `${head} 달 하나보다 좁아.`;
  const n = Math.round(o.trueFovDeg / MOON_WIDTH_DEG);
  return n === 1 ? `${head} 달 하나쯤이야.` : `${head} 달 ${n}개쯤이야.`;
}

/** "달 N개쯤"의 근거: 겉보기 시야를 가정한 접안렌즈면 가정, 시야가 계산이거나 출처가 있으면 근사(달 지름 0.5° 로 어림한다). 맨눈의 문장에는 수가 없다. */
export function easyBasis(o: OpticsResult, isEye: boolean): Basis | null {
  if (isEye) return null;
  return o.trueFovBasis === 'assumed' ? 'assumed' : 'derived';
}

/** 확대 4·16 에서 쉬운 설명 다음에 붙는 문장. 확대 1 이면 없다. */
export function zoomSentence(zoom: Zoom): string {
  return zoom === 1 ? '' : `지금 화면은 그 가운데를 ${zoom}배 키운 거야.`;
}

/** 상의 방향 안내의 근거: 망원경의 구조에서 나온 일반적인 방향이라 근사. */
const ORIENTATION_BASIS: Basis = 'derived';

interface NumberRow {
  el: HTMLElement;
  label: HTMLElement;
  value: HTMLElement;
  basis: HTMLElement;
  extra: HTMLElement;
}

function makeRow(label: string): NumberRow {
  const el = div('os-row');
  const l = document.createElement('span');
  l.className = 'os-row-label';
  l.textContent = label;
  const value = document.createElement('span');
  value.className = 'os-row-value';
  const basis = document.createElement('span');
  basis.className = 'os-row-basis';
  const extra = document.createElement('span');
  extra.className = 'os-row-extra';
  extra.hidden = true;
  el.append(l, value, basis);
  // 전문용어면 이름 아래에 쉬운 뜻을 늘 보인다(10-8). 이름 글(os-row-label)은 그대로 둔다.
  const meaning = meaningOf(label);
  if (meaning !== null) {
    const m = document.createElement('span');
    m.className = 'os-row-meaning';
    m.textContent = meaning;
    el.append(m);
  }
  el.append(extra);
  return { el, label: l, value, basis, extra };
}

const ROW_LABELS = [
  '배율', '실제 시야', '구경', '사출동공', '집광력', '분해능', '가장 작은 세부', '한계 등급',
  '지금 하늘에서의 한계 등급', '최대 유효 배율', '상의 방향', '대상의 밝기', '대상의 겉보기 크기',
] as const;
const NO_MAG_TEXT = '이 대상은 밝기 자료가 없어';
const DOUBLE_LABEL = '별 사이 간격';
const SIZE_LABEL = '대상의 겉보기 크기';
type RowLabel = (typeof ROW_LABELS)[number];

/** 대상의 밝기(등급)와 그 근거. 행성과 달은 그때의 계산, 그 밖에는 자료의 값(출처 있음, B 대역이면 그렇다고 적는다). 자료가 없으면 안내만(근거 없음). */
function apparentMagnitude(t: Target, place: Place, when: Date): { value: string; basis: Basis | null } {
  if (t.body) return { value: `${minus(bodyState(t.body, place, when).magnitude.toFixed(1))}등급`, basis: 'calculated' };
  if (t.mag === null) return { value: NO_MAG_TEXT, basis: null };
  // 이중성의 자료 등급은 주별 하나의 값이다(짝별과 합친 빛이 아니다)
  return { value: `${t.double ? '주별 ' : ''}${minus(t.mag.toFixed(1))}등급${t.magBand === 'B' ? ' (B 대역)' : ''}`, basis: 'cited' };
}

/** 이중성의 간격과 방향은 WDS 의 마지막 관측값이다(R14). 고른 날짜가 그 해에서 이만큼(년)보다 멀면 그렇다고 말한다. */
export const MEASUREMENT_YEAR_GAP = 20;
/** 안내(notes)는 다섯 줄까지. */
export const MAX_NOTES = 5;

/** 이중성: 고른 날짜에서 가장 먼 잰 해가 20년보다 멀면 한 문장(출처 있음). 아니면 null. */
export function measurementYearNote(t: Target, place: Place, when: Date): Note | null {
  const comps = t.double?.components ?? [];
  if (comps.length === 0) return null;
  const year = instantToLocal(place.timeZone, when).year;
  let far = comps[0].epochYear;
  for (const c of comps) if (Math.abs(year - c.epochYear) > Math.abs(year - far)) far = c.epochYear;
  if (Math.abs(year - far) <= MEASUREMENT_YEAR_GAP) return null;
  return { text: `별 사이의 거리는 ${far}년에 잰 값이야. 이 날짜에는 조금 달랐을 수 있어.`, basis: 'cited', role: 'other' };
}

/**
 * 화면이 덧붙이는 안내를 다섯 줄 안에 넣는다. 자리가 없으면 그리기의 안내에서 덜 급한 역할을 정한 순서로, 뒤에서부터 뺀다:
 * hint("가까이 보기를 눌러 봐", 단추가 늘 보인다) → cited-extra(단계를 출처로 다시 말함) → enlarged(그림이 실제와 다른 점)
 * → offscreen(확대를 풀면 보인다) → size. 보이지 않는 까닭(visibility), 8등급 안내(catalogue), 단계 문장(tier), 그 밖(other),
 * 역할이 없는 안내는 빼지 않는다: 뺄 것이 없으면 여섯 줄을 보인다. 해에 관한 말은 안내가 아니라 경고 줄에 있다.
 */
export const DROP_ORDER: readonly NoteRole[] = ['hint', 'cited-extra', 'enlarged', 'offscreen', 'size'];
export function withScreenNote(notes: readonly Note[], extra: Note): Note[] {
  const out = [...notes];
  for (const role of DROP_ORDER) {
    for (let i = out.length - 1; i >= 0 && out.length + 1 > MAX_NOTES; i--) if (out[i].role === role) out.splice(i, 1);
  }
  out.push(extra);
  return out;
}

/** 대상의 겉보기 크기와 그 근거. 크기 자료가 없으면 null. */
function apparentSize(t: Target, place: Place, when: Date): { label: string; value: string; basis: Basis } | null {
  if (t.body) {
    const arcsec = bodyState(t.body, place, when).angularDiameterArcsec;
    return { label: SIZE_LABEL, value: arcsec >= 300 ? `${arcsecText(arcsec)} (${Math.round(arcsec / 60)}′)` : arcsecText(arcsec), basis: 'calculated' };
  }
  if (t.sizeArcmin) return { label: SIZE_LABEL, value: `${trim(t.sizeArcmin.major)}′`, basis: t.sizeArcmin.basis === 'derived' ? 'derived' : 'cited' };
  const comps = t.double?.components ?? [];
  if (comps.length > 0) {
    // 가장 넓은 짝의 간격과, 그 값을 잰 해(R14: 고정된 최근 관측값이다)
    const widest = comps.reduce((a, b) => (b.sepArcsec > a.sepArcsec ? b : a));
    return { label: DOUBLE_LABEL, value: `${arcsecText(widest.sepArcsec)} (${widest.epochYear}년에 잰 값)`, basis: 'cited' };
  }
  return null;
}

export function createObserveScreen(deps: ObserveScreenDeps): ObserveScreen {
  const { container, store } = deps;
  const drawers = deps.drawers ?? DRAWERS;
  const requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));

  // ---- 뼈대
  const root = div('observe-screen');
  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', '관측 화면');
  const body = div('os-body');

  const head = div('os-head');
  const nameEl = document.createElement('h2');
  nameEl.className = 'os-name';
  nameEl.tabIndex = -1;
  const closeBtn = button('ctl-btn os-close', '닫기');
  const equipEl = document.createElement('p');
  equipEl.className = 'os-equip';
  const titleEl = div('os-title');
  titleEl.append(nameEl, equipEl);
  head.append(titleEl, closeBtn);

  const canvasWrap = div('os-canvas-wrap');
  const canvas = document.createElement('canvas');
  canvas.className = 'os-canvas';
  canvas.setAttribute('role', 'img');
  const zoomEl = document.createElement('span');
  zoomEl.className = 'os-zoom';
  zoomEl.hidden = true;
  canvasWrap.append(canvas, zoomEl);

  // 근사 표시 줄: "눈으로 보는 모습(근사)" 와, 그 바로 아래의 안내 한 줄(setHint, 미션의 "다음에 할 일").
  // 한 줄은 근사 표시와 한 덩어리라 같은 고정 줄이다(세로 tight 에서도 함께 위에 붙는다). 비어 있으면 숨긴다.
  const approxEl = div('os-approx');
  const approxLabelEl = document.createElement('span');
  approxLabelEl.className = 'os-approx-label';
  approxLabelEl.textContent = APPROX_LABEL;
  const hintEl = document.createElement('p');
  hintEl.className = 'os-hint';
  hintEl.setAttribute('aria-live', 'polite');
  hintEl.hidden = true;
  approxEl.append(approxLabelEl, hintEl);

  const buttons = div('os-buttons');
  const zoomBtn = button('ctl-btn os-zoom-btn', ZOOM_BUTTON[1]);
  const numbersBtn = button('ctl-btn os-numbers-btn', '수치 보기');
  numbersBtn.setAttribute('aria-expanded', 'false');
  const otherBtn = button('ctl-btn os-other-btn', '다른 대상');
  buttons.append(zoomBtn, numbersBtn, otherBtn);
  // 도감에 기록: 단추 줄 안에 단추, 꺼졌을 때의 안내, 알림(role=status)을 둔다(모두 단추 줄 높이로 잰다).
  // 읽어 주는 장치가 새 글을 알리려면 알림 영역이 늘 그려져 있어야 한다: 바깥 영역은 두고 안쪽 상자만 켜고 끈다.
  let extraRedrawAllowed = true;
  /** 그림판(2D 그리기)을 얻지 못했거나 크기가 0 이면 참: 이때 drew 가 거짓인 것은 "보이지 않아서"가 아니다. */
  let noCanvas = false;
  let recordBtn: HTMLButtonElement | null = null;
  let recordHintEl: HTMLElement | null = null;
  let recordStatusEl: HTMLElement | null = null;
  let recordStatusBox: HTMLElement | null = null;
  if (deps.onRecord) {
    recordBtn = button('ctl-btn os-record-btn', RECORD_BUTTON);
    recordBtn.setAttribute('aria-disabled', 'true');
    recordHintEl = document.createElement('p');
    recordHintEl.className = 'os-record-hint';
    recordHintEl.id = `os-record-hint-${Math.random().toString(36).slice(2, 8)}`;
    recordHintEl.textContent = RECORD_HINT;
    recordHintEl.hidden = true; // 처음 그리기 전에는 자리를 차지하지 않는다(그린 뒤 syncRecord 가 정한다)
    recordBtn.setAttribute('aria-describedby', recordHintEl.id);
    recordStatusEl = div('os-record-status');
    recordStatusEl.setAttribute('role', 'status');
    recordStatusEl.setAttribute('aria-live', 'polite');
    recordStatusBox = document.createElement('p');
    recordStatusBox.className = 'os-record-status-text';
    recordStatusBox.hidden = true;
    recordStatusEl.append(recordStatusBox);
    buttons.append(recordBtn, recordHintEl, recordStatusEl);
  }

  // 장비 비교: 단추 줄의 마지막 단추. 줄은 감싸고(wrap) 줄 높이는 그대로 재는 줄에 든다.
  let compareBtn: HTMLButtonElement | null = null;
  if (deps.onCompareEquipment) {
    compareBtn = button('ctl-btn os-compare-btn', '장비 비교');
    compareBtn.setAttribute('aria-disabled', 'true');
    if (recordBtn) recordBtn.after(compareBtn); // 기록 단추 바로 뒤(안내와 알림 줄 앞)
    else buttons.append(compareBtn);
  }

  // 실제 사진 보기: 단추 줄의 마지막 단추(기록의 안내와 알림 줄 앞). 사진이 없는 대상이면 숨는다(render 가 정한다).
  let photoBtn: HTMLButtonElement | null = null;
  if (deps.onRealPhoto) {
    photoBtn = button('ctl-btn os-photo-btn', PHOTO_BUTTON);
    photoBtn.hidden = true;
    const before = compareBtn ?? recordBtn;
    if (before) before.after(photoBtn);
    else buttons.append(photoBtn);
  }

  const scroll = div('os-scroll');
  const p = (cls: string) => {
    const el = document.createElement('p');
    el.className = cls;
    return el;
  };
  const guidanceEl = div('os-guidance');
  guidanceEl.hidden = true;
  const warnEl = p('os-warn');
  const stateEl = p('os-state');
  const stateOkEl = p('os-state-ok'); // 지금 볼 수 있다는 말은 급하지 않아 스크롤 칸에 둔다
  const suggestEl = p('os-suggest');
  const goBtn = button('ctl-btn os-goto', '');
  const cityBtn = button('ctl-btn os-city', CITY_BUTTON);
  // 쉬운 설명과 방향 안내는 안내(notes)처럼 끝에 근거를 단다.
  const easyEl = p('os-easy');
  const easyTextEl = document.createElement('span');
  easyTextEl.className = 'os-easy-text';
  const easyBasisEl = document.createElement('span');
  easyBasisEl.className = 'os-row-basis';
  const zoomNoteEl = p('os-zoom-note');
  zoomNoteEl.hidden = true;
  const pendingEl = p('os-pending');
  const orientEl = p('os-orient');
  const orientTextEl = document.createElement('span');
  orientTextEl.className = 'os-orient-text';
  const orientBasisEl = document.createElement('span');
  orientBasisEl.className = 'os-row-basis';
  orientBasisEl.textContent = BASIS_TEXT[ORIENTATION_BASIS];
  orientEl.append(orientTextEl, ' ', orientBasisEl);
  const notesEl = document.createElement('ul');
  notesEl.className = 'os-notes';
  const numbersEl = div('os-numbers');
  numbersEl.hidden = true;
  const rows = {} as Record<RowLabel, NumberRow>;
  for (const label of ROW_LABELS) {
    rows[label] = makeRow(label);
    numbersEl.append(rows[label].el);
  }
  const realNoteEl = p('os-real-note');
  realNoteEl.textContent = REAL_DATA_NOTE;
  numbersEl.append(realNoteEl);
  for (const el of [warnEl, stateEl, stateOkEl, suggestEl, goBtn, cityBtn, pendingEl, orientEl]) el.hidden = true;
  // 꼭 읽어야 하는 안내(해 경고, 볼 수 없는 까닭, 이동 단추)는 스크롤하지 않는 칸에 둔다.
  // 해 경고는 안내 칸 밖에 둔다: 어떤 배치에서도 스크롤 안으로 들어가지 않는다.
  guidanceEl.append(stateEl, suggestEl, goBtn, cityBtn);
  scroll.append(stateOkEl, easyEl, zoomNoteEl, pendingEl, orientEl, notesEl, numbersEl);

  body.append(head, canvasWrap, approxEl, warnEl, guidanceEl, buttons, scroll);
  root.append(body);
  container.append(root);

  // ---- 상태
  let isOpen = false;
  let zoom: Zoom = 1;
  let pending: number | null = null;
  let table: { key: string; table: SkyTable } | null = null;
  let goInstant: Date | null = null;
  let noteSignature = '';
  let drawerFailureLogged = false;
  /** 마지막으로 다 그린 장면과, 그때 저장소가 돌려준 조건(같은 객체인지로 바뀌었는지 안다). */
  let last: { snapshot: ObserveSnapshot; source: Conditions } | null = null;
  let layoutSide = 0;
  let ctx: CanvasRenderingContext2D | null = null;
  let ctxTried = false;

  const canvasSize = deps.canvasSize ?? (() => ({ width: layoutSide, height: layoutSide }));

  // ---- 배치: 관측창은 한 변이 같은 정사각형. 결정은 순수 함수(`observeLayout`)가 하고, 여기서는 재고 적용한다.
  // 재는 높이(이름 줄, 근사 표시, 단추 줄, 안내 칸)는 스크롤 방식과 상관없어서 모드를 풀지 않고 그대로 잰다.
  //   세로 tight: 이름 줄 아래 전체가 스크롤한다(이름 줄과 근사 표시는 맨 위에 붙어 늘 보인다).
  //   가로 tight: 안내 칸이 글 칸 맨 위로 들어가 함께 스크롤한다(단추 노드는 그대로).
  function measureBox(): Omit<LayoutInput, 'numbersOpen'> | null {
    const W = body.clientWidth;
    const H = body.clientHeight;
    if (!W || !H) return null;
    return {
      availW: W,
      availH: H,
      // 근사 표시 줄은 안내 한 줄(보일 때만, 그 여백 포함)을 담는다: --os-sticky-h 와 같이 줄 전체를 잰다.
      fixedRowsH: head.offsetHeight + approxEl.offsetHeight + buttons.offsetHeight,
      warnH: warnEl.hidden ? 0 : warnEl.offsetHeight,
      guidanceH: guidanceEl.hidden ? 0 : guidanceEl.offsetHeight,
      wide: isWideViewport(root.clientWidth, root.clientHeight),
    };
  }
  /** 재서 배치를 정한다. 재지 못했으면 false. */
  function layout(): boolean {
    const m = (deps.measure ?? measureBox)();
    if (!m) return false;
    const result = (deps.layout ?? observeLayout)({ ...m, numbersOpen: !numbersEl.hidden });
    const { side, tight, sideBySide } = result;
    root.classList.toggle('os-landscape', sideBySide);
    root.classList.toggle('os-tight', tight);
    root.classList.toggle('os-short', shortFallback(m, result));
    const merge = sideBySide && tight;
    if (merge && guidanceEl.parentElement !== scroll) scroll.prepend(guidanceEl);
    else if (!merge && guidanceEl.parentElement !== body) body.insertBefore(guidanceEl, buttons);
    root.style.setProperty('--os-head-h', `${head.offsetHeight}px`);
    root.style.setProperty('--os-sticky-h', `${head.offsetHeight + approxEl.offsetHeight}px`);
    root.style.setProperty('--os-warn-h', `${warnEl.hidden ? 0 : warnEl.offsetHeight}px`);
    root.style.setProperty('--os-approx-h', `${approxEl.offsetHeight}px`);
    layoutSide = side;
    root.style.setProperty('--os-side', `${side}px`);
    return true;
  }
  // 재는 일(offsetHeight 등)은 글을 쓴 뒤 배치를 한 번 강제로 계산시킨다: 재생 중 매 프레임 하지 않는다.
  // 잰 높이를 바꿀 수 있는 것(이름 줄, 단추 줄, 해 경고, 안내 칸의 글과 보임)이나 크기가 바뀐 때만 다시 잰다.
  let layoutSignature: string | null = null;
  let layoutDirty = true;
  function layoutKey(): string {
    const parts: string[] = [nameEl.textContent ?? '', equipEl.textContent ?? '', zoomBtn.textContent ?? '', numbersBtn.textContent ?? '', String(numbersEl.hidden), String(photoBtn?.hidden ?? '')];
    for (const el of [hintEl, warnEl, guidanceEl, stateEl, suggestEl, goBtn, cityBtn]) parts.push(el.hidden ? '-' : `+${el.textContent ?? ''}`);
    if (recordHintEl && recordStatusBox) parts.push(recordHintEl.hidden ? '-' : '+', recordStatusBox.hidden ? '-' : `+${recordStatusBox.textContent ?? ''}`);
    return parts.join('\u0001');
  }
  function layoutIfChanged(): void {
    const key = layoutKey();
    if (!layoutDirty && key === layoutSignature) return;
    if (layout()) {
      layoutSignature = key;
      layoutDirty = false;
    }
  }

  // ---- 제안(대상 시트와 같은 규칙)
  function tableFor(place: Place): SkyTable {
    const key = placeKey(place);
    if (table?.key !== key) table = { key, table: createSkyTable(place) };
    return table.table;
  }
  // 기억한 제안이 지금 순간에도 맞는 동안만 쓴다(규칙은 suggestion-memo.ts). 다시 구하기를 기다렸으면 한 번 더 그린다.
  const suggestions = createSuggestionCache({ now: deps.now ?? defaultNow, schedule: deps.schedule ?? defaultSchedule, onRetry: () => markDirty() });

  function showNotes(targetId: string, notes: Note[], unavailable: boolean): void {
    setHidden(pendingEl, !unavailable);
    setText(pendingEl, unavailable ? PENDING_TEXT : '');
    // 대상이 다르면 안내도 다르다: 다른 대상의 안내가 남지 않게 목록을 비우고 시작한다.
    const sig = `${targetId}\n${notes.map((n) => `${n.text}|${n.basis ?? ''}`).join('\n')}`;
    if (sig === noteSignature) return;
    noteSignature = sig;
    notesEl.replaceChildren(
      ...notes.map((n) => {
        const li = document.createElement('li');
        li.className = 'os-note';
        li.append(n.text);
        if (n.basis) {
          const b = document.createElement('span');
          b.className = 'os-row-basis';
          b.textContent = BASIS_TEXT[n.basis];
          li.append(' ', b);
        }
        return li;
      }),
    );
  }

  function setRow(label: RowLabel, value: string, basis: Basis | null, extra = ''): void {
    const r = rows[label];
    setText(r.value, value);
    setText(r.basis, basis ? BASIS_TEXT[basis] : '');
    setText(r.extra, extra);
    setHidden(r.extra, extra === '');
  }

  function fillNumbers(t: Target, place: Place, when: Date, o: OpticsResult, isEye: boolean, limitingMag: number): void {
    // 근거는 광학 계산이 값과 함께 정한다(가정한 입력에서 나온 값은 가정·근사).
    const b = o.bases;
    setRow('배율', `${Number(o.magnification.toFixed(1))}배`, b.magnification);
    setRow('실제 시야', `${o.trueFovDeg.toFixed(2)}° (${Math.round(o.trueFovDeg * 60)}′)`, o.trueFovBasis);
    setRow('구경', isEye ? `눈동자 ${EYE_PUPIL_MM}mm` : `${o.apertureMm}mm`, b.aperture);
    setRow('사출동공', `${o.exitPupilMm.toFixed(1)}mm`, b.exitPupil, o.exitPupilMm > EYE_PUPIL_MM ? WIDE_EXIT_PUPIL_NOTE : '');
    setRow('집광력', `눈의 ${Math.round(o.lightGrasp)}배`, b.lightGrasp);
    setRow('분해능', arcsecText(o.resolutionArcsec), b.resolution);
    setRow('가장 작은 세부', arcsecText(o.smallestDetailArcsec), b.smallestDetail);
    setRow('한계 등급', `${o.limitingMag.toFixed(1)}등급`, b.limitingMag);
    setRow('지금 하늘에서의 한계 등급', `${minus(limitingMag.toFixed(1))}등급`, 'assumed');
    setRow('최대 유효 배율', isEye ? '맨눈이라 해당 없어' : `${Math.round(o.maxUsefulMagnification)}배`, isEye ? null : b.maxUsefulMagnification); // "해당 없어"는 값이 아니다
    setRow('상의 방향', ORIENTATION_TEXT[o.orientation], b.orientation);
    const mag = apparentMagnitude(t, place, when);
    setRow('대상의 밝기', mag.value, mag.basis);
    const size = apparentSize(t, place, when);
    setText(rows['대상의 겉보기 크기'].label, size ? size.label : SIZE_LABEL);
    setRow('대상의 겉보기 크기', size ? size.value : NO_SIZE_TEXT, size ? size.basis : null);
  }

  // ---- 그리기
  /** undefined: 아직 정하지 않음, null: 그림판 없음. */
  let layerFactory: DrawInput['createLayer'] | null | undefined = deps.createLayer;
  function getLayerFactory(): DrawInput['createLayer'] {
    if (layerFactory === undefined) {
      if (deps.createContext) layerFactory = null;
      else {
        const probe = document.createElement('canvas').getContext('2d');
        layerFactory = probe
          ? (w, h) => {
              const c = document.createElement('canvas');
              c.width = w;
              c.height = h;
              const lctx = c.getContext('2d');
              if (!lctx) throw new Error('layer canvas has no 2d context');
              return { ctx: lctx, source: c };
            }
          : null;
      }
    }
    return layerFactory ?? undefined;
  }

  function getContext(): CanvasRenderingContext2D | null {
    if (!ctxTried) {
      ctxTried = true;
      ctx = deps.createContext ? deps.createContext(canvas) : canvas.getContext('2d');
    }
    return ctx;
  }

  function sizeCanvas(w: number, h: number): number {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    return dpr;
  }

  /** 글과 관측창을 지금 조건에 맞춘다. */
  function render(): void {
    const c = store.get();
    const t = c.targetId ? targetById(c.targetId) : undefined;
    if (!t) {
      close('parent');
      return;
    }
    const { place, instant, equipment } = c;
    const o = opticsOf(equipment);
    const isEye = equipment.kind === 'eye';
    const info = observability(t, place, instant);
    const sunClose = tooCloseToSunFor(info, equipment); // R22: 판정은 늘 실제 시야(확대 1)로, 시트·목록과 같은 함수

    // 제안
    let suggestion = '';
    let goLabel: string | null = null;
    let showCity = false;
    goInstant = null;
    // 열쇠(바로 다시 구함)는 사용자가 바꾸는 것: 대상, 장소, 장비(해 판정의 시야). 해 가까이인지는 순간이 바꾸므로 상태 쪽이다
    // (해 질 녘에 시각 막대를 끌어도 1초에 한 번까지만 구한다).
    const fieldDeg = sunFieldDeg(equipment);
    const base = `${t.id}|${placeKey(place)}|${fieldDeg}`;
    if (sunClose) {
      const m = suggestions.get(base, 'sun', instant, () => ({
        suggestion: null,
        clearOfSun: suggestClearOfSun(t, place, instant, fieldDeg, tableFor(place)),
      }));
      const clear = m ? liveClearOfSun(m.clearOfSun, instant) : null;
      if (clear) {
        goLabel = CLEAR_OF_SUN_BUTTON;
        goInstant = clear;
      }
    } else if (info.state !== 'good') {
      const m = suggestions.get(base, info.state, instant, () => ({
        suggestion: suggest(t, place, instant, tableFor(place)),
        clearOfSun: null,
      }));
      const live = m ? liveSuggestion(m.suggestion, instant) : null;
      if (live) {
        const s = suggestionText(live, info.state);
        suggestion = s.text;
        goLabel = s.button;
        if (live.kind === 'goTo' && s.button !== null) goInstant = live.instant;
        showCity = live.kind === 'neverRises' || live.kind === 'noNight';
      }
    }

    // 글
    setText(nameEl, t.nameKo);
    setText(equipEl, equipmentLabel(equipment));
    canvas.setAttribute('aria-label', `${t.nameKo}, ${equipmentLabel(equipment)}으로 본 모습(근사)`);
    setText(easyTextEl, easySentence(o, isEye));
    const eb = easyBasis(o, isEye);
    setText(easyBasisEl, eb ? BASIS_TEXT[eb] : '');
    if (eb && easyBasisEl.parentElement !== easyEl) easyEl.replaceChildren(easyTextEl, ' ', easyBasisEl);
    else if (!eb && easyEl.childNodes.length !== 1) easyEl.replaceChildren(easyTextEl);
    const zs = zoomSentence(zoom);
    setText(zoomNoteEl, zs);
    setHidden(zoomNoteEl, zs === '');
    setText(zoomEl, `확대 ${zoom}배`);
    setHidden(zoomEl, zoom === 1);
    setText(zoomBtn, ZOOM_BUTTON[zoom]);
    setText(warnEl, sunClose ? SUN_WARNING : '');
    setHidden(warnEl, !sunClose);
    // 해 가까이에는 해 경고만 보인다(상태 문장이 "지금 보기 좋아!"라고 하면 안 된다).
    const stateText = sunClose ? '' : STATE_TEXT[info.state as Observability];
    const urgent = info.state === 'below' || info.state === 'tooBright';
    setText(stateEl, urgent ? stateText : '');
    setHidden(stateEl, !urgent || sunClose);
    setText(stateOkEl, urgent ? '' : stateText);
    setHidden(stateOkEl, urgent || sunClose);
    setText(suggestEl, suggestion);
    setHidden(suggestEl, suggestion === '');
    setText(goBtn, goLabel ?? '');
    setHidden(goBtn, goLabel === null);
    setHidden(cityBtn, !showCity);
    const orientNote = ORIENTATION_NOTE[o.orientation] ?? '';
    setText(orientTextEl, orientNote);
    setHidden(orientEl, orientNote === '');
    setHidden(guidanceEl, [warnEl, stateEl, suggestEl, goBtn, cityBtn].every((el) => el.hidden));
    if (photoBtn) setHidden(photoBtn, !photoFor(t.id)); // 단추 줄 높이에 들므로 재기 전에 정한다
    layoutIfChanged();

    // 관측창: 한 장을 그리는 일은 renderEyepiece(비교 화면과 같은 함수). 캔버스의 크기와 화소 비율은 여기서 맞춘다.
    const px = canvasSize();
    const context = px.width >= 1 && px.height >= 1 ? getContext() : null;
    const input: EyepieceInput = {
      target: t, place, when: instant, equipment, zoom, skyStars: deps.skyStars, drawers,
      onDrawerError: (err) => {
        // 같은 오류를 그릴 때마다 남기지 않는다. 잘 그려지면 다시 남길 수 있다.
        if (drawerFailureLogged) return;
        drawerFailureLogged = true;
        console.error(err);
      },
    };
    noCanvas = !context;
    let drawnView: EyepieceResult | null = null;
    if (context) {
      const dpr = sizeCanvas(px.width, px.height);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawnView = renderEyepiece(context, px, { ...input, createLayer: getLayerFactory() });
    }
    // 2D 그리기를 못 얻으면(오래된 기기) 그리는 함수는 건너뛰고 글과 수치만 보여 준다(틀과 막힘은 같은 계산으로).
    const plan = drawnView ?? planEyepiece(px, input);
    const frame = plan.frame;
    // 막혔는지(지평선 아래, 해 가까이)는 renderEyepiece 한 곳에서 정한다.
    const canDraw = plan.blocked === null;
    const drawer = canDraw ? drawers[t.kind] : undefined;
    if (drawnView && drawer && !drawnView.failed) drawerFailureLogged = false;
    const failed = drawnView?.failed ?? false;
    const drew = drawnView?.drew ?? false;
    let notes: Note[] = drawnView?.notes ?? [];
    fillNumbers(t, place, instant, o, isEye, frame.limitingMag);
    // 이중성의 잰 해(R14): 그리기가 짝을 실제로 그렸을 때만(drew) 화면이 한 문장을 덧붙인다(다섯 줄 안에서).
    // 하늘이나 장비 때문에 아무것도 그리지 못했으면 보이지 않는 까닭 한 문장뿐이다.
    const yearNote = drew ? measurementYearNote(t, place, instant) : null;
    if (yearNote) notes = withScreenNote(notes, yearNote);
    // 그 종류의 그리는 함수가 없거나, 그리기가 없거나, 깨졌으면 "준비 중" 글.
    showNotes(t.id, notes, (canDraw && !drawer) || failed);

    last = { source: c, snapshot: { conditions: { place, instant: new Date(instant.getTime()), equipment, targetId: c.targetId }, zoom, drew } };
    syncRecord();
    // 안내가 생기거나 없어지면 단추 줄 높이가 달라진다(drew 는 그린 뒤에야 안다): 관측창 크기가 바뀌었으면 한 번 더 그린다.
    // 한 번만: 그 한 번의 다시 그리기에서 또 바뀌어도 더 잇지 않는다(drew 가 관측창 크기에 따라 달라지는 그리는 함수에서도 2 프레임 안에 멈춘다).
    // 이때 onRendered 는 그 한 번 때문에 두 번 불릴 수 있다(두 번째가 확정된 장면이다).
    if (recordBtn) {
      const sideBefore = layoutSide;
      layoutIfChanged();
      if (layoutSide !== sideBefore && extraRedrawAllowed) {
        extraRedrawAllowed = false;
        markDirty();
      } else {
        extraRedrawAllowed = true;
      }
    }
    deps.onRendered?.(copySnapshot(last.snapshot));
  }

  function markDirty(): void {
    if (!isOpen || pending !== null) return;
    pending = requestFrame(() => {
      pending = null;
      if (isOpen) render();
    });
  }

  // ---- 단추
  zoomBtn.addEventListener('click', () => {
    zoom = ZOOM_STEPS[(ZOOM_STEPS.indexOf(zoom) + 1) % ZOOM_STEPS.length];
    syncRecord();
    markDirty();
  });
  numbersBtn.addEventListener('click', () => {
    const show = numbersEl.hidden;
    numbersEl.hidden = !show;
    numbersBtn.setAttribute('aria-expanded', String(show));
    setText(numbersBtn, show ? '수치 접기' : '수치 보기');
    // 수치가 열리면 글 칸이 더 필요하다: 배치를 다시 풀고, 관측창 크기가 바뀌었으면 그림을 한 번 예약한다.
    const before = layoutSide;
    if (layout()) layoutSignature = layoutKey();
    if (layoutSide !== before) markDirty();
    if (show) scrollToNumbers();
  });
  /** 수치 첫 줄이 스크롤하는 칸의 맨 위에 오게 한다(칸 안에서만 움직인다). */
  function scrollToNumbers(): void {
    const container = root.classList.contains('os-tight') && !root.classList.contains('os-landscape') ? body : scroll;
    // 위에 붙은 줄의 높이(아주 낮은 화면에서는 이름 줄이 붙지 않는다)
    const headSticky = root.classList.contains('os-short') ? 0 : head.offsetHeight;
    const stickyTop = container === body ? headSticky + approxEl.offsetHeight + (warnEl.hidden ? 0 : warnEl.offsetHeight) : 0;
    const delta = rows['배율'].el.getBoundingClientRect().top - container.getBoundingClientRect().top - stickyTop;
    if (delta !== 0) container.scrollTop += delta;
  }
  // ---- 도감에 기록
  /** 같은 장면인지는 값으로 본다(장소 id·좌표, 순간의 밀리초, 장비, 대상, 확대). */
  const sceneKey = (sn: ObserveSnapshot): string => {
    const c = sn.conditions;
    return JSON.stringify([c.place.id, c.place.latDeg, c.place.lonDeg, c.place.timeZone, c.instant.getTime(), c.equipment, c.targetId, sn.zoom]);
  };
  let recordedKey: string | null = null;
  /** 기록한 것의 id(onRecord 가 주었을 때). 도감에서 지워지면 recordedKey 를 푼다. */
  let recordedId: string | null = null;
  let offJournal: (() => void) | null = null;
  /** 기록한 것이 도감에서 지워졌으면 "방금 기록했어"를 풀고 "기록했어" 알림을 지운다. */
  function checkRecorded(): void {
    if (recordedKey === null || recordedId === null || !deps.journal) return;
    const id = recordedId;
    if (deps.journal.all().some((r) => r.id === id)) return;
    recordedKey = null;
    recordedId = null;
    if (statusKey !== null) setStatus('', null);
  }
  let statusKey: string | null = null;
  function currentSnapshot(): ObserveSnapshot | null {
    if (!isOpen || !last || last.source !== store.get() || last.snapshot.zoom !== zoom) return null;
    return copySnapshot(last.snapshot);
  }
  function setStatus(text: string, key: string | null): void {
    if (!recordStatusEl || !recordStatusBox) return;
    setText(recordStatusBox, text);
    setHidden(recordStatusBox, text === '');
    recordStatusEl.classList.toggle('has-text', text !== '');
    statusKey = text === '' ? null : key;
  }
  /** "장비 비교"는 방금 그린 장면이 있고 대상이 정해져 있을 때 켜진다(대상이 안 보여도 켜진다). */
  function syncCompare(): void {
    if (!compareBtn) return;
    const sn = currentSnapshot();
    const enabled = sn !== null && sn.conditions.targetId !== null;
    if (enabled) compareBtn.removeAttribute('aria-disabled');
    else compareBtn.setAttribute('aria-disabled', 'true');
  }
  /** 켜짐은 "방금 그린 장면이 있고 대상을 그렸을 때"뿐이다. 조건을 바꾼 직후(다시 그리기 전)에는 꺼진다. */
  function syncRecord(): void {
    syncCompare();
    if (!recordBtn || !recordHintEl) return;
    const sn = currentSnapshot();
    const enabled = sn !== null && sn.drew;
    if (enabled) {
      recordBtn.removeAttribute('aria-disabled');
      recordBtn.removeAttribute('aria-describedby');
    } else {
      recordBtn.setAttribute('aria-disabled', 'true');
      recordBtn.setAttribute('aria-describedby', recordHintEl.id);
    }
    // 그릴 수 없는 기기(그림판 없음)에서는 "보일 때"라는 안내가 맞지 않는다: 단추만 꺼 둔다.
    if (!enabled && noCanvas) recordBtn.removeAttribute('aria-describedby');
    setHidden(recordHintEl, enabled || noCanvas);
    // 장면이 바뀌면 지난 알림은 맞지 않는다.
    if (statusKey !== null && (sn === null || sceneKey(sn) !== statusKey)) {
      if (sn !== null) setStatus('', null);
    }
  }
  recordBtn?.addEventListener('click', () => {
    if (!deps.onRecord) return;
    const sn = currentSnapshot();
    if (!sn || !sn.drew) return; // 꺼져 있다
    const key = sceneKey(sn);
    checkRecorded();
    if (recordedKey === key) {
      setStatus(RECORD_AGAIN, key);
    } else {
      const r = deps.onRecord(sn);
      if (r.ok) {
        recordedKey = key;
        recordedId = r.id ?? null;
        setStatus(RECORD_DONE, key);
      } else {
        setStatus(RECORD_FAIL[r.reason], key);
      }
    }
    // 알림 줄이 단추 줄 높이를 바꾸면 관측창 크기도 바뀐다: 숫자 단추와 같이 다시 그린다.
    const before = layoutSide;
    layoutIfChanged();
    if (layoutSide !== before) markDirty();
  });
  compareBtn?.addEventListener('click', () => {
    const sn = currentSnapshot();
    if (!sn || sn.conditions.targetId === null) return; // 꺼져 있다
    deps.onCompareEquipment?.(sn);
  });
  photoBtn?.addEventListener('click', () => {
    const id = store.get().targetId;
    if (!isOpen || !id || !photoFor(id) || !photoBtn) return;
    const b = photoBtn;
    deps.onRealPhoto?.(id, () => {
      if (isOpen && !b.hidden) b.focus();
    });
  });
  otherBtn.addEventListener('click', () => deps.onOpenList());
  closeBtn.addEventListener('click', () => close('user'));
  goBtn.addEventListener('click', () => {
    if (goInstant) deps.onGoTo(goInstant);
  });
  cityBtn.addEventListener('click', () => deps.onOpenMap());

  // ---- 열고 닫기
  const overlay = deps.overlays.register('observe-screen', 'screen', (reason) => close(reason), { compactBottom: true });

  function open(opts: { zoom?: Zoom } = {}): void {
    if (isOpen) return;
    if (store.get().targetId === null) {
      deps.onOpenList(); // 볼 대상이 없다: 목록에서 고르게 한다
      return;
    }
    isOpen = true;
    zoom = opts.zoom !== undefined && (ZOOM_STEPS as readonly number[]).includes(opts.zoom) ? opts.zoom : 1;
    last = null;
    recordedKey = null;
    recordedId = null;
    setStatus('', null);
    layoutDirty = true;
    suggestions.clear();
    noteSignature = '';
    notesEl.replaceChildren(); // 지난 대상의 안내가 남지 않게
    root.hidden = false;
    render();
    // 처음 그리는 중에(onRendered 에서) 닫혔으면 여기서 멈춘다: 조율자에 열렸다고 알리거나 감시를 시작하지 않는다.
    if (!isOpen) return;
    scroll.scrollTop = 0;
    nameEl.focus();
    overlay.opened(); // 아래 판이 접혀 크기가 바뀌면 크기 감시가 다시 그린다
    startObservers();
    offJournal = deps.journal?.subscribe(checkRecorded) ?? null;
  }

  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    if (pending !== null) {
      cancelFrame(pending);
      pending = null;
    }
    stopObservers();
    suggestions.clear();
    last = null;
    recordedKey = null;
    recordedId = null;
    offJournal?.();
    offJournal = null;
    setStatus('', null);
    applyHint(null);
    root.hidden = true;
    overlay.closed();
    if (reason === 'user') deps.returnFocus?.()?.focus();
  }

  // 크기가 바뀌면(창, 아래 판 접힘, 위 판 높이) 다시 배치하고 그린다.
  let resizeObserver: ResizeObserver | null = null;
  const onResize = () => {
    layoutDirty = true;
    markDirty();
  };
  /** 크기 감시는 그림이 보이기 전에 불린다: 기다리지 않고 바로 다시 잰다(아래 판이 접힌 뒤 한 프레임 틀린 크기가 보이지 않게). */
  const onBoxResize = () => {
    if (!isOpen) return;
    layoutDirty = true;
    if (pending !== null) {
      cancelFrame(pending);
      pending = null;
    }
    render();
  };
  function startObservers(): void {
    window.addEventListener('resize', onResize);
    if (typeof ResizeObserver === 'function' && !resizeObserver) {
      resizeObserver = new ResizeObserver(onBoxResize);
      resizeObserver.observe(root);
    }
  }
  function stopObservers(): void {
    window.removeEventListener('resize', onResize);
    resizeObserver?.disconnect();
    resizeObserver = null;
  }

  const unsubscribe = store.subscribe((c, changed) => {
    if (!isOpen) return;
    if (changed.equipment || changed.target) zoom = 1;
    if (changed.target && c.targetId === null) {
      close('parent');
      return;
    }
    if (changed.place || changed.instant || changed.equipment || changed.target) {
      syncRecord();
      markDirty();
    }
  });

  function applyHint(text: string | null): boolean {
    const t = text ?? '';
    if (hintEl.textContent === t && hintEl.hidden === (t === '')) return false;
    setText(hintEl, t);
    setHidden(hintEl, t === '');
    return true;
  }

  return {
    open,
    close: (reason) => close(reason ?? 'user'),
    isOpen: () => isOpen,
    snapshot: currentSnapshot,
    zoom: () => zoom,
    setHint(text) {
      // 줄이 생기거나 없어지거나 글이 바뀌면 고정 줄 높이가 바뀐다: 다음 그리기에서 다시 잰다(layoutKey 에 든다).
      if (applyHint(text)) markDirty();
    },
    destroy() {
      unsubscribe();
      if (pending !== null) cancelFrame(pending);
      pending = null;
      stopObservers();
      offJournal?.();
      offJournal = null;
      suggestions.clear();
      isOpen = false;
      overlay.closed();
      root.remove();
    },
  };
}
