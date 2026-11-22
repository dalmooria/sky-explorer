import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import type { Place } from '../astro/types';
import { makeComparison } from '../compare/compare';
import { describeDifference, type Dimension, type Finding } from '../compare/difference';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { instantToLocal } from '../time/zoned';
import { DATA_VERSION, type ComparisonRecord, type JournalRecord, type SavedPlace, type SavedState, type Subject } from '../journal/record';
import { binocularById, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { targetById } from '../targets/targets';
import { MISSIONS, judge, missionsDone, nextMission, orderForMission, shortfallText, type Mission, type MissionId } from './missions';

const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);
const known = { constellations: new Set(data.constellations.map((c) => c.iau)) };

const place = (id: string): Place => {
  const p = placeById(id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const saved = (id: string): SavedPlace => {
  const p = place(id);
  return { id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone };
};
const atLat = (latDeg: number): SavedPlace => ({ ...saved('seoul'), id: `lat${latDeg}`, latDeg });

const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const S70_10: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' };
const S130_25: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };
const S203_X: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };

const JAN = '2026-01-15T12:00:00.000Z';
const mission = (id: MissionId): Mission => {
  const m = MISSIONS.find((x) => x.id === id);
  if (!m) throw new Error(id);
  return m;
};
const ORI: Subject = { type: 'constellation', iau: 'Ori' };
const UMI: Subject = { type: 'constellation', iau: 'UMi' };
const UMA: Subject = { type: 'constellation', iau: 'UMa' };

function state(over: Partial<SavedState> = {}): SavedState {
  return {
    place: saved('seoul'), instantIso: JAN, equipment: EYE, targetId: null,
    view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false },
    data: { ...DATA_VERSION }, ...over,
  };
}
function need(r: ComparisonRecord | null): ComparisonRecord {
  expect(r).not.toBeNull();
  return r!;
}
const placePair = (subject: Subject, a: SavedPlace, b: SavedPlace, iso = JAN) =>
  need(makeComparison('r1', JAN, 'sky', subject, 'sameSubject', state({ place: a, instantIso: iso }), state({ place: b, instantIso: iso })));
const instantPair = (subject: Subject, isoA: string, isoB: string, p = saved('seoul')) =>
  need(makeComparison('r1', JAN, 'sky', subject, 'sameSubject', state({ place: p, instantIso: isoA }), state({ place: p, instantIso: isoB })));
const equipPair = (targetId: string, ea: Equipment, eb: Equipment, iso = JAN) =>
  need(makeComparison('r1', JAN, 'eyepiece', { type: 'target', id: targetId }, null,
    state({ instantIso: iso, equipment: ea, targetId }), state({ instantIso: iso, equipment: eb, targetId })));
const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const H = 3_600_000;
const D = 24 * H;

const verdict = (id: MissionId, r: JournalRecord) => judge(mission(id), r, known);

