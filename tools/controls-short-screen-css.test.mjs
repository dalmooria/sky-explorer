import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레이아웃 자체는 실제 브라우저에서 잰다(568x320, 낮, 첫 안내, 망원경 곁: 활동 막대가 위 왼쪽 판과 겹치지 않아야 한다).
// 여기서는 그 겹침을 없앤 규칙(낮은 화면에서 낮 안내와 단추의 가로 여백을 줄인 것)이 남아 있는지, 글자 크기는 그대로인지만 본다.
const css = fs.readFileSync(new URL('../src/ui/controls.css', import.meta.url), 'utf8');

/** `@media (max-height: N px) { ... }` 블록의 본문(중괄호 짝을 센다). */
function mediaBlock(source, query) {
  const start = source.indexOf(`@media (${query})`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(source.indexOf('{', start) + 1, i);
  }
  return '';
}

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
