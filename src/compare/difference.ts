// 두 상태(한 조건만 다른 비교 쌍)에서 무엇이 다른지 계산하고 짧은 문장으로 말한다. 화면이 없는 순수 모듈이다.
// 문장의 숫자와 판정은 모두 두 상태에서 계산한다(외워서 쓰는 설명이 없다). 미션은 findings 로 예측이 맞았는지 본다.
import { bodyState } from '../astro/bodies';
import { observability } from '../astro/observability';
import { starVisibility } from '../astro/sky-light';
import { separationDeg } from '../astro/target-position';
import type { Place } from '../astro/types';
import type { SkyData } from '../data/load';
import { checkReferences, type ComparisonRecord, type SavedPlace, type SavedState } from '../journal/record';
import { fieldGeometryBasis } from '../observe/detail';
import { equipmentShortLabel, type Equipment } from '../optics/equipment';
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
/** 순간 비교에서 이만큼 이상 옮겨 가면 moved. */
const MOVED_DEG = 15;
/** 화면 속 크기의 비가 이 이상(또는 그 역수 이하)이면 커짐(작아짐). */
const SIZE_RATIO = 1.2;
const MAX_LINES = 5;

const UNKNOWN_TEXT = {
  unknownTarget: '이 기록의 대상은 지금 자료에 없어.',
  unknownConstellation: '이 기록의 별자리는 지금 자료에 없어.',
  unknownEquipment: '이 기록의 장비는 지금 자료에 없어.',
} as const;

/** 기록의 장소를 계산용 Place 로(같은 여섯 필드). */
function toPlace(p: SavedPlace): Place {
  return { id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone };
}

