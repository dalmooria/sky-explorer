// 두 상태(한 조건만 다른 비교 쌍)에서 무엇이 다른지 계산하고 짧은 문장으로 말한다. 화면이 없는 순수 모듈이다.
// 문장의 숫자와 판정은 모두 두 상태에서 계산한다(외워서 쓰는 설명이 없다). 미션은 findings 로 예측이 맞았는지 본다.
import { bodyState } from '../astro/bodies';
import { observability, type Observability } from '../astro/observability';
import { starVisibility } from '../astro/sky-light';
import { separationDeg } from '../astro/target-position';
import type { Place } from '../astro/types';
import type { SkyData } from '../data/load';
import { checkReferences, type ComparisonRecord, type SavedState } from '../journal/record';
import { placeOf } from '../journal/replay';
import { fieldGeometryBasis } from '../observe/detail';
import { equipmentShortLabel, NAKED_EYE, type Equipment } from '../optics/equipment';
import { opticsOf, type Basis, type OpticsResult } from '../optics/optics';
import { SUN_WARNING } from '../targets/descriptions.ko';
import { targetById, type Target } from '../targets/targets';
import { tooCloseToSunFor } from '../ui/sun-rule';
import { subjectSky, type SubjectSky } from './subject';

export type Dimension = 'tilt' | 'height' | 'visible' | 'moved' | 'size' | 'fits';
export type Finding =
  | 'tiltSame' | 'tiltSideways' | 'tiltFlipped'            // 기울기 차이 < 60°, 60°~120°, > 120°
  | 'higherInB' | 'lowerInB' | 'heightSame'                // 고도 차이 ≥ 5°
  | 'onlyA' | 'onlyB' | 'bothUp' | 'neitherUp'             // 보이는가: below 가 아니고 starVisibility > 0
  | 'moved' | 'stayed'                                     // 가운데가 하늘에서 15° 넘게 옮겨 갔는가 (순간 비교)
  | 'biggerInB' | 'smallerInB' | 'sizeSame'                // 화면 속 크기의 비 ≥ 1.2
  | 'fitsOnlyA' | 'fitsOnlyB' | 'fitsBoth' | 'fitsNeither';
export interface DifferenceLine { text: string; basis: Basis }
export interface Difference { findings: Partial<Record<Dimension, Finding>>; lines: DifferenceLine[]; blocked: 'sun' | null }
/** 저장하지 않은 쌍도 받는다. */
export type PairInput = Pick<ComparisonRecord, 'subject' | 'varies' | 'aim' | 'a' | 'b'>;

/** 고도가 이만큼 달라야 "더 높다/낮다". */
const HEIGHT_STEP_DEG = 5;
/** 기울기 차이의 경계: 이 미만은 같은 모양, 두 번째 값 초과는 뒤집힘. */
const TILT_SAME_BELOW_DEG = 60;
const TILT_FLIPPED_ABOVE_DEG = 120;
/** 가운데가 이보다 높으면(천정 가까이) "위쪽" 방향이 크게 돌아서 기울기를 말하지 않는다. */
const TILT_MAX_CENTRE_ALT_DEG = 80;
/** 순간 비교에서 이만큼 이상 옮겨 가면 moved. */
const MOVED_DEG = 15;
/** 화면 속 크기의 비가 이 이상(또는 그 역수 이하)이면 커짐(작아짐). */
const SIZE_RATIO = 1.2;
/** 관측창 지름의 이 퍼센트보다 작으면 "점처럼 아주 작게"(0.00% 를 적지 않는다). */
const TINY_PERCENT = 0.01;

/** 확대한 장비 비교에서 "한눈에 들어오는가" 문장 앞에 붙는 말. 새 문구, 사용자 확인 필요. */
export const BEFORE_ZOOM_PREFIX = '확대하기 전에는 ';

const UNKNOWN_TEXT = {
  unknownTarget: '이 기록의 대상은 지금 자료에 없어.',
  unknownConstellation: '이 기록의 별자리는 지금 자료에 없어.',
  unknownEquipment: '이 기록의 장비는 지금 자료에 없어.',
} as const;

