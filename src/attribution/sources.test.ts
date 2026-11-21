import { describe, expect, test } from 'vitest';
import attribution from '../../ATTRIBUTION.md?raw';
import { NOT_IN_APP, NOTES_KO, SOURCES } from './sources';

/** ATTRIBUTION.md 의 표의 줄(머리줄과 구분줄은 뺀다)과 그 줄의 id. */
const rows = attribution
  .split('\n')
  .filter((l) => l.startsWith('|') && !l.startsWith('| 자료 ') && !l.startsWith('| ---'))
  .map((line) => ({ line, id: /^\| <!-- id: ([a-z0-9-]+) -->/.exec(line)?.[1] ?? null }));
const rowOf = (id: string) => rows.find((r) => r.id === id)?.line;

describe('ATTRIBUTION.md ↔ SOURCES', () => {
  test('every table row starts with an id comment, and ids are unique', () => {
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter((r) => r.id === null).map((r) => r.line.slice(0, 40))).toEqual([]);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('every row id is in exactly one of SOURCES and NOT_IN_APP, and nothing else is listed', () => {
    const inSources = SOURCES.map((s) => s.id);
    expect(new Set(inSources).size).toBe(inSources.length);
    expect(new Set(NOT_IN_APP).size).toBe(NOT_IN_APP.length);
    for (const r of rows) expect([inSources.includes(r.id!), NOT_IN_APP.includes(r.id!)].filter(Boolean)).toHaveLength(1);
    const rowIds = new Set(rows.map((r) => r.id));
    for (const id of [...inSources, ...NOT_IN_APP]) expect(rowIds.has(id)).toBe(true);
  });

  test('NOT_IN_APP holds the dev tool and the Horizons test values; the observing-reference row is shown', () => {
    expect([...NOT_IN_APP].sort()).toEqual(['horizons-fixtures', 'plugin-basic-ssl']);
    expect(SOURCES.some((s) => s.id === 'observing-reference')).toBe(true);
  });

  test.each(SOURCES.map((s) => [s.id, s] as const))('%s: author, licence, every url and the checked date are verbatim in its row', (id, s) => {
    const line = rowOf(id)!;
    expect(line).toBeDefined();
    expect(s.author).not.toBe('');
    expect(s.licence).not.toBe('');
    expect(line).toContain(s.author);
    expect(line).toContain(s.licence);
    expect(s.urls.length).toBeGreaterThan(0);
    for (const u of s.urls) expect(line).toContain(u);
    expect(line).toContain(s.checked);
    expect(s.nameKo).not.toBe('');
  });

  test('changesKo is "바꾸지 않았어." only where the row says there was no change', () => {
    for (const s of SOURCES) {
      const cells = rowOf(s.id)!.split(' | ');
      const mod = cells[cells.length - 2] ?? '';
      if (s.changesKo === '바꾸지 않았어.') expect(mod.startsWith('없음')).toBe(true);
    }
  });

  test('the constellation art and the alignment data are separate items with the original licence sentences', () => {
    const art = SOURCES.find((s) => s.id === 'constellation-art')!;
    const align = SOURCES.find((s) => s.id === 'art-alignment')!;
    expect(art).toBeDefined();
    expect(align).toBeDefined();
    expect(art).not.toBe(align);
    expect(art.licence).toContain('Illustrations: Free Art License');
    expect(art.author).toContain('Illustrations by Johan Meuris.');
    expect(align.licence).toContain('Text and data: CC BY-SA');
  });

  test('NOTES_KO are the four fixed sentences', () => {
    expect(NOTES_KO).toEqual([
      '별똥별은 계산이 아니라 꾸밈이야.',
      '망원경 화면은 눈으로 보는 모습을 어림한 거야.',
      '미션의 설명과 스탬프 이름은 이 앱이 쓴 글이야.',
      '도감은 이 기기에만 저장돼.',
    ]);
  });
});
