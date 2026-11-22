// 수치 칸의 쉬운 뜻(10-8): 늘 보이는 작은 글(12px 이상), 줄의 이름 아래 한 줄을 차지한다.
// vitest 는 .css 를 비워 읽으므로 여기서 파일을 직접 읽는다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(new URL('../src/ui/observe-screen.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (selector) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').some((x) => x.trim() === selector))
    .map((m) => m[2])
    .join(';');

describe('observe-screen.css: the easy meaning in the numbers panel', () => {
  it('.os-row-meaning has its own grid area under the label and a font size of at least 12px', () => {
    const b = block('.os-row-meaning');
    expect(b).toMatch(/grid-area:\s*meaning/);
    const px = Number(/font-size:\s*(\d+(?:\.\d+)?)px/.exec(b)?.[1]);
    expect(px).toBeGreaterThanOrEqual(12);
    expect(b).not.toMatch(/display:\s*none/);
  });
  it('the row grid has a meaning line spanning all three columns, between the label line and the extra line', () => {
    expect(block('.os-row')).toMatch(/grid-template-areas:\s*'label value basis'\s*'meaning meaning meaning'\s*'extra extra extra'/);
  });
  it('the numbers still sit inside the scrolling column (.os-scroll keeps overflow-y: auto and min-height: 0)', () => {
    expect(block('.os-scroll')).toMatch(/overflow-y:\s*auto/);
    expect(block('.os-scroll')).toMatch(/min-height:\s*0/);
  });
  it('the meaning wraps inside the row: normal white space, breaks anywhere, may shrink (only the browser check covers the real layout)', () => {
    const m = block('.os-row-meaning');
    expect(m).toMatch(/white-space:\s*normal/);
    expect(m).toMatch(/overflow-wrap:\s*anywhere/);
    expect(m).toMatch(/min-width:\s*0/);
    expect(m).toMatch(/grid-column:\s*1\s*\/\s*-1/);
  });
  it('the value column cannot force the label column to one line, and the rows never widen the panel', () => {
    expect(block('.os-row')).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*max-content\)\s+auto/);
    expect(block('.os-row')).toMatch(/min-width:\s*0/);
    for (const sel of ['.os-row-label', '.os-row-value']) {
      expect(block(sel), sel).toMatch(/min-width:\s*0/);
      expect(block(sel), sel).toMatch(/overflow-wrap:\s*anywhere/);
    }
    expect(block('.os-numbers')).toMatch(/min-width:\s*0/);
    expect(block('.os-numbers')).toMatch(/max-width:\s*100%/);
  });
});
