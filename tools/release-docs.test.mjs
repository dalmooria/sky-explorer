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

describe('the design copy lists where it differs from the original design (G)', () => {
  const text = read('docs/design.md');
  const start = text.indexOf('## 원본 설계와 다른 곳\n');
  const end = text.indexOf('## 1. 의도\n');
  it('the section comes before section 1 and lists six places, each with its reason or "까닭 기록 없음"', () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const items = text.slice(start, end).split('\n').filter((l) => /^\d+\. /.test(l));
    expect(items).toHaveLength(6);
    for (const i of items) expect(i, i).toMatch(/까닭 기록 없음|커밋 메시지/);
  });
  it('the section writes no local path', () => {
    const sec = text.slice(start, end);
    // 개인 폴더 이름은 조각을 이어 만든다(이 파일 자체가 저장소 위생 검색에 걸리지 않게, check-release.mjs 와 같은 방법)
    const personal = new RegExp(['~\\/', '\\/' + 'Users\\/', 'jo' + '_workspace', '\\.superpowers\\/brainstorm', '\\.html'].join('|'));
    expect(sec).not.toMatch(personal);
  });
  it('apart from the added section, docs/design.md is byte for byte what it was', async () => {
    const crypto = await import('node:crypto');
    const before = text.slice(0, start) + text.slice(end);
    // SHA-256 of docs/design.md at commit 15d22a8, with the one change of the link to the research document (difference 6)
    expect(crypto.createHash('sha256').update(before).digest('hex')).toBe('362995aea3899aa5457badd24971df5f0f71364b7b1a079ee89cf6964392fd0f');
  });
});

describe('README states the current status (G)', () => {
  const readme = read('README.md');
  it('says phases 1 to 5 are built and links all five verification documents', () => {
    expect(readme).toContain('지금은 5단계(마무리)까지 만들어져 있다.');
    expect(readme).not.toContain('3단계(망원경)까지 만들어져 있다');
    for (const f of ['phase-1-gates.md', 'phase-2-exploration.md', 'phase-3-telescope.md', 'phase-4-discovery.md', 'phase-5-finish.md']) {
      expect(readme).toContain(`(docs/verification/${f})`);
      expect(fs.existsSync(path.join(ROOT, 'docs/verification', f)), f).toBe(true);
    }
  });
  it('says what is not done (real phones, deployment, the child test) and points to docs/trial-test.md', () => {
    expect(readme).toContain('아직 하지 않은 것: 실제 휴대폰에서의 확인, 배포, 어린이 시험. 사용자가 볼 것은 [docs/trial-test.md](docs/trial-test.md)에 모았다.');
  });
});
