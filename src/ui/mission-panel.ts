import { observability } from '../astro/observability';
import { starVisibility } from '../astro/sky-light';
import type { Suggestion } from '../astro/suggest';
import type { Place } from '../astro/types';
import { diffStates } from '../compare/compare';
import { describeDifference, type DifferenceLine } from '../compare/difference';
import { subjectSky, suggestForSubject } from '../compare/subject';
import type { SkyData } from '../data/load';
import type { JournalStore } from '../journal/journal-store';
import type { JournalRecord, Subject } from '../journal/record';
import { judge, MISSIONS, missionsDone, nextMission, orderForMission, shortfallText, type Known, type Mission } from '../missions/missions';
import { equipmentShortLabel, eyepiecesFor } from '../optics/equipment';
import type { ConditionStore } from '../state/conditions';
import { opticsOf } from '../optics/optics';
import { targetById } from '../targets/targets';
import { button, div } from './dom';
import { BASIS_TEXT } from './observe-screen';
import type { Overlays } from './overlays';
import { objectParticle, subjectParticle, type SkyCompare } from './sky-compare';
import type { Toast } from './toast';

/**
 * 미션 패널(작업 18): 여섯 짧은 미션. 메뉴의 "미션"으로 열 때만 제안하고(D14), 예상을 물은 뒤 비켜서서
 * "다음에 할 일" 한 줄만 보인다. 미션을 끝내는 비교 기록이 도감에 들어오면 패널이 다시 열려 계산한 결과와 예상이 맞았는지를 보인다.
 * - 진행(어느 미션, 고른 보기, 단계)은 메모리에만 있다. 끝났는지는 늘 기록에서 나온다(missions.ts).
 * - "다음에 할 일"은 한 곳에만 보인다: 관측 화면이 열려 있으면 그 안(setHint), 아니면 하늘 비교 중이면 비교 막대의 첫 줄(setHint),
 *   그 밖에는 활동 막대의 미션 자리(글 + 단추 + "미션 열기"). 나머지 두 곳은 늘 null 로 지운다.
 * - 펼친 패널은 조율자의 sheet(pausesInput: false)이고, 막대는 조율자에 등록하지 않는 보통 요소다.
 * - 설명은 계획서가 정한 고정 문장이다(출처 없음): "설명" 이름표를 붙이고 근거 말(계산 등)을 붙이지 않는다.
 */

export interface MissionPanel {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** 미션을 하고 있다(예상을 고른 뒤 끝나거나 그만둘 때까지, 결과와 설명을 보는 동안도). 어두운 하늘 알림은 그동안 기다린다. */
  inProgress(): boolean;
  /**
   * 아이가 이 앱에서 스스로 저장한 기록(관측 화면의 기록, 별자리 기록, 장비 비교·하늘 비교의 저장). 앱이 저장에 성공한 바로 뒤에 부른다.
   * 미션의 결과(또는 모자람 알림)는 이것으로 들어온 기록만으로 판단한다. 도감의 알림(가져오기, 다른 탭)은 미션이 다른 길로 끝났는지만 본다.
   */
  noteSaved(record: JournalRecord): void;
  destroy(): void;
}

export interface MissionPanelDeps {
  container: HTMLElement;
  /** 활동 막대의 'mission' 자리 */
  slot: HTMLElement;
  setActive(on: boolean): void;
  /** anyScreenOpen·anyModalOpen: 결과(found)는 화면이나 대화 상자가 닫힌 뒤에 연다. */
  overlays: Pick<Overlays, 'register' | 'anyScreenOpen' | 'anyModalOpen'>;
  journal: Pick<JournalStore, 'all' | 'subscribe'>;
  store: ConditionStore;
  sky: SkyData;
  skyCompare: Pick<SkyCompare, 'start' | 'active' | 'snapshot' | 'subscribe' | 'setHint'>;
  observeScreen: { isOpen(): boolean; setHint(text: string | null): void };
  overlaysChanged(listener: () => void): () => void;
  observe(targetId: string): void;
  onGoTo(instant: Date): void;
  onOpenMap(): void;
  known: Known;
  toast: Toast;
  /** 사용자가 닫았을 때 초점을 돌려줄 곳("메뉴" 단추). */
  returnFocus?: () => void;
  /** 패널이 열릴 때마다(스스로 연 결과도): 앱이 다른 시트를 닫는다. */
  onOpen?: () => void;
  /**
   * 미션을 끝내는 기록이 들어왔고 화면(장비 비교, 관측 화면)이 열려 있다: 앱이 그 화면을 닫는다('parent', 돌아가기 없이).
   * 닫히면 결과가 바로 열린다. 없거나 화면이 남아 있으면 화면이 닫힐 때까지 기다린다.
   */
  onFound?: () => void;
}

