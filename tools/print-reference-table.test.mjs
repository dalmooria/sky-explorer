import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderReferenceTable } from '../src/observe/reference-table.ts';

const doc = readFileSync(new URL('../docs/observing-reference.md', import.meta.url), 'utf8');

function tableBlock() {
  const m = doc.match(/<!-- 기준표 시작 -->\n([\s\S]*?)<!-- 기준표 끝 -->/);
  if (!m) throw new Error('기준표 블록이 문서에 없다');
  return m[1];
}

describe('observing reference document', () => {
  it('starts with the review notice exactly', () => {
    const first = doc.split('\n\n')[1];
    expect(first).toBe(
      "이 표의 단계 가운데 '근사'와 '가정'은 광학 식에서 유도했거나 이 프로젝트가 정한 값이고, 관측 안내 자료로 확인하지 못했다. 사용자의 검토를 기다린다.",
    );
  });

  it('contains the table that renderReferenceTable() produces', () => {
    expect(tableBlock().trim()).toBe(renderReferenceTable().trim());
  });

  it('has nine tables of 12 combinations (moon, Saturn, doubles, five open clusters, planets)', () => {
    const block = tableBlock();
    expect(block.match(/^### /gm)).toHaveLength(9);
    expect(block.match(/^\| 맨눈 \|/gm)).toHaveLength(9);
    for (const name of ['플레이아데스', '히아데스', '벌집성단', '이중성단', '보석상자성단']) expect(block).toContain(`산개성단 (${name},`);
    for (const name of ['알비레오', '미자르와 알코르', '거문고자리 엡실론', '알마크', '남십자자리 알파']) expect(block).toContain(`${name} `);
  });

  it('has the owner check list and the cited Epsilon Lyrae override, without the unsourced remark', () => {
    expect(doc).toContain('## 확인할 것');
    expect(doc).toContain('출처에 맞춰 고침');
    expect(doc).toContain('virtually disappear');
    expect(doc).not.toContain('눈이 좋으면');
  });

  it('is what the printing tool prints', () => {
    const out = execFileSync(process.execPath, [fileURLToPath(new URL('./print-reference-table.mjs', import.meta.url))], {
      encoding: 'utf8',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    });
    expect(out.trim()).toBe(tableBlock().trim());
  }, 60000);
});
