import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** Blockquote paragraphs of a markdown text (consecutive "> " lines), without the marker. */
function blockquotes(md) {
  const out = [];
  let cur = [];
  for (const line of md.split('\n')) {
    if (line.startsWith('>')) cur.push(line.replace(/^>\s?/, ''));
    else if (cur.length) {
      out.push(norm(cur.join(' ')));
      cur = [];
    }
  }
  if (cur.length) out.push(norm(cur.join(' ')));
  return out;
}

describe('quotations in the release documents', () => {
  const design = norm(read('docs/design.md'));
  for (const f of ['docs/deploy.md', 'docs/trial-test.md']) {
    it(`${f}: every blockquote is a verbatim part of docs/design.md`, () => {
      const quotes = blockquotes(read(f));
      expect(quotes.length).toBeGreaterThan(0);
      for (const q of quotes) expect(design.includes(q), `not in design.md: ${q}`).toBe(true);
    });
  }
  it('docs/deploy.md quotes the "계획의 끝" paragraph and the 18절 pre-check line', () => {
    const q = blockquotes(read('docs/deploy.md')).join('\n');
    expect(q).toContain('일반 공개는 게임물관리위원회 사전 확인을 거친 뒤의 별도 단계다.');
    expect(q).toContain('공개 전에 게임물관리위원회에 사전 확인을 요청한다.');
  });
  it('neither document carries the sentence that is not in the design', () => {
    for (const f of ['docs/deploy.md', 'docs/trial-test.md']) expect(read(f)).not.toContain('시범 배포는 접근이 제한된 주소에서 한다');
  });
});
