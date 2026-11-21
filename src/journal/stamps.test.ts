import { describe, expect, it } from 'vitest';
import { DATA_VERSION, parseRecord, type JournalRecord, type SavedState } from './record';
import { stampsOf, type StampId } from './stamps';
import { TARGETS, type TargetKind } from '../targets/targets';

const known = { constellations: new Set(['Ori', 'Lyr', 'Cyg', 'UMa', 'Sco', 'Leo', 'Tau', 'Gem', 'Cas', 'Cep', 'Aql', 'Vir']) };
const state = (over: Record<string, unknown> = {}): SavedState => ({
  place: { id: 'seoul', nameKo: '서울', latDeg: 37.5, lonDeg: 127, elevationM: 38, timeZone: 'Asia/Seoul' },
  instantIso: '2026-11-21T12:00:00.000Z',
  equipment: { kind: 'eye' },
  targetId: 'moon',
  view: { azDeg: 180, altDeg: 30, fovDeg: 60, mode: 'sky' },
  zoom: 1,
  options: { lines: true, names: false },
  data: { ...DATA_VERSION },
  ...over,
} as SavedState);
const must = (raw: unknown): JournalRecord => {
  const r = parseRecord(raw);
  if (!r) throw new Error('invalid test record');
  return r;
};
let n = 0;
const nextId = () => `r${++n}`;
const SAVED = '2026-11-21T12:00:00.000Z';
const obs = (targetId: string) => must({ kind: 'observation', id: nextId(), savedAt: SAVED, targetId, state: state({ targetId }) });
const found = (iau: string) => must({ kind: 'found', id: nextId(), savedAt: SAVED, iau, state: state({ targetId: null }) });
const cmp = (varies: 'place' | 'instant' | 'equipment') => must(
  varies === 'equipment'
    ? { kind: 'comparison', id: nextId(), savedAt: SAVED, subject: { type: 'target', id: 'moon' }, varies, aim: null,
        a: state(), b: state({ equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }) }
    : { kind: 'comparison', id: nextId(), savedAt: SAVED, subject: { type: 'target', id: 'moon' }, varies, aim: 'sameSubject',
        a: state(), b: varies === 'instant' ? state({ instantIso: '2026-11-22T12:00:00.000Z' }) : state({ place: { id: 'busan', nameKo: '부산', latDeg: 35.1, lonDeg: 129, elevationM: 10, timeZone: 'Asia/Seoul' } }) },
);
const byKind = (k: TargetKind) => TARGETS.filter((t) => t.kind === k).map((t) => t.id);
const get = (rs: readonly JournalRecord[], id: StampId, missions = 0) => stampsOf(rs, missions, known).find((s) => s.id === id)!;

describe('stampsOf', () => {
  it('빈 도감은 열 개 모두 못 받고 have 0, 순서와 이름이 고정이다', () => {
    const s = stampsOf([], 0, known);
    expect(s.map((x) => x.id)).toEqual(['firstObservation', 'targets5', 'targets15', 'allKinds', 'firstConstellation', 'constellations10', 'comparePlace', 'compareInstant', 'compareEquipment', 'missions6']);
    expect(s.map((x) => x.nameKo)).toEqual(['첫 관측', '관측 대상 5개', '관측 대상 15개', '일곱 종류 모두', '첫 별자리', '별자리 10개', '장소 비교', '시간 비교', '장비 비교', '미션 여섯 개']);
    expect(s.every((x) => !x.earned && x.have === 0)).toBe(true);
    expect(s.map((x) => x.need)).toEqual([1, 5, 15, 7, 1, 10, 1, 1, 1, 6]);
  });
  it('같은 대상을 두 번 관측해도 대상 수는 1', () => {
    const rs = [obs('moon'), obs('moon')];
    expect(get(rs, 'firstObservation').earned).toBe(true);
    expect(get(rs, 'firstObservation').have).toBe(1);
    expect(get(rs, 'targets5').have).toBe(1);
  });
  it('대상 5개와 15개', () => {
    const ids = TARGETS.map((t) => t.id);
    expect(get(ids.slice(0, 4).map(obs), 'targets5')).toMatchObject({ have: 4, earned: false });
    expect(get(ids.slice(0, 5).map(obs), 'targets5').earned).toBe(true);
    expect(get(ids.slice(0, 15).map(obs), 'targets15').earned).toBe(true);
    expect(get(ids.slice(0, 14).map(obs), 'targets15').earned).toBe(false);
    expect(get(ids.map(obs), 'targets15').have).toBe(15);
  });
  it('지금 자료에 없는 대상의 기록은 세지 않고 던지지 않는다', () => {
    const ghost = must({ kind: 'observation', id: nextId(), savedAt: SAVED, targetId: 'no-such', state: state({ targetId: 'no-such' }) });
    const ghostFound = found('Zzz');
    const rs = [ghost, ghostFound];
    expect(() => stampsOf(rs, 0, known)).not.toThrow();
    expect(stampsOf(rs, 0, known).every((x) => x.have === 0)).toBe(true);
  });
  it('일곱 종류를 하나씩 보면 allKinds', () => {
    const kinds: TargetKind[] = ['moon', 'planet', 'double', 'openCluster', 'globular', 'nebula', 'galaxy'];
    const six = kinds.slice(0, 6).map((k) => obs(byKind(k)[0]));
    expect(get(six, 'allKinds')).toMatchObject({ have: 6, earned: false });
    const all = kinds.map((k) => obs(byKind(k)[0]));
    expect(get(all, 'allKinds')).toMatchObject({ have: 7, earned: true });
  });
  it('별자리는 서로 다른 iau 만 센다', () => {
    expect(get([found('Ori'), found('Ori')], 'firstConstellation')).toMatchObject({ have: 1, earned: true });
    const nine = ['Ori', 'Lyr', 'Cyg', 'UMa', 'Sco', 'Leo', 'Tau', 'Gem', 'Cas'].map(found);
    expect(get(nine, 'constellations10')).toMatchObject({ have: 9, earned: false });
    const ten = [...nine, found('Cep')];
    expect(get(ten, 'constellations10')).toMatchObject({ have: 10, earned: true });
    expect(get([...ten, found('Aql'), found('Vir')], 'constellations10').have).toBe(10);
  });
  it('비교 기록은 varies 에 따라 따로 켜진다', () => {
    const only = (v: 'place' | 'instant' | 'equipment') => {
      const rs = [cmp(v)];
      return ['comparePlace', 'compareInstant', 'compareEquipment'].filter((id) => get(rs, id as StampId).earned);
    };
    expect(only('place')).toEqual(['comparePlace']);
    expect(only('instant')).toEqual(['compareInstant']);
    expect(only('equipment')).toEqual(['compareEquipment']);
    expect(get([cmp('place'), cmp('place')], 'comparePlace').have).toBe(1);
  });
  it('missions6 은 6 이상이고 범위를 벗어난 값은 다듬는다', () => {
    expect(get([], 'missions6', 5)).toMatchObject({ have: 5, earned: false });
    expect(get([], 'missions6', 6).earned).toBe(true);
    expect(get([], 'missions6', 9).have).toBe(6);
    expect(get([], 'missions6', -2).have).toBe(0);
    expect(get([], 'missions6', Number.NaN).have).toBe(0);
  });
  it('have 는 need 를 넘지 않는다', () => {
    const rs = [...TARGETS.map((t) => obs(t.id)), ...Array.from(known.constellations).map(found), cmp('place'), cmp('place')];
    for (const s of stampsOf(rs, 99, known)) expect(s.have).toBeLessThanOrEqual(s.need);
  });
});