/** 읽으면 받침으로 끝나는 숫자(영 일 삼 육 칠 팔)와 로마자(엘 엠 엔 알). */
const CONSONANT_ENDINGS = new Set(['0', '1', '3', '6', '7', '8', 'L', 'M', 'N', 'R']);

/** 마지막 글자를 읽은 소리가 받침으로 끝나는가. 한글은 음절의 받침, 숫자와 로마자는 읽는 소리로, 그 밖에는 거짓. */
function hasFinalConsonant(word: string): boolean {
  const s = word.trim();
  if (s === '') return false;
  const last = s[s.length - 1];
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return CONSONANT_ENDINGS.has(last.toUpperCase());
}
/**
 * 방향의 조사 "로/으로": 받침이 없거나 ㄹ 받침이면 "로", 그 밖의 받침이면 "으로". 숫자와 로마자는 읽는 소리로 본다.
 * "mm"는 "밀리미터"로 읽는다(20mm로). 숫자는 끝자리를 읽고, 0 으로 끝나면 십·백·천·만(받침이 ㄹ 이 아님)이라 "으로".
 * 로마자는 엠·엔만 ㄹ 이 아닌 받침(엘·알은 ㄹ). 그 밖에는 "로".
 */
export function directionalParticle(word: string): '로' | '으로' {
  const s = word.trim();
  if (s === '') return '로';
  if (/mm$/i.test(s)) return '로';
  const last = s[s.length - 1];
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }
  const digits = /(\d+)$/.exec(s)?.[1];
  if (digits) {
    if (digits.endsWith('0')) return '으로'; // 영, 십, 백, 천, 만
    return '36'.includes(digits[digits.length - 1]) ? '으로' : '로'; // 삼, 육 / 일 칠 팔(ㄹ), 이 사 오 구
  }
  return 'MN'.includes(last.toUpperCase()) ? '으로' : '로';
}
const topic = (name: string) => `${name}${hasFinalConsonant(name) ? '은' : '는'}`;
const and = (name: string) => `${name}${hasFinalConsonant(name) ? '과' : '와'}`;

const one = (text: string, basis: Basis = 'calculated'): Difference => ({ findings: {}, lines: [{ text, basis }], blocked: null });

// 줄은 다섯을 넘지 않는다: 하늘 비교는 땅 아래 문장이 있으면 높이·기울기·옮겨 감이 없어서 많아야
// 높이 + 기울기 + 옮겨 감 + 박명 둘 = 5, 대상 주제는 보임 둘 + 높이 + 옮겨 감 = 4, 장비 비교는 2 다(훑기 시험이 확인한다).

export function describeDifference(pair: PairInput, data: SkyData): Difference {
  // 하늘 비교는 주제만 본다(고른 대상과 장비는 쓰지 않는다). 장비 비교는 대상과 두 장비를 본다.
  const sky = pair.varies !== 'equipment';
  const strip = (st: SavedState): SavedState => (sky ? { ...st, targetId: null, equipment: NAKED_EYE } : st);
  const record: ComparisonRecord = { kind: 'comparison', id: 'pair', savedAt: pair.a.instantIso, ...pair, a: strip(pair.a), b: strip(pair.b) };
  const problem = checkReferences(record, { constellations: new Set(data.constellations.map((c) => c.iau)) });
  if (problem) return one(UNKNOWN_TEXT[problem]);
  return pair.varies === 'equipment' ? equipmentDifference(pair) : skyDifference(pair, data);
}

// ---------- 하늘 비교 (장소나 순간) ----------

