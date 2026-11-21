import { describe, expect, test } from 'vitest';
import { GUIDE_KEY, loadGuideDone, saveGuideDone } from './guide-store';

const mem = (init: Record<string, string> = {}) => {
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

describe('guide store', () => {
  test('uses the key sky-explorer:guide and the value {"v":1,"done":true}', () => {
    const s = mem();
    saveGuideDone(s);
    expect(GUIDE_KEY).toBe('sky-explorer:guide');
    expect(s.m.get('sky-explorer:guide')).toBe('{"v":1,"done":true}');
    expect(loadGuideDone(s)).toBe(true);
  });
  test('missing, broken, other version or other shape means not done', () => {
    expect(loadGuideDone(mem())).toBe(false);
    for (const raw of ['{', 'null', '"x"', '[]', '{"v":2,"done":true}', '{"v":1}', '{"v":1,"done":"true"}', '{"v":1,"done":false}', 'true']) {
      expect(loadGuideDone(mem({ [GUIDE_KEY]: raw })), raw).toBe(false);
    }
  });
  test('no storage or a throwing storage never throws', () => {
    expect(loadGuideDone(null)).toBe(false);
    expect(loadGuideDone(throwing)).toBe(false);
    expect(() => saveGuideDone(null)).not.toThrow();
    expect(() => saveGuideDone(throwing)).not.toThrow();
  });
});
