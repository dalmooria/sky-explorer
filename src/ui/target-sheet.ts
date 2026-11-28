import { bodyState } from '../astro/bodies';
import { detectability, observability, type Observability } from '../astro/observability';
import { suggest, suggestClearOfSun, type Suggestion } from '../astro/suggest';
import type { Place } from '../astro/types';
import { EYE_LIMIT_MAG } from '../optics/optics';
import { PHOTO_BUTTON, photoFor } from '../photos/photos';
import type { ConditionStore } from '../state/conditions';
import { DESCRIPTIONS, SUN_WARNING } from '../targets/descriptions.ko';
import { targetById, type Target } from '../targets/targets';
import { button, div } from './dom';
import type { Overlays } from './overlays';
import { sunFieldDeg, tooCloseToSunFor } from './sun-rule';
import { createSuggestionCache, defaultNow, defaultSchedule, liveClearOfSun, liveSuggestion, type SuggestionCacheDeps } from './suggestion-memo';

/**
 * 대상 시트: 하늘에서 누른 것이 무엇인지, 지금 볼 수 있는지, 볼 수 있다면 "관측", 아니면 가 볼 시간을 알려 준다.
 * 아래 판 바로 위에 뜨는 `.ctl-panel` 이다. 순간이 흘러도 단추 노드는 다시 만들지 않고 글자만 바꾼다.
 * 제안(suggest)은 0.1초쯤 걸릴 수 있어서 기억해 두고, 지금 순간에 맞지 않게 됐을 때만 다시 계산한다
 * (규칙은 suggestion-memo.ts: 대상·장소·상태가 같고, 순간이 뒤로 가지 않았고, 갈 곳이 아직 앞일 때만 맞다). 순간이 바뀔 때마다 계산하지 않는다.
 */

export const STATE_TEXT: Record<Observability, string> = {
  below: '지금은 땅 아래에 있어서 볼 수 없어.',
  tooBright: '지금은 하늘이 밝아서 잘 안 보여.',
  ok: '지금 볼 수 있어.',
  good: '지금 보기 좋아!',
};
export const NOT_NAKED_EYE = '맨눈으로는 안 보여. 망원경으로 찾아볼까?';
/** 천왕성은 한계 등급 안이지만 맨눈으로는 아주 어렵다(설계 8절). */
export const URANUS_NOTICE = '맨눈으로는 아주 찾기 어려워. 망원경으로 찾아볼까?';
const CLEAR_OF_SUN_BUTTON = '해에서 멀어진 때로 이동';
const CITY_BUTTON = '다른 도시 살펴보기';
const SUN_NAME = '해';
const LIST_LABEL = '하늘에서 고른 것';
export const SKY_COMPARE_BUTTON = '이것으로 하늘 비교';

/**
 * 제안의 글과 단추. 지금 이미 볼 수 있는 대상(ok)에게 "오늘은 보기 어려워"라고 하면 상태 문장과 어긋나므로
 * ok 일 때는 "더 잘 보이는" 쪽으로 말한다. ok 인데 제안의 quality 가 good 이 아니면 옮겨도 나아지지 않으므로 아무것도 보이지 않는다.
 */
export function suggestionText(s: Suggestion, state: Observability): { text: string; button: string | null } {
  switch (s.kind) {
    case 'goTo':
      if (state === 'ok') {
        if (s.quality !== 'good') return { text: '', button: null };
        if (!s.withinDay) return { text: '다른 날에는 더 잘 보여.', button: '더 잘 보이는 날로 이동' };
        return { text: '', button: '보기 좋은 시간으로 이동' };
      }
      if (!s.withinDay) return { text: '오늘은 보기 어려워.', button: '볼 수 있는 날로 이동' };
      return { text: '', button: s.quality === 'good' ? '보기 좋은 시간으로 이동' : '볼 수 있는 시간으로 이동' };
    case 'neverRises':
      if (state === 'ok') return { text: '', button: null }; // 지금 보이는 대상에게는 해당 없음(suggest 는 이 경우를 돌려주지 않는다)
      return { text: '여기서는 볼 수 없어. 다른 도시로 가 볼까?', button: null };
    case 'noNight':
      if (state === 'ok') return { text: '', button: null };
      return { text: '이 계절에는 밤이 오지 않아.', button: null };
    case 'none':
      if (state === 'ok') return { text: '', button: null };
      return { text: '가까운 날에는 보기 어려워.', button: null };
  }
}

