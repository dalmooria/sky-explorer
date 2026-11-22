import type { Place } from '../astro/types';
import { diffStates, normalizePair, variesOf } from '../compare/compare';
import { describeDifference, type DifferenceLine } from '../compare/difference';
import { aimAtSubject } from '../compare/subject';
import type { SkyData } from '../data/load';
import type { Explorer } from '../explore/explorer';
import { captureState, type RecordFactory } from '../journal/capture';
import { placeOf } from '../journal/replay';
import type { JournalStore } from '../journal/journal-store';
import type { Aim, JournalRecord, SavedPlace, SavedState, Subject, Varies } from '../journal/record';
import type { SkyScene, StillRequest } from '../sky/sky-scene';
import type { View } from '../sky/orientation';
import type { ConditionStore } from '../state/conditions';
import { MY_LOCATION_ID, roundCoord } from '../location/my-location';
import { targetById } from '../targets/targets';
import { instantToLocal } from '../time/zoned';
import { COMPARE_SAVE_FAIL } from './compare-screen';
import { SIDE_MIN_HEIGHT_PX, SIDE_MIN_WIDTH_PX } from './compare-layout';
import type { Controls } from './controls';
import { button, div, pad2 } from './dom';
import { BASIS_TEXT } from './observe-screen';
import type { Overlays } from './overlays';
import type { Toast } from './toast';

/**
 * 하늘 비교의 상태(16A): 지금의 하늘을 "처음"으로 고정하고, 장소나 순간 한 가지만 바꿔 살아 있는 하늘과 견준다.
 * - "처음"(a)은 시작할 때 한 번 고정한다. "지금"(b)은 늘 그때그때 조건 저장소와 살아 있는 시선에서 만든다.
 * - 한 조건 규칙은 normalizePair/variesOf(compare.ts) 하나다. 막대·snapshot·저장·다른 점 문장이 같은 쌍(pairNow)을 쓴다.
 * - 같은 방향(sameDirection, 주제 sky): 정지 화면은 늘 살아 있는 시선으로 찍는다. 저장할 때 a·b 의 시선은 지금 함께 쓰는 시선.
 * - 같은 대상(sameSubject, 별자리·대상): 시선을 잠그고, 장소·순간이 바뀔 때마다 살아 있는 시선을 지금의 주제에, 정지 화면을 처음의 주제에 맞춘다.
 * - 정지 화면은 하나의 2D 캔버스(scene.captureStill 이 채운다). 두 번째 SkyScene 이나 WebGL 컨텍스트를 만들지 않는다.
 * 보이기(나란히·번갈아, 이름표 자리, 크기 변화)는 16B 의 일이다: 여기서는 still()·layout()·showing()·captions() 로 상태만 준다.
 */

export interface SkyCompareSnapshot { aim: Aim; subject: Subject; a: SavedState; b: SavedState; varies: Varies | null; saved: boolean; replay: boolean }

export interface SkyCompare {
  /** frozen 을 주면 그것이 "처음"이고 저장 버튼이 없다(다시 보기). 맞지 않는 aim·subject 조합이나 모르는 주제는 아무것도 하지 않는다. */
  start(aim: Aim, subject: Subject, frozen?: SavedState): void;
  stop(): void;
  active(): boolean;
  snapshot(): SkyCompareSnapshot | null;
  subscribe(listener: () => void): () => void;
  /** 막대의 첫 줄(미션의 "다음에 할 일"). null 이면 없음. 비교를 멈춰도 남는다. */
  setHint(text: string | null): void;
  destroy(): void;
  // ---- 16B 가 쓰는 자리
  /** 정지 화면 캔버스(`sky-compare-still`). 만들 때 container 에 숨긴 채 붙는다. 보이기와 자리는 16B 가 정한다. */
  still(): HTMLCanvasElement;
  /** side: 가로 ≥ 900, 가로 > 세로, 세로 ≥ 600 (viewport 기준, 장비 비교와 같은 경계). 그 밖은 alternate. */
  layout(): 'side' | 'alternate';
  /** 번갈아 볼 때 무엇을 보이는가("처음" = frozen, "지금" = live). 시작할 때 live. */
  showing(): 'frozen' | 'live';
  setShowing(which: 'frozen' | 'live'): void;
  /** 쪽마다의 글: 첫 줄 "{장소} · {현지 YYYY-MM-DD HH:mm}", 같은 대상에서 주제가 땅 아래면 둘째 줄 "이때는 땅 아래에 있어.". 멈춰 있으면 빈 배열. */
  captions(): { a: string[]; b: string[] };
  /** 마지막 찍기가 실패했는가(16B 가 "그림을 만들지 못했어."와 "다시 시도"를 보인다). */
  stillFailed(): boolean;
  /** 지금 바로 다시 찍는다("다시 시도"). 화면이 열려 있으면 닫힐 때 찍는다. */
  retake(): void;
  /**
   * 표시 설정(별자리 선·이름·그림)이 바뀌었다(앱이 메뉴·setOptions 뒤에 부른다). 살아 있는 쪽은 이미 바뀌었으므로 정지 화면을
   * 100ms 규칙을 기다리지 않고 바로 다시 찍는다(두 쪽이 한 순간도 다른 표시 설정을 보이지 않게). 걸려 있던 찍기는 지운다.
   * 화면이 열려 있으면 닫힐 때 찍는다. 찍지 못하면(컨텍스트를 잃음) stillFailed 가 되고 되살아날 때 다시 찍는다.
   */
  optionsChanged(): void;
  /** 정지 화면을 한 번 다시 찍기를 청한다(글꼴이 왔다 따위). 100ms 규칙 안에서 모아서 찍는다. */
  requestRetake(): void;
}

