import type { Place } from '../astro/types';
import type { requestMyLocation } from '../location/my-location';
import { openMyLocationDialog } from './my-location-dialog';
import type { Overlays } from './overlays';

/**
 * 위치 대화 상자 하나의 수명을 맡는다: 이미 열려 있으면 다시 열지 않는다.
 * 지도가 닫힐 때 대화 상자를 닫고, 뒤의 판을 막고, Escape 를 듣는 일은 화면 조율자가 한다. 여기서는 조율자에 'modal' 로 등록만 한다.
 */
export function createMyLocationSession(deps: {
  host: () => HTMLElement | null;
  returnFocus: () => HTMLElement | null;
  request: () => ReturnType<typeof requestMyLocation>;
  onPlace: (place: Place) => void;
  onChooseCity: () => void;
  overlays: Pick<Overlays, 'register'>;
}): { open(): void; close(): void; isOpen(): boolean } {
  let dialog: { close(): void; escape(): void } | null = null;
  const overlay = deps.overlays.register(
    'my-location',
    'modal',
    () => dialog?.close(), // 어떤 이유로든 밖에서 닫는 것은 그냥 닫기(고른 장소를 받지 않는다)
    // 시간대 알림에서 Escape 는 "알겠어"와 같다. 지도가 닫혀서 끝나는 것은 그냥 닫기다.
    { onEscape: () => dialog?.escape() },
  );
  return {
    open() {
      if (dialog) return;
      const container = deps.host();
      if (!container) return;
      const mine: { close(): void; escape(): void } = openMyLocationDialog({
        container,
        returnFocus: deps.returnFocus(),
        request: deps.request,
        onPlace: deps.onPlace,
        onChooseCity: deps.onChooseCity,
        onClosed: () => {
          if (dialog === mine) dialog = null;
          overlay.closed();
        },
      });
      dialog = mine;
      overlay.opened();
    },
    close() {
      dialog?.close();
    },
    isOpen: () => dialog !== null,
  };
}
