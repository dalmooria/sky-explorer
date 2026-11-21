// 발견 일지의 기록 형식과 검사. 화면이 없는 순수 모듈이다.
// parseRecord 는 모양만 본다(저장소·가져온 파일은 믿을 수 없는 입력). 지금 자료에 있는지는 checkReferences 가 본다.
import { isValidEquipment, type Equipment } from '../optics/equipment';
import { isValidTimeZone, MY_LOCATION_ID } from '../location/my-location';
import { canonicalTimeZone } from '../location/same-place';
import type { Zoom } from '../observe/frame';
import { targetById } from '../targets/targets';
import { localToInstant, MAX_LOCAL, MIN_LOCAL } from '../time/zoned';
import type { SkyOptions } from '../sky/sky-options';

/** 세 데이터 파일의 version 과 이 형식. */
export const DATA_VERSION = { stars: 1, constellations: 1, targets: 1, app: 1 } as const;

export interface SavedView { azDeg: number; altDeg: number; fovDeg: number; mode: 'walk' | 'sky' }
export interface SavedPlace { id: string; nameKo: string; latDeg: number; lonDeg: number; elevationM: number; timeZone: string }
/** 기록 안의 표시 설정. art 는 켜져 있을 때만 있다(4단계의 기록에는 없다: 그대로 읽힌다). */
export interface SavedOptions { lines: boolean; names: boolean; art?: true }
export interface SavedState {
  place: SavedPlace; instantIso: string; equipment: Equipment; targetId: string | null;
  view: SavedView; zoom: Zoom; options: SavedOptions;
  data: { stars: number; constellations: number; targets: number; app: number };
}
export type Subject = { type: 'target'; id: string } | { type: 'constellation'; iau: string } | { type: 'sky' };
export type Varies = 'place' | 'instant' | 'equipment';
export type Aim = 'sameDirection' | 'sameSubject';
export type ObservationRecord = { kind: 'observation'; id: string; savedAt: string; targetId: string; state: SavedState };
export type FoundRecord = { kind: 'found'; id: string; savedAt: string; iau: string; state: SavedState };
export type ComparisonRecord = { kind: 'comparison'; id: string; savedAt: string; subject: Subject; varies: Varies; aim: Aim | null; a: SavedState; b: SavedState };
export type JournalRecord = ObservationRecord | FoundRecord | ComparisonRecord;

/** 기록의 표시 설정 → 앱의 표시 설정(둘 사이의 단 하나의 길). art 가 없으면 끔. */
export function toSkyOptions(o: SavedOptions): SkyOptions {
  return { lines: o.lines, names: o.names, art: o.art === true };
}
/** 앱의 표시 설정 → 기록의 표시 설정. art 가 거짓이면 넣지 않는다(art: false 인 기록은 없다). */
export function toSavedOptions(o: SkyOptions): SavedOptions {
  return o.art === true ? { lines: o.lines, names: o.names, art: true } : { lines: o.lines, names: o.names };
}