export interface SkyCompareDeps {
  container: HTMLElement;
  /** 활동 막대의 'compare' 자리 */
  slot: HTMLElement;
  setActive(on: boolean): void;
  store: ConditionStore;
  explorer: Pick<Explorer, 'state' | 'setView' | 'lockLook' | 'setModeLocked' | 'onView'>;
  /**
   * 정지 화면의 그림(작업 7): 장면이 마지막 정지 화면이 고른 그림을 붙들어 둔다. 그 가운데 한 장을 다 받으면(onArtLoaded, stillArtPinned)
   * 같은 정지 화면을 한 번 다시 찍는다(100ms 규칙 안에서 모아서). 비교를 그만두면(시작이 깨져도) releaseStillArt.
   */
  scene: Pick<SkyScene, 'captureStill' | 'setSteadyView' | 'onRestored' | 'onArtLoaded' | 'stillArtPinned' | 'releaseStillArt'>;
  setViewButtonEnabled(on: boolean): void;
  controls: Pick<Controls, 'options' | 'setPlaybackLocked'>;
  sky: SkyData;
  factory: Pick<RecordFactory, 'comparison'>;
  /** 저장(add). 저장한 기록이 아직 있는지(all), 지워졌는지(subscribe) 본다: "방금 기록했어."는 그 기록이 도감에 있을 때만. */
  journal: Pick<JournalStore, 'add' | 'all' | 'subscribe'>;
  overlays: Pick<Overlays, 'anyScreenOpen' | 'subscribe'>;
  viewport(): { width: number; height: number };
  /** 16A 에서는 쓰지 않는다(저장 결과는 막대의 알림 줄에 보인다). 16B 가 쓸 수 있게 받아 둔다. */
  toast: Toast;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  /** 밀리초 시계(기본 performance.now). 다시 찍는 간격을 잰다. */
  now?: () => number;
  /**
   * 비교 막대 안의 단추(그만두기 따위)에 초점이 있는 채로 비교가 멈추면 부른다: 초점이 <body> 로 떨어지지 않게 보이는 곳으로 옮긴다
   * (앱은 메뉴 단추). 다른 곳에서 멈췄으면(초점이 비교 밖이면) 부르지 않는다.
   */
  returnFocus?: () => void;
  /** 저장에 성공한 바로 뒤에(아이가 "도감에 기록"을 눌렀다): 앱이 미션 패널에 알린다. */
  onSaved?: (record: JournalRecord) => void;
}

/** 시선이 바뀌는 동안 정지 화면을 다시 찍는 가장 짧은 간격. 작업 10 의 측정(데스크톱 평균 ≤ 4ms)으로 끄는 동안에도 찍는다. */
export const CAPTURE_INTERVAL_MS = 100;
/** 다른 점 문장은 막대 아래에 세 줄까지. */
export const MAX_DIFFERENCE_LINES = 3;

