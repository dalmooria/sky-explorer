/**
 * 화면 조율자: 어느 화면이 열려 있는지, 3D 그리기와 걷기 입력을 멈추는 때, inert, Escape 를 한 곳에서 맡는다.
 *
 * 규약
 * - screen: 3D 를 덮는 화면. 한 번에 하나만 열린다(둘째가 열리면 첫째는 'replaced' 로 닫힌다).
 * - sheet: 3D 나 화면 위에 뜨는 것. modal: 뒤의 모든 것을 막는 대화 상자.
 * - sheet 와 modal 은 열릴 때 밑에 있던 바탕(3D, 또는 그때 열려 있던 화면)에 속한다.
 *   열린 화면이 바뀌면(화면이 열리거나 닫히거나 갈아 끼워지면) 열려 있는 sheet 와 modal 은 모두 'parent' 로 닫힌다.
 * - modal 이 열리면 그때 열려 있던 sheet 는 모두 'parent' 로 닫힌다(modal 이 sheet 의 바탕이 되는 셈이라, sheet 가 대화 상자 위에 남지 않는다). modal 이 닫혀도 sheet 는 다시 열리지 않는다.
 * - 그리기(setSceneActive)는 화면이 하나라도 열려 있으면 멈춘다.
 *   걷기 입력(setInputActive)은 입력을 멈추는 것이 하나라도 열려 있으면 멈춘다:
 *   화면과 modal 은 늘, sheet 는 pausesInput 이 false 가 아닐 때. 두 콜백은 값이 실제로 바뀔 때만 불린다.
 * - 앱의 쓰임: sheet 는 걷기(키보드와 가상 스틱)만 멈춘다. 포인터 시선 끌기와 하늘 누르기는 sheet 아래에서도 이어지고, 화면과 modal 은 포인터 입력도 모두 막는다.
 * - 조율자가 닫을 때(Escape, 갈아 끼움, 부모가 닫힘, destroy)는 close 콜백을 부른 뒤 스스로도 닫힌 것으로 센다:
 *   콜백이 handle.closed() 를 잊어도, 던져도 상태는 맞다. 던진 오류는 console.error 로 남기고 나머지를 계속 닫는다.
 * - Escape 는 modal → sheet → screen 순으로 하나만 닫는다. 이미 처리된(defaultPrevented) Escape 와 한글 조합 중인 Escape 는 무시한다.
 */
/** screen: 3D 를 덮는 화면(한 번에 하나만 열린다). sheet: 화면이나 3D 위에 뜨는 것(장비 가방, 대상 시트). modal: 뒤의 모든 것을 막는 대화 상자. */
export type OverlayKind = 'screen' | 'sheet' | 'modal';

/** user: 사용자가 닫았다(Escape 포함). replaced: 다른 화면이 열려 밀려났다. parent: 속해 있던 바탕이 바뀌었거나 조율자가 끝났다. */
export type CloseReason = 'user' | 'replaced' | 'parent';

export interface OverlayHandle {
  opened(): void;
  closed(): void;
}

export interface OverlayOptions {
  /** 이것이 열려 있는 동안 아래 판의 날짜 넘기기 줄을 접는다. */
  compactBottom?: boolean;
  /** sheet 가 걷기 입력을 멈추는가. 기본은 true. 화면과 modal 은 늘 멈춘다. */
  pausesInput?: boolean;
  /** Escape 로 닫을 때만 부른다. 없으면 close('user'). (예: 시간대 알림에서 Escape 는 "알겠어"와 같다.) 부른 뒤에는 닫힌 것으로 센다. */
  onEscape?: () => void;
}

export interface Overlays {
  /** 같은 id 를 두 번 등록하면 오류. */
  register(id: string, kind: OverlayKind, close: (reason: CloseReason) => void, options?: OverlayOptions): OverlayHandle;
  isOpen(id?: string): boolean; // id 가 없으면 무엇이든
  anyScreenOpen(): boolean;
  anyModalOpen(): boolean;
  /** 걷기 입력이 멈춰 있어야 하는가(setInputActive 와 같은 식). */
  inputPaused(): boolean;
  /** 열려 있는 것이 compactBottom 인가. 앱이 subscribe 로 듣고 controls.setCompact 를 부른다. */
  needsCompactBottom(): boolean;
  /** 가장 위의 것 하나를 닫는다(modal → sheet → screen). 닫았으면 true. Escape 가 부른다. */
  closeTop(): boolean;
  subscribe(listener: () => void): () => void;
  /** 열려 있는 것을 모두 닫고('parent'), 붙인 inert 를 떼고, 그리기와 입력을 되돌리고, 듣는 것을 끊는다. */
  destroy(): void;
}

export interface OverlaysDeps {
  container: HTMLElement;
  /** 3D 그리기와 걷기 입력을 켜고 끈다. 화면이 하나라도 열려 있으면 false. */
  setSceneActive: (active: boolean) => void;
  /** 걷기 입력만 켜고 끈다. 화면, sheet 나 modal 이 열려 있어도 false. */
  setInputActive: (active: boolean) => void;
  /** 화면이 열려 있을 때 inert 로 둘 것(위 오른쪽 판, HUD). modal 이 열려 있으면 위 왼쪽 판과 아래 판도. */
  coveredByScreen: () => HTMLElement[];
  coveredByModal: () => HTMLElement[];
}

interface Entry {
  id: string;
  kind: OverlayKind;
  close: (reason: CloseReason) => void;
  options: OverlayOptions;
  open: boolean;
}

const KIND_ORDER: OverlayKind[] = ['modal', 'sheet', 'screen'];

