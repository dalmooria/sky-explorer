import type { Place } from '../astro/types';
import type { ConditionStore } from '../state/conditions';
import type { Controls } from './controls';

/** 다른 도시로 간다(P18): 흘려보내기를 먼저 멈추고 장소를 바꾼다. 순간은 그대로 둔다. */
export function travelTo(place: Place, deps: { controls: Pick<Controls, 'stopPlayback'>; store: Pick<ConditionStore, 'setPlace'> }): void {
  deps.controls.stopPlayback();
  deps.store.setPlace(place);
}
