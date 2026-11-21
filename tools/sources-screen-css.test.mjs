// 자료 출처 화면의 주소는 고를 수 있어야 하고(index.html 이 전체에 user-select: none 을 건다) 어디서든 줄바꿈해야 한다.
// vitest 는 .css 를 비워 읽으므로 여기서 파일을 직접 읽는다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(new URL('../src/ui/sources-screen.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (selector) => {
  const m = new RegExp(`(?:^|\\})\\s*${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  return m ? m[1] : '';
};

describe('sources-screen.css', () => {
  it('.ss-url can be selected and wraps anywhere', () => {
    const b = block('.ss-url');
    expect(b).toMatch(/(^|[\s;])user-select:\s*text/);
    expect(b).toMatch(/-webkit-user-select:\s*text/);
    expect(b).toMatch(/overflow-wrap:\s*anywhere/);
  });
  it('the screen content never scrolls sideways', () => {
    expect(block('.ss-scroll')).toMatch(/overflow-x:\s*hidden/);
  });
});
