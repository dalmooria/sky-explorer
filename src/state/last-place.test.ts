import { describe, expect, test } from 'vitest';
import { LAST_PLACE_KEY, loadLastPlace, saveLastPlace } from './last-place';
import { PLACES } from '../data/places';
import { myPlace } from '../location/my-location';

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const throwing = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

describe('last place', () => {
  test('every city survives a round trip as versioned JSON', () => {
    for (const city of PLACES) {
      const s = memory();
      saveLastPlace(city, s);
      expect(JSON.parse(s.m.get(LAST_PLACE_KEY)!)).toEqual({ v: 2, kind: 'city', id: city.id });
      expect(loadLastPlace(s).id).toBe(city.id);
    }
    expect(PLACES).toHaveLength(30);
  });
  test('still reads the phase 1 bare id', () => {
    expect(loadLastPlace(memory({ [LAST_PLACE_KEY]: 'sydney' })).id).toBe('sydney');
  });
  test('my location keeps only rounded coordinates and the time zone (P9)', () => {
    const s = memory();
    saveLastPlace(myPlace(37.6, 127, 'Asia/Seoul'), s);
    const raw = s.m.get(LAST_PLACE_KEY)!;
    expect(raw).toBe('{"v":2,"kind":"mine","latDeg":37.6,"lonDeg":127,"timeZone":"Asia/Seoul"}');
    expect(raw).not.toMatch(/\d\.\d\d/);
    const p = loadLastPlace(s);
    expect(p).toMatchObject({ id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127, timeZone: 'Asia/Seoul', elevationM: 0 });
  });
  test('never stores an unrounded my location', () => {
    const s = memory();
    saveLastPlace({ ...myPlace(37.6, 127, 'Asia/Seoul'), latDeg: 37.56653, lonDeg: 126.97796 }, s);
    expect(s.m.get(LAST_PLACE_KEY)).not.toMatch(/37\.56|126\.97/);
    expect(loadLastPlace(s)).toMatchObject({ latDeg: 37.6, lonDeg: 127 });
  });
  test.each([
    ['unknown id', 'atlantis'],
    ['unknown version', '{"v":3,"kind":"city","id":"sydney"}'],
    ['unknown kind', '{"v":2,"kind":"moon","id":"sydney"}'],
    ['unknown city id', '{"v":2,"kind":"city","id":"atlantis"}'],
    ['broken JSON', '{"v":2,'],
    ['latitude out of range', '{"v":2,"kind":"mine","latDeg":91,"lonDeg":10,"timeZone":"UTC"}'],
    ['longitude out of range', '{"v":2,"kind":"mine","latDeg":10,"lonDeg":181,"timeZone":"UTC"}'],
    ['unrounded coordinate', '{"v":2,"kind":"mine","latDeg":37.56,"lonDeg":127,"timeZone":"UTC"}'],
    ['non numeric coordinate', '{"v":2,"kind":"mine","latDeg":"37.6","lonDeg":127,"timeZone":"UTC"}'],
    ['bad time zone', '{"v":2,"kind":"mine","latDeg":37.6,"lonDeg":127,"timeZone":"Mars/Olympus"}'],
    ['missing time zone', '{"v":2,"kind":"mine","latDeg":37.6,"lonDeg":127}'],
    ['null', 'null'],
  ])('%s falls back to Seoul', (_n, raw) => {
    expect(loadLastPlace(memory({ [LAST_PLACE_KEY]: raw })).id).toBe('seoul');
  });
  test('empty or unavailable storage does not throw', () => {
    expect(loadLastPlace(memory()).id).toBe('seoul');
    expect(loadLastPlace(throwing).id).toBe('seoul');
    expect(loadLastPlace(null).id).toBe('seoul');
    expect(() => saveLastPlace(PLACES[0], throwing)).not.toThrow();
  });
});