function skyDifference(pair: PairInput, data: SkyData): Difference {
  const byInstant = pair.varies === 'instant';
  const nameA = pair.a.place.nameKo;
  const nameB = pair.b.place.nameKo;
  /** "서울에서는" / "처음에는" */
  const at = [byInstant ? '처음에는' : `${nameA}에서는`, byInstant ? '바꾼 뒤에는' : `${nameB}에서는`];
  /** 낮 문장의 주어: "서울은" / "처음에는" */
  const who = [byInstant ? '처음에는' : topic(nameA), byInstant ? '바꾼 뒤에는' : topic(nameB)];
  const both = byInstant ? '두 때 모두' : '두 곳 모두';
  const states: [SavedState, SavedState] = [pair.a, pair.b];
  const places = states.map((s) => placeOf(s.place));
  const whens = states.map((s) => new Date(s.instantIso));

  const lines: DifferenceLine[] = [];
  const say = (text: string, basis: Basis = 'calculated') => lines.push({ text, basis });
  /** 별의 낮·박명 문장(별자리와 sky 주제만). */
  const daylight = (sunAlt: number[]) => {
    sunAlt.forEach((alt, i) => {
      const v = starVisibility(alt);
      if (v === 0) say(`${who[i]} 낮이라서 별이 안 보여.`);
      else if (v < 1) say(`${who[i]} 하늘이 밝아서 별을 찾기 어려워.`);
    });
  };

  const subject = pair.subject;
  if (subject.type === 'sky') {
    say(byInstant ? '같은 곳의 두 순간이야.' : `${and(nameA)} ${nameB}의 같은 방향 하늘이야.`);
    daylight([0, 1].map((i) => bodyState('sun', places[i], whens[i]).horizontal.altDeg));
    return { findings: {}, lines, blocked: null };
  }

  const s: SubjectSky[] = [0, 1].map((i) => subjectSky(subject, places[i], whens[i], data));
  const findings: Difference['findings'] = {};
  const below = s.map((x) => x.visibility === 'below');
  const lightOf = s.map((x) => starVisibility(x.sunAltDeg));

  // 보이는가. 별자리는 별의 규칙(below 가 아니고 starVisibility > 0), 대상은 그 대상의 보임(ok·good).
  let sees: boolean[];
  if (subject.type === 'target') {
    const t = targetById(subject.id)!; // describeDifference 가 먼저 확인했다
    const state: Observability[] = [0, 1].map((i) => observability(t, places[i], whens[i]).state);
    sees = state.map((x) => x === 'ok' || x === 'good');
    if (below[0] && below[1]) say(`${both} 땅 아래에 있어.`);
    else {
      state.forEach((x, i) => {
        if (x === 'below') say(`${at[i]} 땅 아래에 있어서 안 보여.`);
        // 밝기 기준(R6 의 하늘 종류)은 앱이 정한 근사다
        else if (x === 'tooBright') say(`${at[i]} 하늘이 밝아서 잘 안 보여.`, 'derived');
      });
    }
  } else {
    sees = s.map((x, i) => x.visibility !== 'below' && lightOf[i] > 0);
    if (below[0] && below[1]) say(`${both} 땅 아래에 있어.`);
    else if (below[0]) say(`${at[0]} 땅 아래에 있어서 안 보여.`);
    else if (below[1]) say(`${at[1]} 땅 아래에 있어서 안 보여.`);
  }
  findings.visible = sees[0] && sees[1] ? 'bothUp' : sees[0] ? 'onlyA' : sees[1] ? 'onlyB' : 'neitherUp';

  // 높이: below 인 쪽이 가장 낮다. 두 쪽 모두 below 면 견줄 수 없다(height 없음: 미션은 "답을 확인할 수 없었어")
  if (below[0] && below[1]) {
    // 높이를 말하지 않는다
  } else if (below[0]) findings.height = 'higherInB';
  else if (below[1]) findings.height = 'lowerInB';
  else {
    const dAlt = s[1].h.altDeg - s[0].h.altDeg;
    findings.height = dAlt >= HEIGHT_STEP_DEG ? 'higherInB' : dAlt <= -HEIGHT_STEP_DEG ? 'lowerInB' : 'heightSame';
    const part = s.map((x) => x.visibility === 'partial'); // 일부만 떠 있는 별자리에는 숫자를 적지 않는다
    const deg = s.map((x) => Math.round(x.h.altDeg));
    if (part[0] && part[1]) say(`${both} 일부만 땅 위에 있어.`);
    else if (part[0]) say(`${at[0]} 일부만 땅 위에 있고, ${at[1]} 높이 ${deg[1]}°에 있어.`);
    else if (part[1]) say(`${at[0]} 높이 ${deg[0]}°에 있고, ${at[1]} 일부만 땅 위에 있어.`);
    else say(`${at[0]} 높이 ${deg[0]}°, ${at[1]} 높이 ${deg[1]}°에 있어.`);
  }

  // 기울기: 별자리이고 둘 다 다 떠 있고, 어느 쪽도 낮이 아니고, 어느 쪽 가운데도 천정 가까이가 아닐 때
  const [ta, tb] = [s[0].tiltDeg, s[1].tiltDeg];
  if (subject.type === 'constellation' && s[0].visibility === 'up' && s[1].visibility === 'up'
    && ta !== null && tb !== null && lightOf[0] > 0 && lightOf[1] > 0
    && s[0].h.altDeg <= TILT_MAX_CENTRE_ALT_DEG && s[1].h.altDeg <= TILT_MAX_CENTRE_ALT_DEG) {
    const raw = Math.abs(ta - tb) % 360;
    const gap = raw > 180 ? 360 - raw : raw;
    if (gap < TILT_SAME_BELOW_DEG) {
      findings.tilt = 'tiltSame';
      say('거의 같은 모양으로 놓여 있어.');
    } else if (gap <= TILT_FLIPPED_ABOVE_DEG) {
      findings.tilt = 'tiltSideways';
      say('옆으로 누운 것처럼 보여.');
    } else {
      findings.tilt = 'tiltFlipped';
      say('거꾸로 뒤집혀 보여.');
    }
  }

  // 옮겨 감: 순간 비교에서 둘 다 below 가 아닐 때
  if (byInstant && !below[0] && !below[1]) {
    const sep = separationDeg(s[0].h, s[1].h);
    if (sep >= MOVED_DEG) {
      findings.moved = 'moved';
      say(`하늘에서 자리가 ${Math.round(sep)}° 옮겨 갔어.`);
    } else {
      findings.moved = 'stayed';
      say('거의 같은 자리에 있어.');
    }
  }

  // 별의 낮·박명 문장은 별자리만(대상은 위의 보임 문장이 말한다)
  if (subject.type === 'constellation') daylight(s.map((x) => x.sunAltDeg));
  return { findings, lines, blocked: null };
}

