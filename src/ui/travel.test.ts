// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { createConditionStore, initialConditions } from '../state/conditions';
import { createControls } from './controls';
import { travelTo } from './travel';

afterEach(() => document.body.replaceChildren());

describe('travelTo', () => {
  test('stops playback, then changes the place and keeps the instant', () => {
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    const controls = createControls({
      container: document.body,
      store,
      scene: { setOptions: () => {}, setAdaptation: () => {} },
      initialView: { azDeg: 180, altDeg: 35, fovDeg: 70 },
      requestFrame: () => 1,
      cancelFrame: () => {},
      onToggleMap: () => {},
    });
    const night = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('하룻밤 흘려보내기'))!;
    night.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(night.getAttribute('aria-pressed')).toBe('true');
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    const t = store.get().instant.getTime();
    const order: string[] = [];
    const stop = controls.stopPlayback;
    controls.stopPlayback = () => {
      order.push('stop');
      stop();
    };
    const setPlace = store.setPlace;
    store.setPlace = (p) => {
      order.push('setPlace');
      setPlace(p);
    };
    travelTo(sydney, { controls, store });
    expect(order).toEqual(['stop', 'setPlace']);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(store.get().place.id).toBe('sydney');
    expect(store.get().instant.getTime()).toBe(t);
    controls.destroy();
  });
});
