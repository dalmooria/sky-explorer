// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createPointerZones, STICK_RADIUS_PX, TAP_MOVE_PX, TAP_MS, type PointerZones, type StickState } from './pointer-zones';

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
    expect(looks).toEqual([]); // 8 px 안의 움직임은 눌러 보기로 남겨 두므로 아직 시선을 돌리지 않는다
    ptr(canvas, 'pointermove', 1, 112, 300);
    expect(looks).toEqual([[12, 0]]); // 문턱을 넘으면 모인 움직임이 한꺼번에 들어간다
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
  test('setPointerCapture 가 던져도 핸들러는 던지지 않는다', () => {
    (canvas as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {
      throw new Error('NotFoundError');
    };
    (canvas as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => {
      throw new Error('NotFoundError');
    };
    expect(() => {
      ptr(canvas, 'pointerdown', 1, 700, 300);
      ptr(canvas, 'pointerdown', 2, 100, 300);
      ptr(canvas, 'pointermove', 1, 710, 300);
      ptr(canvas, 'pointerup', 1, 710, 300);
      zones.release();
    }).not.toThrow();
    expect(looks).toEqual([[10, 0]]);
  });
  test('releaseStick: 스틱만 풀고 시선 끌기는 이어진다', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    stickEvents.length = 0;
    zones.releaseStick();
    expect(zones.stick()).toBeNull();
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
    expect(stickEvents.at(-1)).toBeNull();
    ptr(canvas, 'pointermove', 2, 715, 300);
    expect(looks).toEqual([[15, 0]]);
    ptr(canvas, 'pointermove', 1, 100, 250); // 풀린 스틱 포인터는 되살아나지 않는다
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
  });
  test('스틱이 아닌 포인터가 떼어져도 스틱은 산다', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointermove', 1, 100, 250);
    ptr(canvas, 'pointerup', 2, 700, 300);
    expect(zones.stick()).not.toBeNull();
    expect(zones.move().forward).toBeCloseTo(50 / STICK_RADIUS_PX);
    ptr(canvas, 'pointerup', 9, 0, 0); // 모르는 포인터
    expect(zones.stick()).not.toBeNull();
  });
  test('스틱이 눌린 채 setEnabled(false) 면 스틱이 지워진다', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointermove', 1, 100, 250);
    stickEvents.length = 0;
    zones.setEnabled(false);
    expect(zones.stick()).toBeNull();
    expect(zones.move()).toEqual({ forward: 0, strafe: 0 });
    expect(stickEvents.at(-1)).toBeNull();
  });
  test('스틱과 끌기가 모두 눌렸을 때 왼편의 세 번째 손가락은 무시', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointerdown', 3, 150, 300);
    ptr(canvas, 'pointermove', 3, 190, 300);
    expect(looks).toEqual([]);
    expect(zones.stick()).toEqual({ cx: 100, cy: 300, kx: 100, ky: 300 });
    ptr(canvas, 'pointerup', 3, 190, 300);
    expect(zones.stick()).not.toBeNull();
  });
});

describe('tap detection (R8)', () => {
  let taps: Array<[number, number]>;
  let clock: number;
  beforeEach(() => {
    zones.destroy();
    taps = [];
    clock = 1000;
    zones = createPointerZones({
      canvas,
      stickEnabled: () => stickOn,
      onLook: (dx, dy) => looks.push([dx, dy]),
      onTap: (x, y) => taps.push([x, y]),
      now: () => clock,
    });
  });

  test('constants', () => {
    expect(TAP_MOVE_PX).toBe(8);
    expect(TAP_MS).toBe(400);
  });

  test('a press released within 5 px after 300 ms is one tap and never turns the view', () => {
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointermove', 1, 703, 304);
    clock += 300;
    ptr(canvas, 'pointerup', 1, 703, 304);
    expect(taps).toEqual([[703, 304]]);
    expect(looks).toEqual([]);
  });

  test('tap coordinates are relative to the canvas top-left', () => {
    canvas.getBoundingClientRect = () => ({ left: 50, top: 20, right: 1050, bottom: 520, width: 1000, height: 500, x: 50, y: 20, toJSON: () => ({}) });
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointerup', 1, 700, 300);
    expect(taps).toEqual([[650, 280]]);
  });

  test('dragging 20 px turns the view from the moment 8 px is crossed, loses nothing, and does not tap', () => {
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointermove', 1, 705, 300);
    ptr(canvas, 'pointermove', 1, 707, 300);
    expect(looks).toEqual([]);
    ptr(canvas, 'pointermove', 1, 712, 300); // 12 px: 문턱을 넘음
    expect(looks).toEqual([[12, 0]]);
    ptr(canvas, 'pointermove', 1, 720, 300);
    const sum = looks.reduce((a, [dx]) => a + dx, 0);
    expect(sum).toBe(20); // 끌기의 합이 전과 같다
    clock += 100;
    ptr(canvas, 'pointerup', 1, 720, 300);
    expect(taps).toEqual([]);
  });

  test('coming back near the start after crossing 8 px is still not a tap', () => {
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointermove', 1, 720, 300);
    ptr(canvas, 'pointermove', 1, 701, 300);
    ptr(canvas, 'pointerup', 1, 701, 300);
    expect(taps).toEqual([]);
  });

  test('holding for 500 ms is not a tap', () => {
    ptr(canvas, 'pointerdown', 1, 700, 300);
    clock += 500;
    ptr(canvas, 'pointerup', 1, 700, 300);
    expect(taps).toEqual([]);
  });

  test('a touch press in the left zone while walking is the stick and never a tap', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    clock += 100;
    ptr(canvas, 'pointerup', 1, 100, 300);
    expect(taps).toEqual([]);
  });

  test('a touch in the left zone taps when the stick is not offered (sky view)', () => {
    stickOn = false;
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerup', 1, 100, 300);
    expect(taps).toEqual([[100, 300]]);
  });

  test('a short mouse press in the left zone taps', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300, 'mouse');
    clock += 150;
    ptr(canvas, 'pointerup', 1, 100, 300, 'mouse');
    expect(taps).toEqual([[100, 300]]);
  });

  test('no tap after setEnabled(false), cancel, blur or hidden', () => {
    zones.setEnabled(false);
    ptr(canvas, 'pointerdown', 1, 700, 300);
    ptr(canvas, 'pointerup', 1, 700, 300);
    zones.setEnabled(true);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointercancel', 2, 700, 300);
    ptr(canvas, 'pointerup', 2, 700, 300);
    ptr(canvas, 'pointerdown', 3, 700, 300);
    window.dispatchEvent(new Event('blur'));
    ptr(canvas, 'pointerup', 3, 700, 300);
    expect(taps).toEqual([]);
  });

  test('a stick finger and a tapping finger together: the second finger taps, the stick lives on', () => {
    ptr(canvas, 'pointerdown', 1, 100, 300);
    ptr(canvas, 'pointerdown', 2, 700, 300);
    ptr(canvas, 'pointerup', 2, 700, 300);
    expect(taps).toEqual([[700, 300]]);
    expect(zones.stick()).not.toBeNull();
  });
});