/** 'r' + 시각(36진) + [0-9a-z] 6자. 앱은 crypto.getRandomValues 로 만든 함수를 넘긴다. */
export function newRecordId(now: Date, random: () => number): string {
  let tail = '';
  for (let i = 0; i < 6; i++) {
    const x = random();
    const n = Number.isFinite(x) ? Math.min(35, Math.max(0, Math.floor(x * 36))) : 0;
    tail += n.toString(36);
  }
  const t = now.getTime();
  return `r${(Number.isFinite(t) ? Math.max(0, t) : 0).toString(36)}${tail}`;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
/** 자기 자신의 속성만, 한 번씩만 읽어 프로토타입 없는 사본으로 만든다(물려받은 값·읽을 때마다 달라지는 값을 막는다). */
function snap(x: unknown): Obj | null {
  if (!isObj(x)) return null;
  const out: Obj = Object.create(null) as Obj;
  for (const k of Object.keys(x)) out[k] = x[k];
  return out;
}
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** -0 을 0 으로. */
const nz = (x: number): number => x + 0;
const inRange = (x: unknown, lo: number, hi: number): x is number => isNum(x) && x >= lo && x <= hi;
/** C0/C1 제어 문자와 방향 제어 문자(글자 순서를 뒤집어 보이게 하는 것)는 자유 글에 넣을 수 없다. */
const CONTROL_OR_BIDI = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const isStr = (x: unknown, min: number, max: number): x is string => typeof x === 'string' && x.length >= min && x.length <= max && !CONTROL_OR_BIDI.test(x);
const DANGEROUS = ['__proto__', 'constructor', 'prototype'];

/** 어느 깊이에서든 위험한 키가 하나라도 있으면 true. 순환이나 너무 깊은 입력도 true(거절). */
function hasDangerousKey(x: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): boolean {
  if (typeof x !== 'object' || x === null) return false;
  if (depth > 12) return true;
  if (seen.has(x)) return false; // 같은 객체를 여러 번 걷지 않는다
  seen.add(x);
  if (Array.isArray(x)) return x.some((v) => hasDangerousKey(v, depth + 1, seen));
  for (const k of Object.getOwnPropertyNames(x)) {
    if (DANGEROUS.includes(k)) return true;
    if (hasDangerousKey((x as Obj)[k], depth + 1, seen)) return true;
  }
  return false;
}

const isIso = (x: unknown): x is string => {
  if (typeof x !== 'string') return false;
  const d = new Date(x);
  if (Number.isNaN(d.getTime())) return false;
  try {
    return d.toISOString() === x;
  } catch {
    return false;
  }
};

/** 모양만 본다. 지금 장비 목록에 있는지는 보지 않는다. */
function parseEquipment(rawIn: unknown): Equipment | null {
  const raw = snap(rawIn);
  if (!raw) return null;
  if (raw.kind === 'eye') return { kind: 'eye' };
  if (raw.kind === 'binocular') {
    return isStr(raw.binocularId, 1, 40) ? { kind: 'binocular', binocularId: raw.binocularId } : null;
  }
  if (raw.kind === 'scope') {
    return isStr(raw.scopeId, 1, 40) && isStr(raw.eyepieceId, 1, 40)
      ? { kind: 'scope', scopeId: raw.scopeId, eyepieceId: raw.eyepieceId } : null;
  }
  return null;
}

function parsePlace(rawIn: unknown): SavedPlace | null {
  const raw = snap(rawIn);
  if (!raw) return null;
  const { id, nameKo, latDeg, lonDeg, elevationM, timeZone } = raw;
  if (!isStr(id, 1, 40) || !isStr(nameKo, 1, 40)) return null;
  if (typeof timeZone !== 'string' || !isValidTimeZone(timeZone)) return null;
  // 시간대는 런타임의 표준 이름으로 맞춘다(captureState 도 같은 함수로 맞춘다: 새 기록과 다시 읽은 기록이 같다).
  const canonical = canonicalTimeZone(timeZone);
  if (canonical === null) return null;
  if (!inRange(latDeg, -90, 90) || !inRange(lonDeg, -180, 180) || !inRange(elevationM, -500, 9000)) return null;
  if (id === MY_LOCATION_ID) {
    const tenth = (v: number) => Math.abs(v * 10 - Math.round(v * 10)) <= 1e-9;
    if (!tenth(latDeg) || !tenth(lonDeg)) return null;
    // 내 위치는 0.1° 로 반올림하고 고도는 저장하지 않는다(가져온 값이 더 정밀해도).
    const r = (v: number) => nz(Math.round(v * 10) / 10);
    return { id, nameKo, latDeg: r(latDeg), lonDeg: r(lonDeg), elevationM: 0, timeZone: canonical };
  }
  return { id, nameKo, latDeg: nz(latDeg), lonDeg: nz(lonDeg), elevationM: nz(elevationM), timeZone: canonical };
}

function parseState(rawIn: unknown): SavedState | null {
  const raw = snap(rawIn);
  if (!raw) return null;
  const place = parsePlace(raw.place);
  if (!place) return null;
  if (!isIso(raw.instantIso)) return null;
  const ms = new Date(raw.instantIso).getTime();
  if (ms < localToInstant(place.timeZone, MIN_LOCAL).getTime() || ms > localToInstant(place.timeZone, MAX_LOCAL).getTime()) return null;
  const equipment = parseEquipment(raw.equipment);
  if (!equipment) return null;
  const targetId = raw.targetId;
  if (targetId !== null && !isStr(targetId, 1, 40)) return null;
  if (targetId === 'sun') return null;
  const v = snap(raw.view);
  if (!v || !isNum(v.azDeg) || v.azDeg < 0 || v.azDeg >= 360 || !inRange(v.altDeg, -90, 90) || !inRange(v.fovDeg, 10, 120)) return null;
  if (v.mode !== 'walk' && v.mode !== 'sky') return null;
  const zoom = raw.zoom;
  if (zoom !== 1 && zoom !== 4 && zoom !== 16) return null;
  const o = snap(raw.options);
  if (!o || typeof o.lines !== 'boolean' || typeof o.names !== 'boolean') return null;
  // art 는 없거나 true 만(false 를 포함한 다른 값은 거절: 같은 뜻의 두 모양을 두지 않는다)
  if ('art' in o && o.art !== true) return null;
  const d = snap(raw.data);
  const count = (x: unknown): x is number => isNum(x) && Number.isInteger(x) && x >= 0;
  if (!d || !count(d.stars) || !count(d.constellations) || !count(d.targets) || !count(d.app)) return null;
  return {
    place, instantIso: raw.instantIso, equipment, targetId,
    view: { azDeg: nz(v.azDeg), altDeg: nz(v.altDeg), fovDeg: nz(v.fovDeg), mode: v.mode },
    zoom, options: o.art === true ? { lines: o.lines, names: o.names, art: true } : { lines: o.lines, names: o.names },
    data: { stars: d.stars, constellations: d.constellations, targets: d.targets, app: d.app },
  };
}

const isIau = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z]{1,4}$/.test(x);