// ---------- 장비 비교 ----------

/** 1 미만은 소수 둘째 자리, 10 미만은 첫째 자리, 그 밖에는 정수(반올림한 값이 경계를 넘으면 다음 형식). */
function percent(x: number): string {
  if (Math.round(x * 100) / 100 < 1) return x.toFixed(2);
  if (Math.round(x * 10) / 10 < 10) return x.toFixed(1);
  return String(Math.round(x));
}

/** 장비의 짧은 이름. 두 이름이 같으면(같은 망원경, 다른 접안렌즈) 배율을 붙인다. */
function equipmentNames(ea: Equipment, eb: Equipment, oa: OpticsResult, ob: OpticsResult): [string, string] {
  const na = equipmentShortLabel(ea);
  const nb = equipmentShortLabel(eb);
  if (na !== nb) return [na, nb];
  return [`${na} ${Math.round(oa.magnification)}배`, `${nb} ${Math.round(ob.magnification)}배`];
}

/** 대상의 각지름(도)과 그 근거. 크기 자료가 없으면 null. */
function angularSize(t: Target, place: Place, when: Date): { deg: number; basis: 'calculated' | 'cited' | 'derived' } | null {
  if (t.body) return { deg: bodyState(t.body, place, when).angularDiameterArcsec / 3600, basis: 'calculated' };
  if (t.sizeArcmin) return { deg: t.sizeArcmin.major / 60, basis: t.sizeArcmin.basis };
  return null;
}

