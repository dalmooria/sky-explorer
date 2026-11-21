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
  test('saved text holds only the equipment fields', () => {
    const m = memory();
    saveEquipment({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' }, m);
    expect(JSON.parse(m.data.get(EQUIPMENT_KEY)!)).toEqual({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' });
  });
});
