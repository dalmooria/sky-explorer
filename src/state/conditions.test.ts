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

describe('store fix round 1', () => {
  const scope: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' };
  const make = () => createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
  test('setAll 은 순간의 사본을 저장한다', () => {
    const store = make();
    const d = new Date('2026-12-01T00:00:00Z');
    store.setAll({ instant: d });
    d.setTime(0);
    expect(store.get().instant.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
  test('setInstant 도 사본을 저장한다', () => {
    const store = make();
    const d = new Date('2026-12-01T00:00:00Z');
    store.setInstant(d);
    d.setTime(0);
    expect(store.get().instant.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
  test('잘못된 Date 는 순간을 그대로 둔다(setAll, setInstant)', () => {
    const store = make();
    const before = store.get().instant.getTime();
    const fn = vi.fn();
    store.subscribe(fn);
    store.setAll({ instant: new Date(NaN) });
    store.setInstant(new Date(NaN));
    expect(store.get().instant.getTime()).toBe(before);
    expect(fn).not.toHaveBeenCalled();
    store.setAll({ instant: new Date(NaN), targetId: 'moon' });
    expect(store.get().instant.getTime()).toBe(before);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  test('값이 같은 장소 객체는 바뀐 것이 아니다', () => {
    const store = make();
    store.setPlace(sydney);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setAll({ place: { ...sydney } });
    store.setPlace({ ...sydney });
    expect(fn).not.toHaveBeenCalled();
    expect(store.get().place).toBe(sydney);
    store.setAll({ place: { ...sydney, nameKo: '다른 이름' } });
    expect(fn).toHaveBeenCalledTimes(1);
  });
  test('setAll 과 낱개 setter 순서 적용이 300번의 무작위 부분 입력에서 같다', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    const places = [seoul, sydney, PLACES[3]];
    const instants = [new Date('2026-11-20T12:00:00Z'), new Date('2200-01-01T00:00:00Z'), new Date('1800-01-01T00:00:00Z'), new Date('2030-06-01T00:00:00Z')];
    const equips: Equipment[] = [NAKED_EYE, scope, { ...scope }, { kind: 'nope' } as unknown as Equipment];
    const targets: (string | null)[] = [null, 'moon', 'sun', 'no-such', 'moon'];
    const a = make();
    const b = make();
    let calls: Array<[unknown, Record<string, boolean>]> = [];
    a.subscribe((c, ch) => void calls.push([c, ch]));
    for (let i = 0; i < 300; i++) {
      const next: Parameters<typeof a.setAll>[0] = {};
      if (rnd() < 0.5) next.place = pick(places);
      if (rnd() < 0.5) next.instant = new Date(pick(instants).getTime());
      if (rnd() < 0.5) next.equipment = pick(equips);
      if (rnd() < 0.5) next.targetId = pick(targets);
      const before = a.get();
      calls = [];
      a.setAll(next);
      if (next.place) b.setPlace(next.place);
      if (next.instant) b.setInstant(next.instant);
      if (next.equipment) b.setEquipment(next.equipment);
      if (next.targetId !== undefined) b.setTarget(next.targetId);
      const after = a.get();
      expect(after.place.id).toBe(b.get().place.id);
      expect(after.instant.getTime()).toBe(b.get().instant.getTime());
      expect(after.equipment).toEqual(b.get().equipment);
      expect(after.targetId).toBe(b.get().targetId);
      const expected = {
        place: before.place.id !== after.place.id,
        instant: before.instant.getTime() !== after.instant.getTime(),
        equipment: JSON.stringify(before.equipment) !== JSON.stringify(after.equipment),
        target: before.targetId !== after.targetId,
      };
      const any = Object.values(expected).some(Boolean);
      expect(calls.length).toBe(any ? 1 : 0);
      if (any) expect(calls[0][1]).toEqual(expected);
    }
  });
  test('구독자 안에서 setAll 을 다시 불러도 끝에는 일관된 상태', () => {
    const store = make();
    const seen: string[] = [];
    store.subscribe((c) => {
      seen.push(c.targetId ?? 'none');
      if (c.targetId === 'moon') store.setAll({ targetId: null });
    });
    store.setAll({ targetId: 'moon' });
    expect(store.get().targetId).toBeNull();
    expect(seen[0]).toBe('moon');
    expect(seen.at(-1)).toBe('none');
  });
});

describe('시간대의 다른 철자', () => {
  test('철자만 다른 시간대의 같은 도시는 바뀐 장소가 아니다(처음 객체를 그대로 둔다)', () => {
    const delhi = PLACES.find((p) => p.id === 'newdelhi')!;
    const alias = delhi.timeZone === 'Asia/Kolkata' ? 'Asia/Calcutta' : 'Asia/Kolkata';
    const store = createConditionStore({ place: delhi, instant: new Date('2026-11-20T12:00:00Z') });
    const listener = vi.fn();
    store.subscribe(listener);
    store.setPlace({ ...delhi, timeZone: alias });
    expect(listener).not.toHaveBeenCalled();
    expect(store.get().place).toBe(delhi);
  });
});