describe('여섯 미션의 문구', () => {
  const table: [MissionId, string, string, string[], string][] = [
    ['placeOrion', '지구 반대편의 오리온자리', '적도 건너편에서는 오리온자리가 어떻게 놓여 보일까?', ['똑같이', '옆으로 누워서', '거꾸로'],
      '지구가 둥글어서 장소가 바뀌면 머리 위와 지평선의 방향도 달라져. 그래서 같은 별자리도 다르게 기울어져 보여.'],
    ['placeLittleBear', '북쪽과 남쪽의 작은곰자리', '두 곳 가운데 어디에서 작은곰자리가 더 높이 보일까?', ['더 북쪽인 곳', '더 남쪽인 곳', '똑같아'],
      '북쪽 하늘에서 별들이 도는 중심은 북쪽으로 갈수록 높아져. 작은곰자리는 그 중심 가까이에 있어.'],
    ['halfYearOrion', '여섯 달 뒤의 오리온자리', '여섯 달 뒤 같은 시각에도 오리온자리가 보일까?', ['두 때 모두 보여', '한 때만 보여', '두 때 모두 안 보여'],
      '지구가 해 둘레를 돌면 같은 시각에 바라보는 하늘의 방향이 달라져. 그래서 계절마다 보이는 별자리가 달라.'],
    ['nightGreatBear', '밤사이의 큰곰자리', '몇 시간 뒤에 큰곰자리는 어디에 있을까?', ['그 자리에 그대로 있어', '다른 자리로 옮겨 가 있어'],
      '지구가 하루에 한 바퀴 돌아서, 별들이 밤새 하늘을 도는 것처럼 보여.'],
    ['saturnTwoScopes', '배율이 다른 두 장비로 본 토성', '배율(몇 배로 크게 보이는지)이 높은 쪽에서는 토성이 어떻게 보일까?', ['더 크게', '똑같이', '더 작게'],
      '배율이 높을수록 같은 천체가 더 크게 보여. 대신 한 번에 보이는 하늘은 좁아져.'],
    ['pleiadesTwoViews', '쌍안경과 망원경의 플레이아데스', '성단(별이 모여 있는 무리) 전체가 한눈에 들어오는 쪽은 어디일까?', ['쌍안경', '망원경', '둘 다'],
      '넓게 퍼진 성단은 배율(몇 배로 크게 보이는지)이 낮고 시야가 넓은 장비로 봐야 한눈에 들어와.'],
  ];
  test('표의 순서와 글자 그대로', () => {
    expect(MISSIONS.map((m) => m.id)).toEqual(table.map((t) => t[0]));
    for (const [id, title, question, choices, explain] of table) {
      const m = mission(id);
      expect(m.title).toBe(title);
      expect(m.question).toBe(question);
      expect(m.choices.map((c) => c.text)).toEqual(choices);
      expect(m.explain).toBe(explain);
    }
  });
  test('보기와 결과의 짝', () => {
    const f = (id: MissionId) => mission(id).choices.map((c) => c.findings);
    expect(f('placeOrion')).toEqual([['tiltSame'], ['tiltSideways'], ['tiltFlipped']]);
    expect(f('placeLittleBear')).toEqual([['lowerInB'], ['higherInB'], ['heightSame']]);
    expect(f('halfYearOrion')).toEqual([['bothUp'], ['onlyA', 'onlyB'], ['neitherUp']]);
    expect(f('nightGreatBear')).toEqual([['stayed'], ['moved']]);
    expect(f('saturnTwoScopes')).toEqual([['biggerInB'], ['sizeSame'], ['smallerInB']]);
    expect(f('pleiadesTwoViews')).toEqual([['fitsOnlyA'], ['fitsOnlyB'], ['fitsBoth']]);
  });
  test('종류별로 둘씩, 주제가 자료에 있다', () => {
    for (const k of ['place', 'instant', 'equipment'] as const) expect(MISSIONS.filter((m) => m.kind === k)).toHaveLength(2);
    for (const m of MISSIONS) {
      if (m.subject.type === 'constellation') expect(known.constellations.has(m.subject.iau)).toBe(true);
      else expect(targetById(m.subject.id)).toBeDefined();
    }
  });
  test('모자란 것의 문장', () => {
    expect(shortfallText('wrongKind')).toBe('이 미션은 다른 것을 바꿔야 해.');
    expect(shortfallText('wrongSubject')).toBe('이 미션의 대상으로 비교해 봐.');
    expect(shortfallText('latitude')).toBe('위도가 30도 넘게 다른 두 곳을 비교해 봐.');
    expect(shortfallText('latitudeFar')).toBe('위도가 50도 넘게 다른 두 곳을 비교해 봐.');
    expect(shortfallText('hemisphere')).toBe('적도 건너편의 도시와 비교해 봐.');
    expect(shortfallText('spanDays')).toBe('다섯 달에서 일곱 달 사이의 차이로 맞춰 봐.');
    expect(shortfallText('clock')).toBe('두 날의 시각을 같게 맞춰 봐.');
    expect(shortfallText('spanHours')).toBe('네 시간에서 열 시간 사이의 차이로 맞춰 봐.');
    expect(shortfallText('magnification')).toBe('배율이 두 배 넘게 다른 두 망원경으로 비교해 봐.');
    expect(shortfallText('needBinocular')).toBe('한쪽은 쌍안경이어야 해.');
  });
});

