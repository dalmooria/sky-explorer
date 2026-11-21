import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레이아웃 자체는 실제 브라우저(640x360, 360x640)에서 잰다. 여기서는 그 배치를 받치는 규칙이 남아 있는지만 본다.
const css = fs.readFileSync(new URL('../src/ui/map-screen.css', import.meta.url), 'utf8');
const rule = (selector) => {
  const escaped = selector.replace(/[.]/g, '\\.');
  const m = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
};

describe('map screen stylesheet', () => {
  it('bounds and scrolls the candidate area; the card never shrinks; the pick area may shrink', () => {
    expect(rule('.map-candidates')).toMatch(/max-height:/);
    expect(rule('.map-candidates')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.map-candidates')).toMatch(/min-height:\s*44px/);
    expect(rule('.map-card')).toMatch(/flex:\s*0 0 auto/);
    expect(rule('.map-pick')).toMatch(/flex:\s*0 1 auto/);
    expect(rule('.map-pick')).toMatch(/min-height:\s*0/);
  });
});
