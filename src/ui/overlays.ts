/** screen: 3D 를 덮는 화면(한 번에 하나만 열린다). sheet: 화면이나 3D 위에 뜨는 것(장비 가방, 대상 시트). modal: 뒤의 모든 것을 막는 대화 상자. */
export type OverlayKind = 'screen' | 'sheet' | 'modal';

export interface OverlayHandle {
  opened(): void;
  closed(): void;
}

export interface OverlayOptions {
  /** 이것이 열려 있는 동안 아래 판의 날짜 넘기기 줄을 접는다. */
  compactBottom?: boolean;
  /** 걷기 입력을 멈추는가. 기본은 true(화면은 늘 멈춘다). */
  pausesInput?: boolean;
  /** Escape 로 닫을 때만 부른다. 없으면 close. (예: 시간대 알림에서 Escape 는 "알겠어"와 같다.) */
  onEscape?: () => void;
}

export interface Overlays {
  register(id: string, kind: OverlayKind, close: () => void, options?: OverlayOptions): OverlayHandle;
  isOpen(id?: string): boolean; // id 가 없으면 무엇이든
  anyScreenOpen(): boolean;
  /** 열려 있는 화면이 compactBottom 인가. 앱이 subscribe 로 듣고 controls.setCompact 를 부른다. */
  needsCompactBottom(): boolean;
  /** 가장 위의 것 하나를 닫는다(modal → sheet → screen). 닫았으면 true. Escape 가 부른다. */
  closeTop(): boolean;
  subscribe(listener: () => void): () => void;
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
  close: () => void;
  options: OverlayOptions;
  open: boolean;
}

const KIND_ORDER: OverlayKind[] = ['modal', 'sheet', 'screen'];

/**
 * 어느 화면이 열려 있는지, 3D 그리기와 걷기 입력을 언제 멈추는지, 무엇이 inert 인지, Escape 가 무엇을 닫는지를 한 곳에서 맡는다.
 * 주의: 문서의 Escape 는 날짜 고르기(controls)가 먼저 받아야 하므로 createControls 가 createOverlays 보다 먼저 와야 한다.
 */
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

  function apply(): void {
    const screens = openOf('screen');
    const modals = openOf('modal');
    const wantScene = screens.length === 0;
    const anyPausing = order.some((e) => e.options.pausesInput !== false);
    const input = wantScene && !anyPausing;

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

    if (wantScene !== sceneActive) {
      sceneActive = wantScene;
      deps.setSceneActive(wantScene);
    }
    if (input !== inputActive) {
      inputActive = input;
      deps.setInputActive(input);
    }
    for (const l of [...listeners]) l();
  }

  /** 바깥 콜백이 다시 들어와 열고 닫아도 상태는 가장 바깥에서 한 번만 적용한다. */
  function batch(fn: () => void): void {
    depth++;
    try {
      fn();
    } finally {
      depth--;
    }
    if (depth === 0 && !destroyed) apply();
  }

  /** 콜백이 closed() 를 부르지 않았어도 닫힌 것으로 센다. */
  function forceClose(e: Entry): void {
    if (!e.open) return;
    e.open = false; // 되돌아오는 closed() 가 다시 정리하지 않게 먼저 표시한다.
    order = order.filter((x) => x !== e);
    e.close();
  }

  function closedEntry(e: Entry): void {
    if (!e.open) return;
    batch(() => {
      e.open = false;
      order = order.filter((x) => x !== e);
      // 화면이 닫히면 그 위의 대화 상자도 함께 끝난다.
      if (e.kind === 'screen') for (const m of openOf('modal')) forceClose(m);
    });
  }

  function openedEntry(e: Entry): void {
    if (e.open) return;
    batch(() => {
      e.open = true;
      order.push(e);
      // 먼저 표시한 뒤 다른 화면을 닫아, 갈아 끼우는 동안 3D 가 잠깐 켜지지 않게 한다.
      if (e.kind === 'screen') for (const other of openOf('screen')) if (other !== e) forceClose(other);
      if (e.kind === 'screen') for (const m of openOf('modal')) if (m !== e) forceClose(m);
    });
  }

  const onKey = (ev: KeyboardEvent) => {
    // 날짜 고르기나 다른 곳이 먼저 받은 Escape 는 닫지 않는다.
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    if (closeTop()) ev.preventDefault();
  };
  const doc = deps.container.ownerDocument;
  doc.addEventListener('keydown', onKey);

  function closeTop(): boolean {
    for (const kind of KIND_ORDER) {
      const e = openOf(kind).at(-1);
      if (!e) continue;
      batch(() => (e.options.onEscape ?? e.close)());
      return true;
    }
    return false;
  }

  return {
    register(id, kind, close, options = {}) {
      const e: Entry = { id, kind, close, options, open: false };
      entries.set(id, e);
      return { opened: () => openedEntry(e), closed: () => closedEntry(e) };
    },
    isOpen: (id) => (id === undefined ? order.length > 0 : entries.get(id)?.open === true),
    anyScreenOpen: () => openOf('screen').length > 0,
    needsCompactBottom: () => order.some((e) => e.options.compactBottom === true),
    closeTop,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      doc.removeEventListener('keydown', onKey);
      for (const el of owned) el.removeAttribute('inert');
      owned.clear();
      listeners.clear();
    },
  };
}
