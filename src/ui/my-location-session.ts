import type { Place } from '../astro/types';
import type { requestMyLocation } from '../location/my-location';
import { openMyLocationDialog } from './my-location-dialog';

/**
 * 위치 대화 상자 하나의 수명을 맡는다: 이미 열려 있으면 다시 열지 않고,
 * 지도가 닫히면(`close`) 대화 상자도 함께 닫아 늦게 온 답을 쓰지 않는다.
 */
export function createMyLocationSession(deps: {
  host: () => HTMLElement | null;
  returnFocus: () => HTMLElement | null;
  request: () => ReturnType<typeof requestMyLocation>;
  onPlace: (place: Place) => void;
  onChooseCity: () => void;
  /** 대화 상자가 열려 있는 동안 눌리지 않게 inert 로 둘 요소들(대화 상자 밖의 조작 판). */
  inertTargets?: () => Iterable<HTMLElement>;
}): { open(): void; close(): void; isOpen(): boolean } {
  let handle: { close(): void } | null = null;
  /** 우리가 inert 로 만든 것만 기억한다: 이미 다른 이유로 inert 인 요소는 건드리지 않는다. */
  let inerted: HTMLElement[] = [];
  const release = () => {
    for (const el of inerted) el.removeAttribute('inert');
    inerted = [];
  };
  return {
    open() {
      if (handle) return;
      const container = deps.host();
      if (!container) return;
      const mine: { close(): void } = openMyLocationDialog({
        container,
        returnFocus: deps.returnFocus(),
        request: deps.request,
        onPlace: deps.onPlace,
        onChooseCity: deps.onChooseCity,
        onClosed: () => {
          if (handle === mine) handle = null;
          release();
        },
      });
      handle = mine;
      // aria-modal 대로 진짜 모달로: 밖의 판은 눌리지도, 탭으로 닿지도 않는다.
      for (const el of deps.inertTargets?.() ?? []) {
        if (!el.hasAttribute('inert')) {
          el.setAttribute('inert', '');
          inerted.push(el);
        }
      }
    },
    close() {
      handle?.close();
      handle = null;
    },
    isOpen: () => handle !== null,
  };
}
