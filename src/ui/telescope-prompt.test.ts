// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Explorer, ExplorerState } from '../explore/explorer';
import { PLACES } from '../data/places';
import { createConditionStore } from '../state/conditions';
import { createTelescopePrompt, type TelescopePrompt } from './telescope-prompt';

function fake() {
  let state: ExplorerState = { walker: { x: 0, z: 0 }, view: { azDeg: 180, altDeg: 0, fovDeg: 70 }, mode: 'walk', blend: 0, nearTelescope: false };
  const subs = new Set<(s: ExplorerState) => void>();
  const explorer = { state: () => state, subscribe: (l: (s: ExplorerState) => void) => (subs.add(l), () => subs.delete(l)) } as unknown as Explorer;
  return {
    explorer,
    set(p: Partial<ExplorerState>) {
      state = { ...state, ...p };
      subs.forEach((l) => l(state));
    },
    subs,
  };
}

let prompt: TelescopePrompt | undefined;
afterEach(() => {
  prompt?.destroy();
  document.body.replaceChildren();
});
const btn = () => [...document.querySelectorAll('button')].find((b) => b.textContent === '망원경 보기');
const visible = () => !!btn() && !btn()!.hidden && !btn()!.closest('[hidden]');

function build(opts: { suppressed?: () => boolean; targetId?: string | null } = {}) {
  const f = fake();
  const store = createConditionStore({ place: PLACES[0], instant: new Date('2026-11-20T12:00:00Z'), targetId: opts.targetId });
  const onUse = vi.fn();
  prompt = createTelescopePrompt({ container: document.body, explorer: f.explorer, store, onUse, suppressed: opts.suppressed });
  return { f, store, onUse };
}

describe('telescope prompt', () => {
  test('appears within reach in walk view and disappears when leaving', () => {
    const { f } = build();
    expect(visible()).toBe(false);
    f.set({ nearTelescope: true });
    expect(visible()).toBe(true);
    expect(btn()!.classList.contains('ctl-btn')).toBe(true);
    f.set({ nearTelescope: false });
    expect(visible()).toBe(false);
  });

  test('is hidden in sky view even when near', () => {
    const { f } = build();
    f.set({ nearTelescope: true, mode: 'sky' });
    expect(visible()).toBe(false);
    f.set({ mode: 'walk' });
    expect(visible()).toBe(true);
  });

  test('is hidden while suppressed (a screen is open) and sync() brings it back', () => {
    let open = false;
    const { f } = build({ suppressed: () => open });
    f.set({ nearTelescope: true });
    expect(visible()).toBe(true);
    open = true;
    prompt!.sync();
    expect(visible()).toBe(false);
    open = false;
    prompt!.sync();
    expect(visible()).toBe(true);
  });

  test('pressing it calls onUse with null, or with the current target id', () => {
    const a = build();
    a.f.set({ nearTelescope: true });
    btn()!.click();
    expect(a.onUse).toHaveBeenLastCalledWith(null);
    a.store.setTarget('moon');
    btn()!.click();
    expect(a.onUse).toHaveBeenLastCalledWith('moon');
  });

  test('destroy removes the button and stops listening', () => {
    const { f } = build();
    f.set({ nearTelescope: true });
    prompt!.destroy();
    expect(btn()).toBeUndefined();
    expect(f.subs.size).toBe(0);
  });
});

describe('telescope prompt focus', () => {
  test('focus() focuses the button only while it is shown', () => {
    const { f } = build();
    prompt!.focus();
    expect(document.activeElement).not.toBe(btn());
    f.set({ nearTelescope: true });
    prompt!.focus();
    expect(document.activeElement).toBe(btn());
  });
});
