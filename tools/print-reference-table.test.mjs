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

  it('has ten tables of 12 combinations (moon, Saturn, doubles, five open clusters, globulars/nebulae/galaxies, planets)', () => {
    const block = tableBlock();
    expect(block.match(/^### /gm)).toHaveLength(10);
    expect(block.match(/^\| 맨눈 \|/gm)).toHaveLength(10);
    for (const name of ['플레이아데스', '히아데스', '벌집성단', '이중성단', '보석상자성단']) expect(block).toContain(`산개성단 (${name},`);
    for (const name of ['M13', '오메가 센타우리', '큰부리새자리 47', '오리온 대성운', '고리성운', '석호성운', '용골자리 성운', '안드로메다 은하', '대마젤란은하', 'M81', 'M82']) expect(block).toContain(`${name} (`);
    for (const name of ['알비레오', '미자르와 알코르', '거문고자리 엡실론', '알마크', '남십자자리 알파']) expect(block).toContain(`${name} `);
  });

  it('has the owner check list and the cited Epsilon Lyrae override, without the unsourced remark', () => {
    expect(doc).toContain('## 확인할 것');
    expect(doc).toContain('출처에 맞춰 고침');
    expect(doc).toContain('virtually disappear');
    expect(doc).not.toContain('눈이 좋으면');
    // 작업 16: 낱별을 그리지 않는다는 말, 진하기 식, R19 조건이 확인할 것에 있다
    expect(doc).toContain('낱별은 자료가 없어 그리지 않았다(설계 8절의 "낱별로 풀리는 단계"를 채우지 못함)');
    expect(doc).toContain('0.6 × (0.35 + 0.65 × min(1, 사출동공 ÷ 7mm))');
    expect(doc).toContain('구경 100mm 이상이고 배율 100배 이상');
  });

  it('is what the printing tool prints', () => {
    const out = execFileSync(process.execPath, [fileURLToPath(new URL('./print-reference-table.mjs', import.meta.url))], {
      encoding: 'utf8',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    });
    expect(out.trim()).toBe(tableBlock().trim());
  }, 60000);
});