function parseSubject(rawIn: unknown): Subject | null {
  const raw = snap(rawIn);
  if (!raw) return null;
  if (raw.type === 'sky') return { type: 'sky' };
  if (raw.type === 'target') return isStr(raw.id, 1, 40) && raw.id !== 'sun' ? { type: 'target', id: raw.id } : null;
  if (raw.type === 'constellation') return isIau(raw.iau) ? { type: 'constellation', iau: raw.iau } : null;
  return null;
}

function parseChecked(rawIn: unknown): JournalRecord | null {
  if (!isObj(rawIn) || hasDangerousKey(rawIn)) return null;
  const raw = snap(rawIn)!;
  const { id, savedAt } = raw;
  if (typeof id !== 'string' || !/^[0-9A-Za-z_-]{1,64}$/.test(id) || !isIso(savedAt)) return null;
  if (raw.kind === 'observation') {
    const state = parseState(raw.state);
    if (!state || !isStr(raw.targetId, 1, 40) || raw.targetId === 'sun' || raw.targetId !== state.targetId) return null;
    return { kind: 'observation', id, savedAt, targetId: raw.targetId, state };
  }
  if (raw.kind === 'found') {
    const state = parseState(raw.state);
    if (!state || !isIau(raw.iau)) return null;
    return { kind: 'found', id, savedAt, iau: raw.iau, state };
  }
  if (raw.kind === 'comparison') {
    const subject = parseSubject(raw.subject);
    const a = parseState(raw.a);
    const b = parseState(raw.b);
    if (!subject || !a || !b) return null;
    const varies = raw.varies;
    if (varies !== 'place' && varies !== 'instant' && varies !== 'equipment') return null;
    let aim: Aim | null;
    if (varies === 'equipment') {
      if (raw.aim !== null) return null;
      if (subject.type !== 'target' || a.targetId !== subject.id || b.targetId !== subject.id) return null;
      aim = null;
    } else {
      if (raw.aim !== 'sameDirection' && raw.aim !== 'sameSubject') return null;
      if (raw.aim === 'sameSubject' && subject.type === 'sky') return null;
      aim = raw.aim;
    }
    return { kind: 'comparison', id, savedAt, subject, varies, aim, a, b };
  }
  return null;
}

/** 형식만 본다. 지금 자료에 그 대상이 있는지는 보지 않는다. 틀리면 null. 알 수 없는 키는 버린 새 객체를 돌려준다. 던지지 않는다. */
export function parseRecord(raw: unknown): JournalRecord | null {
  try {
    return parseChecked(raw);
  } catch {
    return null;
  }
}

export type RefProblem = 'unknownTarget' | 'unknownConstellation' | 'unknownEquipment';

/** 지금 자료에 있는가. 문제가 없으면 null. */
export function checkReferences(record: JournalRecord, known: { constellations: ReadonlySet<string> }): RefProblem | null {
  const states = record.kind === 'comparison' ? [record.a, record.b] : [record.state];
  const targets: string[] = [];
  const iaus: string[] = [];
  if (record.kind === 'observation') targets.push(record.targetId);
  if (record.kind === 'found') iaus.push(record.iau);
  if (record.kind === 'comparison') {
    if (record.subject.type === 'target') targets.push(record.subject.id);
    if (record.subject.type === 'constellation') iaus.push(record.subject.iau);
  }
  for (const s of states) if (s.targetId !== null) targets.push(s.targetId);
  if (targets.some((id) => targetById(id) === undefined)) return 'unknownTarget';
  if (iaus.some((c) => !known.constellations.has(c))) return 'unknownConstellation';
  if (states.some((s) => !isValidEquipment(s.equipment))) return 'unknownEquipment';
  return null;
}
