// 비교의 주제(대상 또는 별자리)가 그 장소·순간에 어디 있는지, 어디를 보면 되는지, 언제 볼 수 있는지. 화면이 없는 순수 모듈이다.
import { bodyState } from '../astro/bodies';
import { SUN_LIMIT_DEG } from '../astro/observability';
import { starAtEpoch, starHorizontal } from '../astro/stars';
import { suggest, type Suggestion } from '../astro/suggest';
import { targetHorizontal } from '../astro/target-position';
import type { Horizontal, Place } from '../astro/types';
import type { Constellation, SkyData, Star } from '../data/load';
import type { Subject } from '../journal/record';
import { constellationSky, type ConstellationSky, type Visibility } from '../sky/constellation-geometry';
import type { View } from '../sky/orientation'; // 형만 쓴다(three.js 를 불러오지 않는다)
import { targetById, type Target } from '../targets/targets';
import { clampInstant } from '../time/zoned';

export interface SubjectSky {
  h: Horizontal;
  visibility: Visibility;
  tiltDeg: number | null;
  sunAltDeg: number;
}

type RealSubject = Exclude<Subject, { type: 'sky' }>;

const DEG = Math.PI / 180;
const MIN = 60_000;
const DAY = 86_400_000;
/** 별이 보이려면 해가 이 고도 이하(R6 의 stellar). */
const STAR_SUN_LIMIT_DEG = SUN_LIMIT_DEG.stellar;
/** 별자리의 별이 모두 이 고도 이상이면 제안의 quality 는 good. */
const GOOD_ALT_DEG = 20;
/** 가장 높은 고도가 이보다 낮을 때만 "오르지 않는다"(세차의 1° 미만 효과를 무시하는 여유). */
const NEVER_RISES_MARGIN_DEG = 0.5;
const AIM_MAX_ALT_DEG = 85;

function needConstellation(iau: string, data: Pick<SkyData, 'constellations'>): Constellation {
  const c = data.constellations.find((x) => x.iau === iau);
  if (!c) throw new Error(`Unknown constellation: ${iau}`);
  return c;
}

function needTarget(id: string): Target {
  const t = targetById(id);
  if (!t) throw new Error(`Unknown target: ${id}`);
  return t;
}

/** 대상은 visibility 가 up 또는 below, tiltDeg 는 null. 모르는 별자리·대상은 던진다(호출자는 먼저 checkReferences 로 본다). */
export function subjectSky(subject: RealSubject, place: Place, when: Date, data: SkyData): SubjectSky {
  const sunAltDeg = bodyState('sun', place, when).horizontal.altDeg;
  if (subject.type === 'constellation') {
    const sky = constellationSky(needConstellation(subject.iau, data), data, place, when);
    return { h: sky.centre, visibility: sky.visibility, tiltDeg: sky.tiltDeg, sunAltDeg };
  }
  const h = targetHorizontal(needTarget(subject.id), place, when);
  return { h, visibility: h.altDeg >= 0 ? 'up' : 'below', tiltDeg: null, sunAltDeg };
}

/**
 * 그 주제를 가운데에 두는 시선. 주제가 below 면 그 방위의 고도 0°. 고도는 0°~85°. partial 인 별자리의 가운데가 땅 아래면 고도 0°, below 는 거짓.
 * 주의: 기울기(`tiltDeg`)는 가운데 C 에서 잰 값이다. 시선이 C 를 가리키는 것은 C 의 고도가 [0°, 85°] 안일 때뿐이라,
 * 그 밖(85° 넘게 높거나 땅 아래)에서는 화면에서 가장 밝은 별로 가는 방향이 tiltDeg 와 조금 다르다.
 */
export function aimAtSubject(subject: RealSubject, place: Place, when: Date, data: SkyData, fovDeg: number): { view: View; below: boolean } {
  const s = subjectSky(subject, place, when, data);
  const below = s.visibility === 'below';
  const altDeg = below ? 0 : Math.min(AIM_MAX_ALT_DEG, Math.max(0, s.h.altDeg));
  return { view: { azDeg: s.h.azDeg, altDeg, fovDeg }, below };
}

let evaluations = 0;
/** 마지막 별자리 제안이 순간을 몇 번 확인했는가. @internal 시험 전용(앱 코드는 쓰지 않는다). */
export function lastSuggestEvaluations(): number {
  return evaluations;
}

