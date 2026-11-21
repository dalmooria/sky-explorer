// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { createKeyboardInput, type KeyboardInput } from './keyboard';

let kb: KeyboardInput;
afterEach(() => {
  kb?.destroy();
  document.body.replaceChildren();
});
const key = (type: 'keydown' | 'keyup', code: string, repeat = false) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, repeat }));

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
  // 의도적으로 바꾼 시험: 예전에는 select 도 W 를 무시했다. 이제 select 는 화살표만 무시한다(key-filter.test.ts).
  test('글자를 입력하는 요소에 초점이 있으면 무시', () => {
    kb = createKeyboardInput(window, document);
    for (const tag of ['input', 'textarea']) {
      const el = document.createElement(tag);
      document.body.append(el);
      el.focus();
      key('keydown', 'KeyW');
      expect(kb.move().forward).toBe(0);
      el.remove();
    }
  });
  test('select 에서는 W 는 걷고 화살표는 무시', () => {
    kb = createKeyboardInput(window, document);
    const el = document.createElement('select');
    document.body.append(el);
    el.focus();
    key('keydown', 'ArrowUp');
    expect(kb.move().forward).toBe(0);
    key('keydown', 'KeyW');
    expect(kb.move().forward).toBe(1);
  });
  test('자동 반복(repeat) keydown 은 무시: 끄고 다시 켠 뒤 누르고 있는 키가 되살아나지 않는다', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    expect(kb.move().forward).toBe(1);
    kb.setEnabled(false);
    kb.setEnabled(true);
    key('keydown', 'KeyW', true); // 계속 누르고 있어서 오는 반복
    expect(kb.move().forward).toBe(0);
    key('keyup', 'KeyW');
    key('keydown', 'KeyW'); // 새로 누름
    expect(kb.move().forward).toBe(1);
  });
  test('걷는 중 글자 입력 요소로 초점이 옮겨 가면 눌린 키를 푼다', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    key('keydown', 'KeyD');
    expect(kb.move().forward).toBe(1);
    const el = document.createElement('input');
    document.body.append(el);
    el.focus();
    expect(kb.move()).toEqual({ forward: 0, strafe: 0 });
  });
  test('초점이 슬라이더(range)로 옮겨 가도 눌린 키는 그대로다', () => {
    kb = createKeyboardInput(window, document);
    key('keydown', 'KeyW');
    const el = document.createElement('input');
    el.type = 'range';
    document.body.append(el);
    el.focus();
    expect(kb.move().forward).toBe(1);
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