export const MISSION_TEXT = {
  title: '미션',
  start: '시작',
  other: '다른 미션',
  close: '닫기',
  /** 하늘 비교의 "그만두기"와 헷갈리지 않게. 새 문구, 사용자 확인 필요. */
  quit: '미션 그만두기',
  showExplain: '설명 보기',
  end: '끝',
  openPanel: '미션 열기',
  allDone: '미션을 모두 마쳤어!',
  matched: '예상이 맞았어!',
  differed: '예상과 달랐네!',
  unknown: '이번에는 답을 확인할 수 없었어. 두 쪽 모두에서 잘 보일 때 다시 해 보면 알 수 있어.',
  guess: (text: string) => `네 예상: ${text}`,
  explainTag: '설명',
  // "다음에 할 일"
  remember: '먼저 이 하늘을 기억하자.',
  startCompare: '하늘 비교 시작',
  farCity: '지도에서 먼 도시를 골라 봐.',
  openMap: '지도 열기',
  halfYear: '날짜를 여섯 달 뒤로, 시각은 그대로 두고 바꿔 봐.',
  night: '시간을 네 시간에서 열 시간쯤 뒤로 바꿔 봐. 날짜를 넘겨도 돼.',
  record: "이제 '도감에 기록'을 눌러 봐.",
  hiddenRecord: "지금은 여기서 안 보여. 그것도 발견이야. '도감에 기록'을 눌러 봐.",
  notVisible: (name: string) => `지금은 ${name}${subjectParticle(name)} 안 보여.`,
  goVisible: '보이는 때로 이동',
  neverRises: '여기서는 볼 수 없어. 다른 도시로 가 볼까?',
  hard: '가까운 날에는 보기 어려워. 다른 도시로 가 볼까?',
  observeFirst: (name: string) => `먼저 ${name}${objectParticle(name)} 관측하자.`,
  goObserve: '관측하러 가기',
  // ---- 재확인 뒤의 판정에서 더한 문장(새 문구, 사용자 확인 필요)
  /** 새 문구, 사용자 확인 필요: 하늘 비교 막대(글만)에 보이는 장소 줄. 그 막대에는 "지도 열기"가 없다. */
  farCityTextOnly: '위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.',
  /** 새 문구, 사용자 확인 필요: 하늘 비교에서 장소와 시각을 모두 바꿨다. */
  bothChanged: "한 가지만 바꿔야 해. '장소 되돌리기'나 '시간 되돌리기'를 눌러 봐.",
  /** 새 문구, 사용자 확인 필요: 미션과 다른 주제·방식의 하늘 비교(또는 다시 보기)가 돌고 있다(비교 막대의 글). */
  foreignCompare: "이 미션은 새 하늘 비교가 필요해. '그만두기'를 누르고 다시 시작해 봐.",
  /** 새 문구, 사용자 확인 필요: 장비 미션, 관측 화면이 그 대상으로 열려 있을 때 지금 장비에 따라. */
  /** 새 문구, 사용자 확인 필요: {버튼}은 위 왼쪽 판의 장비 버튼에 지금 보이는 글자(equipmentShortLabel). */
  pickScopeWith: (button: string) => `위쪽의 '${button}' 버튼을 눌러 망원경을 골라 봐.`,
  pickBinocularWith: (button: string) => `위쪽의 '${button}' 버튼을 눌러 쌍안경을 골라 봐.`,
  /** 새 문구, 사용자 확인 필요: 같은 망원경에서 배율이 두 배 넘게 다른 접안렌즈(이름은 장비 가방의 이름). */
  saturnSameScope: (eyepiece: string) => `'장비 비교'를 눌러 같은 망원경에 ${eyepiece}${eyepieceParticle(eyepiece)} 골라 봐.`,
  /** 같은 망원경에 맞는 접안렌즈가 없을 때(지금 목록에서는 일어나지 않는다). */
  saturnCompare: "'장비 비교'를 눌러 배율이 두 배 넘게 다른 망원경이나 접안렌즈를 골라 봐.",
  pleiadesCompareScope: "'장비 비교'를 눌러 망원경을 골라 봐.",
  pleiadesCompareBinocular: "'장비 비교'를 눌러 쌍안경을 골라 봐.",
  // 제안의 한 줄(종류별)
  offerPlace: (name: string) => `두 곳에서 ${name}${objectParticle(name)} 견줘 보자.`,
  offerInstant: (name: string) => `두 때의 ${name}${objectParticle(name)} 견줘 보자.`,
  offerEquipment: (name: string) => `두 장비로 ${name}${objectParticle(name)} 견줘 보자.`,
  /** 새 문구, 사용자 확인 필요: 도감 가져오기로 들어온 기록이 진행 중인 미션을 끝냈다. */
  doneByImport: '이 미션은 가져온 기록으로 이미 끝났어.',
} as const;

