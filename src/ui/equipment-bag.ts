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
 */

export interface EquipmentBag {
  open(): void;
  /** 사용자가 닫은 것으로 친다: 초점이 단추로 돌아간다. */
  close(): void;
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

  const root = div('ctl-panel equipment-bag');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '장비 가방');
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
    b.addEventListener('click', () => store.setEquipment(r.equipment));
    return b;
  });
  list.append(...rowButtons);
  const eyepieces = div('eb-eyepieces');
  eyepieces.setAttribute('role', 'group');
  eyepieces.setAttribute('aria-label', '접안렌즈');
  eyepieces.hidden = true;
  scroll.append(list, eyepieces);
  const closeBtn = button('ctl-btn eb-close', '닫기');
  root.append(scroll, closeBtn);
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
          b.addEventListener('click', () => store.setEquipment(eq));
          return b;
        }),
      );
    }
    for (const b of eyepieces.querySelectorAll<HTMLElement>('.eb-eyepiece')) {
      b.setAttribute('aria-pressed', String(b.dataset.eyepieceId === e.eyepieceId));
    }
  }

  function render(): void {
    const e = store.get().equipment;
    ROWS.forEach((r, i) => rowButtons[i].setAttribute('aria-pressed', String(r.matches(e))));
    renderEyepieces(e);
  }

  /** 조율자가 닫을 때도, 우리가 닫을 때도 지나는 곳. 초점은 사용자가 닫았을 때만 단추로 돌린다. */
  function hide(reason: CloseReason): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    if (reason === 'user') deps.anchor()?.focus();
  }

  const unsubscribe = store.subscribe((_c, changed) => {
    if (changed.equipment && open) render();
  });

  closeBtn.addEventListener('click', () => api.close());

  const api: EquipmentBag = {
    open() {
      if (open) return;
      open = true;
      render();
      root.hidden = false;
      handle.opened();
      // 열면 단추들 쪽으로 초점을 옮긴다: 지금 장비의 단추.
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
      if (open) {
        open = false;
        handle.closed();
      }
      root.remove();
    },
  };
  return api;
}
