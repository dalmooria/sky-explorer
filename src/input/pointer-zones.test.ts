// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPointerZones, STICK_RADIUS_PX, type PointerZones, type StickState } from './pointer-zones';

let canvas: HTMLElement;
let zones: PointerZones;
let looks: Array<[number, number]>;
let stickOn: boolean;
let stickEvents: Array<StickState | null>;

beforeEach(() => {
  canvas = document.createElement('div');
  Object.defineProperty(canvas, 'clientWidth', { value: 1000 });
  Object.defineProperty(canvas, 'clientHeight', { value: 500 });
  document.body.append(canvas);
  looks = [];
  stickOn = true;
  stickEvents = [];
  zones = createPointerZones({ canvas, stickEnabled: () => stickOn, onLook: (dx, dy) => looks.push([dx, dy]) });
  zones.onStick((s) => stickEvents.push(s));
});
afterEach(() => {
  zones.destroy();
  document.body.replaceChildren();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

function ptr(target: EventTarget, type: string, id: number, x: number, y: number, pointerType = 'touch'): void {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  target.dispatchEvent(e);
}

describe('pointer zones', () => {
  test('걷기에서 터치로 왼편을 누르면 스틱, onLook 없음', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    expect(zones.stick()).toEqual({ cx: 100, cy: 300, kx: 100, ky: 300 });
    ptr(canvas, 'pointermove', 1, 100, 270);
    expect(looks).toEqual([]);
  });
  test('오른편은 시선 끌기만', () => {
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointermove', 1, 710, 290);
    expect(zones.stick()).toBeNull();
    expect(looks).toEqual([[10, -10]]);
  });
  test('45% 경계: 449 는 스틱, 451 은 끌기', () => {
    ptr(canvas, 'pointerdown', 1, 449, 300);
    expect(zones.stick()).not.toBeNull();
    zones.release();
    ptr(canvas, 'pointerdown', 2, 451, 300);
    expect(zones.stick()).toBeNull();
  });
  test('stickEnabled 가 거짓이면 왼편도 시선 끌기', () => {
    stickOn = false;
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointermove', 1, 105, 300);
    expect(zones.stick()).toBeNull();
    expect(looks).toEqual([[5, 0]]);
  });
  test('마우스는 왼편도 끌기, 펜은 손가락처럼', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300, 'mouse');
    ptr(canvas, 'pointermove', 1, 110, 300, 'mouse');
    expect(zones.stick()).toBeNull();
    expect(looks).toEqual([[10, 0]]);
    ptr(canvas, 'pointerup', 1, 110, 300, 'mouse');
    ptr(canvas, 'pointerdown', 2, 100, 300, 'pen');
    expect(zones.stick()).not.toBeNull();
  });
  test('스틱 값', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointermove', 1, 100, 300 - STICK_RADIUS_PX);
    expect(zones.move()).toEqual({ forward: 1, strafe: 0 });
    ptr(canvas, 'pointermove', 1, 128, 300);
    expect(zones.move().strafe).toBeCloseTo(0.5);
    expect(zones.move().forward).toBeCloseTo(0);
    ptr(canvas, 'pointermove', 1, 100, 100);
    expect(zones.move()).toEqual({ forward: 1, strafe: 0 });
    expect(zones.stick()).toEqual({ cx: 100, cy: 300, kx: 100, ky: 300 - STICK_RADIUS_PX });
    ptr(canvas, 'pointermove', 1, 100, 300 + 40);
    expect(zones.move().forward).toBeCloseTo(-40 / STICK_RADIUS_PX);
    ptr(canvas, 'pointermove', 1, 106, 300);
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
  });
  test('두 손가락: 스틱과 끌기가 함께, 세 번째는 무시', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointermove', 1, 100, 250);
    ptr(canvas, 'pointermove', 2, 720, 300);
    expect(zones.move().forward).toBeCloseTo(50 / STICK_RADIUS_PX);
    expect(looks).toEqual([[20, 0]]);
    ptr(canvas, 'pointerdown', 3, 800, 300);
    ptr(canvas, 'pointermove', 3, 830, 300);
    expect(looks).toEqual([[20, 0]]);
  });
  const ends: Array<[string, () => void]> = [
    ['pointercancel', () => ptr(canvas, 'pointercancel', 1, 100, 250)],
    ['lostpointercapture', () => ptr(canvas, 'lostpointercapture', 1, 100, 250)],
    ['release()', () => zones.release()],
    ['window blur', () => window.dispatchEvent(new Event('blur'))],
    ['visibilitychange', () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }],
  ];
  test.each(ends)('%s 뒤 스틱이 남지 않는다', (_name, end) => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointermove', 1, 100, 250);
    stickEvents.length = 0;
    end();
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
    expect(zones.stick()).toBeNull();
    expect(stickEvents.at(-1)).toBeNull();
    ptr(canvas, 'pointermove', 1, 100, 200);
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
  });
  test('setEnabled(false) 뒤 새 pointerdown 은 아무것도 만들지 않는다', () => {
    zones.setEnabled(false);
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointermove', 2, 720, 300);
    expect(zones.stick()).toBeNull();
    expect(looks).toEqual([]);
    zones.setEnabled(true);
    ptr(canvas, 'pointerdown', 3, 100, 300);
    expect(zones.stick()).not.toBeNull();
  });
  test('onStick: 생길 때, 움직일 때, 사라질 때', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointermove', 1, 100, 280);
    ptr(canvas, 'pointerup', 1, 100, 280);
    expect(stickEvents).toHaveLength(3);
    expect(stickEvents[0]).toEqual({ cx: 100, cy: 300, kx: 100, ky: 300 });
    expect(stickEvents[1]).toEqual({ cx: 100, cy: 300, kx: 100, ky: 280 });
    expect(stickEvents[2]).toBeNull();
  });
  test('포인터 잡기가 없어도 던지지 않는다', () => {
    const spy = vi.fn();
    expect(() => ptr(canvas, 'pointerdown', 1, 700, 300)).not.toThrow();
    spy();
  });
});
