import { describe, expect, test } from 'vitest';
import { NAKED_EYE, type Equipment } from '../optics/equipment';
import { EQUIPMENT_KEY, loadEquipment, saveEquipment } from './equipment-store';

function memory(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[EQUIPMENT_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe('equipment store', () => {
  test('round trip: scope with eyepiece', () => {
    const e: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' };
    const m = memory();
    saveEquipment(e, m);
    expect(loadEquipment(m)).toEqual(e);
  });
  test('round trip: binocular and naked eye', () => {
    const b: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
    const m = memory();
    saveEquipment(b, m);
    expect(loadEquipment(m)).toEqual(b);
    saveEquipment(NAKED_EYE, m);
    expect(loadEquipment(m)).toEqual(NAKED_EYE);
  });
  test('missing value is the naked eye', () => {
    expect(loadEquipment(memory())).toEqual(NAKED_EYE);
    expect(loadEquipment(null)).toEqual(NAKED_EYE);
  });
  test.each([
    ['broken json', '{nope'],
    ['not an object', '42'],
    ['null', 'null'],
    ['unknown kind', '{"kind":"laser"}'],
    ['unknown binocular id', '{"kind":"binocular","binocularId":"x"}'],
    ['unknown scope id', '{"kind":"scope","scopeId":"x","eyepieceId":"astromaster-20mm"}'],
    ['unknown eyepiece id', '{"kind":"scope","scopeId":"astromaster-70az","eyepieceId":"x"}'],
    ['eyepiece that does not fit the scope', '{"kind":"scope","scopeId":"astromaster-70az","eyepieceId":"starsense-130-25mm"}'],
  ])('%s gives the naked eye', (_n, raw) => {
    expect(loadEquipment(memory(raw))).toEqual(NAKED_EYE);
  });
  test('storage that throws gives the naked eye and does not throw on save', () => {
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadEquipment(bad)).toEqual(NAKED_EYE);
    expect(() => saveEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' }, bad)).not.toThrow();
  });
  test('saved text holds the format version and only the equipment fields (12-8)', () => {
    const m = memory();
    saveEquipment({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' }, m);
    expect(JSON.parse(m.data.get(EQUIPMENT_KEY)!)).toEqual({ v: 1, kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' });
    saveEquipment(NAKED_EYE, m);
    expect(JSON.parse(m.data.get(EQUIPMENT_KEY)!)).toEqual({ v: 1, kind: 'eye' });
  });
  test('the old unversioned value still loads, and the next save writes it with v: 1', () => {
    const old = '{"kind":"scope","scopeId":"starsense-130","eyepieceId":"starsense-130-10mm"}';
    const m = memory(old);
    const e = loadEquipment(m);
    expect(e).toEqual({ kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' });
    expect(m.data.get(EQUIPMENT_KEY)).toBe(old); // 읽기만으로는 쓰지 않는다
    saveEquipment(e, m);
    expect(JSON.parse(m.data.get(EQUIPMENT_KEY)!)).toEqual({ v: 1, ...e });
  });
  test('the loaded equipment never carries the version field', () => {
    expect(loadEquipment(memory('{"v":1,"kind":"binocular","binocularId":"cometron-7x50"}'))).toEqual({ kind: 'binocular', binocularId: 'cometron-7x50' });
  });
  test('a newer format (v > 1) is ignored (naked eye) and left as it is', () => {
    const newer = '{"v":2,"kind":"binocular","binocularId":"cometron-7x50","extra":true}';
    const m = memory(newer);
    expect(loadEquipment(m)).toEqual(NAKED_EYE);
    expect(m.data.get(EQUIPMENT_KEY)).toBe(newer);
  });
  test.each([
    ['a version that is not a number', '{"v":"1","kind":"eye"}'],
    ['version 0', '{"v":0,"kind":"binocular","binocularId":"cometron-7x50"}'],
    ['a fractional version', '{"v":1.5,"kind":"binocular","binocularId":"cometron-7x50"}'],
    ['a string version ("2")', '{"v":"2","kind":"binocular","binocularId":"cometron-7x50"}'],
  ])('%s gives the naked eye', (_n, raw) => {
    expect(loadEquipment(memory(raw))).toEqual(NAKED_EYE);
  });
  test.each([
    ['v: 2', '{"v":2,"kind":"binocular","binocularId":"cometron-7x50"}'],
    ['v: 2.5', '{"v":2.5,"kind":"binocular","binocularId":"cometron-7x50"}'],
  ])('a newer format (%s) is read as the naked eye and reading leaves it alone', (_n, raw) => {
    const m = memory(raw);
    expect(loadEquipment(m)).toEqual(NAKED_EYE);
    expect(m.data.get(EQUIPMENT_KEY)).toBe(raw);
  });
});
