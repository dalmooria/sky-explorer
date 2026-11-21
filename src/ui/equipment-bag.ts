import {
  BINOCULARS,
  NAKED_EYE,
  SCOPES,
  defaultEquipmentFor,
  eyepiecesFor,
  type Equipment,
} from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import type { ConditionStore } from '../state/conditions';
import { button, div } from './dom';
import type { CloseReason, Overlays } from './overlays';

/**
 * 장비 가방: 맨눈, 쌍안경, 망원경 넷 중 하나를 고르고, 망원경이면 접안렌즈도 고른다.
 * 위 왼쪽 판 아래에 뜨는 `.ctl-panel` 시트다. 고른 뒤에도 열려 있다(여러 개를 써 볼 수 있게).
 * 닫는 길은 "닫기", Escape(조율자), 화면이 바뀔 때('parent')다. 바깥을 눌러 닫는 처리는 하지 않는다: 하늘 누르기와 겹친다.
 * 장비 단추 여섯은 다시 만들지 않고 aria-pressed 만 바꾼다. 접안렌즈 줄만 장비에 따라 다시 채운다.
 *
 * 고르기 방식(pick): 같은 시트로 장비 하나를 고르게만 한다. 누른 것은 시트 안의 임시 값만 바꾸고 조건 저장소와 저장된 장비는 건드리지 않는다.
 * 확인 단추로만 onPick 을 부른다. "닫기", Escape, 조율자가 닫는 것(다른 화면, 대화 상자)은 onCancel 을 부른다. 둘 중 하나가, 한 번만 불린다.
 */

export interface EquipmentPickOptions {
  /** 처음 골라 둔 장비. */
  initial: Equipment;
  /** 시트의 제목(머리글이자 접근 가능한 이름). */
  title: string;
  /** 확인 단추의 글. */
  confirmText: string;
  /**
   * 확인 단추를 눌렀을 때 고른 장비로 한 번 부른다. 아무것도 돌려주지 않으면 고르기가 끝나고 시트가 닫힌다(onCancel 은 부르지 않는다).
   * 글(string)을 돌려주면 거절이다: 그 글을 시트 안의 알림(role=status)에 보이고, 시트는 열려 있고 고르기도 이어진다.
   * onPick 안에서 다른 화면이 열려 조율자가 시트를 닫아도 취소로 치지 않는다.
   */
  onPick(equipment: Equipment): string | void;
  /** 확인 없이 끝났을 때(닫기, Escape, 조율자가 닫음, 다른 pick, destroy) 한 번 부른다. */
  onCancel(): void;
  /** 사용자가 닫았을 때 초점을 돌려줄 곳. 없으면 장비 단추(anchor). */
  returnFocus?: () => HTMLElement | null;
}