export const SKY_COMPARE_TEXT = {
  start: '처음 하늘을 기억했어. 장소나 시간을 한 가지만 바꿔 봐.',
  both: '한 가지만 바꿔야 비교할 수 있어.',
  replay: '기록한 비교를 다시 보고 있어.',
  below: '이때는 땅 아래에 있어.',
  save: '도감에 기록',
  stop: '그만두기',
  undoPlace: '장소 되돌리기',
  undoTime: '시간 되돌리기',
  saved: '비교를 도감에 기록했어!',
  again: '방금 기록했어.',
  /** 장소만 바꾼 비교의 알림 줄 꼬리: 두 현지 시각이 달라도 같은 순간이다. 새 문구, 사용자 확인 필요. */
  sameMoment: '같은 순간',
} as const;

/** 읽으면 받침으로 끝나는 숫자(영 일 삼 육 칠 팔)와 로마자(엘 엠 엔 알). difference.ts 의 규칙을 옮겨 왔다(그쪽은 내보내지 않는다). */
const CONSONANT_ENDINGS = new Set(['0', '1', '3', '6', '7', '8', 'L', 'M', 'N', 'R']);
function hasFinalConsonant(word: string): boolean {
  const s = word.trim();
  if (s === '') return false;
  const last = s[s.length - 1];
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return CONSONANT_ENDINGS.has(last.toUpperCase());
}
/** 목적격 조사 "을/를". */
export const objectParticle = (word: string): '을' | '를' => (hasFinalConsonant(word) ? '을' : '를');
/** 주격 조사 "이/가". */
export const subjectParticle = (word: string): '이' | '가' => (hasFinalConsonant(word) ? '이' : '가');
/** 보조사 "은/는". */
export const topicParticle = (word: string): '은' | '는' => (hasFinalConsonant(word) ? '은' : '는');

/** 현지 일시 YYYY-MM-DD HH:mm (compare-screen 의 것과 같은 모양). */
function localText(s: SavedState): string {
  const l = instantToLocal(s.place.timeZone, new Date(s.instantIso));
  return `${l.year}-${pad2(l.month)}-${pad2(l.day)} ${pad2(l.hour)}:${pad2(l.minute)}`;
}

/** 겨누고 찍는 데 쓰는 장소: 내 위치는 captureState 와 같이 0.1° 로 반올림하고 고도 0(저장되는 값과 같은 자리에서 겨눈다). */
export function aimPlace(p: Place): Place {
  if (p.id !== MY_LOCATION_ID) return p;
  return { ...p, latDeg: roundCoord(p.latDeg), lonDeg: roundCoord(p.lonDeg), elevationM: 0 };
}

/** 소수 첫째 자리(−0 은 0). */
const coord = (deg: number): string => (Math.round(deg * 10) / 10 + 0).toFixed(1);
/** 두 장소의 이름이 같고 자리가 다르면 이름 뒤에 반올림한 좌표(위도, 경도)를 붙인다. 좌표는 이 기기 화면에만 보인다. */
function placeLabels(a: SavedPlace, b: SavedPlace, differ: boolean): [string, string] {
  if (a.nameKo !== b.nameKo || !differ) return [a.nameKo, b.nameKo];
  const label = (p: SavedPlace) => `${p.nameKo} (${coord(p.latDeg)}°, ${coord(p.lonDeg)}°)`;
  return [label(a), label(b)];
}

type RealSubject = Exclude<Subject, { type: 'sky' }>;

interface Session {
  aim: Aim;
  subject: Subject;
  /** 시작할 때 고정한 "처음" */
  a: SavedState;
  /** 처음의 장소로 겨누고 찍는 곳(내 위치는 반올림한 값) */
  aPlace: Place;
  /** "장소 되돌리기"가 조건 저장소에 돌려놓는 장소(시작할 때의 살아 있는 Place) */
  undoPlace: Place;
  replay: boolean;
  /** 살아 있는 하늘과 정지 화면의 시야각: 시작할 때의 살아 있는 시야각(다시 보기도 기록의 시야각으로 바꾸지 않는다). */
  fovDeg: number;
  offs: Array<() => void>;
  els: Bar;
}

interface Bar {
  root: HTMLElement;
  hint: HTMLElement;
  aimLine: HTMLElement;
  state: HTMLElement;
  lines: HTMLUListElement;
  save: HTMLButtonElement | null;
  undoPlace: HTMLButtonElement;
  undoTime: HTMLButtonElement;
  stop: HTMLButtonElement;
  result: HTMLElement;
}

const setText = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};
const setHidden = (el: HTMLElement, hidden: boolean): void => {
  if (el.hidden !== hidden) el.hidden = hidden;
};