/** 접안렌즈 이름의 목적격 조사: "mm"는 "밀리미터"로 읽어 "를"(9mm를), 그 밖에는 읽는 소리대로. */
function eyepieceParticle(name: string): '을' | '를' {
  return /mm$/i.test(name.trim()) ? '를' : objectParticle(name);
}
/** 배율이 이만큼 달라야 saturnTwoScopes 를 끝낸다(missions.ts 의 판정과 같은 값). */
const SATURN_RATIO = 2;

/**
 * 별자리 주제가 "잘 보인다"고 보는 가장 낮은 별의 보임 정도(starVisibility). 앱의 하늘 누르기 기준(SKY_TAP_MIN_VISIBILITY)과 같은 값이다.
 * 앱이 정한 값이다: 출처 없음.
 */
const SEE_MIN_VISIBILITY = 0.3;
const HOUR_MS = 3_600_000;

type Phase = 'idle' | 'offer' | 'predict' | 'doing' | 'found' | 'explain' | 'allDone';
interface Action { label: string; run: () => void }
/** textOnly: 단추 없이 글만 보이는 곳(하늘 비교 막대, 관측 화면)에 보일 때의 글. 없으면 text. */
interface Step { text: string; action: Action | null; textOnly?: string }
interface Result { lines: DifferenceLine[]; verdict: string }

const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;
const sameSubject = (x: Subject, y: Subject): boolean =>
  (x.type === 'constellation' && y.type === 'constellation' && x.iau === y.iau)
  || (x.type === 'target' && y.type === 'target' && x.id === y.id);

