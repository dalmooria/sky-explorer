import { constellationOfHip, constellationSky, positionSentence } from '../sky/constellation-geometry';
import type { SkyHit } from '../sky/pick-sky';
import type { SkyData, Star } from '../data/load';
import type { ConditionStore } from '../state/conditions';
import { button, div } from './dom';
import type { Overlays } from './overlays';

/**
 * 정보 시트: 하늘에서 누른 이름 있는 별이나 별자리가 무엇인지, 별자리라면 지금 어디에 있는지 알려 준다.
 * 별자리에는 "도감에 기록"과 "이것으로 하늘 비교"가 있다. 글자는 모두 textContent 로만 넣는다.
 * 열려 있는 동안 장소나 순간이 바뀌면 글을 다시 쓴다(별자리가 땅 아래로 가면 "도감에 기록"이 사라진다).
 */

export interface InfoSheet {
  /** 후보가 하나면 그 시트, 둘 이상이면 고르는 단추. 알 수 있는 것이 없으면 닫는다. */
  show(hits: SkyHit[]): void;
  hide(): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface InfoSheetDeps {
  container: HTMLElement;
  store: ConditionStore;
  overlays: Pick<Overlays, 'register'>;
  sky: SkyData;
  onRecordFound(iau: string): void;
  onSkyCompare(subject: { type: 'constellation'; iau: string }): void;
  /** 사용자가 닫았을 때 초점을 돌려줄 곳(보통 캔버스). 부모가 닫은 때는 옮기지 않는다. */
  returnFocus?: () => HTMLElement | null;
}

const PICK_HEADING = '어느 것을 볼까?';
const LIST_LABEL = '하늘에서 고른 것';
const BASIS_CITED = '출처 있음';

export function createInfoSheet(deps: InfoSheetDeps): InfoSheet {
  const { container, store, sky } = deps;
  const starById = new Map<number, Star>();
  for (const s of sky.stars) if (sky.names.has(s.id)) starById.set(s.id, s);
  const constellationByIau = new Map(sky.constellations.map((c) => [c.iau, c]));

  const root = div('ctl-panel info-sheet');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', LIST_LABEL);
  const scroll = div('is-scroll');
  const list = div('is-list');
  const heading = document.createElement('h2');
  heading.className = 'is-heading';
  heading.tabIndex = -1;
  heading.textContent = PICK_HEADING;
  const pickButtons = div('is-list');
  list.append(heading, pickButtons);
  const detail = div('is-detail');
  const nameEl = document.createElement('h2');
  nameEl.className = 'is-name';
  nameEl.tabIndex = -1;
  const magEl = document.createElement('p');
  magEl.className = 'is-mag';
  const magText = document.createElement('span');
  const basisEl = document.createElement('small');
  basisEl.className = 'is-basis';
  basisEl.textContent = BASIS_CITED;
  magEl.append(magText, basisEl);
  const descEl = document.createElement('p');
  descEl.className = 'is-desc';
  const seeBtn = button('ctl-btn is-see', '');
  detail.append(nameEl, magEl, descEl, seeBtn);
  scroll.append(list, detail);
  const actions = div('is-actions');
  const recordBtn = button('ctl-btn is-record', '도감에 기록');
  const compareBtn = button('ctl-btn is-compare', '이것으로 하늘 비교');
  const closeBtn = button('ctl-btn is-close', '닫기');
  actions.append(recordBtn, compareBtn, closeBtn);
  root.append(scroll, actions);
  container.append(root);

  let open = false;
  let current: SkyHit | null = null;
  let seeIau: string | null = null;
  const setHidden = (el: HTMLElement, hidden: boolean) => {
    if (el.hidden !== hidden) el.hidden = hidden;
  };
  const setText = (el: HTMLElement, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };

  const handle = deps.overlays.register('info-sheet', 'sheet', (reason) => {
    reset();
    if (reason === 'user') deps.returnFocus?.()?.focus();
  });

  function reset(): void {
    open = false;
    current = null;
    root.hidden = true;
  }

  function hide(): void {
    if (!open) return;
    reset();
    handle.closed();
    deps.returnFocus?.()?.focus();
  }

  function refresh(): void {
    if (!open || current === null) return;
    if (current.type === 'star') {
      const star = starById.get(current.id);
      if (!star) return;
      const name = sky.names.get(star.id) ?? '';
      setText(nameEl, name);
      root.setAttribute('aria-label', name);
      setText(magText, `밝기 ${star.mag.toFixed(1)}등급`);
      setHidden(magEl, false);
      // 두 별자리의 선에 함께 든 별은 자료에서 먼저 나오는 별자리 하나만 알려 준다(constellationOfHip 의 약속).
      const iau = star.hip === null ? null : constellationOfHip(star.hip, sky.constellations);
      const c = iau === null ? undefined : constellationByIau.get(iau);
      setText(descEl, c ? `${c.nameKo}의 선에 들어 있는 별이야.` : '');
      setHidden(descEl, !c);
      setText(seeBtn, c ? `${c.nameKo} 보기` : '');
      setHidden(seeBtn, !c);
      seeIau = c ? c.iau : null;
      setHidden(recordBtn, true);
      setHidden(compareBtn, true);
      return;
    }
    const c = constellationByIau.get(current.iau);
    if (!c) return;
    const { place, instant } = store.get();
    const cs = constellationSky(c, sky, place, instant);
    setText(nameEl, c.nameKo);
    root.setAttribute('aria-label', c.nameKo);
    setHidden(magEl, true);
    setHidden(seeBtn, true);
    seeIau = null;
    setText(descEl, positionSentence(cs));
    setHidden(descEl, false);
    setHidden(recordBtn, cs.visibility === 'below');
    setHidden(compareBtn, false);
  }

  function select(hit: SkyHit): void {
    current = hit;
    setHidden(list, true);
    setHidden(detail, false);
    refresh();
    nameEl.focus();
  }

  const known = (h: SkyHit) => (h.type === 'star' ? starById.has(h.id) : constellationByIau.has(h.iau));
  const labelOf = (h: SkyHit) => (h.type === 'star' ? (sky.names.get(h.id) ?? '') : constellationByIau.get(h.iau)!.nameKo);

  // 두 번 눌러도 한 번만: 시트를 먼저 닫고, 닫혀 있으면 아무것도 하지 않는다.
  recordBtn.addEventListener('click', () => {
    if (!open || current?.type !== 'constellation') return;
    const iau = current.iau;
    hide();
    deps.onRecordFound(iau);
  });
  compareBtn.addEventListener('click', () => {
    if (!open || current?.type !== 'constellation') return;
    const iau = current.iau;
    hide();
    deps.onSkyCompare({ type: 'constellation', iau });
  });
  // 선에 든 별의 시트에서 그 별자리의 시트로: 닫았다 다시 열지 않고 같은 시트가 바뀐다.
  seeBtn.addEventListener('click', () => {
    if (!open || current?.type !== 'star' || seeIau === null) return;
    select({ type: 'constellation', iau: seeIau });
  });
  closeBtn.addEventListener('click', () => hide());

  const unsubscribe = store.subscribe((_c, changed) => {
    if (open && current && (changed.place || changed.instant)) refresh();
  });

  return {
    show(hits) {
      const ok = hits.filter(known);
      if (ok.length === 0) {
        hide();
        return;
      }
      current = null;
      if (!open) {
        open = true;
        root.hidden = false;
        handle.opened();
      }
      if (ok.length === 1) {
        select(ok[0]);
        return;
      }
      pickButtons.replaceChildren(
        ...ok.map((h) => {
          const b = button('ctl-btn is-pick', labelOf(h));
          b.addEventListener('click', () => select(h));
          return b;
        }),
      );
      setHidden(list, false);
      setHidden(detail, true);
      setHidden(recordBtn, true);
      setHidden(compareBtn, true);
      root.setAttribute('aria-label', LIST_LABEL);
      pickButtons.querySelector<HTMLElement>('button')?.focus();
    },
    hide,
    isOpen: () => open,
    destroy() {
      unsubscribe();
      if (open) hide();
      root.remove();
    },
  };
}