function lineStars(c: Constellation, data: Pick<SkyData, 'byHip'>): Star[] {
  const out: Star[] = [];
  for (const hip of new Set(c.lines.flat())) {
    const s = data.byHip.get(hip);
    if (s) out.push(s);
  }
  return out;
}

const SIDEREAL_DAY_MS = 86_164_090.5;

/** [from, from + 항성일) 에서 그 별이 가장 높은 순간(남중). 30분 간격으로 보고 그 둘레를 삼분 탐색으로 좁힌다. 확인 횟수에 들지 않는다. */
function highestMoment(star: Star, place: Place, from: number): number {
  const alt = (ms: number) => starHorizontal(star, place, new Date(ms)).altDeg;
  let bestMs = from;
  let bestAlt = -Infinity;
  for (let ms = from; ms < from + SIDEREAL_DAY_MS; ms += 30 * MIN) {
    const a = alt(ms);
    if (a > bestAlt) {
      bestAlt = a;
      bestMs = ms;
    }
  }
  let lo = bestMs - 30 * MIN;
  let hi = bestMs + 30 * MIN;
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (alt(m1) < alt(m2)) lo = m1;
    else hi = m2;
  }
  return (lo + hi) / 2;
}

/** 가운데의 J2000 자리에 놓은 가짜 대상. 때를 찾는 데만 쓴다(TARGETS 에 넣지 않는다). */
function pseudoTarget(c: Constellation, stars: Star[], when: Date): Target {
  const sum = [0, 0, 0];
  for (const s of stars) {
    const { raHours, decDeg } = starAtEpoch(s, when);
    const ra = raHours * 15 * DEG;
    const dec = decDeg * DEG;
    sum[0] += Math.cos(dec) * Math.cos(ra);
    sum[1] += Math.cos(dec) * Math.sin(ra);
    sum[2] += Math.sin(dec);
  }
  const n = Math.hypot(sum[0], sum[1], sum[2]) || 1;
  const raHours = (((Math.atan2(sum[1], sum[0]) / DEG + 360) % 360) / 15) % 24;
  const decDeg = Math.asin(Math.max(-1, Math.min(1, sum[2] / n))) / DEG;
  return {
    id: `constellation-${c.iau}`,
    nameKo: c.nameKo,
    kind: 'openCluster',
    position: { raHours, decDeg },
    mag: null,
    magBand: null,
    sizeArcmin: null,
    firstFour: false,
    source: '',
    sourceUrl: '',
    licence: '',
    checked: '',
  };
}

/**
 * 주제를 볼 수 있는 때의 제안. 대상은 3단계의 `suggest` 그대로(good 일 때만 null).
 * 별자리는 지금 below 가 아니고 해 고도가 −12° 이하면 null. 선의 별 가운데 어느 것도 그 위도에서 오르지 않을 때만 neverRises.
 * 그 밖에는 가운데의 J2000 자리에 놓은 가짜 대상으로 suggest 를 불러 때를 찾고, 찾은 순간을 실제 별자리로 다시 본다.
 * 그 전에 앞으로 24시간을 30분씩 실제 별자리로 본다: 볼 수 있는 때가 있으면 그 안의 첫 good, 없으면 첫 ok(withinDay).
 * 아니면 그 순간부터 30분씩 24시간, 그다음 가장 높이 오르는 별에 놓은 가짜 대상으로 suggest 를 다시 불러 확인하고(15분),
 * 그래도 없으면 그 별이 남중하는 순간을 하루(항성일)씩 366일까지 본다. 실제 별자리의 확인은 많아야 1 + 48 + 49 + 16 + 367 = 481번.
 * 가짜 대상이 noNight(1년 안에 해가 −12° 아래로 내려가지 않는다)이면 별자리에도 맞는 말이라 그대로 돌려준다.
 * 날짜 범위(현지 1900~2100)를 넘어야 하면 none.
 */
