import type { Overlays } from './overlays';

/** 이 순서가 우선순위: 켜진 것 중 앞의 하나만 보인다. */
export type ActivityId = 'compare' | 'mission' | 'guide';
const ORDER: readonly ActivityId[] = ['compare', 'mission', 'guide'];

export interface ActivityBar {
  /** 그 활동의 자리. 한 번 만들어 같은 것을 돌려준다: 안은 부르는 쪽이 채운다. */
  slot(id: ActivityId): HTMLElement;
  setActive(id: ActivityId, on: boolean): void;
  destroy(): void;
}

/**
 * 아래 판 위 받침의 한 줄. 스스로는 내용이 없고, 비교·미션·첫 안내가 차례로 자기 자리를 채운다.
 * 켜진 것이 없거나 화면·대화 상자가 열려 있으면 줄 전체가 숨는다(hidden).
 * 줄의 높이는 글 두 줄까지(activity-bar.css): 안의 배치는 부르는 쪽이 정한다.
 */
export function createActivityBar(deps: { host: HTMLElement; overlays: Pick<Overlays, 'anyScreenOpen' | 'anyModalOpen' | 'subscribe'> }): ActivityBar {
  const { host, overlays } = deps;
  // ctl-panel: 받침 안에서 누름을 받고, 하늘 이름표가 이 판 밑으로 비쳐 보이지 않게 한다.
  const row = document.createElement('div');
  row.className = 'ctl-panel activity-bar';
  row.hidden = true;
  const slots = new Map<ActivityId, HTMLElement>();
  for (const id of ORDER) {
    const s = document.createElement('div');
    s.className = `activity-slot activity-${id}`;
    s.hidden = true;
    slots.set(id, s);
    row.append(s);
  }
  host.prepend(row); // 받침의 가장 위 줄: "밤으로 가기"와 "망원경 보기" 위

  const active = new Set<ActivityId>();
  function render(): void {
    const shown = ORDER.find((id) => active.has(id)) ?? null;
    for (const [id, s] of slots) {
      const hidden = id !== shown;
      if (s.hidden !== hidden) s.hidden = hidden;
    }
    const hideRow = shown === null || overlays.anyScreenOpen() || overlays.anyModalOpen();
    if (row.hidden !== hideRow) row.hidden = hideRow;
  }
  const unsubscribe = overlays.subscribe(render);

  return {
    slot: (id) => slots.get(id)!,
    setActive(id, on) {
      if (active.has(id) === on) return;
      if (on) active.add(id);
      else active.delete(id);
      render();
    },
    destroy() {
      unsubscribe();
      row.remove();
    },
  };
}
