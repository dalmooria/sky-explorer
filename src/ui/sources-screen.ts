// 자료 출처 화면: 이 앱이 쓴 자료의 저작자와 사용 조건을 보여 준다. 자료는 attribution/sources.ts 하나에서 온다.
// 이름, 저작자, 조건은 늘 보이고, 주소·바꾼 것·확인일은 "자세히"를 누르면 펼쳐진다.
// 주소는 눌러서 이동하는 링크가 아니라 고를 수 있는 글이다(<a> 도 이동하는 핸들러도 없다). 모든 글은 textContent 로만 넣는다.
import { NOTES_KO, SOURCES } from '../attribution/sources';
import { button, div } from './dom';
import type { CloseReason, Overlays } from './overlays';

export interface SourcesScreen {
  open(): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface ArtCounts {
  shipped: number;
  excluded: number;
}

export interface SourcesScreenDeps {
  container: HTMLElement;
  overlays: Pick<Overlays, 'register'>;
  /**
   * 별자리 그림의 수: 앱에 실은 장수(정렬 자료의 items.length)와 넣지 않은 장수(excludedCount). 자료가 없으면 둘 다 0.
   * 함수면 열 때마다 읽는다(정렬 자료가 늦게 올 수 있다).
   */
  artCounts: ArtCounts | (() => ArtCounts);
  /** 사용자가 닫았을 때(닫기, Escape) 초점을 돌려줄 곳: "메뉴" 단추. 다른 화면이 밀어낸 때는 옮기지 않는다. */
  returnFocus?: () => void;
}

const TITLE = '자료 출처';
let instanceCount = 0;

function el<K extends 'p' | 'h2' | 'h3' | 'span' | 'code' | 'li' | 'ul'>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function createSourcesScreen(deps: SourcesScreenDeps): SourcesScreen {
  const uid = `ss${++instanceCount}`;
  const root = div('sources-screen');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', TITLE);
  const box = div('ss-box');
  const head = div('ss-head');
  const title = el('h2', 'ss-title', TITLE);
  title.tabIndex = -1;
  const closeBtn = button('ctl-btn ss-close', '닫기');
  head.append(title, closeBtn);
  const scroll = div('ss-scroll');

  const list = el('ul', 'ss-list');
  const toggles: Array<() => void> = []; // 모두 접는 함수
  SOURCES.forEach((s, i) => {
    const li = el('li', 'ss-item');
    const detailsId = `${uid}-d${i}`;
    const more = button('ctl-btn ss-more', '자세히');
    more.setAttribute('aria-label', `${s.nameKo} 자세히`);
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', detailsId);
    const details = div('ss-details');
    details.id = detailsId;
    details.hidden = true;
    const urls = el('ul', 'ss-urls');
    for (const u of s.urls) {
      const item = el('li', 'ss-urls-item');
      item.append(el('code', 'ss-url', u));
      urls.append(item);
    }
    details.append(urls);
    if (s.changesKo) details.append(el('p', 'ss-changes', `바꾼 것: ${s.changesKo}`));
    details.append(el('p', 'ss-checked', `확인한 날: ${s.checked}`));
    const set = (on: boolean) => {
      more.setAttribute('aria-expanded', String(on));
      details.hidden = !on;
    };
    more.addEventListener('click', () => set(more.getAttribute('aria-expanded') !== 'true'));
    toggles.push(() => set(false));
    li.append(el('h3', 'ss-name', s.nameKo), el('p', 'ss-author', `저작자: ${s.author}`), el('p', 'ss-licence', `조건: ${s.licence}`), more, details);
    list.append(li);
  });

  const notes = el('ul', 'ss-notes');
  for (const n of NOTES_KO) notes.append(el('li', 'ss-note', n));
  scroll.append(list, notes);
  // 빠진 그림의 문장: 0 이면 글을 비우고 숨긴다(숨긴 글도 textContent 에 들어가므로 비운다). 열 때마다 다시 맞춘다.
  const excluded = el('p', 'ss-excluded');
  scroll.append(excluded);
  const syncExcluded = () => {
    const { shipped, excluded: n } = typeof deps.artCounts === 'function' ? deps.artCounts() : deps.artCounts;
    excluded.hidden = !(n > 0);
    // 장수만 말한다: 까닭은 저장소의 검토표(tools/constellation-art-review.json)에 있고, 이 화면은 풀이하지 않는다.
    excluded.textContent = n > 0 ? `원본의 별자리 그림 ${shipped + n}장 가운데 ${n}장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.` : '';
  };
  syncExcluded();

  box.append(head, scroll);
  root.append(box);
  deps.container.append(root);

  let isOpen = false;
  let destroyed = false;
  const overlay = deps.overlays.register('sources-screen', 'screen', (reason) => close(reason), { compactBottom: true }); // 도감처럼 아래 판의 날짜 줄을 접어 내용 칸을 넓힌다
  closeBtn.addEventListener('click', () => close('user'));

  function open(): void {
    if (isOpen || destroyed) return;
    isOpen = true;
    for (const collapse of toggles) collapse();
    syncExcluded();
    root.hidden = false;
    scroll.scrollTop = 0;
    overlay.opened();
    title.focus();
  }
  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    root.hidden = true;
    overlay.closed();
    if (reason === 'user') deps.returnFocus?.();
  }
  return {
    open,
    close: () => close('user'),
    isOpen: () => isOpen,
    destroy() {
      if (destroyed) return;
      if (isOpen) {
        isOpen = false;
        root.hidden = true;
        overlay.closed();
      }
      destroyed = true;
      root.remove();
    },
  };
}