export interface TargetSheet {
  /** 후보가 하나면 그 대상의 시트, 둘 이상이면 이름 단추의 목록. 'sun' 은 해. 알 수 있는 것이 없으면 닫는다. */
  show(ids: string[]): void;
  hide(): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface TargetSheetDeps {
  container: HTMLElement;
  store: ConditionStore;
  overlays: Pick<Overlays, 'register'>;
  onObserve: (targetId: string) => void;
  /** 앱이 재생을 멈추고 순간을 옮긴다. */
  onGoTo: (instant: Date) => void;
  onOpenMap: () => void;
  /** "이것으로 하늘 비교"(작업 16). 주면 대상의 시트에 단추가 생긴다(해에는 없다). */
  onSkyCompare?: (subject: { type: 'target'; id: string }) => void;
  /**
   * "실제 사진 보기". 주면 사진이 있는 대상의 시트에 단추가 생긴다. 앱이 사진 화면(modal)을 열면 조율자가 이 시트를 닫으므로,
   * 함께 넘기는 returnFocus 는 그 대상의 시트를 다시 열고 초점을 이 단추에 둔다(사용자가 사진 화면을 닫았을 때 부른다).
   */
  onRealPhoto?: (targetId: string, returnFocus: () => void) => void;
  /** 사용자가 닫거나 관측을 눌렀을 때 초점을 돌려줄 곳(보통 캔버스). 부모가 닫은 때는 초점을 옮기지 않는다. */
  returnFocus?: () => HTMLElement | null;
  /** 제안을 다시 구하는 간격을 재는 시계(ms)와 예약. 시험이 바꿔 끼운다. */
  now?: SuggestionCacheDeps['now'];
  schedule?: SuggestionCacheDeps['schedule'];
}

const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

/** 맨눈으로 보이지 않는 대상이면 앞에 붙일 글. 행성은 그 순간의 등급, 그 밖은 목록의 등급. 등급이 없으면 붙이지 않는다. */
function nakedEyeNotice(t: Target, place: Place, when: Date): string {
  const mag = t.body ? bodyState(t.body, place, when).magnitude : t.mag;
  if (detectability(t.kind, mag, EYE_LIMIT_MAG) === 'none') return NOT_NAKED_EYE;
  return t.body === 'uranus' ? URANUS_NOTICE : '';
}

export function createTargetSheet(deps: TargetSheetDeps): TargetSheet {
  const { container, store } = deps;

  // ---- 뼈대
  const root = div('ctl-panel target-sheet');
  root.hidden = true;
  // 비모달 대화 상자: 열리면 이름을 읽어 준다(aria-modal 은 달지 않는다. 뒤의 하늘도 눌린다).
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', LIST_LABEL);
  // 넘치면 이 안에서만 스크롤한다. "관측"과 닫기는 바깥(아래)이라 늘 보인다.
  const scroll = div('ts-scroll');
  const list = div('ts-list');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', '가까이 있는 것들');
  const detail = div('ts-detail');
  const nameEl = document.createElement('h2');
  nameEl.className = 'ts-name';
  nameEl.tabIndex = -1;
  const noticeEl = document.createElement('p');
  noticeEl.className = 'ts-notice';
  const descEl = document.createElement('p');
  descEl.className = 'ts-desc';
  const stateEl = document.createElement('p');
  stateEl.className = 'ts-state';
  const warnEl = document.createElement('p');
  warnEl.className = 'ts-warn';
  const suggestEl = document.createElement('p');
  suggestEl.className = 'ts-suggest';
  const goBtn = button('ctl-btn ts-goto', '');
  const cityBtn = button('ctl-btn ts-city', CITY_BUTTON);
  detail.append(nameEl, noticeEl, descEl, stateEl, warnEl, suggestEl, goBtn, cityBtn);
  scroll.append(list, detail);
  const actions = div('ts-actions');
  const observeBtn = button('ctl-btn ts-observe', '관측');
  const skyCompareBtn = deps.onSkyCompare ? button('ctl-btn ts-skycompare', SKY_COMPARE_BUTTON) : null;
  const photoBtn = deps.onRealPhoto ? button('ctl-btn ts-photo', PHOTO_BUTTON) : null;
  const closeBtn = button('ctl-btn ts-close', '닫기');
  actions.append(observeBtn);
  if (skyCompareBtn) actions.append(skyCompareBtn);
  if (photoBtn) actions.append(photoBtn);
  actions.append(closeBtn);
  root.append(scroll, actions);
  container.append(root);

  // ---- 상태
  let open = false;
  let currentId: string | null = null;
  const suggestions = createSuggestionCache({ now: deps.now ?? defaultNow, schedule: deps.schedule ?? defaultSchedule, onRetry: () => refresh() });
  let goInstant: Date | null = null;

  const handle = deps.overlays.register('target-sheet', 'sheet', (reason) => {
    reset();
    if (reason === 'user') giveFocusBack(); // Escape. 'parent' 와 'replaced' 는 초점을 옮기지 않는다.
  });

  function giveFocusBack(): void {
    deps.returnFocus?.()?.focus();
  }

  function reset(): void {
    open = false;
    currentId = null;
    suggestions.clear();
    goInstant = null;
    root.hidden = true;
  }

  function hide(): void {
    if (!open) return;
    reset();
    handle.closed();
    giveFocusBack();
  }

  function refresh(): void {
    if (!open || currentId === null) return;
    if (currentId === 'sun') {
      // 해는 관측 대상이 아니다: 관측도 계산도 없이 경고만.
      setText(nameEl, SUN_NAME);
      root.setAttribute('aria-label', SUN_NAME);
      setHidden(noticeEl, true);
      setHidden(descEl, true);
      setHidden(stateEl, true);
      setText(warnEl, SUN_WARNING);
      setHidden(warnEl, false);
      setHidden(suggestEl, true);
      setHidden(goBtn, true);
      setHidden(cityBtn, true);
      setHidden(observeBtn, true);
      if (skyCompareBtn) setHidden(skyCompareBtn, true);
      if (photoBtn) setHidden(photoBtn, true);
      goInstant = null;
      return;
    }
    const t = targetById(currentId);
    if (!t) return;
    const c = store.get();
    const info = observability(t, c.place, c.instant);
    const fieldDeg = sunFieldDeg(c.equipment);
    const close = tooCloseToSunFor(info, c.equipment); // R22: 관측 화면과 같은 규칙과 같은 시야

    let suggestion = '';
    let goLabel: string | null = null;
    let showCity = false;
    goInstant = null;
    // 열쇠는 사용자가 바꾸는 것(대상, 장소, 장비의 시야). 해 가까이인지는 순간이 바꾸므로 상태 쪽이다(1초에 한 번까지).
    const base = `${t.id}|${placeKey(c.place)}|${fieldDeg}`;
    if (close) {
      const m = suggestions.get(base, 'sun', c.instant, () => ({
        suggestion: null,
        clearOfSun: suggestClearOfSun(t, c.place, c.instant, fieldDeg),
      }));
      const clear = m ? liveClearOfSun(m.clearOfSun, c.instant) : null;
      if (clear) {
        goLabel = CLEAR_OF_SUN_BUTTON;
        goInstant = clear;
      }
    } else if (info.state !== 'good') {
      const m = suggestions.get(base, info.state, c.instant, () => ({
        suggestion: suggest(t, c.place, c.instant),
        clearOfSun: null,
      }));
      const live = m ? liveSuggestion(m.suggestion, c.instant) : null;
      if (live) {
        const s = suggestionText(live, info.state);
        suggestion = s.text;
        goLabel = s.button;
        if (live.kind === 'goTo' && s.button !== null) goInstant = live.instant;
        showCity = live.kind === 'neverRises' || live.kind === 'noNight';
      }
    }

    // 해 가까이에는 해 경고만: 상태 문장("지금 보기 좋아!")도, "망원경으로 찾아볼까?" 하는 권유도 보이지 않는다.
    const notice = close ? '' : nakedEyeNotice(t, c.place, c.instant);
    setText(nameEl, t.nameKo);
    root.setAttribute('aria-label', t.nameKo);
    setText(noticeEl, notice);
    setHidden(noticeEl, notice === '');
    setText(descEl, DESCRIPTIONS[t.id] ?? '');
    setHidden(descEl, !DESCRIPTIONS[t.id]);
    setText(stateEl, close ? '' : STATE_TEXT[info.state]);
    setHidden(stateEl, close);
    setText(warnEl, SUN_WARNING);
    setHidden(warnEl, !close);
    setText(suggestEl, suggestion);
    setHidden(suggestEl, suggestion === '');
    setText(goBtn, goLabel ?? '');
    setHidden(goBtn, goLabel === null);
    setHidden(cityBtn, !showCity);
    setHidden(observeBtn, info.state === 'below' || close);
    if (skyCompareBtn) setHidden(skyCompareBtn, false); // 땅 아래여도 비교할 수 있다(그쪽 그림에 "이때는 땅 아래에 있어.")
    if (photoBtn) setHidden(photoBtn, !photoFor(t.id)); // 사진은 하늘과 상관없다: 땅 아래여도, 해 가까이여도 보인다
  }

  function select(id: string): void {
    currentId = id;
    suggestions.clear();
    setHidden(list, true);
    setHidden(detail, false);
    refresh();
    nameEl.focus(); // 열리면 이름으로 초점을 옮겨 화면 읽기 프로그램이 알려 준다
  }

  goBtn.addEventListener('click', () => {
    if (goInstant) deps.onGoTo(goInstant);
  });
  cityBtn.addEventListener('click', () => deps.onOpenMap());
  observeBtn.addEventListener('click', () => {
    if (currentId && currentId !== 'sun') deps.onObserve(currentId);
  });
  skyCompareBtn?.addEventListener('click', () => {
    if (currentId && currentId !== 'sun') deps.onSkyCompare?.({ type: 'target', id: currentId });
  });
  photoBtn?.addEventListener('click', () => {
    const id = currentId;
    if (!id || id === 'sun' || !photoFor(id)) return;
    deps.onRealPhoto?.(id, () => {
      // 사진 화면이 열리며 조율자가 이 시트를 닫았다: 같은 대상의 시트를 다시 열고 초점을 단추로
      if (!open || currentId !== id) api.show([id]);
      if (open && currentId === id && !photoBtn.hidden) photoBtn.focus();
    });
  });
  closeBtn.addEventListener('click', () => hide());

  const unsubscribe = store.subscribe((_c, changed) => {
    if (open && currentId && (changed.place || changed.instant || changed.equipment)) refresh();
  });

  const api: TargetSheet = {
    show(ids) {
      // 해를 누른 자리에서는 해의 경고가 먼저다: 이름 목록에 묻혀 경고가 가려지지 않게 해 하나만 보인다.
      const known = ids.includes('sun') ? ['sun'] : ids.filter((id) => targetById(id) !== undefined);
      if (known.length === 0) {
        hide();
        return;
      }
      currentId = null;
      suggestions.clear();
      if (known.length === 1) {
        setHidden(observeBtn, true);
        if (skyCompareBtn) setHidden(skyCompareBtn, true);
        if (photoBtn) setHidden(photoBtn, true);
        if (!open) {
          open = true;
          root.hidden = false;
          handle.opened();
        }
        list.replaceChildren();
        select(known[0]);
        return;
      }
      list.replaceChildren(
        ...known.map((id) => {
          const b = button('ctl-btn ts-pick', id === 'sun' ? SUN_NAME : targetById(id)!.nameKo);
          b.addEventListener('click', () => select(id));
          return b;
        }),
      );
      setHidden(list, false);
      setHidden(detail, true);
      setHidden(observeBtn, true);
      if (skyCompareBtn) setHidden(skyCompareBtn, true);
      if (photoBtn) setHidden(photoBtn, true);
      root.setAttribute('aria-label', LIST_LABEL);
      if (!open) {
        open = true;
        root.hidden = false;
        handle.opened();
      }
      list.querySelector<HTMLElement>('button')?.focus();
    },
    hide,
    isOpen: () => open,
    destroy() {
      unsubscribe();
      if (open) hide();
      root.remove();
    },
  };
  return api;
}
