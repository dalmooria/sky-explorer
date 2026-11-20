import { describe, expect, test } from 'vitest';
import { LAST_PLACE_KEY, loadLastPlace, saveLastPlace } from './last-place';
import { PLACES } from '../data/places';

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
  test('round trip stores only the id', () => {
    const s = memory();
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    saveLastPlace(sydney, s);
    expect([...s.m.entries()]).toEqual([[LAST_PLACE_KEY, 'sydney']]);
    expect(loadLastPlace(s).id).toBe('sydney');
  });
  test('unknown id falls back to Seoul', () => {
    expect(loadLastPlace(memory({ [LAST_PLACE_KEY]: 'atlantis' })).id).toBe('seoul');
  });
  test('empty or unavailable storage does not throw', () => {
    expect(loadLastPlace(memory()).id).toBe('seoul');
    expect(loadLastPlace(throwing).id).toBe('seoul');
    expect(loadLastPlace(null).id).toBe('seoul');
    expect(() => saveLastPlace(PLACES[0], throwing)).not.toThrow();
  });
});
