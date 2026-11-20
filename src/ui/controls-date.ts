import { instantToLocal, localToInstant, MAX_LOCAL, MIN_LOCAL, type LocalFields, type WallTime } from '../time/zoned';
import { div } from './dom';

export const MIN_YEAR = MIN_LOCAL.year;
export const MAX_YEAR = MAX_LOCAL.year;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(2001, month, 0)).getUTCDate() + (month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 1 : 0);
}

export interface DatePicker {
  element: HTMLElement;
  /** 현재 현지 날짜를 선택 상자에 반영한다. */
  sync(local: LocalFields): void;
}

function makeSelect(label: string, unit: string): HTMLSelectElement {
  const s = document.createElement('select');
  s.className = 'ctl-select';
  s.setAttribute('aria-label', label);
  s.dataset.unit = unit;
  return s;
}

function fill(select: HTMLSelectElement, from: number, to: number, suffix: string): void {
  const keep = select.value;
  select.replaceChildren();
  for (let v = from; v <= to; v++) {
    const o = document.createElement('option');
    o.value = String(v);
    o.textContent = `${v}${suffix}`;
    select.appendChild(o);
  }
  if (keep && Number(keep) >= from && Number(keep) <= to) select.value = keep;
}

/**
 * 연·월·일 선택 상자. 연은 1900~2100, 일은 달과 윤년에 맞춘다. 고르면 시각은 그대로 둔 새 순간을 onPick 에 준다.
 * getWall 을 주면 그 현지 시·분을 새 날짜에서 다시 푼다(서머타임으로 밀린 시각이 남지 않게).
 */
export function createDatePicker(
  getTimeZone: () => string,
  getInstant: () => Date,
  onPick: (when: Date) => void,
  getWall?: () => WallTime,
): DatePicker {
  const element = div('ctl-datepicker');
  const year = makeSelect('연도', 'year');
  const month = makeSelect('월', 'month');
  const day = makeSelect('일', 'day');
  fill(year, MIN_YEAR, MAX_YEAR, '년');
  fill(month, 1, 12, '월');
  fill(day, 1, 31, '일');
  element.append(year, month, day);

  let shown = '';
  const sync = (local: LocalFields) => {
    const key = `${local.year}-${local.month}-${local.day}`;
    if (key === shown) return;
    shown = key;
    year.value = String(local.year);
    month.value = String(local.month);
    fill(day, 1, daysInMonth(local.year, local.month), '일');
    day.value = String(local.day);
  };
  const pick = () => {
    const tz = getTimeZone();
    const cur = getWall ? getWall() : instantToLocal(tz, getInstant());
    const y = Number(year.value);
    const m = Number(month.value);
    const d = Math.min(Number(day.value), daysInMonth(y, m));
    onPick(localToInstant(tz, { year: y, month: m, day: d, hour: cur.hour, minute: cur.minute }));
  };
  for (const s of [year, month, day]) s.addEventListener('change', pick);
  return { element, sync };
}