/** 주의: 문서의 Escape 는 날짜 고르기(controls)가 먼저 받아야 하므로 createControls 가 createOverlays 보다 먼저 와야 한다. */
export function createOverlays(deps: OverlaysDeps): Overlays {
  const entries = new Map<string, Entry>();
  /** 연 순서(오래된 것이 앞). */
  let order: Entry[] = [];
  const listeners = new Set<() => void>();
  /** 우리가 inert 로 만든 것만 기억한다: 이미 다른 이유로 inert 인 요소는 건드리지 않는다. */
  const owned = new Set<HTMLElement>();
  let sceneActive = true;
  let inputActive = true;
  let depth = 0;
  let destroyed = false;

  const openOf = (kind: OverlayKind) => order.filter((e) => e.kind === kind);
  const pausesInput = (e: Entry) => e.kind !== 'sheet' || e.options.pausesInput !== false;
  const inputPaused = () => order.some(pausesInput);

  /** inert 만 맞춘다. 닫기 콜백이 불리기 전에도 불러, 콜백 안에서 초점을 옮길 수 있게 한다(inert 인 요소는 초점을 받지 못한다). */
  function applyInert(): void {
    const screens = openOf('screen');
    const modals = openOf('modal');
    const desired = new Set<HTMLElement>();
    if (screens.length || modals.length) for (const el of deps.coveredByScreen()) desired.add(el);
    if (modals.length) for (const el of deps.coveredByModal()) desired.add(el);
    for (const el of [...owned]) {
      if (!desired.has(el)) {
        el.removeAttribute('inert');
        owned.delete(el);
      }
    }
    for (const el of desired) {
      if (!owned.has(el) && !el.hasAttribute('inert')) {
        el.setAttribute('inert', '');
        owned.add(el);
      }
    }
  }

  function apply(): void {
    const screens = openOf('screen');
    const wantScene = screens.length === 0;
    const wantInput = !inputPaused();
    applyInert();

    if (wantScene !== sceneActive) {
      sceneActive = wantScene;
      deps.setSceneActive(wantScene);
    }
    if (wantInput !== inputActive) {
      inputActive = wantInput;
      deps.setInputActive(wantInput);
    }
    for (const l of [...listeners]) l();
  }

  /** 바깥 콜백이 다시 들어와 열고 닫아도, 어떤 콜백이 던져도, 상태는 가장 바깥에서 한 번 적용한다. */
  function batch(fn: () => void): void {
    depth++;
    try {
      fn();
    } finally {
      depth--;
      if (depth === 0 && !destroyed) apply();
    }
  }

  /** 닫힌 것으로 먼저 표시하고 콜백을 부른다: 콜백이 closed() 를 잊거나 던져도 상태는 맞다. */
  function end(e: Entry, reason: CloseReason, call?: () => void): void {
    if (!e.open) return;
    e.open = false;
    order = order.filter((x) => x !== e);
    if (!destroyed) applyInert();
    try {
      (call ?? (() => e.close(reason)))();
    } catch (err) {
      console.error(`overlay "${e.id}" close failed`, err);
    }
    if (e.kind === 'screen') closeDependents();
  }

  /** 열린 화면이 바뀌었으니 그 바탕에 속했던 sheet 와 modal 은 끝난다. */
  function closeDependents(): void {
    for (const x of [...order].reverse()) if (x.kind !== 'screen') end(x, 'parent');
  }

  function openedEntry(e: Entry): void {
    if (e.open) return;
    batch(() => {
      e.open = true;
      order.push(e);
      // 먼저 표시한 뒤 다른 화면을 닫아, 갈아 끼우는 동안 3D 가 잠깐 켜지지 않게 한다.
      if (e.kind === 'screen') {
        for (const other of openOf('screen')) if (other !== e) end(other, 'replaced');
        closeDependents();
      }
      // modal 은 열려 있던 sheet 를 모두 닫는다(대화 상자 위에 sheet 가 남지 않게).
      if (e.kind === 'modal') for (const x of [...order]) if (x.kind === 'sheet') end(x, 'parent');
    });
  }

  function closedEntry(e: Entry): void {
    if (!e.open) return;
    batch(() => {
      e.open = false;
      order = order.filter((x) => x !== e);
      if (e.kind === 'screen') closeDependents();
    });
  }

  function closeTop(): boolean {
    for (const kind of KIND_ORDER) {
      const e = openOf(kind).at(-1);
      if (!e) continue;
      const escape = e.options.onEscape;
      batch(() => end(e, 'user', escape));
      return true;
    }
    return false;
  }

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    // 한글 조합을 취소하는 Escape 는 닫지 않는다.
    if (ev.isComposing || ev.keyCode === 229) return;
    if (closeTop()) ev.preventDefault();
  };
  const doc = deps.container.ownerDocument;
  doc.addEventListener('keydown', onKey);

  return {
    register(id, kind, close, options = {}) {
      if (entries.has(id)) throw new Error(`overlay "${id}" is already registered`);
      const e: Entry = { id, kind, close, options, open: false };
      entries.set(id, e);
      return { opened: () => openedEntry(e), closed: () => closedEntry(e) };
    },
    isOpen: (id) => (id === undefined ? order.length > 0 : entries.get(id)?.open === true),
    anyScreenOpen: () => openOf('screen').length > 0,
    anyModalOpen: () => openOf('modal').length > 0,
    inputPaused,
    needsCompactBottom: () => order.some((e) => e.options.compactBottom === true),
    closeTop,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      batch(() => {
        for (const e of [...order].reverse()) end(e, 'parent');
      });
      destroyed = true;
      doc.removeEventListener('keydown', onKey);
      for (const el of owned) el.removeAttribute('inert');
      owned.clear();
      listeners.clear();
    },
  };
}
