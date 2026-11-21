import { AstroTime, Rotation_EQJ_EQD, RotateVector, Vector } from 'astronomy-engine';
import { clampInstant } from '../time/zoned';
import type { Target } from '../targets/targets';
import { bodyState } from './bodies';
import { classify, observability, skyClassOf, SUN_LIMIT_DEG, sunHighEnoughForProximity, tooCloseToSun, type SkyClass } from './observability';
import { moonWash } from './sky-light';
import { starAtEpoch } from './stars';
import { separationDeg, targetHorizontal } from './target-position';
import type { Place } from './types';

export type Suggestion =
  | { kind: 'goTo'; instant: Date; quality: 'good' | 'ok'; withinDay: boolean } // 가장 이른 good. 1년 안에 good 이 없으면 가장 이른 ok
  | { kind: 'neverRises' } // 고정 대상이 이 위도에서 지평선 위로 오르지 않는다
  | { kind: 'noNight' } // 1년 안에 해가 기준 아래로 내려가는 때가 없다
  | { kind: 'none' }; // 그 밖(1년 안에 찾지 못함, 또는 날짜 범위의 끝)

export interface SkyTable {
  sunAlt(when: Date): number;
  moon(when: Date): { altDeg: number; wash: number };
}

/** 표 하나(해 또는 달)가 기억하는 격자 값의 최대 개수. 1년 훑기 한 번은 2만 개쯤이라 넉넉하다. 넘으면 비우고 다시 채운다. */
export const SKY_TABLE_MAX_ENTRIES = 60_000;

/** `createSkyTable` 이 돌려주는 표. 기억한 개수를 알 수 있다(시험과 점검용). */
export interface CountedSkyTable extends SkyTable {
  entries(): { sun: number; moon: number };
}

const MIN = 60_000;
const DAY = 86_400_000;
const GRID_MS = 10 * MIN;
const SEARCH_DAYS = 366;
const DEG = Math.PI / 180;

/**
 * 장소마다 해와 달의 값을 기억해 두고 여러 대상이 함께 쓴다.
 * 10분 격자의 값을 기억하고, 격자 사이는 직선으로 보간한다(해·달의 고도는 10분 사이에 거의 직선이다).
 * 격자 위의 순간이면 보간 없이 그 값이다. 훑기는 격자 위의 순간만 보므로 큰 훑기는 계산을 서로 나눠 쓴다.
 */
export function createSkyTable(place: Place, opts: { maxEntries?: number } = {}): CountedSkyTable {
  const maxEntries = opts.maxEntries ?? SKY_TABLE_MAX_ENTRIES;
  const sunGrid = new Map<number, number>();
  const moonGrid = new Map<number, { altDeg: number; illum: number }>();
  // 재생으로 여러 해를 넘기면 표가 끝없이 자란다: 한도에 닿으면 비운다. 값은 다시 계산해도 같으므로 결과는 바뀌지 않는다.
  const remember = <V>(grid: Map<number, V>, k: number, v: V): void => {
    if (grid.size >= maxEntries) grid.clear();
    grid.set(k, v);
  };
  const sunAt = (k: number): number => {
    let v = sunGrid.get(k);
    if (v === undefined) {
      v = bodyState('sun', place, new Date(k * GRID_MS)).horizontal.altDeg;
      remember(sunGrid, k, v);
    }
    return v;
  };
  const moonAt = (k: number): { altDeg: number; illum: number } => {
    let v = moonGrid.get(k);
    if (!v) {
      const m = bodyState('moon', place, new Date(k * GRID_MS));
      v = { altDeg: m.horizontal.altDeg, illum: m.illuminatedFraction };
      remember(moonGrid, k, v);
    }
    return v;
  };
  return {
    entries: () => ({ sun: sunGrid.size, moon: moonGrid.size }),
    sunAlt(when) {
      const ms = when.getTime();
      const k = Math.floor(ms / GRID_MS);
      const f = (ms - k * GRID_MS) / GRID_MS;
      const a = sunAt(k);
      return f === 0 ? a : a + (sunAt(k + 1) - a) * f;
    },
    moon(when) {
      const ms = when.getTime();
      const k = Math.floor(ms / GRID_MS);
      const f = (ms - k * GRID_MS) / GRID_MS;
      const a = moonAt(k);
      if (f === 0) return { altDeg: a.altDeg, wash: moonWash(a.altDeg, a.illum) };
      const b = moonAt(k + 1);
      const alt = a.altDeg + (b.altDeg - a.altDeg) * f;
      return { altDeg: alt, wash: moonWash(alt, a.illum + (b.illum - a.illum) * f) };
    },
  };
}

