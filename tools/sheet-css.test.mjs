import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레이아웃 자체는 실제 브라우저에서 잰다. 여기서는 휴대폰의 안전 영역(홈 표시줄, 노치)을 빼는 규칙이 남아 있는지만 본다.
const read = (name) => fs.readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8');
const declaration = (css, selector, prop) => {
  const escaped = selector.replace(/[.]/g, '\\.');
  const m = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  const body = m ? m[1] : '';
  const d = body.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]*);`));
  return d ? d[1] : '';
};

describe('sheet stylesheets keep clear of the safe area', () => {
  it('equipment bag: max-height subtracts both the top and the bottom inset; top uses the top inset', () => {
    const css = read('equipment-bag.css');
    const maxHeight = declaration(css, '.ctl-panel.equipment-bag', 'max-height');
    expect(maxHeight).toContain('env(safe-area-inset-bottom)');
    expect(maxHeight).toContain('env(safe-area-inset-top)');
    expect(maxHeight).toContain('--bottom-panel-height');
    expect(declaration(css, '.ctl-panel.equipment-bag', 'top')).toContain('env(safe-area-inset-top)');
  });

  it('target sheet: anchored above the bottom panel with the bottom inset', () => {
    const css = read('target-sheet.css');
    expect(declaration(css, '.ctl-panel.target-sheet', 'bottom')).toContain('env(safe-area-inset-bottom)');
  });

  it('target list: padding keeps both insets and both panel heights', () => {
    const css = read('target-list.css');
    expect(css).toContain('env(safe-area-inset-top) + var(--top-panel-height');
    expect(css).toContain('env(safe-area-inset-bottom) + var(--bottom-panel-height');
  });
});

describe('top-left panel keeps two rows with long city names', () => {
  it('the city button shrinks with an ellipsis and keeps a 44px floor; the equipment button does not shrink', () => {
    const css = read('controls.css');
    const place = declaration(css, '.ctl-placerow .ctl-place', 'flex') + declaration(css, '.ctl-placerow .ctl-place', 'min-width') + declaration(css, '.ctl-placerow .ctl-place', 'text-overflow') + declaration(css, '.ctl-placerow .ctl-place', 'white-space') + declaration(css, '.ctl-placerow .ctl-place', 'overflow');
    expect(place).toMatch(/0 1 auto/);
    expect(place).toContain('44px');
    expect(place).toContain('ellipsis');
    expect(place).toContain('nowrap');
    expect(place).toContain('hidden');
    expect(declaration(css, '.ctl-placerow', 'flex-wrap')).toBe('nowrap');
    expect(declaration(css, '.ctl-placerow .ctl-equipment', 'flex')).toMatch(/0 0 auto/);
  });
});
