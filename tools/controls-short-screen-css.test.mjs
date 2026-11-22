import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레이아웃 자체는 실제 브라우저에서 잰다(568x320, 낮, 첫 안내, 망원경 곁: 활동 막대가 위 왼쪽 판과 겹치지 않아야 한다).
// 여기서는 그 겹침을 없앤 규칙(낮은 화면에서 낮 안내와 단추의 가로 여백을 줄인 것)이 남아 있는지, 글자 크기는 그대로인지만 본다.
const css = fs.readFileSync(new URL('../src/ui/controls.css', import.meta.url), 'utf8');

/** `@media (max-height: N px) { ... }` 블록의 본문(중괄호 짝을 센다). */
function mediaBlocks(source, query) {
  const out = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf(`@media (${query})`, from);
    if (start < 0) return out;
    let depth = 0;
    const open = source.indexOf('{', start);
    let i = open;
    for (; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      if (source[i] === '}' && --depth === 0) break;
    }
    out.push(source.slice(open + 1, i));
    from = i;
  }
}
/** 같은 조건의 블록이 여럿이면 이어 붙인다. */
const mediaBlock = (source, query) => mediaBlocks(source, query).join('\n');

describe('controls.css at max-height 340px (e.g. 568x320)', () => {
  const block = mediaBlock(css, 'max-height: 340px');
  it('narrows the guidance padding and gaps and the button padding so the daytime text keeps its width', () => {
    expect(block).toMatch(/\.ctl-dock-upper\s*\{\s*gap:\s*6px;\s*\}/);
    expect(block).toMatch(/\.ctl-guidance\s*\{\s*padding:\s*6px;\s*gap:\s*6px;\s*\}/);
    expect(block).toMatch(/\.ctl-guidance \.ctl-btn,\s*\.ctl-dock-row \.ctl-btn\s*\{\s*padding:\s*8px 6px;\s*\}/);
  });
  it('does not shrink any text there (no font-size, no line-height in the block)', () => {
    expect(block).not.toMatch(/font-size|line-height/);
  });
});

// ---- 활동 막대 높이 상한(낮은 화면). 레이아웃 자체(막대가 날짜 단추를 덮지 않는 것)는 실제 브라우저의 측정으로만 확인한다.
const read = (n) => fs.readFileSync(new URL(`../src/ui/${n}`, import.meta.url), 'utf8');
describe('activity bar height cap on short screens', () => {
  it('every activity-bar max-height rule includes the layout-measured cap', () => {
    for (const f of ['activity-bar.css', 'mission-panel.css', 'first-guide.css', 'sky-compare.css']) {
      const rules = [...read(f).matchAll(/max-height:\s*([^;}]*)[;}]/g)].map((m) => m[1]).filter((v) => /vh|em/.test(v) && !/none/.test(v));
      const bar = rules.filter((v) => v.includes('3.8em') || v.includes('9em') || v.includes('13em') || v.includes('38vh'));
      expect(bar.length).toBeGreaterThan(0);
      for (const v of bar) expect(v).toContain('var(--activity-bar-cap, 9999px)');
    }
  });
  it('the cap is switched on only at max-height 480px and takes the value from --activity-bar-max', () => {
    const css = read('activity-bar.css');
    const block = mediaBlock(css, 'max-height: 480px');
    expect(block).toContain('--activity-bar-cap: var(--activity-bar-max, 9999px)');
    expect(block).toContain('overscroll-behavior: contain');
    const outside = css.split('\n').filter((l) => /--activity-bar-cap:/.test(l)).length;
    expect(outside).toBe(1); // 정의는 480px 블록의 한 줄뿐(다른 곳은 var()로 읽기만 한다)
  });
  it('at 340px the guide and mission text scrolls on its own while the buttons stay (no font-size or line-height there)', () => {
    const block = mediaBlocks(read('activity-bar.css'), 'max-height: 340px').at(-1); // 이 줄을 위해 더한 마지막 블록
    expect(block).toMatch(/\.mb-line,[^{]*\.fg-line\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain/);
    expect(block).toMatch(/flex-wrap:\s*nowrap/);
    expect(block).not.toMatch(/font-size|line-height/);
  });
});
