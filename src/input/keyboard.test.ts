// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { createKeyboardInput, type KeyboardInput } from './keyboard';

let kb: KeyboardInput;
afterEach(() => {
  kb?.destroy();
  document.body.replaceChildren();
});
const key = (type: 'keydown' | 'keyup', code: string) => window.dispatchEvent(new KeyboardEvent(type, { code }));

describe('keyboard', () => {
  test('W 를 누르면 앞, 떼면 0, W+S 는 0', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    expect(kb.move().forward).toBe(1);
    key('keydown', 'KeyS');
    expect(kb.move().forward).toBe(0);
    key('keyup', 'KeyS');
    key('keyup', 'KeyW');
    expect(kb.move().forward).toBe(0);
  });
  test('A/D 는 옆걸음, 화살표 왼쪽은 turn -1', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyA');
    expect(kb.move().strafe).toBe(-1);
    key('keydown', 'ArrowLeft');
    expect(kb.turn()).toBe(-1);
    key('keydown', 'ArrowUp');
    expect(kb.move().forward).toBe(1);
  });
  test('글자를 입력하는 요소에 초점이 있으면 무시', () => {
    kb = createKeyboardInput(window, document);
    for (const tag of ['input', 'select', 'textarea']) {
      const el = document.createElement(tag);
      document.body.append(el);
      el.focus();
      key('keydown', 'KeyW');
      expect(kb.move().forward).toBe(0);
      el.remove();
    }
  });
  test('blur 와 visibilitychange(숨김)에 눌린 키를 푼다', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    window.dispatchEvent(new Event('blur'));
    expect(kb.move().forward).toBe(0);
    key('keydown', 'KeyW');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(kb.move().forward).toBe(0);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });
  test('setEnabled(false) 면 새 키도 무시하고, 다시 켜면 동작', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    kb.setEnabled(false);
    expect(kb.move().forward).toBe(0);
    key('keydown', 'KeyW');
    expect(kb.move().forward).toBe(0);
    kb.setEnabled(true);
    expect(kb.move().forward).toBe(0);
    key('keyup', 'KeyW');
    key('keydown', 'KeyW');
    expect(kb.move().forward).toBe(1);
  });
  test('Cmd(meta)가 눌린 이벤트가 오면 눌린 키를 모두 푼다', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'MetaLeft', metaKey: true }));
    expect(kb.move().forward).toBe(0);
    key('keydown', 'KeyW');
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', metaKey: true }));
    expect(kb.move().forward).toBe(0);
  });
});
