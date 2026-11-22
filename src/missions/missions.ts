// 출처: 이 파일의 글은 이 프로젝트가 직접 쓴 글이다(출처에서 가져온 글이 아니다). 처음 쓴 날: 2026-11-21(git 기록). 프로젝트 주인의 확인을 기다린다.
// 여섯 미션의 정의와 판정. 화면이 없는 순수 모듈이다. 미션은 "맞는 비교 기록이 있는가"로 끝난다(버튼을 누른 횟수가 아니다).
import { SUN_LIMIT_DEG } from '../astro/observability';
import type { Place } from '../astro/types';
import type { SkyData } from '../data/load';
import { checkReferences, type Aim, type JournalRecord, type SavedState, type Subject, type Varies } from '../journal/record';
import type { Dimension, Finding, PairInput } from '../compare/difference';
import { subjectSky } from '../compare/subject';
import { opticsOf, type OpticsResult } from '../optics/optics';
import { instantToLocal } from '../time/zoned';
import { MISSION_COPY, SHORTFALL_TEXT } from './missions.ko';

export type MissionId = 'placeOrion' | 'placeLittleBear' | 'halfYearOrion' | 'nightGreatBear' | 'saturnTwoScopes' | 'pleiadesTwoViews';
export interface Mission {
  id: MissionId; kind: Varies; aim: Aim | null; subject: Exclude<Subject, { type: 'sky' }>; dimension: Dimension;
  title: string; question: string; choices: { text: string; findings: Finding[] }[]; explain: string;
}
export type Shortfall = 'wrongKind' | 'wrongSubject' | 'hemisphere' | 'latitude' | 'latitudeFar' | 'spanDays' | 'clock' | 'spanHours' | 'magnification' | 'needBinocular' | null;
export interface Known { constellations: ReadonlySet<string> }

interface Spec { id: MissionId; kind: Varies; aim: Aim | null; subject: Mission['subject']; dimension: Dimension; findings: Finding[][] }
const SPECS: readonly Spec[] = [
  { id: 'placeOrion', kind: 'place', aim: 'sameSubject', subject: { type: 'constellation', iau: 'Ori' }, dimension: 'tilt',
    findings: [['tiltSame'], ['tiltSideways'], ['tiltFlipped']] },
  { id: 'placeLittleBear', kind: 'place', aim: 'sameSubject', subject: { type: 'constellation', iau: 'UMi' }, dimension: 'height',
    findings: [['lowerInB'], ['higherInB'], ['heightSame']] },
  { id: 'halfYearOrion', kind: 'instant', aim: 'sameSubject', subject: { type: 'constellation', iau: 'Ori' }, dimension: 'visible',
    findings: [['bothUp'], ['onlyA', 'onlyB'], ['neitherUp']] },
  { id: 'nightGreatBear', kind: 'instant', aim: 'sameSubject', subject: { type: 'constellation', iau: 'UMa' }, dimension: 'moved',
    findings: [['stayed'], ['moved']] },
  { id: 'saturnTwoScopes', kind: 'equipment', aim: null, subject: { type: 'target', id: 'saturn' }, dimension: 'size',
    findings: [['biggerInB'], ['sizeSame'], ['smallerInB']] },
  { id: 'pleiadesTwoViews', kind: 'equipment', aim: null, subject: { type: 'target', id: 'pleiades' }, dimension: 'fits',
    findings: [['fitsOnlyA'], ['fitsOnlyB'], ['fitsBoth']] },
];

export const MISSIONS: readonly Mission[] = SPECS.map((s) => {
  const copy = MISSION_COPY[s.id];
  return {
    id: s.id, kind: s.kind, aim: s.aim, subject: s.subject, dimension: s.dimension,
    title: copy.title, question: copy.question, explain: copy.explain,
    choices: copy.choices.map((text, i) => ({ text, findings: s.findings[i] })),
  };
});

/** 배율이 이만큼 달라야 saturnTwoScopes 를 끝낸다(미션 화면의 안내도 같은 값을 쓴다). */
export const SATURN_MAGNIFICATION_RATIO = 2;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const sameSubject = (x: Subject, y: Subject): boolean =>
  (x.type === 'constellation' && y.type === 'constellation' && x.iau === y.iau)
  || (x.type === 'target' && y.type === 'target' && x.id === y.id);

/** 장비의 광학 값. 모르는 장비는 던지므로 checkReferences 를 먼저 통과한 기록에만 쓴다. */
const optics = (s: SavedState): OpticsResult => opticsOf(s.equipment);

