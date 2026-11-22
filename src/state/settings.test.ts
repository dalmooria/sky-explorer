import { describe, expect, test } from 'vitest';
import { loadSettings, readSettings, saveSettings, SETTINGS_KEY } from './settings';

const memory = (initial?: string) => {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(SETTINGS_KEY, initial);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
};
const DEFAULTS = { autoSkyView: true, darkSkyNoticeShown: false };

describe('settings', () => {
  test('저장된 값이 없으면 기본값', () => {
    expect(loadSettings(memory())).toEqual(DEFAULTS);
    expect(loadSettings(null)).toEqual(DEFAULTS);
  });
  test('깨진 값은 기본값', () => {
    expect(loadSettings(memory('{oops'))).toEqual(DEFAULTS);
    expect(loadSettings(memory('{"autoSkyView":"no"}'))).toEqual(DEFAULTS);
    expect(loadSettings(memory('null'))).toEqual(DEFAULTS);
  });
  test('저장소가 던지면 기본값', () => {
    const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadSettings(bad)).toEqual(DEFAULTS);
    expect(() => saveSettings({ autoSkyView: false, darkSkyNoticeShown: true }, bad)).not.toThrow();
  });
  test('저장한 값을 다시 읽으면 같다', () => {
    const s = memory();
    saveSettings({ autoSkyView: false, darkSkyNoticeShown: false }, s);
    expect(loadSettings(s)).toEqual({ autoSkyView: false, darkSkyNoticeShown: false });
    saveSettings({ autoSkyView: true, darkSkyNoticeShown: true }, s);
    expect(loadSettings(s)).toEqual({ autoSkyView: true, darkSkyNoticeShown: true });
  });
  test('어두운 하늘 알림을 알리기 전에 저장한 값(autoSkyView 만)은 알림을 아직 하지 않은 것으로 읽는다', () => {
    expect(loadSettings(memory('{"autoSkyView":false}'))).toEqual({ autoSkyView: false, darkSkyNoticeShown: false });
  });
  test('알림 표시가 boolean 이 아니면 아직 하지 않은 것으로 본다(자동 시점 전환은 그대로)', () => {
    expect(loadSettings(memory('{"autoSkyView":false,"darkSkyNoticeShown":"yes"}'))).toEqual({ autoSkyView: false, darkSkyNoticeShown: false });
  });
  test('new writes carry the format version (12-8)', () => {
    const s = memory();
    saveSettings({ autoSkyView: false, darkSkyNoticeShown: true }, s);
    expect(JSON.parse(s.data.get(SETTINGS_KEY)!)).toEqual({ v: 1, autoSkyView: false, darkSkyNoticeShown: true });
  });
  test('the old unversioned value still loads (not newer); the next save writes v: 1', () => {
    const s = memory('{"autoSkyView":false}');
    expect(readSettings(s)).toEqual({ settings: { autoSkyView: false, darkSkyNoticeShown: false }, newer: false });
    saveSettings(loadSettings(s), s);
    expect(JSON.parse(s.data.get(SETTINGS_KEY)!)).toEqual({ v: 1, autoSkyView: false, darkSkyNoticeShown: false });
  });
  test('a newer format (v > 1) is ignored: defaults, newer: true, and reading leaves it alone', () => {
    const raw = '{"v":2,"autoSkyView":false,"darkSkyNoticeShown":true}';
    const s = memory(raw);
    expect(readSettings(s)).toEqual({ settings: DEFAULTS, newer: true });
    expect(loadSettings(s)).toEqual(DEFAULTS);
    expect(s.data.get(SETTINGS_KEY)).toBe(raw);
  });
  test.each([
    ['v: 2', '{"v":2,"autoSkyView":false}'],
    ['v: 2.5 (not an integer, still newer)', '{"v":2.5,"autoSkyView":false}'],
  ])('a newer format (%s): defaults and newer: true', (_n, raw) => {
    expect(readSettings(memory(raw))).toEqual({ settings: DEFAULTS, newer: true });
  });
  test.each([
    ['a version that is a string ("2")', '{"v":"2","autoSkyView":false}'],
    ['a version that is not a number', '{"v":"1","autoSkyView":false}'],
    ['version 0', '{"v":0,"autoSkyView":false}'],
  ])('%s gives the defaults (not newer)', (_n, raw) => {
    expect(readSettings(memory(raw))).toEqual({ settings: DEFAULTS, newer: false });
  });
  test('readSettings with no storage or a throwing one: defaults, not newer', () => {
    expect(readSettings(null)).toEqual({ settings: DEFAULTS, newer: false });
    expect(readSettings({ getItem: () => { throw new Error('denied'); } })).toEqual({ settings: DEFAULTS, newer: false });
  });
});