describe('보기가 가능한 결과를 겹치지 않게 모두 덮는다', () => {
  const possible: Record<Dimension, Finding[]> = {
    tilt: ['tiltSame', 'tiltSideways', 'tiltFlipped'],
    height: ['higherInB', 'lowerInB', 'heightSame'],
    visible: ['bothUp', 'onlyA', 'onlyB', 'neitherUp'],
    moved: ['moved', 'stayed'],
    size: ['biggerInB', 'sizeSame', 'smallerInB'],
    fits: ['fitsBoth', 'fitsOnlyA', 'fitsOnlyB'], // fitsNeither 는 pleiadesTwoViews 에서 일어나지 않는다(아래 시험)
  };
  for (const m of MISSIONS) {
    test(m.id, () => {
      const all = m.choices.flatMap((c) => c.findings);
      expect(new Set(all).size).toBe(all.length);
      expect([...all].sort()).toEqual([...possible[m.dimension]].sort());
    });
  }
  test('pleiadesTwoViews: 쌍안경(a)의 실제 시야가 성단의 긴 지름보다 넓어 fitsNeither 는 없다', () => {
    const t = targetById('pleiades');
    expect(t?.sizeArcmin).toBeTruthy();
    const binoFov = opticsOf(BINO).trueFovDeg;
    expect(binoFov).toBeCloseTo(binocularById('cometron-7x50')!.trueFovDeg, 6);
    expect(binoFov).toBeGreaterThan(t!.sizeArcmin!.major / 60);
  });
});

describe('judge: 끝에서 끝까지(실제 자료)', () => {
  /** 결과가 계산됐으면 그 결과가 보기 중 정확히 하나에 들어 있다. 계산된 결과를 돌려준다. */
  function check(m: Mission, r: ComparisonRecord): Finding | undefined {
    expect(judge(m, r, known)).toEqual({ done: true, shortfall: null });
    const f = describeDifference(orderForMission(m, r), data).findings[m.dimension];
    expect(f).toBeDefined();
    expect(m.choices.filter((c) => c.findings.includes(f!))).toHaveLength(1);
    return f;
  }
  test('placeOrion: 서울과 시드니', () => {
    check(mission('placeOrion'), placePair(ORI, saved('seoul'), saved('sydney')));
  });
  test('placeLittleBear: 서울과 싱가포르 (더 북쪽인 서울이 a)', () => {
    const r = placePair(UMI, saved('singapore'), saved('seoul'));
    expect(orderForMission(mission('placeLittleBear'), r).a.place.id).toBe('seoul');
    check(mission('placeLittleBear'), r);
  });
  test('halfYearOrion: 서울 1월 15일과 7월 15일 같은 시각', () => {
    check(mission('halfYearOrion'), instantPair(ORI, JAN, '2026-07-15T12:00:00.000Z'));
  });
  test('nightGreatBear: 6시간 뒤', () => {
    check(mission('nightGreatBear'), instantPair(UMA, JAN, plus(JAN, 6 * H)));
  });
  test('saturnTwoScopes: 70mm·20mm 와 70mm·10mm (배율이 낮은 쪽이 a)', () => {
    const iso = '2026-01-15T10:00:00.000Z';
    const r = equipPair('saturn', S70_10, S70_20, iso);
    const o = orderForMission(mission('saturnTwoScopes'), r);
    expect(o.a.equipment).toEqual(S70_20);
    const f = check(mission('saturnTwoScopes'), r);
    expect(f).toBe('biggerInB');
  });
  test('pleiadesTwoViews: 쌍안경과 203mm·X-Cel (쌍안경이 a)', () => {
    const iso = '2026-01-15T10:00:00.000Z';
    const r = equipPair('pleiades', S203_X, BINO, iso);
    expect(orderForMission(mission('pleiadesTwoViews'), r).a.equipment).toEqual(BINO);
    const f = check(mission('pleiadesTwoViews'), r);
    expect(f).not.toBe('fitsNeither');
  });
});

