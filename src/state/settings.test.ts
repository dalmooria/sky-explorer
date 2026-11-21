import { describe, expect, test } from 'vitest';
import { loadSettings, saveSettings, SETTINGS_KEY } from './settings';

const memory = (initial?: string) => {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(SETTINGS_KEY, initial);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('settings', () => {
  test('저장된 값이 없으면 기본값', () => {
    expect(loadSettings(memory())).toEqual({ autoSkyView: true });
    expect(loadSettings(null)).toEqual({ autoSkyView: true });
  });
  test('깨진 값은 기본값', () => {
    expect(loadSettings(memory('{oops'))).toEqual({ autoSkyView: true });
    expect(loadSettings(memory('{"autoSkyView":"no"}'))).toEqual({ autoSkyView: true });
    expect(loadSettings(memory('null'))).toEqual({ autoSkyView: true });
  });
  test('저장소가 던지면 기본값', () => {
    const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadSettings(bad)).toEqual({ autoSkyView: true });
    expect(() => saveSettings({ autoSkyView: false }, bad)).not.toThrow();
  });
  test('저장한 값을 다시 읽으면 같다', () => {
    const s = memory();
    saveSettings({ autoSkyView: false }, s);
    expect(loadSettings(s)).toEqual({ autoSkyView: false });
  });
});
