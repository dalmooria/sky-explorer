import { describe, expect, test } from 'vitest';
import attribution from '../../ATTRIBUTION.md?raw';
import artData from '../../public/data/constellation-art.v1.json';
import { PHOTOS } from '../photos/photos';
import { targetById } from '../targets/targets';
import { DARK_SKY_NOTICE_TEXT, NOT_IN_APP, NOTES_KO, SOURCES } from './sources';

/** ATTRIBUTION.md 의 표의 줄(머리줄과 구분줄은 뺀다)과 그 줄의 id. */
const rows = attribution
  .split('\n')
  .filter((l) => l.startsWith('|') && !l.startsWith('| 자료 ') && !l.startsWith('| ---'))
  .map((line) => ({ line, id: /^\| <!-- id: ([a-z0-9-]+) -->/.exec(line)?.[1] ?? null }));
const rowOf = (id: string) => rows.find((r) => r.id === id)?.line;
/** 칸의 글을 화면에 쓰는 글로: 줄 바깥의 ` 만 걷어 낸다(이 표에는 굵게나 링크가 없다). 이 시험에서만 쓴다. */
const cellText = (cell: string) => cell.replace(/`/g, '');
/** 표의 칸: 0 자료, 1 저작자, 2 사용 조건, 3 원본 위치, 4 수정 내용, 5 확인일. */
const cellsOf = (id: string) => rowOf(id)!.replace(/^\| /, '').replace(/ \|$/, '').split(' | ');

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

  test.each(SOURCES.map((s) => [s.id, s] as const))('%s: author and licence equal the whole cell of its row; every url and the checked date are verbatim in it', (id, s) => {
    const line = rowOf(id)!;
    expect(line).toBeDefined();
    expect(s.author).not.toBe('');
    expect(s.licence).not.toBe('');
    expect(cellsOf(id)).toHaveLength(6);
    expect(s.author).toBe(cellText(cellsOf(id)[1]));
    expect(s.licence).toBe(cellText(cellsOf(id)[2]));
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

  test('the bundled font is listed with the upstream licence text, the pinned commit and "unmodified"', () => {
    const f = SOURCES.find((s) => s.id === 'galmuri-font')!;
    expect(f).toBeDefined();
    expect(f.author).toContain('Lee Minseo');
    expect(f.licence).toContain('SIL Open Font License, Version 1.1');
    expect(f.urls.some((u) => u.includes('bdb86ae89466a361eb8df861222736b81ff975ef'))).toBe(true);
    expect(f.changesKo).toBe('바꾸지 않았어.');
    expect(cellsOf('galmuri-font')[4]).toMatch(/^없음/);
    expect(cellsOf('galmuri-font')[0]).toContain('Galmuri11');
  });

  test('the number of illustrations in the item text equals the shipped data and the files on disk', () => {
    const art = SOURCES.find((s) => s.id === 'constellation-art')!;
    const n = Number(/(\d+)장/.exec(art.nameKo)![1]);
    expect(n).toBe((artData as { items: unknown[] }).items.length);
    const files = Object.keys(import.meta.glob('../../public/data/art/*.webp'));
    expect(files).toHaveLength(n);
    expect(rowOf('constellation-art')).toContain(`별자리 그림 ${n}장`);
  });

  test('NOTES_KO are the five fixed sentences; the last is the one-time dark-sky notice (8-18), so it can be read again', () => {
    expect(NOTES_KO).toEqual([
      '별똥별은 계산이 아니라 꾸밈이야.',
      '망원경 화면은 눈으로 보는 모습을 어림한 거야.',
      '미션의 설명과 스탬프 이름은 이 앱이 쓴 글이야.',
      '도감은 이 기기에만 저장돼.',
      '여기는 불빛이 없는 아주 어두운 곳의 하늘이야. 도시에서는 별이 이만큼 많이 보이지 않아.',
    ]);
    expect(NOTES_KO.at(-1)).toBe(DARK_SKY_NOTICE_TEXT);
  });
});

describe('real photos in ATTRIBUTION.md and on the sources screen', () => {
  const photoSources = SOURCES.filter((s) => s.id.startsWith('photo-'));
  test('one sources-screen item and one ATTRIBUTION.md row per photo, in the order of the photo list', () => {
    expect(photoSources.map((s) => s.id)).toEqual(PHOTOS.map((p) => `photo-${p.targetId}`));
    for (const p of PHOTOS) expect(rowOf(`photo-${p.targetId}`), p.targetId).toBeDefined();
  });
  test('the rows sit in their own "실제 사진" section, between the tool markers', () => {
    const start = attribution.indexOf('## 실제 사진\n');
    const a = attribution.indexOf('<!-- photos:start');
    const b = attribution.indexOf('<!-- photos:end -->');
    expect(start).toBeGreaterThan(0);
    expect(a).toBeGreaterThan(start);
    expect(b).toBeGreaterThan(a);
    for (const p of PHOTOS) {
      const i = attribution.indexOf(`<!-- id: photo-${p.targetId} -->`);
      expect(i > a && i < b, p.targetId).toBe(true);
    }
  });
  test.each(PHOTOS.map((p) => [p.targetId, p] as const))('%s: the row and the item carry the credit as is, the licence with its address, the page, the file and the date', (id, p) => {
    const s = SOURCES.find((x) => x.id === `photo-${id}`)!;
    const cells = cellsOf(`photo-${id}`);
    expect(s.nameKo).toBe(`실제 사진: ${targetById(id)!.nameKo}`);
    expect(cells[0]).toContain(s.nameKo);
    expect(cells[0]).toContain(`public/data/photos/${p.file}`);
    expect(s.author).toBe(p.credit);
    expect(cells[1]).toBe(p.credit);
    expect(s.licence).toBe(`${p.licence} (${p.licenceUrl})`);
    expect(cells[3]).toContain(p.pageUrl);
    if (p.termsUrl) expect(cells[3]).toContain(p.termsUrl);
    expect(s.urls).toEqual([p.pageUrl, p.licenceUrl, ...(p.termsUrl ? [p.termsUrl] : [])]);
    expect(cells[4].startsWith(p.changeKo === '바꾸지 않음' ? '없음. 바꾸지 않음' : p.changeKo)).toBe(true);
    expect(cells[5]).toBe('2026-11-28');
    expect(s.checked).toBe('2026-11-28');
  });
  test('changesKo says in a sentence what changed', () => {
    const want: Record<string, string> = { '크기를 줄이고 WebP로 바꿈': '크기를 줄이고 WebP로 바꿨어.', 'WebP로 바꿈': 'WebP로 바꿨어. 크기는 그대로야.', '바꾸지 않음': '바꾸지 않았어.' };
    for (const p of PHOTOS) expect(SOURCES.find((x) => x.id === `photo-${p.targetId}`)!.changesKo).toBe(want[p.changeKo]);
  });
  test('the section quotes the terms and states that no logo is used and no endorsement is meant', () => {
    const sec = attribution.slice(attribution.indexOf('## 실제 사진\n'));
    expect(sec).toContain('"NASA should be acknowledged as the source of the material."');
    expect(sec).toContain('https://noirlab.edu/public/copyright/');
    expect(sec).toContain('로고는 쓰지 않는다');
    expect(sec).toContain('보증한다는 뜻이 아니다');
  });
});
