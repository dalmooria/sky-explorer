// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createActivityBar, type ActivityBar } from './activity-bar';
import { createOverlays, type Overlays } from './overlays';

let host: HTMLElement;
let overlays: Overlays;
let bar: ActivityBar;

beforeEach(() => {
  host = document.createElement('div');
  host.className = 'ctl-dock-upper';
  const existing = document.createElement('button');
  existing.textContent = '망원경 보기';
  host.append(existing);
  document.body.append(host);
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  bar = createActivityBar({ host, overlays });
});
afterEach(() => {
  bar.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const row = () => host.querySelector<HTMLElement>('.activity-bar')!;
const visibleSlots = () => (['compare', 'mission', 'guide'] as const).filter((id) => !bar.slot(id).hidden);

describe('activity bar', () => {
  test('is one row inside the host, above the existing children, empty and hidden at first', () => {
    expect(row().parentElement).toBe(host);
    expect(host.firstElementChild).toBe(row());
    expect(row().hidden).toBe(true);
    expect(visibleSlots()).toEqual([]);
    expect(row().textContent).toBe('');
  });

  test('slot(id) returns the same stable container inside the row on every call', () => {
    for (const id of ['compare', 'mission', 'guide'] as const) {
      const s = bar.slot(id);
      expect(bar.slot(id)).toBe(s);
      expect(s.parentElement).toBe(row());
      expect(s.hidden).toBe(true);
    }
    expect(bar.slot('compare')).not.toBe(bar.slot('mission'));
    bar.setActive('compare', true);
    bar.setActive('compare', false);
    expect(bar.slot('compare')).toBe(bar.slot('compare'));
  });

  test('one activity shows at a time in the order compare, mission, guide', () => {
    bar.setActive('guide', true);
    bar.setActive('mission', true);
    expect(row().hidden).toBe(false);
    expect(visibleSlots()).toEqual(['mission']);
    bar.setActive('compare', true);
    expect(visibleSlots()).toEqual(['compare']);
    bar.setActive('compare', false);
    expect(visibleSlots()).toEqual(['mission']);
    bar.setActive('mission', false);
    expect(visibleSlots()).toEqual(['guide']);
    bar.setActive('guide', false);
    expect(visibleSlots()).toEqual([]);
    expect(row().hidden).toBe(true);
  });

  test('hidden slots are hidden by the attribute, and setActive on an already-active id is a no-op', () => {
    bar.setActive('mission', true);
    expect(bar.slot('compare').hasAttribute('hidden')).toBe(true);
    const mo = new MutationObserver(() => {});
    mo.observe(row(), { attributes: true, subtree: true });
    bar.setActive('mission', true);
    bar.setActive('compare', false);
    expect(mo.takeRecords()).toEqual([]);
    mo.disconnect();
  });

  test('the whole row hides while a screen is open and comes back when it closes', () => {
    bar.setActive('compare', true);
    const screen = overlays.register('map', 'screen', () => {});
    screen.opened();
    expect(row().hidden).toBe(true);
    screen.closed();
    expect(row().hidden).toBe(false);
    expect(visibleSlots()).toEqual(['compare']);
  });

  test('the same for a modal; and a sheet does not hide it', () => {
    bar.setActive('mission', true);
    const modal = overlays.register('dlg', 'modal', () => {});
    modal.opened();
    expect(row().hidden).toBe(true);
    modal.closed();
    expect(row().hidden).toBe(false);
    const sheet = overlays.register('sh', 'sheet', () => {});
    sheet.opened();
    expect(row().hidden).toBe(false);
  });

  test('activating while a screen is open stays hidden until it closes', () => {
    const screen = overlays.register('map', 'screen', () => {});
    screen.opened();
    bar.setActive('guide', true);
    expect(row().hidden).toBe(true);
    screen.closed();
    expect(row().hidden).toBe(false);
  });

  test('destroy removes the row and stops listening: a later screen does not change the row', () => {
    bar.setActive('guide', true);
    const r = row();
    expect(r.hidden).toBe(false);
    bar.destroy();
    expect(host.querySelector('.activity-bar')).toBeNull();
    const screen = overlays.register('map', 'screen', () => {});
    screen.opened();
    expect(r.hidden).toBe(false); // 듣고 있었다면 숨었을 것이다
  });
});