function equipmentDifference(pair: PairInput): Difference {
  const id = pair.subject.type === 'target' ? pair.subject.id : pair.a.targetId;
  const t = id === null ? undefined : targetById(id);
  if (!t || t.body === 'sun') return one(UNKNOWN_TEXT.unknownTarget);
  // 장비 비교는 장소·순간·확대가 같다(비교 규칙). 모두 a 의 것을 쓴다.
  const place = placeOf(pair.a.place);
  const when = new Date(pair.a.instantIso);
  const ea = pair.a.equipment;
  const eb = pair.b.equipment;

  const info = observability(t, place, when);
  if (tooCloseToSunFor(info, ea) || tooCloseToSunFor(info, eb)) {
    return { findings: {}, lines: [{ text: SUN_WARNING, basis: 'calculated' }], blocked: 'sun' };
  }
  if (info.altDeg < 0) return one('지금은 땅 아래에 있어서 안 보여.');

  const size = angularSize(t, place, when);
  if (!size) return one('두 장비로 본 모습이야.');

  const oa = opticsOf(ea);
  const ob = opticsOf(eb);
  const [na, nb] = equipmentNames(ea, eb, oa, ob);
  const zoom = pair.a.zoom;
  const basis: Basis = fieldGeometryBasis(oa) === 'calculated' && fieldGeometryBasis(ob) === 'calculated' && size.basis !== 'derived'
    ? 'calculated' : 'derived';
  const findings: Difference['findings'] = {};
  const lines: DifferenceLine[] = [];

  // 화면 속 크기: 관측창(보이는 시야 = 실제 시야 ÷ 확대) 지름에 대한 대상 지름의 비율
  const shareA = (size.deg / (oa.trueFovDeg / zoom)) * 100;
  const shareB = (size.deg / (ob.trueFovDeg / zoom)) * 100;
  const ratio = shareB / shareA;
  findings.size = ratio >= SIZE_RATIO ? 'biggerInB' : ratio <= 1 / SIZE_RATIO ? 'smallerInB' : 'sizeSame';
  const prefix = t.body === 'saturn' ? '토성의 원판은 ' : '';
  type Look = 'tiny' | 'over' | 'share';
  const look = (x: number): Look => (x < TINY_PERCENT ? 'tiny' : x > 100 ? 'over' : 'share');
  const [la, lb] = [look(shareA), look(shareB)];
  const ongoing: Record<Look, (x: number) => string> = {
    tiny: () => '점처럼 아주 작게 보이고',
    over: () => '관측창보다 크고',
    share: (x) => `관측창 지름의 ${percent(x)}%를 차지하고`,
  };
  const final: Record<Look, (x: number) => string> = {
    tiny: () => '점처럼 아주 작게 보여.',
    over: () => '관측창보다 커.',
    share: (x) => `관측창 지름의 ${percent(x)}%를 차지해.`,
  };
  let sizeText: string;
  if (la === 'share' && lb === 'share') sizeText = `${na}에서는 관측창 지름의 ${percent(shareA)}%, ${nb}에서는 ${percent(shareB)}%를 차지해.`;
  else if (la === lb) sizeText = `두 장비 모두 ${final[la](0)}`;
  else sizeText = `${na}에서는 ${ongoing[la](shareA)}, ${nb}에서는 ${final[lb](shareB)}`;
  lines.push({ text: prefix + sizeText, basis });

  // 한눈에 들어오는가: 확대하기 전의 실제 시야로. 행성은 늘 작아서 만들지 않는다.
  // 확대했으면(> 1) 위의 크기 문장(보이는 시야)과 엇갈리지 않게 "확대하기 전에는 "을 앞에 붙인다. 판정(findings)은 그대로(미션이 쓴다).
  if (t.kind !== 'planet') {
    const fa = size.deg <= oa.trueFovDeg;
    const fb = size.deg <= ob.trueFovDeg;
    findings.fits = fa && fb ? 'fitsBoth' : fa ? 'fitsOnlyA' : fb ? 'fitsOnlyB' : 'fitsNeither';
    const text = fa && fb ? '두 장비 모두 한눈에 다 들어와.'
      : fa ? `${na}에서는 한눈에 다 들어오고, ${nb}에서는 일부만 보여.`
        : fb ? `${na}에서는 일부만 보이고, ${nb}에서는 한눈에 다 들어와.`
          : '두 장비 모두 일부만 보여.';
    lines.push({ text: zoom > 1 ? `${BEFORE_ZOOM_PREFIX}${text}` : text, basis });
  }

  return { findings, lines, blocked: null };
}