interface Ctx {
  t: Target;
  place: Place;
  table: SkyTable;
  skyClass: SkyClass;
  sunLimit: number;
  isMoon: boolean;
  maxMs: number;
}

function makeCtx(t: Target, place: Place, table: SkyTable): Ctx {
  const skyClass = skyClassOf(t);
  return {
    t,
    place,
    table,
    skyClass,
    sunLimit: SUN_LIMIT_DEG[skyClass],
    isMoon: t.kind === 'moon',
    // 아주 먼 미래를 주면 범위의 끝으로 잘린다.
    maxMs: clampInstant(place.timeZone, new Date(8.64e15)).getTime(),
  };
}

/** 0 = 못 봄(below, tooBright), 1 = ok, 2 = good. 해가 기준보다 높으면 대상의 위치를 계산하지 않는다. */
function levelAt(c: Ctx, ms: number): 0 | 1 | 2 {
  const when = new Date(ms);
  const sun = c.table.sunAlt(when);
  if (sun > c.sunLimit) return 0;
  let moonAlt = -90;
  let wash = 0;
  if (c.skyClass === 'faint') {
    const m = c.table.moon(when);
    moonAlt = m.altDeg;
    wash = m.wash;
  }
  const hor = targetHorizontal(c.t, c.place, when);
  const { state } = classify({ skyClass: c.skyClass, altDeg: hor.altDeg, sunAltDeg: sun, moonAltDeg: moonAlt, moonWash: wash, isMoon: c.isMoon });
  return state === 'good' ? 2 : state === 'ok' ? 1 : 0;
}

/** prev(받아들이지 않음)와 cur(받아들임) 사이를 큰 간격부터 차례로 좁혀 처음 받아들이는 순간을 돌려준다. */
function refine(prev: number, cur: number, stepsMs: number[], accept: (ms: number) => boolean): number {
  for (const s of stepsMs) {
    let t = s === MIN ? prev + MIN : (Math.floor(prev / s) + 1) * s;
    let last = prev;
    while (t < cur) {
      if (accept(t)) {
        cur = t;
        break;
      }
      last = t;
      t += s;
    }
    prev = last;
  }
  return cur;
}

/** [start, end] 를 stepMs 간격(격자 위의 순간)으로 훑어 처음 받아들이는 순간을 1분까지 좁힌다. */
function scanWindow(start: number, end: number, stepMs: number, refineSteps: number[], accept: (ms: number) => boolean): number | null {
  if (end < start) return null;
  let prev: number | null = null;
  let t = start;
  for (;;) {
    if (accept(t)) return prev === null ? t : refine(prev, t, refineSteps, accept);
    prev = t;
    if (t >= end) return null;
    t = Math.min((Math.floor(t / stepMs) + 1) * stepMs, end);
  }
}

/** 24시간(10분 간격), 그다음 하루씩 366일까지(30분 간격). 처음 받아들이는 순간. */
function findFirst(c: Ctx, from: number, accept: (ms: number) => boolean): { ms: number; withinDay: boolean } | null {
  const horizonEnd = Math.min(from + SEARCH_DAYS * DAY, c.maxMs);
  const first = scanWindow(from, Math.min(from + DAY, horizonEnd), 10 * MIN, [MIN], accept);
  if (first !== null) return { ms: first, withinDay: true };
  for (let d = 1; d < SEARCH_DAYS; d++) {
    const start = from + d * DAY;
    if (start > horizonEnd) break;
    const ms = scanWindow(start, Math.min(start + DAY, horizonEnd), 30 * MIN, [10 * MIN, MIN], accept);
    if (ms !== null) return { ms, withinDay: false };
  }
  return null;
}

const VERIFY_STEPS = 15;

/**
 * findFirst 의 결과를 정확한 값(`exact`)으로 다시 확인한다. 표의 보간값 때문에 한계 분에서 한 분 이르게 받아들였다면
 * 한 분씩(최대 15분) 앞으로 가며 정확한 값이 참인 순간을 찾고, 그래도 없으면 그 뒤부터 다시 찾는다.
 * 그래서 돌려주는 순간은 언제나 정확한 판정을 만족한다.
 */
function findVerified(
  c: Ctx,
  from: number,
  accept: (ms: number) => boolean,
  exact: (ms: number) => boolean,
): { ms: number; withinDay: boolean } | null {
  let start = from;
  while (start <= c.maxMs) {
    const r = findFirst(c, start, accept);
    if (!r) return null;
    for (let k = 0; k <= VERIFY_STEPS; k++) {
      const ms = r.ms + k * MIN;
      if (ms > c.maxMs) return null;
      if (exact(ms)) return { ms, withinDay: ms - from <= DAY };
    }
    start = r.ms + (VERIFY_STEPS + 1) * MIN;
  }
  return null;
}

