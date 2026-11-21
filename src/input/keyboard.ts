import type { MoveInput } from '../world/movement';
import { isTextEntry, shouldIgnoreKey } from './key-filter';

/** W/S/A/D 와 화살표 위·아래는 이동, 화살표 왼쪽·오른쪽은 돌기. */
export interface KeyboardInput {
  move(): MoveInput;
  turn(): number;
  setEnabled(on: boolean): void;
  destroy(): void;
}

const FORWARD = ['KeyW', 'ArrowUp'];
const BACK = ['KeyS', 'ArrowDown'];
const LEFT = ['KeyA'];
const RIGHT = ['KeyD'];
const TURN_LEFT = ['ArrowLeft'];
const TURN_RIGHT = ['ArrowRight'];
const ALL = new Set([...FORWARD, ...BACK, ...LEFT, ...RIGHT, ...TURN_LEFT, ...TURN_RIGHT]);

type Doc = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState' | 'activeElement'>;

export function createKeyboardInput(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  doc: Doc = document,
): KeyboardInput {
  const down = new Set<string>();
  let enabled = true;

  const clear = () => down.clear();
  const onKeyDown = (e: Event) => {
    const k = e as KeyboardEvent;
    // macOS 는 Cmd 가 눌린 동안 글자 키의 keyup 을 보내지 않으므로, Cmd 가 보이면 모두 푼다.
    if (k.metaKey) clear();
    // 자동 반복은 새로 누른 것이 아니다. 끈 사이에 계속 누르고 있던 키가 다시 켜질 때 되살아나지 않게 한다.
    if (k.repeat) return;
    if (!enabled || !ALL.has(k.code) || shouldIgnoreKey(k, doc)) return;
    down.add(k.code);
  };
  const onKeyUp = (e: Event) => {
    if ((e as KeyboardEvent).metaKey) clear();
    else down.delete((e as KeyboardEvent).code);
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') clear();
  };
  // 글자 입력 요소로 초점이 옮겨 가면 그 앞에 눌려 있던 키는 풀어 둔다(그 요소에서 뗀 keyup 은 오지 않을 수 있다).
  const onFocusIn = (e: Event) => {
    if (isTextEntry(e.target as Element | null)) clear();
  };
  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', clear);
  doc.addEventListener('visibilitychange', onVisibility);
  doc.addEventListener('focusin', onFocusIn);

  const axis = (plus: string[], minus: string[]) =>
    (plus.some((c) => down.has(c)) ? 1 : 0) - (minus.some((c) => down.has(c)) ? 1 : 0);

  return {
    move: () => ({ forward: axis(FORWARD, BACK), strafe: axis(RIGHT, LEFT) }),
    turn: () => axis(TURN_RIGHT, TURN_LEFT),
    setEnabled(on) {
      enabled = on;
      if (!on) clear();
    },
    destroy() {
      clear();
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', clear);
      doc.removeEventListener('visibilitychange', onVisibility);
      doc.removeEventListener('focusin', onFocusIn);
    },
  };
}
