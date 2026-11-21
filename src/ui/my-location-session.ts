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
}): { open(): void; close(): void; isOpen(): boolean } {
  let handle: { close(): void } | null = null;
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
        },
      });
      handle = mine;
    },
    close() {
      handle?.close();
      handle = null;
    },
    isOpen: () => handle !== null,
  };
}