describe('judge: 경계', () => {
  const orion = mission('placeOrion');
  test('placeOrion 위도 차이 49.9° 와 50°, 부호가 같으면 hemisphere', () => {
    expect(verdict('placeOrion', placePair(ORI, atLat(24.9), atLat(-25))).shortfall).toBe('latitudeFar');
    expect(verdict('placeOrion', placePair(ORI, atLat(25), atLat(-25))).done).toBe(true);
    expect(verdict('placeOrion', placePair(ORI, atLat(25.1), atLat(-25))).done).toBe(true);
    expect(verdict('placeOrion', placePair(ORI, atLat(60), atLat(5))).shortfall).toBe('hemisphere');
    expect(verdict('placeOrion', placePair(ORI, atLat(-60), atLat(-5))).shortfall).toBe('hemisphere');
  });
  test('placeOrion: 반구는 맞지만 30~50° 차이(도쿄와 나이로비)는 latitudeFar, 위도 0° 는 어느 반구도 아니다', () => {
    expect(verdict('placeOrion', placePair(ORI, saved('tokyo'), saved('nairobi')))).toEqual({ done: false, shortfall: 'latitudeFar' });
    // 위도 0° 는 북도 남도 아니라서 hemisphere (0° 와 -50° 도 마찬가지)
    expect(verdict('placeOrion', placePair(ORI, atLat(0), atLat(-50))).shortfall).toBe('hemisphere');
    expect(verdict('placeOrion', placePair(ORI, atLat(50), atLat(0))).shortfall).toBe('hemisphere');
  });
  test('placeLittleBear 위도 차이 29.9° 와 30°', () => {
    expect(verdict('placeLittleBear', placePair(UMI, atLat(40), atLat(10.1))).shortfall).toBe('latitude');
    expect(verdict('placeLittleBear', placePair(UMI, atLat(40), atLat(10))).done).toBe(true);
    expect(verdict('placeLittleBear', placePair(UMI, atLat(10), atLat(40))).done).toBe(true);
  });
  test('halfYearOrion 149·150·215·216일', () => {
    const at = (days: number) => verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, days * D)));
    expect(at(149)).toEqual({ done: false, shortfall: 'spanDays' });
    expect(at(150).done).toBe(true);
    expect(at(215).done).toBe(true);
    expect(at(216)).toEqual({ done: false, shortfall: 'spanDays' });
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 215 * D + H)))).toEqual({ done: false, shortfall: 'spanDays' });
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 150 * D - H))).shortfall).toBe('spanDays');
    expect(verdict('halfYearOrion', instantPair(ORI, plus(JAN, 180 * D), JAN)).done).toBe(true);
  });
  test('halfYearOrion: 날짜 차이가 맞아도 시각이 2시간 다르면 clock, 1시간은 같다', () => {
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 180 * D + 2 * H)))).toEqual({ done: false, shortfall: 'clock' });
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 180 * D + H))).done).toBe(true);
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 180 * D - H - 60_000))).shortfall).toBe('clock');
  });
  test('halfYearOrion: 시각 차이 59분은 같고 61분은 다르다', () => {
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 180 * D + 59 * 60_000))).done).toBe(true);
    expect(verdict('halfYearOrion', instantPair(ORI, JAN, plus(JAN, 180 * D + 61 * 60_000)))).toEqual({ done: false, shortfall: 'clock' });
  });
  test('halfYearOrion: 여름시간이 있는 뉴욕은 UTC 가 아니라 벽시계로 비교한다', () => {
    const ny = saved('newyork');
    const wall = (iso: string) => { const l = instantToLocal(ny.timeZone, new Date(iso)); return l.hour * 60 + l.minute; };
    // 같은 벽시계(현지 12:00): 1월은 EST(UTC 17:00), 7월은 EDT(UTC 16:00)
    const winter = '2026-01-15T17:00:00.000Z';
    const summer = '2026-07-15T16:00:00.000Z';
    expect(wall(winter)).toBe(wall(summer));
    expect(verdict('halfYearOrion', instantPair(ORI, winter, summer, ny)).done).toBe(true);
    // UTC 시각이 같은 쌍(17:00)은 벽시계로 정확히 60분 차이라 통과하고, 121분 차이는 clock
    const sameUtc = '2026-07-15T17:00:00.000Z';
    expect(wall(sameUtc) - wall(winter)).toBe(60);
    expect(verdict('halfYearOrion', instantPair(ORI, winter, sameUtc, ny)).done).toBe(true);
    const off = '2026-07-15T18:01:00.000Z'; // 현지 14:01, 1월 12:00 와 121분 차이
    expect(wall(off) - wall(winter)).toBe(121);
    expect(verdict('halfYearOrion', instantPair(ORI, winter, off, ny))).toEqual({ done: false, shortfall: 'clock' });
  });
  test('halfYearOrion: 자정을 넘나드는 시각도 돌려서 센다', () => {
    // 서울 23:30 과 00:30(1시간 차이)
    const late = '2026-01-15T14:30:00.000Z';
    expect(verdict('halfYearOrion', instantPair(ORI, late, plus(late, 180 * D + H))).done).toBe(true);
  });
  test('nightGreatBear 3시간 59분·4시간·10시간·10시간 1분', () => {
    const at = (ms: number) => verdict('nightGreatBear', instantPair(UMA, JAN, plus(JAN, ms)));
    expect(at(3 * H + 59 * 60_000)).toEqual({ done: false, shortfall: 'spanHours' });
    expect(at(4 * H).done).toBe(true);
    expect(at(10 * H).done).toBe(true);
    expect(at(10 * H + 60_000)).toEqual({ done: false, shortfall: 'spanHours' });
  });
  test('saturnTwoScopes 배율의 비', () => {
    expect(opticsOf(S70_20).magnification).toBeCloseTo(45, 0);
    expect(opticsOf(S70_10).magnification).toBeCloseTo(90, 0);
    expect(opticsOf(S130_25).magnification).toBeCloseTo(26, 0);
    expect(verdict('saturnTwoScopes', equipPair('saturn', S70_20, S70_10)).done).toBe(true);
    expect(verdict('saturnTwoScopes', equipPair('saturn', S70_10, S70_20)).done).toBe(true);
    expect(verdict('saturnTwoScopes', equipPair('saturn', S130_25, S70_20))).toEqual({ done: false, shortfall: 'magnification' });
  });
  test('saturnTwoScopes: 쌍안경이나 맨눈은 magnification', () => {
    expect(verdict('saturnTwoScopes', equipPair('saturn', BINO, S70_10)).shortfall).toBe('magnification');
    expect(verdict('saturnTwoScopes', equipPair('saturn', EYE, S70_10)).shortfall).toBe('magnification');
  });
  test('pleiadesTwoViews: 쌍안경이 없으면 needBinocular', () => {
    expect(verdict('pleiadesTwoViews', equipPair('pleiades', S70_20, S203_X))).toEqual({ done: false, shortfall: 'needBinocular' });
    expect(verdict('pleiadesTwoViews', equipPair('pleiades', EYE, S203_X)).shortfall).toBe('needBinocular');
    expect(verdict('pleiadesTwoViews', equipPair('pleiades', EYE, BINO)).shortfall).toBe('needBinocular');
    expect(verdict('pleiadesTwoViews', equipPair('pleiades', BINO, S203_X)).done).toBe(true);
    expect(verdict('pleiadesTwoViews', equipPair('pleiades', S203_X, BINO)).done).toBe(true);
  });
  test('주제가 다르면 wrongSubject, varies 가 다르면 wrongKind, observation 은 완료가 아니다', () => {
    expect(verdict('placeOrion', placePair(UMA, saved('seoul'), saved('sydney'))).shortfall).toBe('wrongSubject');
    expect(verdict('saturnTwoScopes', equipPair('jupiter', S70_20, S70_10)).shortfall).toBe('wrongSubject');
    expect(verdict('placeOrion', instantPair(ORI, JAN, plus(JAN, 6 * H))).shortfall).toBe('wrongKind');
    expect(verdict('halfYearOrion', placePair(ORI, saved('seoul'), saved('sydney'))).shortfall).toBe('wrongKind');
    const obs: JournalRecord = { kind: 'observation', id: 'o1', savedAt: JAN, targetId: 'saturn', state: state({ targetId: 'saturn' }) };
    const found: JournalRecord = { kind: 'found', id: 'f1', savedAt: JAN, iau: 'Ori', state: state() };
    for (const m of MISSIONS) {
      expect(judge(m, obs, known).done).toBe(false);
      expect(judge(m, found, known).done).toBe(false);
    }
  });
  test('같은 방향 비교(aim 이 sameDirection)는 하늘 미션의 대상이 아니다', () => {
    const r = need(makeComparison('r1', JAN, 'sky', { type: 'sky' }, 'sameDirection', state({ place: saved('seoul') }), state({ place: saved('sydney') })));
    expect(verdict('placeOrion', r).shortfall).toBe('wrongSubject');
  });
  test('자료에 없는 별자리의 기록은 끝내지 못한다', () => {
    const r = placePair(ORI, saved('seoul'), saved('sydney'));
    expect(judge(orion, r, { constellations: new Set(['UMa']) }).done).toBe(false);
  });
  test('자료에 없는 대상의 기록은 끝내지 못한다', () => {
    const r = equipPair('saturn', S70_20, S70_10);
    const gone = { ...r, subject: { type: 'target', id: 'nope' } } as ComparisonRecord;
    expect(judge(mission('saturnTwoScopes'), gone, known)).toEqual({ done: false, shortfall: 'wrongSubject' });
    const known2 = judge(mission('saturnTwoScopes'), r, known);
    expect(known2.done).toBe(true);
  });
  test('모르는 장비 id 의 기록은 던지지 않고 끝내지 못한다', () => {
    const r = equipPair('saturn', S70_20, S70_10);
    const badScope = { ...r, b: { ...r.b, equipment: { kind: 'scope', scopeId: 'nope', eyepieceId: 'astromaster-10mm' } } } as ComparisonRecord;
    const badBino = { ...r, b: { ...r.b, equipment: { kind: 'binocular', binocularId: 'nope' } } } as ComparisonRecord;
    for (const m of MISSIONS) for (const bad of [badScope, badBino]) {
      expect(() => judge(m, bad, known)).not.toThrow();
      expect(judge(m, bad, known).done).toBe(false);
    }
    expect(judge(mission('saturnTwoScopes'), badScope, known).shortfall).toBe('wrongSubject');
    expect(missionsDone([badScope, badBino], known)).toEqual([]);
  });
});

