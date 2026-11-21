// 자료 출처 화면의 주소는 고를 수 있어야 하고(index.html 이 전체에 user-select: none 을 건다) 어디서든 줄바꿈해야 한다.
// vitest 는 .css 를 비워 읽으므로 여기서 파일을 직접 읽는다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(new URL('../src/ui/sources-screen.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// 선택자 목록에 이 선택자가 든 모든 규칙의 본문을 이어 붙인다.
const block = (selector) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').some((x) => x.trim() === selector))
    .map((m) => m[2])
    .join(';');

describe('sources-screen.css', () => {
  it('.ss-url can be selected and wraps anywhere', () => {
    const b = block('.ss-url');
    expect(b).toMatch(/(^|[\s;])user-select:\s*text/);
    expect(b).toMatch(/-webkit-user-select:\s*text/);
    expect(b).toMatch(/overflow-wrap:\s*anywhere/);
  });
  it('the licence and author texts can be selected too', () => {
    for (const sel of ['.ss-author', '.ss-licence']) {
      expect(block(sel), sel).toMatch(/(^|[\s;])user-select:\s*text/);
      expect(block(sel), sel).toMatch(/-webkit-user-select:\s*text/);
    }
  });
  it('the screen content never scrolls sideways', () => {
    expect(block('.ss-scroll')).toMatch(/overflow-x:\s*hidden/);
  });
});
