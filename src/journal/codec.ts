// 일지 한 파일의 글 만들기와 읽기. 화면·저장소·파일 API 가 없는 순수 모듈이다.
// 가져온 파일은 믿을 수 없는 입력이다: 어떤 입력에도 던지지 않고, 모양·뜻·참조를 모두 통과한 기록만 돌려준다.
import { isValidComparison } from '../compare/compare';
import { checkReferences, parseRecord, type JournalRecord } from './record';
import { MY_LOCATION_ID } from '../location/my-location';

export const IMPORT_MAX_BYTES = 1_000_000;
const APP = 'sky-explorer';
const KIND = 'journal';
const VERSION = 1;

/** sky-explorer-journal-YYYYMMDD.json (UTC 날짜). */
const safeDate = (d: Date): Date => (d instanceof Date && Number.isFinite(d.getTime()) ? d : new Date(0));

export function exportFileName(now: Date): string {
  const d = safeDate(now).toISOString().slice(0, 10).replace(/-/g, '');
  return `sky-explorer-journal-${d}.json`;
}

/** 기록은 스토어에서 이미 깨끗하게 만든 객체라 그대로 쓴다. */
export function encodeJournal(records: readonly JournalRecord[], now: Date): string {
  return JSON.stringify({ app: APP, kind: KIND, v: VERSION, exportedAt: safeDate(now).toISOString(), records });
}

/** 어느 상태에서든 장소가 "내 위치"이면 참(비교의 a, b 도 본다). */
export function hasMyLocation(records: readonly JournalRecord[]): boolean {
  return records.some((r) => (r.kind === 'comparison' ? [r.a, r.b] : [r.state]).some((s) => s.place.id === MY_LOCATION_ID));
}

export type ImportOutcome =
  | { ok: true; records: JournalRecord[]; dropped: number }
  | { ok: false; reason: 'tooBig' | 'notJson' | 'notJournal' | 'newerVersion' };

const isPlain = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function decode(text: string, known: { constellations: ReadonlySet<string> }): ImportOutcome {
  if (typeof text !== 'string') return { ok: false, reason: 'notJson' };
  if (text.length > IMPORT_MAX_BYTES) return { ok: false, reason: 'tooBig' };
  if (new TextEncoder().encode(text).length > IMPORT_MAX_BYTES) return { ok: false, reason: 'tooBig' };
  let doc: unknown;
  try {
    doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, reason: 'notJson' };
  }
  if (!isPlain(doc) || doc.app !== APP || doc.kind !== KIND || !Array.isArray(doc.records)) return { ok: false, reason: 'notJournal' };
  const v = doc.v;
  if (typeof v !== 'number' || Number.isNaN(v)) return { ok: false, reason: 'notJournal' };
  if (v > VERSION) return { ok: false, reason: 'newerVersion' };
  if (v !== VERSION) return { ok: false, reason: 'notJournal' };

  const records: JournalRecord[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of doc.records as unknown[]) {
    const r = parseRecord(raw);
    if (!r || (r.kind === 'comparison' && !isValidComparison(r)) || checkReferences(r, known) !== null || seen.has(r.id)) {
      dropped++;
      continue;
    }
    seen.add(r.id);
    records.push(r);
  }
  return { ok: true, records, dropped };
}

/** 던지지 않는다. */
export function decodeJournal(text: string, known: { constellations: ReadonlySet<string> }): ImportOutcome {
  try {
    return decode(text, known);
  } catch {
    return { ok: false, reason: 'notJson' };
  }
}
