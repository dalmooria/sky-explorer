// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Explorer, ExplorerState } from '../explore/explorer';
import type { StickState } from '../input/pointer-zones';
import { createExploreHud, HINT_KEYS, HINT_TOUCH, type ExploreHud } from './explore-hud';

function fake(mode: 'walk' | 'sky' = 'walk') {
  let state: ExplorerState = { walker: { x: 0, z: 0 }, view: { azDeg: 180, altDeg: 0, fovDeg: 70 }, mode, blend: 0, nearTelescope: false };
  const subs = new Set<(s: ExplorerState) => void>();
  const views = new Set<(v: ExplorerState['view']) => void>();
  const explorer = {
    state: () => state,
    toggleMode: vi.fn(),
    setAutoSkyView: vi.fn(),
    subscribe: (l: (s: ExplorerState) => void) => (subs.add(l), () => subs.delete(l)),
    onView: (l: (v: ExplorerState['view']) => void) => (views.add(l), () => views.delete(l)),
  } as unknown as Explorer;
  return {
    explorer,
    setMode(m: 'walk' | 'sky') {
      state = { ...state, mode: m };
      subs.forEach((l) => l(state));
    },
    look() {
      views.forEach((l) => l(state.view));
    },
  };
}
function zonesFake() {
  const ls = new Set<(s: StickState | null) => void>();
  return { onStick: (l: (s: StickState | null) => void) => (ls.add(l), () => ls.delete(l)), emit: (s: StickState | null) => ls.forEach((l) => l(s)) };
}

let hud: ExploreHud | undefined;
afterEach(() => {
  hud?.destroy();
  document.body.replaceChildren();
});

function build(opts: { touch?: boolean; mode?: 'walk' | 'sky'; inputEnabled?: () => boolean; showHint?: boolean } = {}) {
  const panel = document.createElement('div');
  panel.className = 'ctl-top-right';
  document.body.append(panel);
  const f = fake(opts.mode);
  const z = zonesFake();
  const onMenu = vi.fn();
  hud = createExploreHud({ container: document.body, explorer: f.explorer, zones: z, touch: opts.touch ?? false, inputEnabled: opts.inputEnabled, onMenu, showHint: opts.showHint });
  return { f, z, onMenu, panel };
}
const btn = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;
const hint = () => document.querySelector('.explore-hint') as HTMLElement | null;
const hintVisible = () => !!hint() && !hint()!.hidden;

describe('explore hud', () => {
  test('시점 버튼 글자와 누르기, ctl-btn 클래스, 위 오른쪽 판 안', () => {
    const { f, panel } = build();
    const b = btn('하늘 보기');
    expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(panel.contains(b)).toBe(true);
    b.click();
    expect(f.explorer.toggleMode).toHaveBeenCalled();
    f.setMode('sky');
    expect(btn('걷기')).toBeTruthy();
  });
  test('"메뉴" 버튼: 위 오른쪽 판 안, 시점 버튼 뒤, aria-haspopup·aria-expanded, 누르면 onMenu', () => {
    const { panel, onMenu } = build();
    const b = btn('메뉴');
    expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(panel.contains(b)).toBe(true);
    expect([...panel.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['하늘 보기', '메뉴']);
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(hud!.menuButton).toBe(b);
    hud!.setMenuOpen(true);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    hud!.setMenuOpen(false);
    expect(b.getAttribute('aria-expanded')).toBe('false');
    b.click();
    expect(onMenu).toHaveBeenCalledTimes(1);
  });
  test('"올려다보면 하늘 보기"는 위 오른쪽 판에 더 이상 없다(메뉴로 옮겼다)', () => {
    build();
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === '올려다보면 하늘 보기')).toBe(false);
  });
  test('스틱 그림은 onStick 이 값을 주는 동안에만, 손잡이는 값과 같은 자리', () => {
    const { z } = build();
    const el = document.querySelector('.explore-stick') as HTMLElement;
    expect(el.hidden).toBe(true);
    z.emit({ cx: 100, cy: 300, kx: 100, ky: 260 });
    expect(el.hidden).toBe(false);
    const knob = el.querySelector('.explore-stick-knob') as HTMLElement;
    expect(knob.style.left).toBe('100px');
    expect(knob.style.top).toBe('260px');
    const base = el.querySelector('.explore-stick-base') as HTMLElement;
    expect(base.style.left).toBe('100px');
    expect(base.style.top).toBe('300px');
    z.emit(null);
    expect(el.hidden).toBe(true);
  });
  test('안내: 터치면 HINT_TOUCH, 아니면 HINT_KEYS, 입력이 오면 사라지고 다시 안 나온다', () => {
    const t = build({ touch: true });
    expect(hintVisible()).toBe(true);
    expect(hint()!.textContent).toBe(HINT_TOUCH);
    t.z.emit({ cx: 1, cy: 1, kx: 1, ky: 1 });
    expect(hintVisible()).toBe(false);
    t.f.setMode('sky');
    t.f.setMode('walk');
    expect(hintVisible()).toBe(false);
  });
  test('showHint: false 면 안내는 한 번도 보이지 않는다(기본은 true)', () => {
    const t = build({ showHint: false });
    expect(hintVisible()).toBe(false);
    t.f.setMode('sky');
    t.f.setMode('walk');
    expect(hintVisible()).toBe(false);
    hud!.destroy();
    document.body.replaceChildren();
    build({ showHint: true });
    expect(hintVisible()).toBe(true);
  });
  test('안내: 키보드 문구와 시선 입력으로 사라짐', () => {
    const t = build();
    expect(hint()!.textContent).toBe(HINT_KEYS);
    t.f.look();
    expect(hintVisible()).toBe(false);
  });
  test('안내: 이동 키로 사라진다', () => {
    build();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(hintVisible()).toBe(false);
  });
  test('하늘 보기에서 시작하면 안내가 없고, 걷기로 처음 들어오면 보인다', () => {
    const t = build({ mode: 'sky' });
    expect(hintVisible()).toBe(false);
    t.f.setMode('walk');
    expect(hintVisible()).toBe(true);
  });
  test('입력 요소에 친 방향키로는 안내가 사라지지 않는다', () => {
    build();
    const sel = document.createElement('select');
    document.body.append(sel);
    sel.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown' }));
    expect(hintVisible()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', ctrlKey: true }));
    expect(hintVisible()).toBe(true);
  });
  test('안내가 사라진 뒤에는 시선이 바뀌어도 안내 요소를 다시 건드리지 않는다', async () => {
    const t = build();
    t.f.look(); // 사라짐
    expect(hintVisible()).toBe(false);
    const writes: MutationRecord[] = [];
    const mo = new MutationObserver((r) => writes.push(...r));
    mo.observe(hint()!, { attributes: true });
    for (let i = 0; i < 10; i++) t.f.look();
    t.f.setMode('sky');
    t.f.setMode('walk');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    await Promise.resolve();
    writes.push(...mo.takeRecords());
    mo.disconnect();
    expect(writes).toHaveLength(0);
  });
  test('입력이 꺼져 있는 동안(지도가 열림) 이동 키로는 안내가 사라지지 않는다', () => {
    let enabled = false;
    build({ inputEnabled: () => enabled });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(hintVisible()).toBe(true);
    enabled = true;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(hintVisible()).toBe(false);
  });
});
