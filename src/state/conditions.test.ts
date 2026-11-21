import { describe, expect, test, vi } from 'vitest';
import { PLACES } from '../data/places';
import { NAKED_EYE, type Equipment } from '../optics/equipment';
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

describe('equipment and target', () => {
  const make = () => createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
  const scope: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };

  test('defaults: naked eye, no target', () => {
    expect(make().get()).toMatchObject({ equipment: { kind: 'eye' }, targetId: null });
  });
  test('initial equipment and target are used; invalid ones fall back', () => {
    const base = initialConditions(new Date('2026-11-20T03:00:00Z'));
    expect(createConditionStore({ ...base, equipment: scope, targetId: 'moon' }).get()).toMatchObject({ equipment: scope, targetId: 'moon' });
    const bad = createConditionStore({ ...base, equipment: { kind: 'scope', scopeId: 'x', eyepieceId: 'y' } as Equipment, targetId: 'sun' });
    expect(bad.get()).toMatchObject({ equipment: { kind: 'eye' }, targetId: null });
  });
  test('setEquipment changes only equipment and reports it', () => {
    const store = make();
    const { place, instant } = store.get();
    const fn = vi.fn();
    store.subscribe(fn);
    store.setEquipment(scope);
    expect(store.get().equipment).toEqual(scope);
    expect(store.get().place).toBe(place);
    expect(store.get().instant).toBe(instant);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1]).toEqual({ place: false, instant: false, equipment: true, target: false });
  });
  test('setEquipment with an equal value does not notify; invalid is ignored', () => {
    const store = make();
    store.setEquipment(scope);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setEquipment({ ...scope });
    store.setEquipment({ kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'astromaster-20mm' });
    store.setEquipment({ kind: 'nope' } as unknown as Equipment);
    expect(fn).not.toHaveBeenCalled();
    expect(store.get().equipment).toEqual(scope);
  });
  test('setTarget changes only the target and reports it', () => {
    const store = make();
    const fn = vi.fn();
    store.subscribe(fn);
    store.setTarget('moon');
    expect(store.get().targetId).toBe('moon');
    expect(fn.mock.calls[0][1]).toEqual({ place: false, instant: false, equipment: false, target: true });
    store.setTarget('moon');
    expect(fn).toHaveBeenCalledTimes(1);
    store.setTarget(null);
    expect(store.get().targetId).toBeNull();
    expect(fn).toHaveBeenCalledTimes(2);
  });
  test('the sun and unknown ids are ignored', () => {
    const store = make();
    store.setTarget('moon');
    const fn = vi.fn();
    store.subscribe(fn);
    store.setTarget('sun');
    store.setTarget('no-such-target');
    expect(store.get().targetId).toBe('moon');
    expect(fn).not.toHaveBeenCalled();
  });
  test('changing place or instant keeps equipment and target; changed marks only them', () => {
    const store = make();
    store.setEquipment(scope);
    store.setTarget('moon');
    const fn = vi.fn();
    store.subscribe(fn);
    store.setPlace(sydney);
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: false, equipment: false, target: false });
    store.setInstant(new Date('2026-12-01T00:00:00Z'));
    expect(fn.mock.calls[1][1]).toEqual({ place: false, instant: true, equipment: false, target: false });
    expect(store.get()).toMatchObject({ equipment: scope, targetId: 'moon' });
  });
  test('setPlace that clamps the instant reports place and instant both changed', () => {
    const store = make();
    store.setInstant(new Date('2200-01-01T00:00:00Z')); // 2100-12-31 23:59 in Seoul
    const fn = vi.fn();
    store.subscribe(fn);
    store.setPlace(sydney); // already 2101 in Sydney, so the instant is clamped
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: true, equipment: false, target: false });
  });
  test('a no-op set keeps the same state object and does not notify', () => {
    const store = make();
    store.setEquipment(scope);
    store.setTarget('moon');
    const before = store.get();
    const fn = vi.fn();
    store.subscribe(fn);
    store.setEquipment({ ...scope });
    store.setTarget('moon');
    store.setInstant(new Date(before.instant.getTime()));
    store.setPlace(before.place);
    expect(store.get()).toBe(before);
    expect(fn).not.toHaveBeenCalled();
  });
  test('a listener may unsubscribe itself during notification', () => {
    const store = make();
    const a = vi.fn(() => offA());
    const b = vi.fn();
    const offA = store.subscribe(a);
    store.subscribe(b);
    store.setTarget('moon');
    store.setTarget(null);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });
  test('a listener removed by an earlier listener is not called in that round', () => {
    const store = make();
    const b = vi.fn();
    store.subscribe(() => offB());
    const offB = store.subscribe(b);
    store.setTarget('moon');
    expect(b).not.toHaveBeenCalled();
  });
  test('the store keeps its own copy of the equipment', () => {
    const store = make();
    const mine = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' } as Equipment & { eyepieceId: string };
    store.setEquipment(mine);
    mine.eyepieceId = 'starsense-130-10mm';
    (mine as unknown as { extra: number }).extra = 1;
    expect(store.get().equipment).toEqual(scope);
    const base = initialConditions(new Date('2026-11-20T03:00:00Z'));
    const initialEq = { kind: 'binocular', binocularId: 'cometron-7x50' } as Equipment & { binocularId: string };
    const s2 = createConditionStore({ ...base, equipment: initialEq });
    initialEq.binocularId = 'x';
    expect(s2.get().equipment).toEqual({ kind: 'binocular', binocularId: 'cometron-7x50' });
  });
  test('a listener taking one argument still works', () => {
    const store = make();
    const seen: string[] = [];
    store.subscribe((c) => seen.push(c.place.id));
    store.setPlace(sydney);
    expect(seen).toEqual(['sydney']);
  });
});