export function createMissionPanel(deps: MissionPanelDeps): MissionPanel {
  const { store, sky, journal, known } = deps;

  // ---- 펼친 패널
  const root = div('ctl-panel mission-panel');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', MISSION_TEXT.title);
  const heading = document.createElement('h2');
  heading.className = 'mp-title';
  heading.textContent = MISSION_TEXT.title;
  heading.tabIndex = -1;
  const scroll = div('mp-scroll');
  const actions = div('mp-actions');
  root.append(heading, scroll, actions);
  deps.container.append(root);

  // ---- 막대(활동 막대의 미션 자리)
  const bar = div('mission-bar');
  const barLine = document.createElement('p');
  barLine.className = 'mb-line';
  const barButtons = div('mb-buttons');
  const barAction = button('ctl-btn mb-action', '');
  const barOpen = button('ctl-btn mb-open', MISSION_TEXT.openPanel);
  barButtons.append(barAction, barOpen);
  bar.append(barLine, barButtons);
  let barStep: Step | null = null;
  barAction.addEventListener('click', () => barStep?.action?.run());
  barOpen.addEventListener('click', () => open());

  // ---- 진행(메모리에만)
  let phase: Phase = 'idle';
  let mission: Mission | null = null;
  let choice: number | null = null;
  /** doing 에 들어설 때 이미 있던 기록과 noteSaved 로 받은 기록의 id: 도감의 알림에서는 그 밖의 것만 본다. */
  let seen = new Set<string>();
  /** 도감 알림의 판단을 미뤄 둔 microtask 가 걸려 있다(같은 저장의 noteSaved 가 먼저 오게). */
  let journalCheckQueued = false;
  let result: Result | null = null;
  /** found 를 화면·대화 상자가 닫히면 연다. */
  let pendingOpen = false;
  let opened = false;
  let destroyed = false;
  /** 패널에 지금 그려 둔 것(같으면 다시 만들지 않는다: 초점이 남게). */
  let drawnSig = '';
  let routing = false;
  /** 마지막으로 두 곳에 쓴 글(null: 쓰지 않았거나 지웠다). */
  let sentObserve: string | null = null;
  let sentObserveOpen = false;
  let sentCompare: string | null = null;
  /** 하늘 비교의 알림 가운데 미션에 상관있는 것만 본다(시선이 바뀌는 알림은 건너뛴다). */
  let compareSig = '';

  const handle = deps.overlays.register('mission-panel', 'sheet', (reason) => {
    hide();
    if (reason === 'user') {
      pendingOpen = false;
      afterUserClose();
      deps.returnFocus?.();
    } else if (phase === 'found') pendingOpen = true; // 바탕이 바뀌어 닫혔다: 결과는 다시 열린다
    else afterUserClose();
    route();
  }, { pausesInput: false });

  function subjectName(s: Mission['subject']): string {
    if (s.type === 'constellation') return sky.constellations.find((c) => c.iau === s.iau)?.nameKo ?? s.iau;
    return targetById(s.id)?.nameKo ?? s.id;
  }

  /** 주제가 지금 잘 보이는가. 별자리는 below 가 아니고 하늘이 어둡다(0.3), 대상은 그 대상의 보임이 ok·good(describeDifference 와 같은 규칙). */
  function subjectSeen(m: Mission, place: Place, when: Date): boolean {
    const s = m.subject;
    if (s.type === 'constellation') {
      const x = subjectSky(s, place, when, sky);
      return x.visibility !== 'below' && starVisibility(x.sunAltDeg) >= SEE_MIN_VISIBILITY;
    }
    const t = targetById(s.id);
    if (!t) return false;
    const st = observability(t, place, when).state;
    return st === 'ok' || st === 'good';
  }

  // ---- 보이는 때의 제안: (미션, 장소, 시) 마다 한 번. 찾은 때가 아직 앞에 있으면 그대로 쓴다.
  let cache: { mission: string; place: string; fromMs: number; hour: number; value: Suggestion | null } | null = null;
  function suggestion(m: Mission, place: Place, when: Date): Suggestion | null {
    const ms = when.getTime();
    const hour = Math.floor(ms / HOUR_MS);
    const pk = placeKey(place);
    if (cache && cache.mission === m.id && cache.place === pk) {
      const v = cache.value;
      if (cache.hour === hour) return v;
      if (v?.kind === 'neverRises') return v; // 장소만의 일
      if (v?.kind === 'goTo' && cache.fromMs <= ms && v.instant.getTime() >= ms) return v; // 그때까지 볼 수 있는 때가 없다
    }
    const value = suggestForSubject(m.subject, place, when, sky);
    cache = { mission: m.id, place: pk, fromMs: ms, hour, value };
    return value;
  }
  /** 표의 "모두" 줄. 제안이 null(지금 볼 수 있음)이면 null. */
  function visibleStep(m: Mission, place: Place, when: Date): Step | null {
    const s = suggestion(m, place, when);
    if (s === null) return null;
    const map: Action = { label: MISSION_TEXT.openMap, run: () => deps.onOpenMap() };
    if (s.kind === 'goTo') {
      const at = new Date(s.instant.getTime());
      return { text: MISSION_TEXT.notVisible(subjectName(m.subject)), action: { label: MISSION_TEXT.goVisible, run: () => deps.onGoTo(new Date(at.getTime())) } };
    }
    if (s.kind === 'neverRises') return { text: MISSION_TEXT.neverRises, action: map };
    return { text: MISSION_TEXT.hard, action: map };
  }

  /** 장비 미션, 관측 화면이 그 대상으로 열려 있다: 지금 장비로 미션에 맞는 짝을 고르게 한다. */
  function equipmentLine(m: Mission): string {
    const eq = store.get().equipment;
    const kind = opticsOf(eq).kind;
    const button = equipmentShortLabel(eq); // 위 왼쪽 판의 장비 버튼과 같은 글자
    if (m.id === 'saturnTwoScopes') {
      if (kind !== 'telescope' || eq.kind !== 'scope') return MISSION_TEXT.pickScopeWith(button);
      // 같은 망원경에서: 지금이 가장 낮은 배율의 접안렌즈면 가장 높은 배율의 것, 아니면 가장 낮은 배율의 것
      const options = eyepiecesFor(eq.scopeId).map((ep) => ({ ep, mag: opticsOf({ kind: 'scope', scopeId: eq.scopeId, eyepieceId: ep.id }).magnification }));
      if (options.length === 0) return MISSION_TEXT.saturnCompare;
      const low = options.reduce((x, y) => (y.mag < x.mag ? y : x));
      const high = options.reduce((x, y) => (y.mag > x.mag ? y : x));
      const pick = eq.eyepieceId === low.ep.id ? high : low;
      const mine = opticsOf(eq).magnification;
      const ratio = Math.max(pick.mag, mine) / Math.min(pick.mag, mine);
      return pick.ep.id !== eq.eyepieceId && ratio >= SATURN_RATIO ? MISSION_TEXT.saturnSameScope(pick.ep.nameKo) : MISSION_TEXT.saturnCompare;
    }
    // pleiadesTwoViews
    return kind === 'eye' ? MISSION_TEXT.pickBinocularWith(button) : kind === 'binocular' ? MISSION_TEXT.pleiadesCompareScope : MISSION_TEXT.pleiadesCompareBinocular;
  }

  /** 지금 상태에서 계산한 "다음에 할 일". null 이면 보일 것이 없다(하늘 비교에서 두 조건을 모두 바꿨을 때: 비교 막대가 스스로 말한다). */
  function nextStep(m: Mission): Step | null {
    const { place, instant, targetId } = store.get();
    const name = subjectName(m.subject);
    if (m.kind === 'equipment') {
      const id = m.subject.type === 'target' ? m.subject.id : '';
      const first: Step = { text: MISSION_TEXT.observeFirst(name), action: { label: MISSION_TEXT.goObserve, run: () => deps.observe(id) } };
      if (deps.observeScreen.isOpen()) return targetId === id ? { text: equipmentLine(m), action: null } : first;
      if (!subjectSeen(m, place, instant)) return visibleStep(m, place, instant) ?? first;
      return first;
    }
    const snap = deps.skyCompare.active() ? deps.skyCompare.snapshot() : null;
    const mine = snap !== null && !snap.replay && snap.aim === m.aim && sameSubject(snap.subject, m.subject);
    if (!snap || !mine) {
      const start: Step = {
        text: MISSION_TEXT.remember,
        action: { label: MISSION_TEXT.startCompare, run: () => { if (m.aim) deps.skyCompare.start(m.aim, m.subject); } },
      };
      const step = !subjectSeen(m, place, instant) ? (visibleStep(m, place, instant) ?? start) : start;
      // 다른 비교가 돌고 있으면 비교 막대에는 "하늘 비교 시작" 단추가 없다: 그 비교를 그만두게 한다
      return snap ? { ...step, textOnly: MISSION_TEXT.foreignCompare } : step;
    }
    const change: Step = m.kind === 'place'
      ? { text: MISSION_TEXT.farCity, action: { label: MISSION_TEXT.openMap, run: () => deps.onOpenMap() }, textOnly: MISSION_TEXT.farCityTextOnly }
      : { text: m.id === 'halfYearOrion' ? MISSION_TEXT.halfYear : MISSION_TEXT.night, action: null };
    if (snap.varies === m.kind) {
      // 방금 저장한 쌍이 미션에 못 미쳤다(그대로 있으면 found 로 갔다): 다시 바꾸게 한다
      if (snap.saved) return change;
      return { text: subjectSeen(m, place, instant) ? MISSION_TEXT.record : MISSION_TEXT.hiddenRecord, action: null };
    }
    const d = diffStates(snap.a, snap.b);
    const mineChanged = m.kind === 'place' ? d.place : d.instant;
    return mineChanged ? { text: MISSION_TEXT.bothChanged, action: null } : change;
  }

  // ---- 한 줄을 한 곳에
  function route(): void {
    if (routing || destroyed) return;
    routing = true;
    try {
      const m = mission;
      const step = phase === 'doing' && m ? nextStep(m) : null;
      const where = step === null || !m ? 'none' : deps.observeScreen.isOpen() ? 'observe' : deps.skyCompare.active() ? 'compare' : 'bar';
      const line = step ? (where === 'bar' ? step.text : (step.textOnly ?? step.text)) : '';
      const text = step && m ? `${m.title}: ${line}` : null;
      // 바뀐 때만 쓴다(다른 기능의 글을 지우지 않게, 매 프레임 쓰지 않게). 관측 화면은 닫힐 때 스스로 지우므로 다시 열리면 다시 쓴다.
      const os = where === 'observe' ? text : null;
      const osOpen = deps.observeScreen.isOpen();
      if (os !== sentObserve || (os !== null && osOpen !== sentObserveOpen)) {
        deps.observeScreen.setHint(os);
        sentObserve = os;
      }
      sentObserveOpen = osOpen;
      const cs = where === 'compare' ? text : null;
      if (cs !== sentCompare) {
        deps.skyCompare.setHint(cs);
        sentCompare = cs;
      }
      const showBar = where === 'bar' && !opened;
      if (showBar && step && text) {
        barStep = step;
        if (barLine.textContent !== text) barLine.textContent = text;
        const label = step.action?.label ?? '';
        if (barAction.textContent !== label) barAction.textContent = label;
        barAction.hidden = step.action === null;
        if (bar.parentElement !== deps.slot) deps.slot.replaceChildren(bar);
        deps.setActive(true);
      } else {
        barStep = null;
        // 막대 안의 단추에 초점이 있는 채로 막대가 사라진다(비교가 시작됨, 미션이 다른 길로 끝남): 보이는 곳으로 옮긴다.
        // 패널이 열리면 패널이 초점을 가져가므로 옮기지 않는다.
        const focusInBar = bar.parentElement === deps.slot && bar.contains(document.activeElement);
        deps.setActive(false);
        if (bar.parentElement === deps.slot) deps.slot.replaceChildren();
        if (focusInBar && !opened) deps.returnFocus?.();
      }
      if (opened && phase === 'doing') render();
    } finally {
      routing = false;
    }
  }

  // ---- 패널 그리기
  function p(className: string, text: string): HTMLParagraphElement {
    const el = document.createElement('p');
    el.className = className;
    el.textContent = text;
    return el;
  }
  function act(text: string, run: () => void, extra = ''): HTMLButtonElement {
    const b = button(`ctl-btn${extra ? ` ${extra}` : ''}`, text);
    b.addEventListener('click', () => {
      if (!destroyed) run();
    });
    return b;
  }
  function render(): void {
    const m = mission;
    let sig: string;
    let body: HTMLElement[] = [];
    let buttons: HTMLButtonElement[] = [];
    const name = m ? p('mp-name', m.title) : null;
    switch (phase) {
      case 'offer': {
        if (!m) return;
        const other = otherMission();
        sig = `offer|${m.id}|${other !== null}`;
        const line = m.kind === 'place' ? MISSION_TEXT.offerPlace : m.kind === 'instant' ? MISSION_TEXT.offerInstant : MISSION_TEXT.offerEquipment;
        body = [name!, p('mp-line', line(subjectName(m.subject)))];
        buttons = [act(MISSION_TEXT.start, () => toPredict(), 'mp-primary')];
        if (other) buttons.push(act(MISSION_TEXT.other, () => { mission = otherMission() ?? mission; render(); }));
        buttons.push(act(MISSION_TEXT.close, () => close()));
        break;
      }
      case 'predict': {
        if (!m) return;
        sig = `predict|${m.id}`;
        const choices = div('mp-choices');
        choices.append(...m.choices.map((c, i) => act(c.text, () => toDoing(i), 'mp-choice')));
        body = [name!, p('mp-line', m.question), choices];
        buttons = [act(MISSION_TEXT.quit, () => quit())];
        break;
      }
      case 'doing': {
        if (!m) return;
        const step = nextStep(m);
        sig = `doing|${m.id}|${step?.text ?? ''}|${step?.action?.label ?? ''}`;
        body = [name!];
        if (step) body.push(p('mp-line', step.text));
        if (step?.action) {
          const a = step.action;
          buttons.push(act(a.label, () => { closeQuietly(); a.run(); }, 'mp-primary'));
        }
        buttons.push(act(MISSION_TEXT.quit, () => quit()), act(MISSION_TEXT.close, () => close()));
        break;
      }
      case 'found': {
        if (!m || !result || choice === null) return;
        sig = `found|${m.id}`;
        const list = document.createElement('ul');
        list.className = 'mp-result';
        list.setAttribute('role', 'list');
        list.append(...result.lines.map((l) => {
          const li = document.createElement('li');
          li.append(l.text);
          const b = document.createElement('span');
          b.className = 'os-row-basis';
          b.textContent = BASIS_TEXT[l.basis];
          li.append(' ', b);
          return li;
        }));
        body = [name!, list, p('mp-verdict', result.verdict), p('mp-guess', MISSION_TEXT.guess(m.choices[choice].text))];
        buttons = [act(MISSION_TEXT.showExplain, () => { phase = 'explain'; render(); }, 'mp-primary'), act(MISSION_TEXT.quit, () => quit())];
        break;
      }
      case 'explain': {
        if (!m) return;
        sig = `explain|${m.id}`;
        const box = div('mp-explain');
        const tag = document.createElement('span');
        tag.className = 'mp-tag';
        tag.textContent = MISSION_TEXT.explainTag;
        box.append(tag, p('mp-explain-text', m.explain));
        body = [name!, box];
        buttons = [act(MISSION_TEXT.end, () => quit(), 'mp-primary')];
        break;
      }
      case 'allDone':
        sig = 'allDone';
        body = [p('mp-line', MISSION_TEXT.allDone)];
        buttons = [act(MISSION_TEXT.close, () => close())];
        break;
      default:
        return;
    }
    if (sig === drawnSig) return;
    const focusInside = root.contains(document.activeElement) && document.activeElement !== heading;
    drawnSig = sig;
    scroll.replaceChildren(...body);
    actions.replaceChildren(...buttons);
    scroll.scrollTop = 0;
    if (focusInside) heading.focus(); // 누른 단추가 없어졌다: 초점이 <body> 로 떨어지지 않게
  }

  /** "다른 미션": 표의 순서로 지금 미션 다음의 하지 않은 미션(끝에서 처음으로). 보이는지는 보지 않는다("모두" 줄이 안내한다). 하지 않은 것이 지금 것뿐이면 null. */
  function otherMission(): Mission | null {
    if (!mission) return null;
    const done = new Set(missionsDone(journal.all(), known));
    const i = MISSIONS.findIndex((x) => x.id === mission!.id);
    for (let k = 1; k < MISSIONS.length; k++) {
      const n = MISSIONS[(i + k) % MISSIONS.length];
      if (!done.has(n.id)) return n;
    }
    return null;
  }

  // ---- 단계 옮기기
  function toPredict(): void {
    if (!mission) return;
    phase = 'predict';
    render();
  }
  function toDoing(i: number): void {
    if (!mission) return;
    choice = i;
    phase = 'doing';
    seen = new Set(journal.all().map((r) => r.id));
    close();
  }
  function quit(): void {
    phase = 'idle';
    mission = null;
    choice = null;
    result = null;
    pendingOpen = false;
    if (opened) close();
    else route();
  }
  function toFound(r: JournalRecord & { kind: 'comparison' }): void {
    const m = mission!;
    const d = describeDifference(orderForMission(m, r), sky);
    const f = d.findings[m.dimension];
    const picked = m.choices[choice ?? 0].findings;
    const verdict = f === undefined ? MISSION_TEXT.unknown : picked.includes(f) ? MISSION_TEXT.matched : MISSION_TEXT.differed;
    result = { lines: d.lines, verdict };
    phase = 'found';
    drawnSig = '';
    pendingOpen = true;
    route();
    // 장비 비교·관측 화면에서 기록했다: 앱이 그 화면을 닫고 결과를 바로 보인다
    if (deps.overlays.anyScreenOpen() || deps.overlays.anyModalOpen()) deps.onFound?.();
    tryOpenPending();
  }
  function tryOpenPending(): void {
    if (!pendingOpen || destroyed || phase !== 'found') return;
    if (deps.overlays.anyScreenOpen() || deps.overlays.anyModalOpen()) return;
    pendingOpen = false;
    if (opened) render();
    else show();
  }
  /** 사용자가 닫은 뒤: 제안과 "모두 마쳤어"는 진행이 아니다. */
  function afterUserClose(): void {
    if (phase === 'offer' || phase === 'allDone') {
      phase = 'idle';
      mission = null;
    }
  }

  // ---- 열고 닫기
  function show(): void {
    if (opened || destroyed) return;
    deps.onOpen?.();
    opened = true;
    drawnSig = '';
    render();
    root.hidden = false;
    handle.opened();
    route(); // 막대를 걷는다
    heading.focus();
  }
  function hide(): void {
    if (!opened) return;
    opened = false;
    root.hidden = true;
  }
  /** 사용자가 닫는다(닫기, 고른 보기, 끝, 그만두기, 앱이 다른 시트를 열 때). */
  function close(): void {
    if (!opened) {
      route();
      return;
    }
    hide();
    pendingOpen = false;
    afterUserClose();
    handle.closed();
    route();
    deps.returnFocus?.();
  }
  /** 단추의 일을 하러 닫는다(그 일이 초점을 가져간다). */
  function closeQuietly(): void {
    if (!opened) return;
    hide();
    handle.closed();
    route();
  }
  function open(): void {
    if (destroyed) return;
    if (phase === 'predict' || phase === 'doing' || phase === 'found' || phase === 'explain') {
      if (phase === 'found') pendingOpen = false;
      if (opened) render();
      else show();
      return;
    }
    const { place, instant } = store.get();
    const m = nextMission(journal.all(), { place, instant }, sky, known);
    mission = m;
    choice = null;
    phase = m ? 'offer' : 'allDone';
    drawnSig = '';
    if (opened) render();
    else show();
  }

  // ---- 듣기
  /** 아이가 스스로 저장했다(앱이 저장에 성공한 바로 뒤에 부른다): 진행 중인 미션의 결과는 이것으로만 본다. */
  function noteSaved(r: JournalRecord): void {
    if (destroyed) return;
    seen.add(r.id);
    if (phase !== 'doing' || !mission || r.kind !== 'comparison') return;
    const j = judge(mission, r, known);
    if (j.done) {
      toFound(r);
      return;
    }
    if (r.varies === mission.kind && j.shortfall) deps.toast.show(shortfallText(j.shortfall));
    route();
  }
  /**
   * 도감이 바뀌었다. 아이의 저장은 그 저장 안에서 먼저 도감이 알리고 앱이 noteSaved 를 부르므로, 판단은 microtask 로 미룬다:
   * 그때까지 noteSaved 로 오지 않은 새 기록(가져오기, 다른 탭)이 미션을 끝냈으면 결과 없이 조용히 끝낸다. 모자란 기록은 알리지 않는다.
   */
  function onJournal(): void {
    route();
    if (phase !== 'doing' || !mission || journalCheckQueued) return;
    journalCheckQueued = true;
    queueMicrotask(() => {
      journalCheckQueued = false;
      checkDoneElsewhere();
    });
  }
  function checkDoneElsewhere(): void {
    if (destroyed || phase !== 'doing' || !mission) return;
    const fresh = journal.all().filter((r) => !seen.has(r.id));
    for (const r of fresh) seen.add(r.id);
    const m = mission;
    if (!fresh.some((r) => r.kind === 'comparison' && judge(m, r, known).done)) return;
    // 다른 길로 이미 끝났다: 결과 없이 조용히 끝낸다(스탬프와 missionsDone 은 기록에서 센다)
    phase = 'idle';
    mission = null;
    choice = null;
    const focusInPanel = opened && root.contains(document.activeElement);
    if (opened) closeQuietly();
    route();
    if (focusInPanel) deps.returnFocus?.(); // 열려 있던 패널이 닫혔다: 초점이 <body> 로 떨어지지 않게
    // 가져오기의 결과(몇 개를 가져왔고 몇 개를 읽지 못했는지)를 지우지 않게 지금 알림에 잇는다
    deps.toast.append(MISSION_TEXT.doneByImport);
  }
  const offs = [
    store.subscribe((_c, changed) => {
      if (phase === 'doing' && (changed.place || changed.instant || changed.target || changed.equipment)) route();
    }),
    deps.skyCompare.subscribe(() => {
      if (phase !== 'doing') return;
      const snap = deps.skyCompare.active() ? deps.skyCompare.snapshot() : null;
      const sig = snap
        ? JSON.stringify([snap.aim, snap.subject, snap.varies, snap.saved, snap.replay, snap.a.place, snap.a.instantIso, snap.b.place, snap.b.instantIso])
        : 'off';
      if (sig === compareSig) return;
      compareSig = sig;
      route();
    }),
    journal.subscribe(() => onJournal()),
    deps.overlaysChanged(() => {
      if (phase === 'doing') route();
      // 조율자가 알리는 중에는 열지 않는다(다시 들어가지 않게): 이 일이 끝난 뒤에 본다
      if (pendingOpen) queueMicrotask(() => tryOpenPending());
    }),
  ];

  return {
    open,
    close,
    isOpen: () => opened,
    inProgress: () => phase === 'predict' || phase === 'doing' || phase === 'found' || phase === 'explain',
    noteSaved,
    destroy() {
      if (destroyed) return;
      for (const off of offs) off();
      if (opened) {
        hide();
        handle.closed();
      }
      phase = 'idle';
      mission = null;
      if (sentObserve !== null) deps.observeScreen.setHint(null);
      if (sentCompare !== null) deps.skyCompare.setHint(null);
      deps.setActive(false);
      if (bar.parentElement === deps.slot) deps.slot.replaceChildren();
      destroyed = true;
      root.remove();
    },
  };
}