/** 그 날짜의 적도에서의 적위(고유운동과 세차·장동을 넣은 값). */
function declinationOfDateDeg(t: Target, when: Date): number {
  const src = t.star ?? { ...t.position!, pmRaMasYr: 0, pmDecMasYr: 0 };
  const { raHours, decDeg } = starAtEpoch(src, when);
  const ra = raHours * 15 * DEG;
  const dec = decDeg * DEG;
  const v = new Vector(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec), new AstroTime(when));
  const r = RotateVector(Rotation_EQJ_EQD(when), v);
  return Math.asin(Math.max(-1, Math.min(1, r.z / Math.hypot(r.x, r.y, r.z)))) / DEG;
}

/** 고정 대상만. 최대 고도 = 90° − |위도 − 적위| 가 0 보다 작으면 지평선 위로 오르지 않는다. */
function neverRises(t: Target, place: Place, when: Date): boolean {
  if (t.body) return false;
  return 90 - Math.abs(place.latDeg - declinationOfDateDeg(t, when)) < 0;
}

function guardNotSun(t: Target): void {
  if (t.body === 'sun') throw new Error(`Target ${t.id}: the sun can never be an observation target`);
}

/**
 * 지금 good 이면 null.
 * 보장: 돌려주는 `goTo` 의 순간은 정확한 `observability()` 로도 quality 와 같다(good 은 good, ok 는 ok 또는 good).
 */
export function suggest(t: Target, place: Place, from: Date, table: SkyTable = createSkyTable(place)): Suggestion | null {
  guardNotSun(t);
  const start = clampInstant(place.timeZone, from);
  if (neverRises(t, place, start)) return { kind: 'neverRises' };
  const c = makeCtx(t, place, table);
  const t0 = start.getTime();
  const exactState = (ms: number) => observability(t, place, new Date(ms)).state;
  if (exactState(t0) === 'good') return null;
  const good = findVerified(c, t0, (ms) => levelAt(c, ms) === 2, (ms) => exactState(ms) === 'good');
  if (good) return { kind: 'goTo', instant: new Date(good.ms), quality: 'good', withinDay: good.withinDay };
  const ok = findVerified(c, t0, (ms) => levelAt(c, ms) >= 1, (ms) => {
    const st = exactState(ms);
    return st === 'ok' || st === 'good';
  });
  if (ok) return { kind: 'goTo', instant: new Date(ok.ms), quality: 'ok', withinDay: ok.withinDay };
  // 366일 전체를 볼 수 있었던 경우에만 "밤이 없다"고 말한다(범위의 끝에서 잘렸다면 알 수 없다).
  const end = t0 + SEARCH_DAYS * DAY;
  if (end <= c.maxMs) {
    let sawDark = false;
    for (let ms = t0; !sawDark; ms = Math.min((Math.floor(ms / (30 * MIN)) + 1) * 30 * MIN, end)) {
      sawDark = table.sunAlt(new Date(ms)) <= c.sunLimit;
      if (ms >= end) break;
    }
    if (!sawDark) return { kind: 'noNight' };
  }
  return { kind: 'none' };
}

/**
 * R22 의 경고에서 갈 곳: 해 가까이가 아니고 상태가 ok 이상인 가장 이른 순간(24시간, 그다음 366일). 없으면 null.
 * 보장: 돌려주는 순간은 정확한 `observability()` 로 ok 이상이고 정확한 `tooCloseToSun` 이 거짓이다.
 */
export function suggestClearOfSun(t: Target, place: Place, from: Date, shownFieldDeg: number, table: SkyTable = createSkyTable(place)): Date | null {
  guardNotSun(t);
  const start = clampInstant(place.timeZone, from);
  if (neverRises(t, place, start)) return null;
  const c = makeCtx(t, place, table);
  const accept = (ms: number): boolean => {
    if (levelAt(c, ms) < 1) return false;
    const when = new Date(ms);
    const sunAltDeg = table.sunAlt(when);
    if (!sunHighEnoughForProximity(sunAltDeg)) return true; // 해가 낮으면 tooCloseToSun 은 거짓이다(같은 기준)
    const sunHor = bodyState('sun', place, when).horizontal;
    return !tooCloseToSun({ sunAltDeg, sunSeparationDeg: separationDeg(targetHorizontal(t, place, when), sunHor) }, shownFieldDeg);
  };
  const exact = (ms: number): boolean => {
    const info = observability(t, place, new Date(ms));
    return (info.state === 'ok' || info.state === 'good') && !tooCloseToSun(info, shownFieldDeg);
  };
  const found = findVerified(c, start.getTime(), accept, exact);
  return found ? new Date(found.ms) : null;
}