export function createSkyCompare(deps: SkyCompareDeps): SkyCompare {
  const { store, explorer, scene, controls, sky } = deps;
  const requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const now = deps.now ?? (() => performance.now());

  const stillCanvas = document.createElement('canvas');
  stillCanvas.className = 'sky-compare-still';
  stillCanvas.hidden = true;
  deps.container.append(stillCanvas);

  const listeners = new Set<() => void>();
  let session: Session | null = null;
  let destroyed = false;
  let hint: string | null = null;
  let showingNow: 'frozen' | 'live' = 'live';
  let failed = false;
  let resultText = '';
  /** 마지막으로 저장한 쌍(값)과 그 기록의 id. 지금 쌍이 이것과 같고 그 기록이 아직 도감에 있으면 saved. */
  let lastSaved: { sig: string; id: string } | null = null;
  /** 비교를 위해 잠금을 잡았다(시작하는 중이거나 도는 중). 멈출 때와 시작이 깨질 때 같은 길(release)로 푼다. */
  let held = false;
  /** 결과 줄을 지우는 기준: 쌍이 바뀌면 지운다. */
  let shownPairSig: string | null = null;
  /** 마지막으로 알린 상태. 같으면 다시 알리지 않는다. */
  let notifiedSig: string | null = null;
  // 찍기 일정
  let frameId: number | null = null;
  let dirty = false;
  let lastCaptureAt = -Infinity;
  let screenOpen = false;
  // 계산 캐시(끄는 동안 같은 장소·순간으로 다시 계산하지 않는다)
  let diffCache: { key: string; lines: DifferenceLine[] } | null = null;
  let captionCache: { key: string; value: { a: string[]; b: string[] } } | null = null;

  // ---- 주제
  function subjectKnown(subject: Subject): boolean {
    if (subject.type === 'sky') return true;
    if (subject.type === 'constellation') return sky.constellations.some((c) => c.iau === subject.iau);
    return subject.id !== 'sun' && targetById(subject.id) !== undefined;
  }
  function validStart(aim: Aim, subject: Subject): boolean {
    if (aim === 'sameDirection' && subject.type !== 'sky') return false;
    if (aim === 'sameSubject' && subject.type === 'sky') return false;
    if (aim !== 'sameDirection' && aim !== 'sameSubject') return false;
    return subjectKnown(subject);
  }
  function subjectName(subject: RealSubject): string {
    if (subject.type === 'constellation') return sky.constellations.find((c) => c.iau === subject.iau)?.nameKo ?? subject.iau;
    return targetById(subject.id)?.nameKo ?? subject.id;
  }

  // ---- 쌍
  /** 지금의 b(맞추기 전): 조건 저장소와 살아 있는 시선, 하늘 시점, 확대 1, 지금 표시 설정. */
  function liveState(): SavedState {
    return captureState({ conditions: store.get(), view: explorer.state().view, mode: 'sky', zoom: 1, options: controls.options() });
  }
  /** 저장·snapshot·문장이 함께 쓰는 맞춘 쌍. 같은 방향이면 a 의 시선을 지금 함께 쓰는 시선으로 바꾼 뒤 맞춘다. */
  function pairNow(s: Session): { a: SavedState; b: SavedState } {
    const b = liveState();
    // 표시 설정은 두 쪽 모두 지금의 것, 같은 방향이면 시선도 지금 함께 쓰는 것
    const a: SavedState = { ...s.a, options: { ...b.options }, ...(s.aim === 'sameDirection' ? { view: { ...b.view } } : {}) };
    return normalizePair('sky', s.aim, a, b);
  }
  function judge(pair: { a: SavedState; b: SavedState }): { varies: Varies | null; both: boolean } {
    const d = diffStates(pair.a, pair.b);
    return { varies: variesOf('sky', pair.a, pair.b), both: d.place && d.instant };
  }
  const pairSig = (pair: { a: SavedState; b: SavedState }) => JSON.stringify(pair);

  function differenceLines(s: Session, pair: { a: SavedState; b: SavedState }, varies: Varies): DifferenceLine[] {
    const key = JSON.stringify([s.subject, s.aim, varies, pair.a.place, pair.a.instantIso, pair.b.place, pair.b.instantIso]);
    if (diffCache?.key !== key) {
      // 저장하지 않은 쌍(snapshot 의 값)을 넘긴다
      const d = describeDifference({ subject: s.subject, varies, aim: s.aim, a: pair.a, b: pair.b }, sky);
      diffCache = { key, lines: d.lines.slice(0, MAX_DIFFERENCE_LINES) };
    }
    return diffCache.lines;
  }

  // ---- 정지 화면
  function stillRequest(s: Session): StillRequest {
    const when = new Date(s.a.instantIso);
    const live = explorer.state().view;
    let view: View;
    if (s.subject.type === 'sky') view = { ...live };
    else view = aimAtSubject(s.subject, s.aPlace, when, sky, s.fovDeg).view;
    // 표시 설정은 찍을 때의 살아 있는 것(두 쪽이 같게, 저장하는 쌍도 이것)
    return { place: s.aPlace, when, view, options: { ...controls.options() } };
  }
  /** 바로 찍는다. 화면이 열려 있으면 찍지 않고 닫힐 때로 미룬다. */
  function captureNow(): void {
    const s = session;
    if (!s) return;
    if (deps.overlays.anyScreenOpen()) {
      dirty = true;
      return;
    }
    dirty = false;
    lastCaptureAt = now();
    failed = !scene.captureStill(stillRequest(s), stillCanvas);
  }
  /** 다시 찍기를 청한다: 다음 프레임에서, 마지막 찍기에서 CAPTURE_INTERVAL_MS 가 지났으면 찍고, 아니면 다음 프레임에 다시 본다. */
  function requestCapture(): void {
    if (!session) return;
    dirty = true;
    ensureFrame();
  }
  function ensureFrame(): void {
    if (frameId !== null || !session) return;
    frameId = requestFrame(onFrame);
  }
  function onFrame(): void {
    frameId = null;
    if (!session || !dirty) return;
    if (deps.overlays.anyScreenOpen()) return; // 닫힐 때 다시 청한다
    if (now() - lastCaptureAt >= CAPTURE_INTERVAL_MS) {
      captureNow();
      refresh();
    } else ensureFrame();
  }
  function cancelSchedule(): void {
    if (frameId !== null) cancelFrame(frameId);
    frameId = null;
    dirty = false;
  }

  // ---- 같은 대상: 살아 있는 시선을 지금의 주제에
  function aimLive(s: Session): void {
    if (s.subject.type === 'sky') return;
    const c = store.get();
    // 시야각은 시작할 때의 살아 있는 것: 정지 화면과 같은 넓이로(다시 보기도 기록의 시야각으로 바꾸지 않는다)
    explorer.setView(aimAtSubject(s.subject, aimPlace(c.place), c.instant, sky, s.fovDeg).view, 'sky');
  }

  // ---- 막대
  function buildBar(s: Session): Bar {
    const root = div('sky-compare-bar');
    const hintEl = document.createElement('p');
    hintEl.className = 'sc-hint';
    const aimLine = document.createElement('p');
    aimLine.className = 'sc-aim';
    const state = document.createElement('p');
    state.className = 'sc-state';
    const lines = document.createElement('ul');
    lines.className = 'sc-lines';
    lines.setAttribute('role', 'list');
    const buttons = div('sc-buttons');
    const save = s.replay ? null : button('ctl-btn sc-save', SKY_COMPARE_TEXT.save);
    const undoPlace = button('ctl-btn sc-undo-place', SKY_COMPARE_TEXT.undoPlace);
    const undoTime = button('ctl-btn sc-undo-time', SKY_COMPARE_TEXT.undoTime);
    const stopBtn = button('ctl-btn sc-stop', SKY_COMPARE_TEXT.stop);
    if (save) buttons.append(save);
    buttons.append(undoPlace, undoTime, stopBtn);
    // 읽어 주는 장치가 새 글을 알리려면 알림 영역이 늘 있어야 한다: 바깥은 두고 안쪽만 바꾼다
    const statusEl = div('sc-status');
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    const result = document.createElement('p');
    result.className = 'sc-result';
    statusEl.append(result);
    root.append(hintEl, aimLine, state, lines, buttons, statusEl);

    save?.addEventListener('click', () => {
      if (session === s) onSave(s);
    });
    undoPlace.addEventListener('click', () => {
      if (session === s) store.setPlace(s.undoPlace);
    });
    undoTime.addEventListener('click', () => {
      if (session === s) store.setInstant(new Date(s.a.instantIso));
    });
    stopBtn.addEventListener('click', () => {
      if (session === s) stop();
    });
    return { root, hint: hintEl, aimLine, state, lines, save, undoPlace, undoTime, stop: stopBtn, result };
  }

  function renderBar(s: Session, pair: { a: SavedState; b: SavedState }, j: { varies: Varies | null; both: boolean }): void {
    const e = s.els;
    setText(e.hint, hint ?? '');
    setHidden(e.hint, hint === null || hint === '');
    const aimText = s.subject.type === 'sky' ? '' : (() => {
      const name = subjectName(s.subject);
      return `가운데에 ${name}${objectParticle(name)} 두고 보고 있어.`;
    })();
    setText(e.aimLine, aimText);
    setHidden(e.aimLine, aimText === '');

    let stateText: string;
    if (s.replay) stateText = SKY_COMPARE_TEXT.replay;
    else if (j.varies === 'place') stateText = `${placeLabels(pair.a.place, pair.b.place, true).join(' → ')} · ${SKY_COMPARE_TEXT.sameMoment}`;
    else if (j.varies === 'instant') stateText = `${localText(pair.a)} → ${localText(pair.b)}`;
    else if (j.both) stateText = SKY_COMPARE_TEXT.both;
    else stateText = SKY_COMPARE_TEXT.start;
    setText(e.state, stateText);

    const lines = j.varies === null ? [] : differenceLines(s, pair, j.varies);
    const sig = JSON.stringify(lines);
    if (e.lines.dataset.sig !== sig) {
      e.lines.dataset.sig = sig;
      e.lines.replaceChildren(
        ...lines.map((l) => {
          const li = document.createElement('li');
          li.className = 'sc-line';
          li.append(l.text);
          const b = document.createElement('span');
          b.className = 'os-row-basis';
          b.textContent = BASIS_TEXT[l.basis];
          li.append(' ', b);
          return li;
        }),
      );
    }
    setHidden(e.lines, lines.length === 0);

    if (e.save) setHidden(e.save, j.varies === null);
    const undo = !s.replay && j.both;
    setHidden(e.undoPlace, !undo);
    setHidden(e.undoTime, !undo);
    setText(e.result, resultText);
  }

  /** 상태를 다시 보고 막대를 맞춘다. 알릴 값이 바뀌었으면 듣는 쪽을 부른다. */
  function refresh(): void {
    const s = session;
    if (!s) {
      maybeNotify();
      return;
    }
    const pair = pairNow(s);
    const sig = pairSig(pair);
    if (shownPairSig !== sig) {
      shownPairSig = sig;
      resultText = '';
    }
    renderBar(s, pair, judge(pair));
    maybeNotify();
  }

  function stateSig(): string {
    const s = session;
    if (!s) return 'off';
    return JSON.stringify([snapshot(), hint, showingNow, failed, resultText]);
  }
  function maybeNotify(force = false): void {
    const sig = stateSig();
    if (!force && sig === notifiedSig) return;
    notifiedSig = sig;
    for (const l of [...listeners]) if (listeners.has(l)) l();
  }

  // ---- 저장
  /** 지금 쌍(sig)이 저장한 쌍이고 그 기록이 아직 도감에 있는가. */
  function isSaved(sig: string): boolean {
    if (lastSaved === null || lastSaved.sig !== sig) return false;
    const id = lastSaved.id;
    return deps.journal.all().some((r) => r.id === id);
  }
  /** 도감이 바뀌었다: 저장한 기록이 지워졌으면 "기록했어" 알림을 지우고 다시 저장할 수 있게 한다. */
  function onJournalChanged(s: Session): void {
    if (session !== s || lastSaved === null) return;
    const id = lastSaved.id;
    if (deps.journal.all().some((r) => r.id === id)) return;
    lastSaved = null;
    if (resultText === SKY_COMPARE_TEXT.saved || resultText === SKY_COMPARE_TEXT.again) resultText = '';
    refresh();
  }

  function onSave(s: Session): void {
    if (s.replay) return;
    if (judge(pairNow(s)).varies === null) return; // 단추가 숨어 있다
    // 찍기가 걸려 있으면(100ms 안의 변화) 지금 찍어서 화면의 그림이 저장하는 쌍과 같게 한다
    if (dirty) {
      if (frameId !== null) cancelFrame(frameId);
      frameId = null;
      captureNow();
    }
    const pair = pairNow(s);
    const sig = pairSig(pair);
    let savedRecord: JournalRecord | null = null;
    if (isSaved(sig)) {
      resultText = SKY_COMPARE_TEXT.again;
    } else {
      const record = deps.factory.comparison('sky', s.subject, s.aim, pair.a, pair.b);
      if (!record) resultText = COMPARE_SAVE_FAIL.invalid;
      else {
        const r = deps.journal.add(record);
        if (r.ok) {
          lastSaved = { sig, id: record.id };
          resultText = SKY_COMPARE_TEXT.saved;
          savedRecord = record;
        } else resultText = COMPARE_SAVE_FAIL[r.reason];
      }
    }
    shownPairSig = sig;
    renderBar(s, pair, judge(pair));
    maybeNotify(true);
    // 막대와 알림(saved: true)을 맞춘 뒤에 알린다: 미션이 "방금 저장한 쌍"을 본다
    if (savedRecord) deps.onSaved?.(savedRecord);
  }

  // ---- 시작과 끝
  function start(aim: Aim, subject: Subject, frozen?: SavedState): void {
    if (destroyed || !validStart(aim, subject)) return;
    if (session) stop();
    // 잠금을 잡기 전에 "잡았다"를 적는다: 시작 중에 무엇이 던져도 release 가 잡은 것을 모두 푼다
    held = true;
    let s: Session | null = null;
    try {
      controls.setPlaybackLocked(true);
      scene.setSteadyView(true);
      const st = explorer.state();
      if (st.mode !== 'sky') explorer.setView(st.view, 'sky'); // 고도는 탐험기가 자른다
      explorer.setModeLocked(true);
      deps.setViewButtonEnabled(false);
      const sameSubject = aim === 'sameSubject';
      if (sameSubject) explorer.lockLook(true);

      const replay = frozen !== undefined;
      const a = replay ? structuredClone(frozen) : liveState();
      // 시야각은 지금의 살아 있는 것(다시 보기도 기록의 시야각을 살아 있는 하늘에 넣지 않는다: 되돌릴 조절이 없다)
      const fovDeg = explorer.state().view.fovDeg;
      s = {
        aim, subject: structuredClone(subject), a,
        aPlace: replay ? placeOf(a.place) : aimPlace(store.get().place),
        undoPlace: replay ? placeOf(a.place) : store.get().place,
        replay, fovDeg, offs: [], els: null as unknown as Bar,
      };
      // 다시 보기의 같은 방향: 기록한 방향으로 연다(부르는 쪽이 잊지 않게 여기서). 시야각은 지금의 것.
      if (replay && !sameSubject) {
        const v = a.view;
        explorer.setView({ azDeg: v.azDeg, altDeg: v.altDeg, fovDeg }, 'sky');
      }
      // 다시 보기는 a 를 받으므로 가운데 맞추기를 a 를 만든 뒤에 해도 같다. 새 비교는 맞춘 시선이 처음의 시선이어야 한다.
      if (sameSubject) {
        aimLive(s);
        if (!replay) s.a = liveState();
      }
      s.els = buildBar(s);
      session = s;
      showingNow = 'live';
      resultText = '';
      lastSaved = null;
      shownPairSig = null;
      failed = false;
      lastCaptureAt = -Infinity;
      diffCache = null;
      captionCache = null;
      screenOpen = deps.overlays.anyScreenOpen();

      const ss = s;
      // 시작할 때의 setView 가 끝난 뒤에 듣는다
      ss.offs.push(store.subscribe((_c, changed) => {
        if (session !== ss) return;
        if (changed.place || changed.instant) {
          if (ss.aim === 'sameSubject') aimLive(ss);
          requestCapture();
        } else if (failed) requestCapture();
        refresh();
      }));
      ss.offs.push(explorer.onView(() => {
        if (session !== ss) return;
        if (ss.aim === 'sameDirection') requestCapture();
        refresh();
      }));
      ss.offs.push(deps.overlays.subscribe(() => {
        if (session !== ss) return;
        const open = deps.overlays.anyScreenOpen();
        const closed = screenOpen && !open;
        screenOpen = open;
        if (closed) requestCapture();
      }));
      ss.offs.push(scene.onRestored(() => {
        if (session === ss) requestCapture();
      }));
      // 붙든 그림이 다 받아지면 같은 정지 화면을 다시 찍는다. 다시 찍기는 받은 그림을 쓰기만 하므로 알림이 다시 오지 않는다(되풀이 없음).
      ss.offs.push(scene.onArtLoaded((file) => {
        if (session === ss && scene.stillArtPinned(file)) requestCapture();
      }));
      ss.offs.push(deps.journal.subscribe(() => onJournalChanged(ss)));

      captureNow();
      deps.setActive(true);
      deps.slot.replaceChildren(ss.els.root);
      refresh();
    } catch (err) {
      // 시작이 깨졌다: 멈출 때와 같은 길로 잡은 것을 모두 풀고, 오류는 삼키지 않는다
      teardown(s);
      throw err;
    }
  }

  /** 비교를 위해 잡은 잠금을 모두 푼다(잡았을 때만, 한 번). */
  function release(): void {
    if (!held) return;
    held = false;
    controls.setPlaybackLocked(false);
    scene.setSteadyView(false);
    explorer.lockLook(false); // 시선 잠금을 쓰는 것은 이 비교뿐이다(앱 안의 다른 호출이 없다)
    explorer.setModeLocked(false);
    deps.setViewButtonEnabled(true);
    deps.setActive(false);
    deps.slot.replaceChildren();
    stillCanvas.hidden = true;
    scene.releaseStillArt();
  }
  /** 멈춤과 깨진 시작이 함께 쓰는 정리. s 가 null 이면(세션을 만들기 전에 깨졌다) 잠금만 푼다. */
  function teardown(s: Session | null): void {
    if (s && session === s) session = null;
    if (s) {
      for (const off of s.offs) off();
      s.offs = [];
    }
    cancelSchedule();
    release();
    resultText = '';
    failed = false;
    diffCache = null;
    captionCache = null;
    maybeNotify();
  }

  function stop(): void {
    const s = session;
    if (!s) return;
    // 막대 안의 단추(그만두기 따위)에서 멈췄다: 단추가 사라지므로 초점을 보이는 곳으로 옮긴다
    const active = document.activeElement;
    const focusInside = active instanceof Element && s.els.root.contains(active);
    teardown(s);
    if (focusInside) deps.returnFocus?.();
  }

  function snapshot(): SkyCompareSnapshot | null {
    const s = session;
    if (!s) return null;
    const pair = pairNow(s);
    return {
      aim: s.aim, subject: structuredClone(s.subject), a: pair.a, b: pair.b,
      varies: judge(pair).varies, saved: isSaved(pairSig(pair)), replay: s.replay,
    };
  }

  function captions(): { a: string[]; b: string[] } {
    const s = session;
    if (!s) return { a: [], b: [] };
    const pair = pairNow(s);
    const key = JSON.stringify([pair.a.place, pair.a.instantIso, pair.b.place, pair.b.instantIso]);
    if (captionCache?.key === key) return structuredClone(captionCache.value);
    const labels = placeLabels(pair.a.place, pair.b.place, diffStates(pair.a, pair.b).place);
    const side = (st: SavedState, label: string): string[] => {
      const out = [`${label} · ${localText(st)}`];
      if (s.subject.type !== 'sky' && aimAtSubject(s.subject, placeOf(st.place), new Date(st.instantIso), sky, st.view.fovDeg).below) {
        out.push(SKY_COMPARE_TEXT.below);
      }
      return out;
    };
    const value = { a: side(pair.a, labels[0]), b: side(pair.b, labels[1]) };
    captionCache = { key, value };
    return structuredClone(value);
  }

  return {
    start,
    stop,
    active: () => session !== null,
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    setHint(text) {
      const next = text === '' ? null : text;
      if (next === hint) return;
      hint = next;
      refresh();
    },
    destroy() {
      if (destroyed) return;
      stop();
      destroyed = true;
      stillCanvas.remove();
      listeners.clear();
    },
    still: () => stillCanvas,
    layout() {
      const { width: w, height: h } = deps.viewport();
      return w >= SIDE_MIN_WIDTH_PX && w > h && h >= SIDE_MIN_HEIGHT_PX ? 'side' : 'alternate';
    },
    showing: () => showingNow,
    setShowing(which) {
      if (which === showingNow) return;
      showingNow = which;
      refresh();
    },
    captions,
    stillFailed: () => failed,
    optionsChanged() {
      if (!session) return;
      if (frameId !== null) cancelFrame(frameId);
      frameId = null;
      captureNow(); // 화면이 열려 있으면 dirty 로 남고 닫힐 때 찍는다
      refresh();
    },
    requestRetake() {
      requestCapture();
    },
    retake() {
      if (!session) return;
      captureNow();
      refresh();
    },
  };
}