/** 마지막 한글 음절에 받침이 있는가. 한글로 끝나지 않으면 거짓. */
function hasFinalConsonant(word: string): boolean {
  const s = word.trim();
  if (s === '') return false;
  const code = s.charCodeAt(s.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}
const topic = (name: string) => `${name}${hasFinalConsonant(name) ? '은' : '는'}`;
const and = (name: string) => `${name}${hasFinalConsonant(name) ? '과' : '와'}`;

const one = (text: string, basis: Basis = 'calculated'): Difference => ({ findings: {}, lines: [{ text, basis }], blocked: null });

/** 줄이 다섯을 넘으면 낮 문장과 해 경고는 남기고, 높이부터, 그다음 뒤에서부터 뺀다. */
interface Tagged { line: DifferenceLine; dim: Dimension | 'daylight' | 'other' }
function capped(tagged: Tagged[]): DifferenceLine[] {
  const out = [...tagged];
  while (out.length > MAX_LINES) {
    let i = out.findIndex((t) => t.dim === 'height');
    if (i < 0) {
      for (let k = out.length - 1; k >= 0; k--) {
        if (out[k].dim !== 'daylight') {
          i = k;
          break;
        }
      }
    }
    if (i < 0) break;
    out.splice(i, 1);
  }
  return out.map((t) => t.line);
}

export function describeDifference(pair: PairInput, data: SkyData): Difference {
  const record: ComparisonRecord = { kind: 'comparison', id: 'pair', savedAt: pair.a.instantIso, ...pair };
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
  const places = states.map((s) => toPlace(s.place));
  const whens = states.map((s) => new Date(s.instantIso));

  const daylight = (sunAlt: number[]): Tagged[] => {
    const out: Tagged[] = [];
    sunAlt.forEach((alt, i) => {
      const v = starVisibility(alt);
      if (v === 0) out.push({ line: { text: `${who[i]} 낮이라서 별이 안 보여.`, basis: 'calculated' }, dim: 'daylight' });
      else if (v < 1) out.push({ line: { text: `${who[i]} 하늘이 밝아서 별을 찾기 어려워.`, basis: 'calculated' }, dim: 'daylight' });
    });
    return out;
  };

  const subject = pair.subject;
  if (subject.type === 'sky') {
    const sunAlt = [0, 1].map((i) => bodyState('sun', places[i], whens[i]).horizontal.altDeg);
    const first = byInstant ? '같은 곳의 두 순간이야.' : `${and(nameA)} ${nameB}의 같은 방향 하늘이야.`;
    return { findings: {}, lines: capped([{ line: { text: first, basis: 'calculated' }, dim: 'other' }, ...daylight(sunAlt)]), blocked: null };
  }

  const s: SubjectSky[] = [0, 1].map((i) => subjectSky(subject, places[i], whens[i], data));
  const findings: Difference['findings'] = {};
  const tagged: Tagged[] = [];
  const push = (dim: Dimension, text: string) => tagged.push({ line: { text, basis: 'calculated' }, dim });
  const below = s.map((x) => x.visibility === 'below');
  const lightOf = s.map((x) => starVisibility(x.sunAltDeg));

  // 보이는가
  const sees = s.map((x, i) => x.visibility !== 'below' && lightOf[i] > 0);
  findings.visible = sees[0] && sees[1] ? 'bothUp' : sees[0] ? 'onlyA' : sees[1] ? 'onlyB' : 'neitherUp';
  if (below[0] && below[1]) push('visible', `${both} 땅 아래에 있어.`);
  else if (below[0]) push('visible', `${at[0]} 땅 아래에 있어서 안 보여.`);
  else if (below[1]) push('visible', `${at[1]} 땅 아래에 있어서 안 보여.`);

  // 높이: below 인 쪽이 가장 낮다
  if (below[0] && below[1]) findings.height = 'heightSame';
  else if (below[0]) findings.height = 'higherInB';
  else if (below[1]) findings.height = 'lowerInB';
  else {
    const dAlt = s[1].h.altDeg - s[0].h.altDeg;
    findings.height = dAlt >= HEIGHT_STEP_DEG ? 'higherInB' : dAlt <= -HEIGHT_STEP_DEG ? 'lowerInB' : 'heightSame';
    const part = s.map((x) => x.h.altDeg < 0); // 가운데가 땅 아래인 별자리: 일부만 떠 있다
    const deg = s.map((x) => Math.round(x.h.altDeg));
    if (part[0] && part[1]) push('height', `${both} 일부만 땅 위에 있어.`);
    else if (part[0]) push('height', `${at[0]} 일부만 땅 위에 있고, ${at[1]} 높이 ${deg[1]}°에 있어.`);
    else if (part[1]) push('height', `${at[0]} 높이 ${deg[0]}°에 있고, ${at[1]} 일부만 땅 위에 있어.`);
    else push('height', `${at[0]} 높이 ${deg[0]}°, ${at[1]} 높이 ${deg[1]}°에 있어.`);
  }

  // 기울기: 별자리이고 둘 다 다 떠 있고 어느 쪽도 낮이 아닐 때
  const [ta, tb] = [s[0].tiltDeg, s[1].tiltDeg];
  if (subject.type === 'constellation' && s[0].visibility === 'up' && s[1].visibility === 'up'
    && ta !== null && tb !== null && lightOf[0] > 0 && lightOf[1] > 0) {
    const raw = Math.abs(ta - tb) % 360;
    const gap = raw > 180 ? 360 - raw : raw;
    if (gap < TILT_SAME_BELOW_DEG) {
      findings.tilt = 'tiltSame';
      push('tilt', '거의 같은 모양으로 놓여 있어.');
    } else if (gap <= TILT_FLIPPED_ABOVE_DEG) {
      findings.tilt = 'tiltSideways';
      push('tilt', '옆으로 누운 것처럼 보여.');
    } else {
      findings.tilt = 'tiltFlipped';
      push('tilt', '거꾸로 뒤집혀 보여.');
    }
  }

  // 옮겨 감: 순간 비교에서 둘 다 below 가 아닐 때
  if (byInstant && !below[0] && !below[1]) {
    const sep = separationDeg(s[0].h, s[1].h);
    if (sep >= MOVED_DEG) {
      findings.moved = 'moved';
      push('moved', `하늘에서 자리가 ${Math.round(sep)}° 옮겨 갔어.`);
    } else {
      findings.moved = 'stayed';
      push('moved', '거의 같은 자리에 있어.');
    }
  }

  return { findings, lines: capped([...tagged, ...daylight(s.map((x) => x.sunAltDeg))]), blocked: null };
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
  const place = toPlace(pair.a.place);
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
  const tagged: Tagged[] = [];

  // 화면 속 크기: 관측창(보이는 시야 = 실제 시야 ÷ 확대) 지름에 대한 대상 지름의 비율
  const shareA = (size.deg / (oa.trueFovDeg / zoom)) * 100;
  const shareB = (size.deg / (ob.trueFovDeg / zoom)) * 100;
  const ratio = shareB / shareA;
  findings.size = ratio >= SIZE_RATIO ? 'biggerInB' : ratio <= 1 / SIZE_RATIO ? 'smallerInB' : 'sizeSame';
  const prefix = t.body === 'saturn' ? '토성의 원판은 ' : '';
  const overA = shareA > 100;
  const overB = shareB > 100;
  let sizeText: string;
  if (overA && overB) sizeText = '두 장비 모두 관측창보다 커.';
  else if (overB) sizeText = `${na}에서는 관측창 지름의 ${percent(shareA)}%를 차지하고, ${nb}에서는 관측창보다 커.`;
  else if (overA) sizeText = `${na}에서는 관측창보다 크고, ${nb}에서는 관측창 지름의 ${percent(shareB)}%를 차지해.`;
  else sizeText = `${na}에서는 관측창 지름의 ${percent(shareA)}%, ${nb}에서는 ${percent(shareB)}%를 차지해.`;
  tagged.push({ line: { text: prefix + sizeText, basis }, dim: 'size' });

  // 한눈에 들어오는가: 확대하기 전의 실제 시야로. 행성은 늘 작아서 만들지 않는다.
  if (t.kind !== 'planet') {
    const fa = size.deg <= oa.trueFovDeg;
    const fb = size.deg <= ob.trueFovDeg;
    findings.fits = fa && fb ? 'fitsBoth' : fa ? 'fitsOnlyA' : fb ? 'fitsOnlyB' : 'fitsNeither';
    const text = fa && fb ? '두 장비 모두 한눈에 다 들어와.'
      : fa ? `${na}에서는 한눈에 다 들어오고, ${nb}에서는 일부만 보여.`
        : fb ? `${na}에서는 일부만 보이고, ${nb}에서는 한눈에 다 들어와.`
          : '두 장비 모두 일부만 보여.';
    tagged.push({ line: { text, basis }, dim: 'fits' });
  }

  return { findings, lines: capped(tagged), blocked: null };
}