/** 그 기록이 미션을 끝내는가. 아니면 무엇이 모자란가. */
export function judge(m: Mission, r: JournalRecord, known: Known): { done: boolean; shortfall: Shortfall } {
  const no = (shortfall: Exclude<Shortfall, null>) => ({ done: false, shortfall });
  if (r.kind !== 'comparison' || r.varies !== m.kind) return no('wrongKind');
  if (checkReferences(r, known) !== null || !sameSubject(r.subject, m.subject) || r.aim !== m.aim) return no('wrongSubject');
  const { a, b } = r;
  const fail = ((): Exclude<Shortfall, null> | null => {
    switch (m.id) {
      case 'placeOrion':
        // 위도 0° 는 북반구도 남반구도 아니라서 적도 건너편이 아니다(0° 와 -50° 도 hemisphere).
        if (a.place.latDeg * b.place.latDeg >= 0) return 'hemisphere';
        return Math.abs(a.place.latDeg - b.place.latDeg) >= 50 ? null : 'latitudeFar';
      case 'placeLittleBear':
        return Math.abs(a.place.latDeg - b.place.latDeg) >= 30 ? null : 'latitude';
      case 'halfYearOrion': {
        const days = Math.abs(Date.parse(b.instantIso) - Date.parse(a.instantIso)) / DAY_MS;
        if (days < 150 || days > 215) return 'spanDays';
        const clock = (s: SavedState) => {
          const l = instantToLocal(s.place.timeZone, new Date(s.instantIso));
          return l.hour * 60 + l.minute;
        };
        const d = Math.abs(clock(a) - clock(b));
        return Math.min(d, 1440 - d) <= 60 ? null : 'clock';
      }
      case 'nightGreatBear': {
        const hours = Math.abs(Date.parse(b.instantIso) - Date.parse(a.instantIso)) / HOUR_MS;
        return hours >= 4 && hours <= 10 ? null : 'spanHours';
      }
      case 'saturnTwoScopes': {
        const oa = optics(a);
        const ob = optics(b);
        if (oa.kind !== 'telescope' || ob.kind !== 'telescope') return 'magnification';
        const hi = Math.max(oa.magnification, ob.magnification);
        const lo = Math.min(oa.magnification, ob.magnification);
        return hi / lo >= SATURN_MAGNIFICATION_RATIO ? null : 'magnification';
      }
      case 'pleiadesTwoViews': {
        const ka = optics(a).kind;
        const kb = optics(b).kind;
        return (ka === 'binocular' && kb === 'telescope') || (ka === 'telescope' && kb === 'binocular') ? null : 'needBinocular';
      }
    }
  })();
  return fail === null ? { done: true, shortfall: null } : no(fail);
}

/** 끝낸 미션들(표의 순서). 미션을 시작하지 않고 만든 기록도 조건이 맞으면 센다. */
export function missionsDone(records: readonly JournalRecord[], known: Known): MissionId[] {
  return MISSIONS.filter((m) => records.some((r) => judge(m, r, known).done)).map((m) => m.id);
}

/** 하지 않은 것 가운데 주제가 지금 below 가 아니고 해 고도가 −12° 이하인 것을 표의 순서로 먼저, 없으면 하지 않은 첫 미션. after 를 주면 그다음 것부터(끝에서 처음으로 돌아간다). */
export function nextMission(
  records: readonly JournalRecord[], now: { place: Place; instant: Date }, data: SkyData, known: Known, after?: MissionId,
): Mission | null {
  const done = new Set(missionsDone(records, known));
  const start = after === undefined ? 0 : MISSIONS.findIndex((m) => m.id === after) + 1;
  const ordered = [...MISSIONS.slice(start), ...MISSIONS.slice(0, start)].filter((m) => !done.has(m.id));
  const visible = ordered.find((m) => {
    const s = subjectSky(m.subject, now.place, now.instant, data);
    return s.visibility !== 'below' && s.sunAltDeg <= SUN_LIMIT_DEG.stellar;
  });
  return visible ?? ordered[0] ?? null;
}

export function shortfallText(s: Exclude<Shortfall, null>): string {
  return SHORTFALL_TEXT[s];
}

/** 결과를 볼 때의 a 와 b. 위도가 더 북쪽인 곳 / 배율이 낮은 쪽 / 쌍안경이 a. 나머지는 기록의 순서 그대로. */
export function orderForMission(m: Mission, r: PairInput): PairInput {
  const swapped: PairInput = { ...r, a: r.b, b: r.a };
  switch (m.id) {
    case 'placeLittleBear': return r.b.place.latDeg > r.a.place.latDeg ? swapped : r;
    case 'saturnTwoScopes': return optics(r.b).magnification < optics(r.a).magnification ? swapped : r;
    case 'pleiadesTwoViews': return optics(r.b).kind === 'binocular' && optics(r.a).kind !== 'binocular' ? swapped : r;
    default: return r;
  }
}