export interface EquipmentBag {
  open(): void;
  /** 사용자가 닫은 것으로 친다: 초점이 단추로 돌아간다. */
  close(): void;
  /** 고르기 방식으로 연다. 이미 고르기가 열려 있으면 앞의 것은 취소(onCancel)로 끝내고 새로 연다. */
  pick(opts: EquipmentPickOptions): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface EquipmentBagDeps {
  container: HTMLElement;
  store: ConditionStore;
  overlays: Pick<Overlays, 'register'>;
  /** 장비 단추(초점을 돌려줄 곳). 위 왼쪽 판이 만든다. */
  anchor: () => HTMLElement | null;
}

interface Row {
  name: string;
  description: string;
  equipment: Equipment;
  /** 이 줄이 가리키는 장비인가(망원경은 접안렌즈와 상관없이 같은 망원경이면 참). */
  matches: (e: Equipment) => boolean;
}

/** 장비 id 별 한 줄 설명. 장비가 늘면 여기도 더한다(없으면 시험이 실패한다). */
const DESCRIPTIONS: Readonly<Record<string, string>> = {
  'cometron-7x50': '렌즈 지름 50mm, 7배로 넓게 보여.',
  'astromaster-70az': '렌즈 지름 70mm 굴절 망원경',
  'starsense-130': '거울 지름 130mm 반사 망원경',
  'starsense-8': '거울 지름 203mm 반사 망원경',
  'nexstar-5se': '거울 지름 125mm 복합 망원경',
};

const ROWS: readonly Row[] = [
  { name: '맨눈', description: '아무 장비 없이 눈으로 봐.', equipment: NAKED_EYE, matches: (e) => e.kind === 'eye' },
  ...BINOCULARS.map(
    (b): Row => ({
      name: b.shortKo,
      description: DESCRIPTIONS[b.id] ?? '',
      equipment: { kind: 'binocular', binocularId: b.id },
      matches: (e) => e.kind === 'binocular' && e.binocularId === b.id,
    }),
  ),
  ...SCOPES.map(
    (s): Row => ({
      name: s.nameKo,
      description: DESCRIPTIONS[s.id] ?? '',
      equipment: defaultEquipmentFor(s.id),
      matches: (e) => e.kind === 'scope' && e.scopeId === s.id,
    }),
  ),
];

export function createEquipmentBag(deps: EquipmentBagDeps): EquipmentBag {
  const { container, store } = deps;

  /** 고르기 중이면 그 상태. selection 은 시트 안의 임시 값이다. */
  interface PickSession { opts: EquipmentPickOptions; selection: Equipment; confirming: boolean }
  let session: PickSession | null = null;
  const current = (): Equipment => session?.selection ?? store.get().equipment;
  /** 누른 장비를 반영한다: 고르기 중이면 임시 값만, 아니면 조건 저장소. */
  function choose(e: Equipment): void {
    if (session) {
      session.selection = e;
      setNotice('');
      render();
    } else {
      store.setEquipment(e);
    }
  }

  const root = div('ctl-panel equipment-bag');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '장비 가방');
  const titleEl = document.createElement('h2');
  titleEl.className = 'eb-title';
  titleEl.hidden = true;
  const scroll = div('eb-scroll');
  const list = div('eb-list');
  const rowButtons = ROWS.map((r) => {
    const b = button('ctl-btn eb-item', '');
    const name = document.createElement('span');
    name.className = 'eb-name';
    name.textContent = r.name;
    const desc = document.createElement('span');
    desc.className = 'eb-desc';
    desc.textContent = r.description;
    b.append(name, desc);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      // 고르기 중에 이미 고른 망원경을 다시 누르면 접안렌즈를 그대로 둔다.
      choose(session && r.matches(session.selection) ? session.selection : r.equipment);
    });
    return b;
  });
  list.append(...rowButtons);
  const eyepieces = div('eb-eyepieces');
  eyepieces.setAttribute('role', 'group');
  eyepieces.setAttribute('aria-label', '접안렌즈');
  eyepieces.hidden = true;
  scroll.append(list, eyepieces);
  // 알림 영역은 늘 그려 두고 안쪽 상자만 켜고 끈다(읽어 주는 장치가 새 글을 알리려면 그래야 한다).
  const noticeWrap = div('eb-notice-wrap');
  noticeWrap.setAttribute('role', 'status');
  noticeWrap.setAttribute('aria-live', 'polite');
  const noticeEl = document.createElement('p');
  noticeEl.className = 'eb-notice';
  noticeEl.hidden = true;
  noticeWrap.append(noticeEl);
  const confirmBtn = button('ctl-btn eb-confirm', '');
  confirmBtn.hidden = true;
  const closeBtn = button('ctl-btn eb-close', '닫기');
  // 확인과 닫기는 한 줄에 둔다: 낮은 화면에서 목록이 칸을 잃지 않게.
  const footer = div('eb-footer');
  footer.append(confirmBtn, closeBtn);
  root.append(titleEl, scroll, noticeWrap, footer);
  container.append(root);

  let open = false;
  let eyepieceKey = '';

  const handle = deps.overlays.register('equipment-bag', 'sheet', (reason) => hide(reason));

  function renderEyepieces(e: Equipment): void {
    if (e.kind !== 'scope') {
      eyepieceKey = '';
      eyepieces.hidden = true;
      eyepieces.replaceChildren();
      return;
    }
    eyepieces.hidden = false;
    if (eyepieceKey !== e.scopeId) {
      eyepieceKey = e.scopeId;
      eyepieces.replaceChildren(
        ...eyepiecesFor(e.scopeId).map((ep) => {
          const eq: Equipment = { kind: 'scope', scopeId: e.scopeId, eyepieceId: ep.id };
          const b = button('ctl-btn eb-eyepiece', `${ep.nameKo} · ${Math.round(opticsOf(eq).magnification)}배`);
          b.dataset.eyepieceId = ep.id;
          b.addEventListener('click', () => choose(eq));
          return b;
        }),
      );
    }
    for (const b of eyepieces.querySelectorAll<HTMLElement>('.eb-eyepiece')) {
      b.setAttribute('aria-pressed', String(b.dataset.eyepieceId === e.eyepieceId));
    }
  }

  function setNotice(text: string): void {
    noticeEl.textContent = text;
    noticeEl.hidden = text === '';
  }

  function render(): void {
    const e = current();
    ROWS.forEach((r, i) => rowButtons[i].setAttribute('aria-pressed', String(r.matches(e))));
    renderEyepieces(e);
  }

  /** 조율자가 닫을 때도, 우리가 닫을 때도 지나는 곳. 초점은 사용자가 닫았을 때만 단추로 돌린다. */
  function hide(reason: CloseReason): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    const ended = session;
    // 고르기 중에 닫히면 취소다. 확인 중(onPick 안)에 닫힌 것은 취소가 아니다.
    const cancelled = ended !== null && !ended.confirming ? ended : null;
    if (ended) endSession();
    if (reason === 'user') (ended?.opts.returnFocus?.() ?? deps.anchor())?.focus();
    cancelled?.opts.onCancel();
  }

  /** 고르기 상태를 걷고 보통 방식의 겉모습으로 되돌린다. */
  function endSession(): void {
    session = null;
    root.classList.remove('is-pick');
    titleEl.hidden = true;
    titleEl.textContent = '';
    confirmBtn.hidden = true;
    root.setAttribute('aria-label', '장비 가방');
    setNotice('');
  }

  confirmBtn.addEventListener('click', () => {
    const s = session;
    if (!s || s.confirming) return;
    s.confirming = true;
    let result: string | void;
    try {
      result = s.opts.onPick(s.selection);
    } catch (err) {
      s.confirming = false;
      throw err;
    }
    if (typeof result === 'string') {
      s.confirming = false;
      if (session === s) setNotice(result);
      return;
    }
    // onPick 안에서 시트가 닫혔거나 새 고르기가 시작됐으면 그대로 둔다(확인한 고르기는 onPick 만 받는다).
    if (session !== s) return;
    // 끝났다: 초점은 옮기지 않는다(onPick 이 연 화면이나 앱이 정한다).
    if (open) {
      endSession();
      hide('parent');
      handle.closed();
    }
  });

  const unsubscribe = store.subscribe((_c, changed) => {
    if (changed.equipment && open && !session) render();
  });

  closeBtn.addEventListener('click', () => api.close());

  const api: EquipmentBag = {
    open() {
      if (open && session) {
        // 고르기가 열려 있는데 보통 방식으로 열라고 하면: 고르기를 취소로 끝내고 보통 방식을 보인다.
        const cancelled = session;
        endSession();
        cancelled.opts.onCancel();
        render();
        return;
      }
      if (open) return;
      open = true;
      render();
      root.hidden = false;
      handle.opened();
      // 열면 단추들 쪽으로 초점을 옮긴다: 지금 장비의 단추.
      (rowButtons.find((b) => b.getAttribute('aria-pressed') === 'true') ?? rowButtons[0]).focus();
    },
    pick(opts) {
      if (session) {
        const first = session;
        endSession();
        // 확인 중(onPick 안)인 고르기는 onPick 을 받았으니 취소로 치지 않는다.
        if (!first.confirming) first.opts.onCancel();
      }
      session = { opts, selection: opts.initial, confirming: false };
      root.classList.add('is-pick');
      titleEl.textContent = opts.title;
      titleEl.hidden = false;
      confirmBtn.textContent = opts.confirmText;
      confirmBtn.hidden = false;
      root.setAttribute('aria-label', opts.title);
      setNotice('');
      eyepieceKey = '';
      render();
      if (!open) {
        open = true;
        root.hidden = false;
        handle.opened();
      }
      (rowButtons.find((b) => b.getAttribute('aria-pressed') === 'true') ?? rowButtons[0]).focus();
    },
    close() {
      if (!open) return;
      hide('user');
      handle.closed();
    },
    isOpen: () => open,
    destroy() {
      unsubscribe();
      const cancelled = session && !session.confirming ? session : null;
      if (session) endSession();
      if (open) {
        open = false;
        handle.closed();
      }
      cancelled?.opts.onCancel();
      root.remove();
    },
  };
  return api;
}
