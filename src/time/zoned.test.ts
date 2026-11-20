import { describe, expect, it } from 'vitest';
import { clampInstant, instantToLocal, localToInstant, shiftDate, type LocalFields } from './zoned';

const L = (year: number, month: number, day: number, hour: number, minute: number): LocalFields => ({
  year,
  month,
  day,
  hour,
  minute,
});
const iso = (d: Date) => d.toISOString();

describe('localToInstant', () => {
  it('서울', () => {
    expect(iso(localToInstant('Asia/Seoul', L(2026, 11, 20, 21, 0)))).toBe('2026-11-20T12:00:00.000Z');
  });
  it('없는 시각은 건너뛴 만큼 뒤로 (뉴욕 1시간)', () => {
    const d = localToInstant('America/New_York', L(2026, 3, 8, 2, 30));
    expect(iso(d)).toBe('2026-03-08T07:30:00.000Z');
    expect(instantToLocal('America/New_York', d)).toEqual(L(2026, 3, 8, 3, 30));
  });
  it('건너뛴 폭이 30분인 경우 (서울 1961)', () => {
    const d = localToInstant('Asia/Seoul', L(1961, 8, 10, 0, 15));
    expect(iso(d)).toBe('1961-08-09T15:45:00.000Z');
    expect(instantToLocal('Asia/Seoul', d)).toEqual(L(1961, 8, 10, 0, 45));
  });
  it('두 번 있는 시각은 먼저 오는 쪽', () => {
    const d = localToInstant('America/New_York', L(2026, 11, 1, 1, 30));
    expect(iso(d)).toBe('2026-11-01T05:30:00.000Z');
    expect(instantToLocal('America/New_York', d)).toEqual(L(2026, 11, 1, 1, 30));
  });
  it('오프셋에 초가 있는 옛 기록', () => {
    const d = localToInstant('Asia/Seoul', L(1905, 6, 1, 21, 0));
    expect(iso(d)).toBe('1905-06-01T12:32:08.000Z');
    expect(instantToLocal('Asia/Seoul', d)).toEqual(L(1905, 6, 1, 21, 0));
  });
  it('분 단위가 아닌 옛 오프셋', () => {
    const d = localToInstant('America/Guayaquil', L(1900, 1, 1, 12, 0));
    expect(iso(d)).toBe('1900-01-01T17:14:00.000Z');
    expect(instantToLocal('America/Guayaquil', d)).toEqual(L(1900, 1, 1, 12, 0));
  });
  it.each([
    'Asia/Seoul',
    'America/New_York',
    'America/Guayaquil',
    'Australia/Sydney',
    'Europe/Oslo',
  ])('왕복 %s', (tz) => {
    for (const ms of [Date.UTC(1923, 4, 17, 3, 21), Date.UTC(2026, 6, 4, 18, 40), Date.UTC(2077, 11, 2, 9, 5)]) {
      const x = new Date(ms);
      expect(localToInstant(tz, instantToLocal(tz, x)).getTime()).toBe(ms);
    }
  });
});

describe('shiftDate', () => {
  const seoul = (y: number, m: number, d: number, h: number, mi: number) =>
    localToInstant('Asia/Seoul', L(y, m, d, h, mi));
  it('한 달, 없는 날짜', () => {
    const r = shiftDate('Asia/Seoul', seoul(2026, 1, 31, 21, 0), { months: 1 });
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(2026, 2, 28, 21, 0));
  });
  it('윤년', () => {
    const r = shiftDate('Asia/Seoul', seoul(2028, 2, 29, 21, 0), { months: 12 });
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(2029, 2, 28, 21, 0));
  });
  it('3개월', () => {
    const r = shiftDate('Asia/Seoul', seoul(2026, 11, 20, 21, 0), { months: 3 });
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(2027, 2, 20, 21, 0));
  });
  it('서머타임을 넘는 하루', () => {
    const tz = 'America/New_York';
    const r = shiftDate(tz, localToInstant(tz, L(2026, 3, 7, 21, 0)), { days: 1 });
    expect(instantToLocal(tz, r)).toEqual(L(2026, 3, 8, 21, 0));
  });
  it('음수 일/월', () => {
    const w = seoul(2026, 3, 1, 21, 0);
    expect(instantToLocal('Asia/Seoul', shiftDate('Asia/Seoul', w, { days: -1 }))).toEqual(L(2026, 2, 28, 21, 0));
    const m = seoul(2026, 3, 31, 21, 0);
    expect(instantToLocal('Asia/Seoul', shiftDate('Asia/Seoul', m, { months: -1 }))).toEqual(L(2026, 2, 28, 21, 0));
  });
  it('범위 끝을 넘지 않는다', () => {
    const r = shiftDate('Asia/Seoul', seoul(2100, 12, 30, 21, 0), { days: 400 });
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(2100, 12, 31, 23, 59));
  });
  it('범위 시작을 넘지 않는다', () => {
    const r = shiftDate('Asia/Seoul', seoul(1900, 1, 2, 21, 0), { months: -5 });
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(1900, 1, 1, 0, 0));
  });
});

describe('clampInstant', () => {
  it('범위 끝', () => {
    const r = clampInstant('Asia/Seoul', new Date('2100-12-31T23:59:00Z'));
    expect(iso(r)).toBe('2100-12-31T14:59:00.000Z');
    expect(instantToLocal('Asia/Seoul', r)).toEqual(L(2100, 12, 31, 23, 59));
  });
  it('범위 시작', () => {
    const r = clampInstant('America/New_York', new Date('1900-01-01T00:00:00Z'));
    expect(instantToLocal('America/New_York', r)).toEqual(L(1900, 1, 1, 0, 0));
  });
  it('범위 안의 순간은 그대로', () => {
    const x = new Date('2026-11-20T12:00:30.500Z');
    expect(clampInstant('Asia/Seoul', x).getTime()).toBe(x.getTime());
  });
});