describe('setAll', () => {
  const scope: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' };
  const make = () => createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
  test('applies all four fields, notifies once, changed names all four', () => {
    const store = make();
    const fn = vi.fn();
    store.subscribe(fn);
    const instant = new Date('2026-12-01T00:00:00Z');
    store.setAll({ place: sydney, instant, equipment: scope, targetId: 'moon' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: true, equipment: true, target: true });
    expect(store.get()).toMatchObject({ place: sydney, equipment: scope, targetId: 'moon' });
    expect(store.get().instant.getTime()).toBe(instant.getTime());
  });
  test('the instant is clamped against the new place', () => {
    const store = make();
    const fn = vi.fn();
    store.subscribe(fn);
    store.setAll({ place: sydney, instant: new Date('2200-01-01T00:00:00Z') });
    expect(instantToLocal(sydney.timeZone, store.get().instant)).toEqual({ year: 2100, month: 12, day: 31, hour: 23, minute: 59 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: true, equipment: false, target: false });
  });
  test('a place change alone still clamps the current instant, like setPlace', () => {
    const a = make();
    const b = make();
    a.setInstant(new Date('2200-01-01T00:00:00Z'));
    b.setInstant(new Date('2200-01-01T00:00:00Z'));
    const fn = vi.fn();
    a.subscribe(fn);
    a.setAll({ place: sydney });
    b.setPlace(sydney);
    expect(a.get().instant.getTime()).toBe(b.get().instant.getTime());
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: true, equipment: false, target: false });
  });
  test('an unknown target id or invalid equipment leaves just that field unchanged', () => {
    const store = make();
    store.setTarget('moon');
    const fn = vi.fn();
    store.subscribe(fn);
    store.setAll({ place: sydney, targetId: 'no-such-target', equipment: { kind: 'nope' } as unknown as Equipment });
    expect(store.get().place.id).toBe('sydney');
    expect(store.get().targetId).toBe('moon');
    expect(store.get().equipment).toEqual(NAKED_EYE);
    expect(fn.mock.calls[0][1]).toEqual({ place: true, instant: false, equipment: false, target: false });
    store.setAll({ targetId: 'sun' });
    expect(store.get().targetId).toBe('moon');
  });
  test('nothing changed (or an empty object) means no notification; equal-by-value equipment is not listed', () => {
    const store = make();
    store.setEquipment(scope);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setAll({});
    store.setAll({ place: store.get().place, instant: new Date(store.get().instant.getTime()), equipment: { ...scope }, targetId: null });
    expect(fn).not.toHaveBeenCalled();
    store.setAll({ equipment: { ...scope }, targetId: 'moon' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1]).toEqual({ place: false, instant: false, equipment: false, target: true });
  });
});
