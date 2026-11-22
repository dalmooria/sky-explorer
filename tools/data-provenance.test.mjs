// 모든 자료 파일에 출처와 확인일(8-53 / 12-14). public/data 의 파일마다 파일 안의 source 와 날짜, 또는 옆의 *.LICENSE.md(날짜 포함)가 있어야 한다.
// 직접 쓴 글(미션, 대상 설명)은 머리 주석에 "이 프로젝트가 쓴 글"과 처음 쓴 날을 적는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** 비어 있지 않은 출처: 글자가 있는 문자열, 항목이 있는 배열, 값이 있는 키를 가진 객체. */
export function nonEmpty(v) {
  if (typeof v === 'string') return v.trim() !== '';
  if (Array.isArray(v)) return v.some(nonEmpty);
  if (v && typeof v === 'object') return Object.values(v).some(nonEmpty);
  return typeof v === 'number' && Number.isFinite(v);
}

/** JSON 안의 비어 있지 않은 source 와 날짜(YYYY-MM-DD, 맨 위 또는 source 안의 checked·fetched). */
function inFileSource(file) {
  if (!file.endsWith('.json')) return false;
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!j || typeof j !== 'object' || !nonEmpty(j.source)) return false;
  const dates = [j.checked, j.fetched, j.source?.checked, j.source?.fetched];
  return dates.some((d) => typeof d === 'string' && DATE_ONLY.test(d));
}

/** 옆의 <이름>.LICENSE.md, 또는 같은 폴더의 LICENSE.md. 날짜가 적혀 있어야 한다. */
function sideLicence(file) {
  const dir = path.dirname(file);
  const base = path.basename(file).replace(/\.[^.]+$/, '');
  for (const c of [path.join(dir, `${base}.LICENSE.md`), path.join(dir, 'LICENSE.md')]) {
    if (fs.existsSync(c) && DATE.test(fs.readFileSync(c, 'utf8'))) return true;
  }
  return false;
}

describe('every file under public/data records its source and a date', () => {
  const files = walk(path.join(ROOT, 'public/data')).filter((f) => !f.endsWith('.md'));
  it('there are data files to check', () => {
    expect(files.length).toBeGreaterThan(4);
  });
  it.each(files.map((f) => [path.relative(ROOT, f).split(path.sep).join('/'), f]))('%s', (_rel, f) => {
    expect(inFileSource(f) || sideLicence(f)).toBe(true);
  });
});

describe('the in-file source check is strict', () => {
  it('an empty source or a missing date does not count', () => {
    expect(nonEmpty('')).toBe(false);
    expect(nonEmpty('  ')).toBe(false);
    expect(nonEmpty({})).toBe(false);
    expect(nonEmpty({ repo: '' })).toBe(false);
    expect(nonEmpty([])).toBe(false);
    expect(nonEmpty(null)).toBe(false);
    expect(nonEmpty('HYG v4.4')).toBe(true);
    expect(nonEmpty({ repo: 'https://example.org' })).toBe(true);
  });
});

describe('public/data/milky-way.LICENSE.md quotes the ATTRIBUTION.md row word for word', () => {
  const row = read('ATTRIBUTION.md').split('\n').find((l) => l.includes('<!-- id: milky-way -->'));
  const cells = row.split(' | ').map((c) => c.replace(/^\| /, '').replace(/ \|$/, '').replace('<!-- id: milky-way --> ', '').trim());
  const note = read('public/data/milky-way.LICENSE.md');
  it('the row has the six columns', () => {
    expect(cells).toHaveLength(6);
    expect(cells[5]).toBe('2026-11-21');
  });
  it.each(['자료', '저작자', '사용 조건', '원본 위치', '수정 내용', '확인일'].map((h, i) => [h, i]))('%s', (h, i) => {
    expect(note).toContain(`- ${h}: ${cells[i]}\n`);
  });
});

describe('text written by this project says so, with the date it was first written', () => {
  it.each([
    ['src/missions/missions.ts', '2026-11-21'],
    ['src/missions/missions.ko.ts', '2026-11-21'],
    ['src/targets/descriptions.ko.ts', '2026-11-21'],
  ])('%s', (file, date) => {
    const head = read(file).split('\n').slice(0, 6).join('\n');
    expect(head).toContain('이 프로젝트가 직접 쓴 글이다(출처에서 가져온 글이 아니다)');
    expect(head).toContain(`처음 쓴 날: ${date}`);
    expect(head).toContain('프로젝트 주인의 확인을 기다린다');
  });
});

describe('RING (src/observe/reference-data.ts) carries the check date that ATTRIBUTION.md records', () => {
  it('saturn-rings row date == RING.checked', () => {
    const row = read('ATTRIBUTION.md').split('\n').find((l) => l.includes('<!-- id: saturn-rings -->'));
    const date = row.trim().replace(/ \|$/, '').split(' | ').at(-1);
    const ring = /export const RING[\s\S]*?checked: '(\d{4}-\d{2}-\d{2})'/.exec(read('src/observe/reference-data.ts'))?.[1];
    expect(date).toBe('2026-11-21');
    expect(ring).toBe(date);
  });
});
