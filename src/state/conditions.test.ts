import { describe, expect, test, vi } from 'vitest';
import { PLACES } from '../data/places';
import { instantToLocal } from '../time/zoned';
import { createConditionStore, initialConditions } from './conditions';

const seoul = PLACES[0];
const sydney = PLACES.find((p) => p.id === 'sydney')!;

describe('initialConditions', () => {
  test('Seoul, today at 21:00 local', () => {
    const c = initialConditions(new Date('2026-11-20T03:00:00Z'));
    expect(c.place.id).toBe('seoul');
    expect(c.instant.toISOString()).toBe('2026-11-20T12:00:00.000Z');
  });
  test('uses the given place when one is passed', () => {
    const c = initialConditions(new Date('2026-11-20T03:00:00Z'), sydney);
    expect(c.place.id).toBe('sydney');
    expect(instantToLocal(sydney.timeZone, c.instant)).toMatchObject({ day: 20, hour: 21, minute: 0 });
  });
});

describe('createConditionStore', () => {
  test('setPlace keeps the instant', () => {
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    const before = store.get().instant.getTime();
    store.setPlace(sydney);
    expect(store.get().place.id).toBe('sydney');
    expect(store.get().instant.getTime()).toBe(before);
  });
  test('setInstant clamps to 2100-12-31 23:59 local', () => {
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    store.setInstant(new Date('2200-06-01T00:00:00Z'));
    expect(instantToLocal(seoul.timeZone, store.get().instant)).toEqual({ year: 2100, month: 12, day: 31, hour: 23, minute: 59 });
  });
  test('setInstant clamps to 1900-01-01 00:00 local', () => {
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    store.setInstant(new Date('1800-01-01T00:00:00Z'));
    expect(instantToLocal(seoul.timeZone, store.get().instant)).toEqual({ year: 1900, month: 1, day: 1, hour: 0, minute: 0 });
  });
  test('setPlace clamps when the instant is outside the new local range', () => {
    // 2100-12-31 23:59 Seoul is already 2101-01-01 in Sydney.
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    store.setInstant(new Date('2200-01-01T00:00:00Z'));
    store.setPlace(sydney);
    expect(instantToLocal(sydney.timeZone, store.get().instant)).toEqual({ year: 2100, month: 12, day: 31, hour: 23, minute: 59 });
  });
  test('subscribe notifies, and the returned function unsubscribes', () => {
    const store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.setPlace(sydney);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0].place.id).toBe('sydney');
    off();
    store.setInstant(new Date('2026-12-01T00:00:00Z'));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
