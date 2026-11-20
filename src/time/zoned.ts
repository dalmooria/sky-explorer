/**
 * 시간대 변환. 외부 라이브러리 없이 Intl.DateTimeFormat만 쓴다.
 * 오프셋은 초 단위로 계산한다(옛 기록에는 +8:27:52 같은 오프셋이 있다).
 */
export interface LocalFields {
  year: number;
  month: number; // 1~12
  day: number;
  hour: number;
  minute: number;
}

const DAY_MS = 86_400_000;
/** 고를 수 있는 현지 날짜·시각의 처음과 끝. 범위의 단일 출처. */
export const MIN_LOCAL: LocalFields = { year: 1900, month: 1, day: 1, hour: 0, minute: 0 };
export const MAX_LOCAL: LocalFields = { year: 2100, month: 12, day: 31, hour: 23, minute: 59 };

const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** 그 순간의 현지 필드(초 포함). */
function partsAt(timeZone: string, ms: number) {
  const out = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of getFormatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type in out) out[p.type as keyof typeof out] = Number(p.value);
  }
  return out;
}

function utcMs(f: { year: number; month: number; day: number; hour: number; minute: number; second?: number }): number {
  const d = new Date(0);
  d.setUTCFullYear(f.year, f.month - 1, f.day);
  d.setUTCHours(f.hour, f.minute, f.second ?? 0, 0);
  return d.getTime();
}

/** UTC보다 현지가 앞선 초. 밀리초는 버리고 계산한다. */
function offsetSeconds(timeZone: string, ms: number): number {
  const wholeSecondMs = Math.floor(ms / 1000) * 1000;
  return (utcMs(partsAt(timeZone, wholeSecondMs)) - wholeSecondMs) / 1000;
}

export function instantToLocal(timeZone: string, when: Date): LocalFields {
  const p = partsAt(timeZone, when.getTime());
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}

export function localToInstant(timeZone: string, local: LocalFields): Date {
  const wall = utcMs(local);
  const before = offsetSeconds(timeZone, wall - DAY_MS);
  const after = offsetSeconds(timeZone, wall + DAY_MS);
  const offsets = before === after ? [before] : [before, after];

  let best: number | null = null;
  for (const off of offsets) {
    const t = wall - off * 1000;
    if (offsetSeconds(timeZone, t) === off && (best === null || t < best)) best = t;
  }
  if (best !== null) return new Date(best);

  // 건너뛴 시각: 변경 전 오프셋으로 읽으면 건너뛴 폭만큼 뒤의 현지 시각이 된다.
  return new Date(wall - before * 1000);
}

function compareLocal(a: LocalFields, b: LocalFields): number {
  return utcMs(a) - utcMs(b);
}

export function clampInstant(timeZone: string, when: Date): Date {
  const local = instantToLocal(timeZone, when);
  if (compareLocal(local, MIN_LOCAL) < 0) return localToInstant(timeZone, MIN_LOCAL);
  if (compareLocal(local, MAX_LOCAL) > 0) return localToInstant(timeZone, MAX_LOCAL);
  return when;
}

export function shiftDate(timeZone: string, when: Date, by: { days?: number; months?: number }): Date {
  const local = instantToLocal(timeZone, when);
  let { year, month, day } = local;

  if (by.months) {
    const index = year * 12 + (month - 1) + by.months;
    year = Math.floor(index / 12);
    month = (index % 12 + 12) % 12 + 1;
    const daysInMonth = new Date(Date.UTC(2001, month, 0)).getUTCDate();
    const isLeapFeb = month === 2 && (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
    day = Math.min(day, isLeapFeb ? 29 : daysInMonth);
  }
  if (by.days) {
    const d = new Date(utcMs({ year, month, day, hour: 0, minute: 0 }) + by.days * DAY_MS);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
  }
  return clampInstant(timeZone, localToInstant(timeZone, { year, month, day, hour: local.hour, minute: local.minute }));
}
