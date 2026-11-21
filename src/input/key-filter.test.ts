// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { isTextEntry, shouldIgnoreKey } from './key-filter';

afterEach(() => document.body.replaceChildren());

const ev = (code: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { code, ...init });
function focused(make: () => HTMLElement): HTMLElement {
  const el = make();
  document.body.append(el);
  el.focus();
  expect(document.activeElement).toBe(el);
  return el;
}
const input = (type?: string) => () => {
  const el = document.createElement('input');
  if (type) el.type = type;
  return el;
};
const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const LETTERS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];

describe('shouldIgnoreKey', () => {
  test('글자 입력 요소는 모든 키를 무시한다', () => {
    const makers: [string, () => HTMLElement][] = [
      ['input(type 없음)', input()],
      ...['text', 'search', 'number', 'email', 'url', 'tel', 'password'].map((t) => [`input ${t}`, input(t)] as [string, () => HTMLElement]),
      ['textarea', () => document.createElement('textarea')],
      [
        'contenteditable',
        () => {
          const d = document.createElement('div');
          d.setAttribute('contenteditable', 'true');
          d.tabIndex = 0;
          return d;
        },
      ],
    ];
    for (const [name, make] of makers) {
      focused(make);
      for (const code of [...LETTERS, ...ARROWS]) expect(shouldIgnoreKey(ev(code), document), `${name} ${code}`).toBe(true);
      document.body.replaceChildren();
    }
  });

  test('select 와 range 는 화살표만 무시하고 W/A/S/D 는 걷는다', () => {
    for (const make of [() => document.createElement('select'), input('range')]) {
      focused(make);
      for (const code of ARROWS) expect(shouldIgnoreKey(ev(code), document), code).toBe(true);
      for (const code of LETTERS) expect(shouldIgnoreKey(ev(code), document), code).toBe(false);
      document.body.replaceChildren();
    }
  });

  test('다른 요소(버튼, 체크박스, 본문)는 아무것도 무시하지 않는다', () => {
    for (const make of [() => document.createElement('button'), input('checkbox'), () => {
      const d = document.createElement('div');
      d.tabIndex = 0;
      return d;
    }]) {
      focused(make);
      for (const code of [...LETTERS, ...ARROWS]) expect(shouldIgnoreKey(ev(code), document), code).toBe(false);
      document.body.replaceChildren();
    }
  });

  test('ctrl/meta/alt 가 눌리면 어디서나 무시한다', () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(shouldIgnoreKey(ev('KeyW', init), document)).toBe(true);
    }
  });
});

describe('isTextEntry', () => {
  test('글자 입력 요소만 true', () => {
    expect(isTextEntry(document.createElement('textarea'))).toBe(true);
    expect(isTextEntry(input('text')())).toBe(true);
    expect(isTextEntry(input('range')())).toBe(false);
    expect(isTextEntry(document.createElement('select'))).toBe(false);
    expect(isTextEntry(document.createElement('button'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