describe('missionsDone', () => {
  test('시작하지 않고 만든 기록도 센다, 표의 순서', () => {
    const recs: JournalRecord[] = [
      equipPair('saturn', S70_20, S70_10),
      placePair(ORI, saved('seoul'), saved('sydney')),
      instantPair(UMA, JAN, plus(JAN, 6 * H)),
    ];
    expect(missionsDone(recs, known)).toEqual(['placeOrion', 'nightGreatBear', 'saturnTwoScopes']);
    expect(missionsDone([], known)).toEqual([]);
  });
});

describe('nextMission', () => {
  const seoul = place('seoul');
  const all: JournalRecord[] = [
    placePair(ORI, saved('seoul'), saved('sydney')),
    placePair(UMI, saved('seoul'), saved('singapore')),
    instantPair(ORI, JAN, '2026-07-15T12:00:00.000Z'),
    instantPair(UMA, JAN, plus(JAN, 6 * H)),
    equipPair('saturn', S70_20, S70_10),
    equipPair('pleiades', BINO, S203_X),
  ];
  const next = (iso: string, recs: JournalRecord[] = [], after?: MissionId) =>
    nextMission(recs, { place: seoul, instant: new Date(iso) }, data, known, after)?.id ?? null;

  test('서울 1월 밤에는 오리온자리', () => expect(next('2026-01-15T12:00:00Z')).toBe('placeOrion'));
  test('서울 7월 밤 22시에는 오리온자리가 땅 아래라 작은곰자리', () => expect(next('2026-07-15T13:00:00Z')).toBe('placeLittleBear'));
  test('해 고도 -11.8° 라 기준을 넘는 미션이 없으면 첫 미션', () => expect(next('2026-07-15T12:00:00Z')).toBe('placeOrion'));
  test('여섯 개를 다 하면 null', () => {
    expect(missionsDone(all, known)).toHaveLength(6);
    expect(next('2026-01-15T12:00:00Z', all)).toBeNull();
  });
  test('한 것은 건너뛴다', () => expect(next('2026-01-15T12:00:00Z', [all[0]])).toBe('placeLittleBear'));
  test('after 는 그다음부터, 끝에서 처음으로 돌아간다', () => {
    expect(next('2026-07-15T12:00:00Z', [], 'placeOrion')).toBe('placeLittleBear');
    expect(next('2026-07-15T12:00:00Z', [], 'pleiadesTwoViews')).toBe('placeOrion');
    expect(next('2026-07-15T12:00:00Z', [all[1]], 'placeOrion')).toBe('halfYearOrion');
    expect(next('2026-01-15T12:00:00Z', all.slice(0, 5), 'placeOrion')).toBe('pleiadesTwoViews');
  });
});