export function suggestForSubject(subject: RealSubject, place: Place, from: Date, data: SkyData): Suggestion | null {
  if (subject.type === 'target') return suggest(needTarget(subject.id), place, from);

  const c = needConstellation(subject.iau, data);
  const start = clampInstant(place.timeZone, from);
  const t0 = start.getTime();
  const maxMs = clampInstant(place.timeZone, new Date(8.64e15)).getTime();
  evaluations = 0;

  /** 그 순간에 볼 수 있으면(해 ≤ −12°, below 가 아님) 별자리, 아니면 null. 해가 높으면 별을 계산하지 않는다. */
  const check = (ms: number): ConstellationSky | null => {
    evaluations++;
    const when = new Date(ms);
    if (bodyState('sun', place, when).horizontal.altDeg > STAR_SUN_LIMIT_DEG) return null;
    const sky = constellationSky(c, data, place, when);
    return sky.visibility === 'below' ? null : sky;
  };
  const found = (ms: number, sky: ConstellationSky): Suggestion => ({
    kind: 'goTo',
    instant: new Date(ms),
    quality: sky.stars.every((s) => s.h.altDeg >= GOOD_ALT_DEG) ? 'good' : 'ok',
    withinDay: ms - t0 <= DAY,
  });

  if (check(t0)) return null;

  const stars = lineStars(c, data);
  const canRise = stars.some((s) => 90 - Math.abs(place.latDeg - starAtEpoch(s, start).decDeg) >= -NEVER_RISES_MARGIN_DEG);
  if (!canRise) return { kind: 'neverRises' };

  // 0) 앞으로 24시간을 30분씩 실제 별자리로 본다. 볼 수 있는 때가 있으면 먼 날로 보내지 않는다:
  //    그 안의 첫 good(별이 모두 20° 이상)을, 없으면 첫 ok 를 돌려준다(확인은 많아야 48번).
  let firstOk: { ms: number; sky: ConstellationSky } | null = null;
  for (let k = 1; k <= 48; k++) {
    const ms = t0 + k * 30 * MIN;
    if (ms > maxMs) break;
    const sky = check(ms);
    if (!sky) continue;
    const hit = found(ms, sky);
    if (hit.kind === 'goTo' && hit.quality === 'good') return hit;
    firstOk ??= { ms, sky };
  }
  if (firstOk) return found(firstOk.ms, firstOk.sky);

  // 1) 가운데에 놓은 가짜 대상으로 때를 찾고, 그 순간부터 30분씩 24시간 실제 별자리로 확인한다.
  const sumCentre = suggest(pseudoTarget(c, stars, start), place, start);
  if (sumCentre?.kind === 'noNight') return sumCentre; // 해의 일이라 별자리에도 맞다
  const anchor = sumCentre?.kind === 'goTo' ? sumCentre.instant.getTime() : t0;
  for (let k = 0; k <= 48; k++) {
    const ms = anchor + k * 30 * MIN;
    if (ms > maxMs) return { kind: 'none' };
    const sky = check(ms);
    if (sky) return found(ms, sky);
  }

  // 2) 가운데가 오르지 않거나(몇 개의 별만 지평선 위로 오르는 별자리) 확인되지 않으면, 가장 높이 오르는 별에 놓은
  //    가짜 대상으로 다시 찾는다. 그 별이 떠 있으면 별자리는 below 가 아니다. 한 분씩 15분까지 확인한다.
  const best = stars.reduce((a, b) =>
    Math.abs(place.latDeg - starAtEpoch(b, start).decDeg) < Math.abs(place.latDeg - starAtEpoch(a, start).decDeg) ? b : a);
  const sBest = suggest(pseudoTarget(c, [best], start), place, start);
  if (sBest?.kind === 'goTo') {
    for (let k = 0; k <= 15; k++) {
      const ms = sBest.instant.getTime() + k * MIN;
      if (ms > maxMs) return { kind: 'none' };
      const sky = check(ms);
      if (sky) return found(ms, sky);
    }
  }

  // 3) 마지막으로 하루에 한 번, 가장 높이 오르는 별이 남중하는 순간(항성일 간격)을 366일까지 본다.
  const transit0 = highestMoment(best, place, anchor);
  for (let d = 0; d <= 366; d++) {
    const ms = Math.round((transit0 + d * SIDEREAL_DAY_MS) / MIN) * MIN;
    if (ms > maxMs) return { kind: 'none' };
    if (ms < t0) continue;
    const sky = check(ms);
    if (sky) return found(ms, sky);
  }
  return { kind: 'none' };
}
