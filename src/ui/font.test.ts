// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import html from '../../index.html?raw';
import labelsSource from '../sky/labels.ts?raw';
import sceneSource from '../sky/sky-scene.ts?raw';
import { SYSTEM_FONT } from '../sky/labels';
import { UI_FONT_FAMILY, UI_FONT_STACK, retakeStillWhenFontLoads } from './font';

const OLD_SYSTEM_LIST = 'system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

describe('font constants', () => {
  test('the family name comes first and the old system list follows unchanged', () => {
    expect(UI_FONT_FAMILY).toBe('Galmuri11');
    expect(UI_FONT_STACK).toBe(`"${UI_FONT_FAMILY}", ${OLD_SYSTEM_LIST}`);
  });

  test("index.html's body font-family equals the constant", () => {
    const m = /body\s*\{[^}]*?font-family:\s*([^;]+);/.exec(html);
    expect(m?.[1].trim()).toBe(UI_FONT_STACK);
  });

  test('@font-face names the family, points at a relative same-origin file and swaps', () => {
    const face = /@font-face\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';
    expect(face).toContain(`font-family: "${UI_FONT_FAMILY}"`);
    expect(face).toMatch(/font-display:\s*swap/);
    const url = /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/.exec(face)?.[1] ?? '';
    expect(url).toBe('./fonts/Galmuri11.woff2');
    expect(url).not.toMatch(/^(?:[a-z][a-z0-9+.-]*:|\/)/i);
    expect(face).toContain('format("woff2")');
    expect(html.match(/@font-face/g)).toHaveLength(1);
  });

  test('labels and the still picture use the constant, nothing spells the system list out again', () => {
    expect(SYSTEM_FONT).toBe(UI_FONT_STACK);
    expect(labelsSource).not.toContain('system-ui');
    expect(sceneSource).not.toContain('system-ui');
    expect(sceneSource).toMatch(/ctx\.font = `[^`]*\$\{SYSTEM_FONT\}`/);
    expect(labelsSource).toContain('fontFamily: SYSTEM_FONT');
  });
});

function fakeFonts() {
  let resolveReady!: () => void;
  let resolveLoad!: () => void;
  let rejectLoad!: (e: Error) => void;
  const ready = new Promise<void>((r) => (resolveReady = r));
  const load = vi.fn(() => new Promise<void>((res, rej) => ((resolveLoad = res), (rejectLoad = rej))));
  return { fonts: { ready, load } as unknown as FontFaceSet, load, resolveReady: () => resolveReady(), resolveLoad: () => resolveLoad(), rejectLoad: (e: Error) => rejectLoad(e) };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('retakeStillWhenFontLoads', () => {
  afterEach(() => vi.restoreAllMocks());

  test('asks for the font by its family name and retakes once after ready and load, only while a comparison is active', async () => {
    const f = fakeFonts();
    const cmp = { active: vi.fn(() => true), optionsChanged: vi.fn() };
    retakeStillWhenFontLoads(f.fonts, cmp);
    expect(f.load).toHaveBeenCalledWith(`16px "${UI_FONT_FAMILY}"`);
    await flush();
    expect(cmp.optionsChanged).not.toHaveBeenCalled();
    f.resolveReady();
    await flush();
    expect(cmp.optionsChanged).not.toHaveBeenCalled(); // load 가 아직
    f.resolveLoad();
    await flush();
    expect(cmp.optionsChanged).toHaveBeenCalledTimes(1);
  });

  test('does nothing when no comparison is active', async () => {
    const f = fakeFonts();
    const cmp = { active: vi.fn(() => false), optionsChanged: vi.fn() };
    retakeStillWhenFontLoads(f.fonts, cmp);
    f.resolveReady();
    f.resolveLoad();
    await flush();
    expect(cmp.optionsChanged).not.toHaveBeenCalled();
  });

  test('does nothing, and throws nothing, when the font fails to load', async () => {
    const f = fakeFonts();
    const cmp = { active: vi.fn(() => true), optionsChanged: vi.fn() };
    retakeStillWhenFontLoads(f.fonts, cmp);
    f.resolveReady();
    f.rejectLoad(new Error('network'));
    await flush();
    expect(cmp.optionsChanged).not.toHaveBeenCalled();
  });

  test('does nothing when the browser has no document.fonts', () => {
    const cmp = { active: vi.fn(() => true), optionsChanged: vi.fn() };
    expect(() => retakeStillWhenFontLoads(undefined, cmp)).not.toThrow();
  });

  test('works with the (fake) document.fonts of jsdom', async () => {
    const f = fakeFonts();
    Object.defineProperty(document, 'fonts', { value: f.fonts, configurable: true });
    const cmp = { active: () => true, optionsChanged: vi.fn() };
    retakeStillWhenFontLoads(document.fonts, cmp);
    f.resolveReady();
    f.resolveLoad();
    await flush();
    expect(cmp.optionsChanged).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, 'fonts');
  });
});
