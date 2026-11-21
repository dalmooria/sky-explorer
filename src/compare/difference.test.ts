import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { bodyState } from '../astro/bodies';
import { starVisibility } from '../astro/sky-light';
import { separationDeg } from '../astro/target-position';
import type { Place } from '../astro/types';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { DATA_VERSION, parseRecord, type ComparisonRecord, type SavedPlace, type SavedState, type Subject } from '../journal/record';
import type { Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { SUN_WARNING } from '../targets/descriptions.ko';
import { TARGETS } from '../targets/targets';
import { isValidComparison, makeComparison } from './compare';
import { describeDifference, type Difference, type PairInput } from './difference';
import { subjectSky } from './subject';

const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const place = (id: string): Place => {
  const p = placeById(id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const saved = (id: string): SavedPlace => {
  const p = place(id);
  return { id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone };
};

const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const S70_10: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' };
const S203_X: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
const S203_25: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' };

function state(over: Partial<SavedState> = {}): SavedState {
  return {
    place: saved('seoul'), instantIso: '2026-01-15T12:00:00.000Z', equipment: EYE, targetId: null,
    view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false },
    data: { ...DATA_VERSION }, ...over,
  };
}

/** makeComparison 으로 만들고 parseRecord 와 isValidComparison 을 통과하는지 본다. */
function valid(r: ComparisonRecord | null): ComparisonRecord {
  expect(r).not.toBeNull();
  const parsed = parseRecord(JSON.parse(JSON.stringify(r)));
  expect(parsed).not.toBeNull();
  expect(parsed!.kind).toBe('comparison');
  const c = parsed as ComparisonRecord;
  expect(isValidComparison(c)).toBe(true);
  return c;
}

function placePair(subject: Subject, pa: string, pb: string, iso: string): ComparisonRecord {
  const aim = subject.type === 'sky' ? 'sameDirection' : 'sameSubject';
  return valid(makeComparison('r1', '2026-11-21T00:00:00.000Z', 'sky', subject, aim,
    state({ place: saved(pa), instantIso: iso }), state({ place: saved(pb), instantIso: iso })));
}

function instantPair(subject: Subject, p: string, isoA: string, isoB: string): ComparisonRecord {
  const aim = subject.type === 'sky' ? 'sameDirection' : 'sameSubject';
  return valid(makeComparison('r1', '2026-11-21T00:00:00.000Z', 'sky', subject, aim,
    state({ place: saved(p), instantIso: isoA }), state({ place: saved(p), instantIso: isoB })));
}

function equipmentPair(targetId: string, ea: Equipment, eb: Equipment, iso: string, zoom: 1 | 4 | 16 = 1, p = 'seoul'): ComparisonRecord {
  return valid(makeComparison('r1', '2026-11-21T00:00:00.000Z', 'eyepiece', { type: 'target', id: targetId }, null,
    state({ place: saved(p), instantIso: iso, equipment: ea, targetId, zoom }),
    state({ place: saved(p), instantIso: iso, equipment: eb, targetId, zoom })));
}

const texts = (d: Difference) => d.lines.map((l) => l.text);
const ORI: Subject = { type: 'constellation', iau: 'Ori' };
const UMI: Subject = { type: 'constellation', iau: 'UMi' };
const UMA: Subject = { type: 'constellation', iau: 'UMa' };
const T_JAN = '2026-01-15T12:00:00.000Z';
const T_SAT = '2026-01-15T10:00:00.000Z';

/** 두 기울기의 가장 작은 차이(0~180), 테스트가 직접 계산한다. */
const tiltGap = (x: number, y: number) => {
  const d = Math.abs(x - y) % 360;
  return d > 180 ? 360 - d : d;
};

describe('하늘 비교: 별자리', () => {
  test('서울과 시드니의 오리온자리(2026-01-15T12Z): 뒤집혀 보이고 높이는 작업 6의 고도를 반올림한 값', () => {
    const sa = subjectSky(ORI, place('seoul'), new Date(T_JAN), data);
    const sb = subjectSky(ORI, place('sydney'), new Date(T_JAN), data);
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('up');
    expect(starVisibility(sa.sunAltDeg)).toBe(1);
    expect(starVisibility(sb.sunAltDeg)).toBe(1);
    expect(tiltGap(sa.tiltDeg!, sb.tiltDeg!)).toBeGreaterThan(120);
    const d = describeDifference(placePair(ORI, 'seoul', 'sydney', T_JAN), data);
    expect(d.blocked).toBeNull();
    expect(d.findings.tilt).toBe('tiltFlipped');
    expect(d.findings.visible).toBe('bothUp');
    const ha = Math.round(sa.h.altDeg);
    const hb = Math.round(sb.h.altDeg);
    expect(ha).toBe(53);
    expect(hb).toBe(50);
    expect(d.findings.height).toBe(Math.abs(sa.h.altDeg - sb.h.altDeg) >= 5 ? 'lowerInB' : 'heightSame');
    expect(texts(d)).toEqual([`서울에서는 높이 ${ha}°, 시드니에서는 높이 ${hb}°에 있어.`, '거꾸로 뒤집혀 보여.']);
    for (const l of d.lines) expect(l.basis).toBe('calculated');
  });

  test('같은 쌍을 2026-11-21T12Z 로 바꾸면 옆으로 누운 것처럼 보인다', () => {
    const iso = '2026-11-21T12:00:00.000Z';
    const sa = subjectSky(ORI, place('seoul'), new Date(iso), data);
    const sb = subjectSky(ORI, place('sydney'), new Date(iso), data);
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('up');
    expect(starVisibility(sa.sunAltDeg)).toBe(1);
    expect(starVisibility(sb.sunAltDeg)).toBe(1);
    const gap = tiltGap(sa.tiltDeg!, sb.tiltDeg!);
    expect(gap).toBeGreaterThanOrEqual(60);
    expect(gap).toBeLessThanOrEqual(120);
    const d = describeDifference(placePair(ORI, 'seoul', 'sydney', iso), data);
    expect(d.findings.tilt).toBe('tiltSideways');
    expect(texts(d)).toContain('옆으로 누운 것처럼 보여.');
    // 서울 15°, 시드니 27°: 12° 차이라 B 가 더 높다
    expect(d.findings.height).toBe(sb.h.altDeg - sa.h.altDeg >= 5 ? 'higherInB' : 'heightSame');
    expect(d.findings.height).toBe('higherInB');
  });

  test('기울기 차이가 60° 미만이면 tiltSame', () => {
    // 같은 곳 10분 차이: 모양은 거의 그대로다
    const r = instantPair(ORI, 'seoul', T_JAN, '2026-01-15T12:10:00.000Z');
    const sa = subjectSky(ORI, place('seoul'), new Date(T_JAN), data);
    const sb = subjectSky(ORI, place('seoul'), new Date('2026-01-15T12:10:00.000Z'), data);
    expect(tiltGap(sa.tiltDeg!, sb.tiltDeg!)).toBeLessThan(60);
    const d = describeDifference(r, data);
    expect(d.findings.tilt).toBe('tiltSame');
    expect(texts(d)).toContain('거의 같은 모양으로 놓여 있어.');
    expect(d.findings.height).toBe('heightSame');
    expect(d.findings.moved).toBe('stayed');
    expect(texts(d)).toContain('거의 같은 자리에 있어.');
  });

  test('서울과 우수아이아의 작은곰자리: onlyA, lowerInB, 기울기 없음, 우수아이아는 낮', () => {
    const sb = subjectSky(UMI, place('ushuaia'), new Date(T_JAN), data);
    expect(sb.visibility).toBe('below');
    expect(starVisibility(sb.sunAltDeg)).toBe(0);
    const d = describeDifference(placePair(UMI, 'seoul', 'ushuaia', T_JAN), data);
    expect(d.findings.visible).toBe('onlyA');
    expect(d.findings.height).toBe('lowerInB');
    expect(d.findings.tilt).toBeUndefined();
    expect(texts(d)).toEqual(['우수아이아에서는 땅 아래에 있어서 안 보여.', '우수아이아는 낮이라서 별이 안 보여.']);
  });

  test('반대 순서(우수아이아가 A)는 onlyB, higherInB', () => {
    const d = describeDifference(placePair(UMI, 'ushuaia', 'seoul', T_JAN), data);
    expect(d.findings.visible).toBe('onlyB');
    expect(d.findings.height).toBe('higherInB');
  });

  test('서울과 싱가포르의 작은곰자리: 싱가포르는 일부만 땅 위(숫자 없음), 박명 문장', () => {
    const sa = subjectSky(UMI, place('seoul'), new Date(T_JAN), data);
    const sb = subjectSky(UMI, place('singapore'), new Date(T_JAN), data);
    expect(sb.visibility).toBe('partial');
    expect(sb.h.altDeg).toBeLessThan(0);
    const v = starVisibility(sb.sunAltDeg);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
    const d = describeDifference(placePair(UMI, 'seoul', 'singapore', T_JAN), data);
    expect(d.findings.visible).toBe('bothUp');
    expect(d.findings.height).toBe('lowerInB');
    expect(d.findings.tilt).toBeUndefined();
    expect(texts(d)).toEqual([
      `서울에서는 높이 ${Math.round(sa.h.altDeg)}°에 있고, 싱가포르에서는 일부만 땅 위에 있어.`,
      '싱가포르는 하늘이 밝아서 별을 찾기 어려워.',
    ]);
    const swapped = describeDifference(placePair(UMI, 'singapore', 'seoul', T_JAN), data);
    expect(texts(swapped)[0]).toBe(`싱가포르에서는 일부만 땅 위에 있고, 서울에서는 높이 ${Math.round(sa.h.altDeg)}°에 있어.`);
    for (const t of texts(d)) {
      expect(t).not.toMatch(/싱가포르에서는 높이/);
      expect(t).not.toContain('-');
    }
  });

  test('큰곰자리, 서울, 6시간 차이: moved 와 테스트가 계산한 각거리, 방위 낱말 없음', () => {
    const isoB = '2026-01-15T18:00:00.000Z';
    const sa = subjectSky(UMA, place('seoul'), new Date(T_JAN), data);
    const sb = subjectSky(UMA, place('seoul'), new Date(isoB), data);
    const sep = separationDeg(sa.h, sb.h);
    expect(sep).toBeGreaterThanOrEqual(15);
    const d = describeDifference(instantPair(UMA, 'seoul', T_JAN, isoB), data);
    expect(d.findings.moved).toBe('moved');
    expect(d.findings.height).toBe('higherInB');
    expect(texts(d)).toContain(`하늘에서 자리가 ${Math.round(sep)}° 옮겨 갔어.`);
    expect(Math.round(sep)).toBe(48);
    expect(texts(d)[0]).toBe(`처음에는 높이 ${Math.round(sa.h.altDeg)}°, 바꾼 뒤에는 높이 ${Math.round(sb.h.altDeg)}°에 있어.`);
    for (const t of texts(d)) expect(t).not.toMatch(/북|남쪽|동쪽|서쪽|방위/);
  });

  test('한쪽이 낮이면(둘 다 up) 낮 문장이 있고 기울기가 없다', () => {
    const isoB = '2026-08-01T00:00:00.000Z';
    const sb = subjectSky(ORI, place('seoul'), new Date(isoB), data);
    expect(sb.visibility).toBe('up');
    expect(starVisibility(sb.sunAltDeg)).toBe(0);
    const d = describeDifference(instantPair(ORI, 'seoul', T_JAN, isoB), data);
    expect(d.findings.tilt).toBeUndefined();
    expect(d.findings.visible).toBe('onlyA');
    const t = texts(d);
    expect(t[t.length - 1]).toBe('바꾼 뒤에는 낮이라서 별이 안 보여.');
    expect(t.some((x) => /뒤집|누운|같은 모양/.test(x))).toBe(false);
  });

  test('박명(0 < starVisibility < 1)이면 하늘이 밝다는 문장이 있고 기울기는 남는다', () => {
    const isoA = '2026-01-15T09:00:00.000Z';
    const sa = subjectSky(ORI, place('seoul'), new Date(isoA), data);
    const v = starVisibility(sa.sunAltDeg);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
    const d = describeDifference(instantPair(ORI, 'seoul', isoA, T_JAN), data);
    expect(d.findings.tilt).toBeDefined();
    expect(d.findings.visible).toBe('bothUp');
    const t = texts(d);
    expect(t[t.length - 1]).toBe('처음에는 하늘이 밝아서 별을 찾기 어려워.');
  });

  test('둘 다 땅 아래면 neitherUp, 높이 없음, "두 곳 모두" / "두 때 모두"', () => {
    // 작은곰자리는 우수아이아와 시드니에서 늘 땅 아래
    const d = describeDifference(placePair(UMI, 'ushuaia', 'sydney', T_JAN), data);
    expect(d.findings.visible).toBe('neitherUp');
    expect(d.findings.height).toBeUndefined(); // 두 쪽 모두 땅 아래면 높이를 견줄 수 없다(고칠 차례 B)
    expect(texts(d)[0]).toBe('두 곳 모두 땅 아래에 있어.');
    const di = describeDifference(instantPair(UMI, 'sydney', T_JAN, '2026-01-15T18:00:00.000Z'), data);
    expect(di.findings.visible).toBe('neitherUp');
    expect(texts(di)[0]).toBe('두 때 모두 땅 아래에 있어.');
    expect(di.findings.moved).toBeUndefined();
  });

  test('처음에만 땅 아래인 순간 비교: "처음에는 땅 아래에 있어서 안 보여."', () => {
    // 서울의 오리온자리: 2026-01-15T03Z(정오) 에는 땅 아래
    const isoA = '2026-01-15T03:00:00.000Z';
    expect(subjectSky(ORI, place('seoul'), new Date(isoA), data).visibility).toBe('below');
    const d = describeDifference(instantPair(ORI, 'seoul', isoA, T_JAN), data);
    expect(d.findings.visible).toBe('onlyB');
    expect(d.findings.height).toBe('higherInB');
    expect(d.findings.moved).toBeUndefined();
    expect(texts(d)[0]).toBe('처음에는 땅 아래에 있어서 안 보여.');
    expect(texts(d)).toContain('처음에는 낮이라서 별이 안 보여.');
  });
});

describe('하늘 비교: 고친 것', () => {
  test('천정 가까이(80° 넘게)에서는 기울기를 말하지 않는다: 게자리, 멕시코시티, 2026-03-10T04:00Z 와 10분 뒤', () => {
    const cnc: Subject = { type: 'constellation', iau: 'Cnc' };
    const isoA = '2026-03-10T04:00:00.000Z';
    const isoB = '2026-03-10T04:10:00.000Z';
    const sa = subjectSky(cnc, place('mexicocity'), new Date(isoA), data);
    const sb = subjectSky(cnc, place('mexicocity'), new Date(isoB), data);
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('up');
    expect(sa.h.altDeg).toBeGreaterThan(80);
    // 가운데가 천정을 지나며 "위쪽" 방향이 돌아서 기울기 값은 크게 다르다(별자리가 돈 것이 아니다)
    expect(tiltGap(sa.tiltDeg!, sb.tiltDeg!)).toBeGreaterThan(120);
    const d = describeDifference(instantPair(cnc, 'mexicocity', isoA, isoB), data);
    expect(d.findings.tilt).toBeUndefined();
    expect(texts(d).some((x) => /뒤집|누운|같은 모양/.test(x))).toBe(false);
    expect(d.findings.moved).toBe('stayed');
  });

  test('일부만 떠 있는 쪽은 가운데가 땅 위여도 숫자 없이 "일부만 땅 위": 쌍둥이자리, 서울과 트롬쇠', () => {
    const gem: Subject = { type: 'constellation', iau: 'Gem' };
    const sa = subjectSky(gem, place('seoul'), new Date(T_JAN), data);
    const sb = subjectSky(gem, place('tromso'), new Date(T_JAN), data);
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('partial');
    expect(sb.h.altDeg).toBeGreaterThanOrEqual(0);
    const d = describeDifference(placePair(gem, 'seoul', 'tromso', T_JAN), data);
    expect(texts(d)[0]).toBe(`서울에서는 높이 ${Math.round(sa.h.altDeg)}°에 있고, 트롬쇠에서는 일부만 땅 위에 있어.`);
    const r = describeDifference(placePair(gem, 'tromso', 'reykjavik', T_JAN), data);
    expect(subjectSky(gem, place('reykjavik'), new Date(T_JAN), data).visibility).toBe('partial');
    expect(texts(r)[0]).toBe('두 곳 모두 일부만 땅 위에 있어.');
  });

  test('대상 주제는 별의 규칙이 아니라 그 대상의 보임(observability)으로: 낮의 달, 서울과 도쿄 2026-01-07T23Z', () => {
    const moon = { type: 'target', id: 'moon' } as const;
    const iso = '2026-01-07T23:00:00.000Z';
    for (const p of ['seoul', 'tokyo']) {
      const s = subjectSky(moon, place(p), new Date(iso), data);
      expect(s.visibility).toBe('up');
      expect(s.sunAltDeg).toBeGreaterThan(0);
    }
    const d = describeDifference(placePair(moon, 'seoul', 'tokyo', iso), data);
    const t = texts(d);
    expect(t.some((x) => x.includes('별이 안 보여') || x.includes('별을 찾기 어려워'))).toBe(false);
    expect(t).toContain('서울에서는 하늘이 밝아서 잘 안 보여.');
    expect(t).toContain('도쿄에서는 하늘이 밝아서 잘 안 보여.');
    for (const l of d.lines) if (l.text.includes('잘 안 보여')) expect(l.basis).toBe('derived');
    expect(d.findings.visible).toBe('neitherUp');
    expect(d.findings.height).toBeDefined();
  });

  test('밤의 달은 보인다(bothUp), 별 문장 없음; 박명의 토성도 ok 이면 보인다', () => {
    const moon = { type: 'target', id: 'moon' } as const;
    const iso = '2026-01-25T12:00:00.000Z';
    const d = describeDifference(placePair(moon, 'seoul', 'tokyo', iso), data);
    expect(d.findings.visible).toBe('bothUp');
    // 시드니 2026-01-15T10Z: 해 −10°(별은 박명), 토성은 밝은 종류라 ok
    const s = describeDifference(placePair({ type: 'target', id: 'saturn' }, 'seoul', 'sydney', T_SAT), data);
    expect(s.findings.visible).toBe('bothUp');
    expect(texts(s).some((x) => x.includes('별을 찾기 어려워'))).toBe(false);
  });

  test('순간 비교에서 대상이 밝은 하늘: "바꾼 뒤에는 하늘이 밝아서 잘 안 보여."', () => {
    const moon = { type: 'target', id: 'moon' } as const;
    // 서울: 2026-01-07T20Z(새벽 5시, 해 아래) 와 23Z(해 위)
    const isoA = '2026-01-07T20:00:00.000Z';
    const sa = subjectSky(moon, place('seoul'), new Date(isoA), data);
    expect(sa.visibility).toBe('up');
    expect(sa.sunAltDeg).toBeLessThan(0);
    const d = describeDifference(instantPair(moon, 'seoul', isoA, '2026-01-07T23:00:00.000Z'), data);
    expect(texts(d)).toContain('바꾼 뒤에는 하늘이 밝아서 잘 안 보여.');
    expect(d.findings.visible).toBe('onlyA');
  });
});

describe('하늘 비교: 둘 다 일부만 떠 있을 때', () => {
  test('조각가자리, 서울과 도쿄(2026-01-15T12Z): "두 곳 모두 일부만 땅 위에 있어."', () => {
    const scl: Subject = { type: 'constellation', iau: 'Scl' };
    for (const p of ['seoul', 'tokyo']) {
      const s = subjectSky(scl, place(p), new Date(T_JAN), data);
      expect(s.visibility).toBe('partial');
      expect(s.h.altDeg).toBeLessThan(0);
    }
    const d = describeDifference(placePair(scl, 'seoul', 'tokyo', T_JAN), data);
    expect(d.findings.tilt).toBeUndefined();
    expect(texts(d)[0]).toBe('두 곳 모두 일부만 땅 위에 있어.');
  });

  test('작은곰자리, 싱가포르 12Z 와 13Z: "두 때 모두 일부만 땅 위에 있어."', () => {
    const isoB = '2026-01-15T13:00:00.000Z';
    for (const iso of [T_JAN, isoB]) {
      const s = subjectSky(UMI, place('singapore'), new Date(iso), data);
      expect(s.visibility).toBe('partial');
      expect(s.h.altDeg).toBeLessThan(0);
    }
    const d = describeDifference(instantPair(UMI, 'singapore', T_JAN, isoB), data);
    expect(texts(d)[0]).toBe('두 때 모두 일부만 땅 위에 있어.');
    expect(d.findings.moved).toBeDefined();
  });
});

describe('하늘 비교: 대상과 sky', () => {
  test('토성이 바꾼 뒤에 땅 아래(서울 10Z → 20Z): 안 보인다는 문장, 높이 문장 없음', () => {
    const s = { type: 'target', id: 'saturn' } as const;
    const isoB = '2026-01-15T20:00:00.000Z';
    expect(subjectSky(s, place('seoul'), new Date(isoB), data).visibility).toBe('below');
    const d = describeDifference(instantPair(s, 'seoul', T_SAT, isoB), data);
    expect(d.findings.visible).toBe('onlyA');
    expect(d.findings.height).toBe('lowerInB');
    expect(d.findings.moved).toBeUndefined();
    expect(d.findings.tilt).toBeUndefined();
    expect(texts(d)[0]).toBe('바꾼 뒤에는 땅 아래에 있어서 안 보여.');
    expect(texts(d).some((t) => t.includes('높이'))).toBe(false);
  });

  test('토성의 장소 비교는 같은 규칙이고 기울기가 없다', () => {
    const r = placePair({ type: 'target', id: 'saturn' }, 'seoul', 'sydney', T_SAT);
    const sa = subjectSky({ type: 'target', id: 'saturn' }, place('seoul'), new Date(T_SAT), data);
    const sb = subjectSky({ type: 'target', id: 'saturn' }, place('sydney'), new Date(T_SAT), data);
    const d = describeDifference(r, data);
    expect(d.findings.tilt).toBeUndefined();
    expect(d.findings.height).toBeDefined();
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('up');
    expect(texts(d)[0]).toBe(`서울에서는 높이 ${Math.round(sa.h.altDeg)}°, 시드니에서는 높이 ${Math.round(sb.h.altDeg)}°에 있어.`);
  });

  test('토성의 순간 비교: 자리를 옮긴 각거리', () => {
    const isoB = '2026-01-15T12:00:00.000Z';
    const s = { type: 'target', id: 'saturn' } as const;
    const sa = subjectSky(s, place('seoul'), new Date(T_SAT), data);
    const sb = subjectSky(s, place('seoul'), new Date(isoB), data);
    expect(sa.visibility).toBe('up');
    expect(sb.visibility).toBe('up');
    const sep = separationDeg(sa.h, sb.h);
    const d = describeDifference(instantPair(s, 'seoul', T_SAT, isoB), data);
    expect(sep).toBeGreaterThanOrEqual(15);
    expect(d.findings.moved).toBe('moved');
    expect(texts(d)).toContain(`하늘에서 자리가 ${Math.round(sep)}° 옮겨 갔어.`);
  });

  test('sky 주제의 장소 비교: findings 없음, 와/과', () => {
    const d = describeDifference(placePair({ type: 'sky' }, 'seoul', 'sydney', T_JAN), data);
    expect(d.findings).toEqual({});
    expect(texts(d)).toEqual(['서울과 시드니의 같은 방향 하늘이야.']);
    const d2 = describeDifference(placePair({ type: 'sky' }, 'sydney', 'seoul', T_JAN), data);
    expect(texts(d2)).toEqual(['시드니와 서울의 같은 방향 하늘이야.']);
  });

  test('sky 주제의 순간 비교와 낮 문장(은/는)', () => {
    const d = describeDifference(instantPair({ type: 'sky' }, 'seoul', T_JAN, '2026-08-01T00:00:00.000Z'), data);
    expect(d.findings).toEqual({});
    expect(texts(d)).toEqual(['같은 곳의 두 순간이야.', '바꾼 뒤에는 낮이라서 별이 안 보여.']);
    const p = describeDifference(placePair({ type: 'sky' }, 'seoul', 'ushuaia', T_JAN), data);
    expect(texts(p)).toEqual(['서울과 우수아이아의 같은 방향 하늘이야.', '우수아이아는 낮이라서 별이 안 보여.']);
    // 받침이 있는 이름: 서울은
    const q = describeDifference(placePair({ type: 'sky' }, 'ushuaia', 'seoul', '2026-01-15T03:00:00.000Z'), data);
    expect(texts(q)).toContain('서울은 낮이라서 별이 안 보여.');
  });

  test('한글이 아닌 끝: 숫자와 L·M·N·R 은 읽는 소리로 은/과, 그 밖에는 는/와', () => {
    const pairOf = (na: string, nb: string) => {
      const a = state({ place: { ...saved('ushuaia'), nameKo: na } });
      const b = state({ place: { ...saved('seoul'), nameKo: nb } });
      return texts(describeDifference(valid(makeComparison('r1', '2026-11-21T00:00:00.000Z', 'sky', { type: 'sky' }, 'sameDirection', a, b)), data));
    };
    // 우수아이아 쪽(A)이 낮이다
    expect(pairOf('Spot 3', 'Base 2')).toEqual(['Spot 3과 Base 2의 같은 방향 하늘이야.', 'Spot 3은 낮이라서 별이 안 보여.']);
    expect(pairOf('Base 2', 'X')).toEqual(['Base 2와 X의 같은 방향 하늘이야.', 'Base 2는 낮이라서 별이 안 보여.']);
    expect(pairOf('Camp M', 'X')).toEqual(['Camp M과 X의 같은 방향 하늘이야.', 'Camp M은 낮이라서 별이 안 보여.']);
    expect(pairOf('Spot 7', 'X')[1]).toBe('Spot 7은 낮이라서 별이 안 보여.');
    expect(pairOf('Spot 9', 'X')[1]).toBe('Spot 9는 낮이라서 별이 안 보여.');
    expect(pairOf('Hill', 'X')[1]).toBe('Hill은 낮이라서 별이 안 보여.');
    expect(pairOf('Base K', 'X')[1]).toBe('Base K는 낮이라서 별이 안 보여.');
  });

  test('한글이 아닌 끝은 "는"/"와"', () => {
    const a = state({ place: { ...saved('seoul'), nameKo: 'Spot A' } });
    const b = state({ place: { ...saved('ushuaia'), nameKo: 'Spot B' } });
    const r = valid(makeComparison('r1', '2026-11-21T00:00:00.000Z', 'sky', { type: 'sky' }, 'sameDirection', a, b));
    expect(texts(describeDifference(r, data))).toEqual(['Spot A와 Spot B의 같은 방향 하늘이야.', 'Spot B는 낮이라서 별이 안 보여.']);
  });
});

describe('장비 비교', () => {
  test('토성, 70mm·20mm 와 203mm·X-Cel, 서울의 밤: biggerInB, 퍼센트는 테스트가 따로 계산', () => {
    const sat = subjectSky({ type: 'target', id: 'saturn' }, place('seoul'), new Date(T_SAT), data);
    expect(sat.visibility).toBe('up');
    expect(starVisibility(sat.sunAltDeg)).toBe(1);
    const diamDeg = bodyState('saturn', place('seoul'), new Date(T_SAT)).angularDiameterArcsec / 3600;
    const fa = opticsOf(S70_20).trueFovDeg;
    const fb = opticsOf(S203_X).trueFovDeg;
    const shareA = (diamDeg / fa) * 100;
    const shareB = (diamDeg / fb) * 100;
    expect(shareA.toFixed(2)).toBe('0.42');
    expect(shareB.toFixed(1)).toBe('1.0');
    const d = describeDifference(equipmentPair('saturn', S70_20, S203_X, T_SAT), data);
    expect(d.blocked).toBeNull();
    expect(d.findings.size).toBe('biggerInB');
    expect(d.findings.fits).toBeUndefined();
    expect(texts(d)).toEqual([`토성의 원판은 70mm에서는 관측창 지름의 ${shareA.toFixed(2)}%, 203mm에서는 ${shareB.toFixed(1)}%를 차지해.`]);
    // 70mm 20mm 의 겉보기 시야는 가정이라 근사
    expect(d.lines[0].basis).toBe('derived');

    const z = describeDifference(equipmentPair('saturn', S70_20, S203_X, T_SAT, 16), data);
    const zA = (diamDeg / (fa / 16)) * 100;
    const zB = (diamDeg / (fb / 16)) * 100;
    expect(zA).toBeGreaterThan(1);
    expect(zA).toBeLessThan(10);
    expect(zB).toBeGreaterThan(10);
    expect(z.findings.size).toBe('biggerInB');
    expect(texts(z)).toEqual([`토성의 원판은 70mm에서는 관측창 지름의 ${zA.toFixed(1)}%, 203mm에서는 ${Math.round(zB)}%를 차지해.`]);
  });

  test('작아지는 쪽(smallerInB)과 비슷한 쪽(sizeSame)', () => {
    const d = describeDifference(equipmentPair('saturn', S203_X, S70_20, T_SAT), data);
    expect(d.findings.size).toBe('smallerInB');
    // 203mm·25mm 와 70mm·20mm: 실제 시야가 (50/48)° 와 (50/45)° 로 비가 1.2 보다 작다
    const fa = opticsOf(S203_25).trueFovDeg;
    const fb = opticsOf(S70_20).trueFovDeg;
    expect(fa / fb).toBeGreaterThan(1 / 1.2);
    expect(fa / fb).toBeLessThan(1.2);
    expect(describeDifference(equipmentPair('saturn', S203_25, S70_20, T_SAT), data).findings.size).toBe('sizeSame');
  });

  test('플레이아데스, 쌍안경과 203mm·X-Cel: fitsOnlyA, 확대 4 에서도 fitsOnlyA', () => {
    const sizeDeg = 150 / 60;
    const fa = opticsOf(BINO).trueFovDeg;
    const fb = opticsOf(S203_X).trueFovDeg;
    expect(sizeDeg).toBeLessThanOrEqual(fa);
    expect(sizeDeg).toBeGreaterThan(fb);
    const d = describeDifference(equipmentPair('pleiades', BINO, S203_X, T_SAT), data);
    expect(d.findings.fits).toBe('fitsOnlyA');
    expect(d.findings.size).toBe('biggerInB');
    const shareA = (sizeDeg / fa) * 100;
    expect(texts(d)).toEqual([
      `쌍안경에서는 관측창 지름의 ${Math.round(shareA)}%를 차지하고, 203mm에서는 관측창보다 커.`,
      '쌍안경에서는 한눈에 다 들어오고, 203mm에서는 일부만 보여.',
    ]);
    // 쌍안경(출처 있는 시야) + X-Cel(계산한 시야) + 출처 있는 크기 → 계산
    for (const l of d.lines) expect(l.basis).toBe('calculated');

    const z = describeDifference(equipmentPair('pleiades', BINO, S203_X, T_SAT, 4), data);
    expect(z.findings.fits).toBe('fitsOnlyA');
    expect((sizeDeg / (fa / 4)) * 100).toBeGreaterThan(100);
    expect(texts(z)[0]).toBe('두 장비 모두 관측창보다 커.');

    const s = describeDifference(equipmentPair('pleiades', S203_X, BINO, T_SAT), data);
    expect(s.findings.fits).toBe('fitsOnlyB');
    expect(texts(s)).toEqual([
      `203mm에서는 관측창보다 크고, 쌍안경에서는 관측창 지름의 ${Math.round(shareA)}%를 차지해.`,
      '203mm에서는 일부만 보이고, 쌍안경에서는 한눈에 다 들어와.',
    ]);
  });

  test('fitsBoth 와 fitsNeither', () => {
    // M13(16.5′) 은 쌍안경과 203mm·25mm(50/48 ≈ 1.04°) 모두에 들어온다
    const both = describeDifference(equipmentPair('m13', BINO, S203_25, '2026-07-01T14:00:00.000Z'), data);
    expect(both.blocked).toBeNull();
    expect(16.5 / 60).toBeLessThanOrEqual(opticsOf(S203_25).trueFovDeg);
    expect(both.findings.fits).toBe('fitsBoth');
    expect(texts(both)).toContain('두 장비 모두 한눈에 다 들어와.');
    // 마젤란은하(646′ ≈ 10.8°)는 쌍안경(6.6°)에도 X-Cel 에도 다 들어오지 않는다. 시드니에서 본다.
    const neither = describeDifference(equipmentPair('lmc', BINO, S203_X, T_JAN, 1, 'sydney'), data);
    expect(neither.findings.fits).toBe('fitsNeither');
    expect(texts(neither)).toContain('두 장비 모두 일부만 보여.');
  });

  test('같은 망원경의 두 접안렌즈는 배율을 붙인다(70mm 45배, 70mm 90배)', () => {
    const d = describeDifference(equipmentPair('saturn', S70_20, S70_10, T_SAT), data);
    expect(texts(d)[0]).toMatch(/^토성의 원판은 70mm 45배에서는 관측창 지름의 .+%, 70mm 90배에서는 .+%를 차지해\.$/);
    // 203mm: 1200/25 = 48배, 1200/9 = 133.3… → 133배(정수로 반올림)
    const e = describeDifference(equipmentPair('saturn', S203_25, S203_X, T_SAT), data);
    expect(texts(e)[0]).toMatch(/203mm 48배에서는 .*203mm 133배에서는/);
  });

  test('0.01% 미만은 "점처럼 아주 작게": 한쪽, 양쪽, 토성의 원판', () => {
    const fov = (e: Equipment) => opticsOf(e).trueFovDeg;
    const share = (body: 'uranus' | 'neptune' | 'saturn', e: Equipment) =>
      (bodyState(body, place('seoul'), new Date(T_SAT)).angularDiameterArcsec / 3600 / fov(e)) * 100;
    expect(share('uranus', EYE)).toBeLessThan(0.01);
    const u = describeDifference(equipmentPair('uranus', EYE, S70_20, T_SAT), data);
    expect(u.findings.size).toBe('biggerInB');
    expect(texts(u)).toEqual([`맨눈에서는 점처럼 아주 작게 보이고, 70mm에서는 관측창 지름의 ${share('uranus', S70_20).toFixed(2)}%를 차지해.`]);
    const u2 = describeDifference(equipmentPair('uranus', S70_20, EYE, T_SAT), data);
    expect(texts(u2)).toEqual([`70mm에서는 관측창 지름의 ${share('uranus', S70_20).toFixed(2)}%를 차지하고, 맨눈에서는 점처럼 아주 작게 보여.`]);
    expect(u2.findings.size).toBe('smallerInB');
    expect(share('neptune', EYE)).toBeLessThan(0.01);
    expect(share('neptune', BINO)).toBeLessThan(0.01);
    const n = describeDifference(equipmentPair('neptune', EYE, BINO, T_SAT), data);
    expect(texts(n)).toEqual(['두 장비 모두 점처럼 아주 작게 보여.']);
    expect(n.findings.size).toBe('biggerInB');
    expect(share('saturn', EYE)).toBeLessThan(0.01);
    const s = describeDifference(equipmentPair('saturn', EYE, BINO, T_SAT), data);
    expect(texts(s)).toEqual([`토성의 원판은 맨눈에서는 점처럼 아주 작게 보이고, 쌍안경에서는 관측창 지름의 ${share('saturn', BINO).toFixed(2)}%를 차지해.`]);
  });

  test('알비레오(크기 없음): size·fits 없이 한 문장', () => {
    const d = describeDifference(equipmentPair('albireo', BINO, S203_X, T_SAT), data);
    expect(d.findings).toEqual({});
    expect(d.lines).toEqual([{ text: '두 장비로 본 모습이야.', basis: 'calculated' }]);
  });

  test('해 가까이의 수성(2026-12-20T03Z, 서울): blocked sun, SUN_WARNING 하나', () => {
    const d = describeDifference(equipmentPair('mercury', BINO, S203_X, '2026-12-20T03:00:00.000Z'), data);
    expect(d).toEqual({ findings: {}, lines: [{ text: SUN_WARNING, basis: 'calculated' }], blocked: 'sun' });
  });

  test('땅 아래의 대상(서울 2026-01-15T10Z 의 달)', () => {
    expect(bodyState('moon', place('seoul'), new Date(T_SAT)).horizontal.altDeg).toBeLessThan(0);
    const d = describeDifference(equipmentPair('moon', BINO, S203_X, T_SAT), data);
    expect(d.blocked).toBeNull();
    expect(d.findings).toEqual({});
    expect(texts(d)).toEqual(['지금은 땅 아래에 있어서 안 보여.']);
  });

  test('달은 fits 를 만든다(쌍안경에 들어오고 X-Cel 에는 일부만)', () => {
    const iso = '2026-01-25T12:00:00.000Z';
    const m = bodyState('moon', place('seoul'), new Date(iso));
    expect(m.horizontal.altDeg).toBeGreaterThan(0);
    const d = describeDifference(equipmentPair('moon', BINO, S203_X, iso), data);
    expect(d.blocked).toBeNull();
    const diamDeg = m.angularDiameterArcsec / 3600;
    expect(diamDeg).toBeGreaterThan(opticsOf(S203_X).trueFovDeg);
    expect(d.findings.fits).toBe('fitsOnlyA');
    expect(d.findings.size).toBe('biggerInB');
    const shareA = (diamDeg / opticsOf(BINO).trueFovDeg) * 100;
    expect(texts(d)).toEqual([
      `쌍안경에서는 관측창 지름의 ${shareA.toFixed(1)}%를 차지하고, 203mm에서는 관측창보다 커.`,
      '쌍안경에서는 한눈에 다 들어오고, 203mm에서는 일부만 보여.',
    ]);
    for (const l of d.lines) expect(l.basis).toBe('calculated');
  });

  test('근거: 쌍안경 대 X-Cel 은 천체에서 계산, 이중성단(크기 근사)에서는 근사', () => {
    const body = describeDifference(equipmentPair('saturn', BINO, S203_X, T_SAT), data);
    expect(body.lines.length).toBeGreaterThan(0);
    for (const l of body.lines) expect(l.basis).toBe('calculated');
    const dc = describeDifference(equipmentPair('double-cluster', BINO, S203_X, T_SAT), data);
    expect(dc.findings.size).toBeDefined();
    expect(dc.findings.fits).toBeDefined();
    for (const l of dc.lines) expect(l.basis).toBe('derived');
    // 맨눈(가정한 시야)도 근사
    const eye = describeDifference(equipmentPair('pleiades', EYE, BINO, T_SAT), data);
    for (const l of eye.lines) expect(l.basis).toBe('derived');
  });
});

describe('지금 자료에 없는 것', () => {
  const base = (): PairInput => {
    const r = equipmentPair('saturn', BINO, S203_X, T_SAT);
    return { subject: r.subject, varies: r.varies, aim: r.aim, a: r.a, b: r.b };
  };

  test('모르는 장비: opticsOf 를 부르지 않고 한 문장', () => {
    const p = base();
    p.b = { ...p.b, equipment: { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'nope' } };
    expect(() => opticsOf(p.b.equipment)).toThrow();
    expect(describeDifference(p, data)).toEqual({
      findings: {}, lines: [{ text: '이 기록의 장비는 지금 자료에 없어.', basis: 'calculated' }], blocked: null,
    });
  });

  test('모르는 대상', () => {
    const p = base();
    p.subject = { type: 'target', id: 'pluto' };
    p.a = { ...p.a, targetId: 'pluto' };
    p.b = { ...p.b, targetId: 'pluto' };
    expect(describeDifference(p, data)).toEqual({
      findings: {}, lines: [{ text: '이 기록의 대상은 지금 자료에 없어.', basis: 'calculated' }], blocked: null,
    });
  });

  test('하늘 비교는 주제만 본다: 기록에 든 장비나 고른 대상이 지금 자료에 없어도 보통의 결과', () => {
    const r = placePair(ORI, 'seoul', 'sydney', T_JAN);
    const normal = describeDifference(r, data);
    expect(normal.findings.tilt).toBe('tiltFlipped');
    const bad: Equipment = { kind: 'scope', scopeId: 'gone', eyepieceId: 'gone' };
    const p: PairInput = { ...r, a: { ...r.a, equipment: bad }, b: { ...r.b, equipment: { kind: 'binocular', binocularId: 'gone' } } };
    expect(describeDifference(p, data)).toEqual(normal);
    const q: PairInput = { ...r, a: { ...r.a, targetId: 'pluto' }, b: { ...r.b, targetId: 'pluto' } };
    expect(describeDifference(q, data)).toEqual(normal);
    // 대상 주제의 하늘 비교: 주제가 없으면 그 문장
    const t = placePair({ type: 'target', id: 'saturn' }, 'seoul', 'sydney', T_SAT);
    expect(describeDifference({ ...t, subject: { type: 'target', id: 'pluto' } }, data).lines)
      .toEqual([{ text: '이 기록의 대상은 지금 자료에 없어.', basis: 'calculated' }]);
  });

  test('장비 비교는 여전히 두 장비를 본다', () => {
    const r = equipmentPair('saturn', BINO, S203_X, T_SAT);
    const p: PairInput = { ...r, a: { ...r.a, equipment: { kind: 'binocular', binocularId: 'gone' } } };
    expect(describeDifference(p, data).lines).toEqual([{ text: '이 기록의 장비는 지금 자료에 없어.', basis: 'calculated' }]);
  });

  test('모르는 별자리', () => {
    const r = placePair(ORI, 'seoul', 'sydney', T_JAN);
    const p: PairInput = { ...r, subject: { type: 'constellation', iau: 'Zzz' } };
    expect(describeDifference(p, data)).toEqual({
      findings: {}, lines: [{ text: '이 기록의 별자리는 지금 자료에 없어.', basis: 'calculated' }], blocked: null,
    });
  });
});

describe('훑기', () => {
  const check = (d: Difference) => {
    expect(d.lines.length).toBeGreaterThan(0);
    expect(d.lines.length).toBeLessThanOrEqual(5);
    for (const l of d.lines) {
      expect(l.text.length).toBeGreaterThan(0);
      expect(l.text).not.toContain('0.00%');
      expect(['calculated', 'cited', 'derived', 'assumed']).toContain(l.basis);
    }
  };

  test('29개 대상 × 장비 쌍 6개: 던지지 않고 다섯 줄 이하', () => {
    const pairs: [Equipment, Equipment][] = [
      [EYE, BINO], [BINO, S203_X], [S70_20, S203_X], [S70_20, S70_10], [S203_25, S203_X], [EYE, S70_20],
    ];
    const targets = TARGETS.filter((t) => t.body !== 'sun');
    expect(targets.length).toBe(29);
    for (const t of targets) {
      for (const [ea, eb] of pairs) {
        for (const iso of [T_SAT, '2026-12-20T03:00:00.000Z']) check(describeDifference(equipmentPair(t.id, ea, eb, iso), data));
      }
    }
  });

  test('88개 별자리 × 장소 쌍 3개 × 순간 3개(그리고 순간 비교): 던지지 않고 다섯 줄 이하', () => {
    expect(data.constellations.length).toBe(88);
    const placePairs: [string, string][] = [['seoul', 'sydney'], ['seoul', 'ushuaia'], ['singapore', 'tromso']];
    const isos = [T_JAN, '2026-11-21T12:00:00.000Z', '2026-06-21T03:00:00.000Z'];
    for (const c of data.constellations) {
      const s: Subject = { type: 'constellation', iau: c.iau };
      for (const [pa, pb] of placePairs) for (const iso of isos) check(describeDifference(placePair(s, pa, pb, iso), data));
      for (const iso of isos) check(describeDifference(instantPair(s, 'seoul', iso, '2026-01-15T09:00:00.000Z'), data));
    }
  });

  test('29개 대상 주제의 하늘 비교: 별 문장이 없다', () => {
    const placePairs: [string, string][] = [['seoul', 'sydney'], ['seoul', 'ushuaia'], ['singapore', 'tromso'], ['seoul', 'tokyo']];
    const isos = [T_JAN, T_SAT, '2026-01-07T23:00:00.000Z', '2026-06-21T03:00:00.000Z', '2026-12-20T03:00:00.000Z'];
    for (const t of TARGETS.filter((x) => x.body !== 'sun')) {
      const s: Subject = { type: 'target', id: t.id };
      const all: Difference[] = [];
      for (const [pa, pb] of placePairs) for (const iso of isos) all.push(describeDifference(placePair(s, pa, pb, iso), data));
      for (const iso of isos) all.push(describeDifference(instantPair(s, 'seoul', iso, '2026-01-15T09:00:00.000Z'), data));
      for (const d of all) {
        check(d);
        for (const l of d.lines) {
          expect(l.text).not.toContain('별이 안 보여');
          expect(l.text).not.toContain('별을 찾기 어려워');
        }
      }
    }
  });
});

describe('고칠 차례 B: 두 쪽 모두 땅 아래', () => {
  test('작은곰자리가 두 남쪽 도시 모두에서 땅 아래: height 가 없고(답할 수 없다) 미션은 "답을 확인할 수 없었어"로 간다', async () => {
    const { MISSIONS, judge, orderForMission } = await import('../missions/missions');
    const known = { constellations: new Set(data.constellations.map((c) => c.iau)) as ReadonlySet<string> };
    const m = MISSIONS.find((x) => x.id === 'placeLittleBear')!;
    // 나이로비(-1.28°)와 케이프타운(-33.92°): 30° 넘게 떨어져 있다. 두 곳 모두 땅 아래인 시각을 찾는다(외워 둔 값이 아니다).
    let found: ComparisonRecord | null = null;
    for (let h = 0; h < 24 && !found; h++) {
      const iso = new Date(Date.UTC(2026, 0, 15, h)).toISOString();
      const sa = subjectSky(UMI, place('nairobi'), new Date(iso), data);
      const sb = subjectSky(UMI, place('capetown'), new Date(iso), data);
      if (sa.visibility === 'below' && sb.visibility === 'below') found = placePair(UMI, 'nairobi', 'capetown', iso);
    }
    expect(found).not.toBeNull();
    const r = found!;
    expect(judge(m, r, known).done).toBe(true); // 미션을 끝내는 기록이다
    const d = describeDifference(orderForMission(m, r), data);
    expect(texts(d)[0]).toBe('두 곳 모두 땅 아래에 있어.');
    expect(d.findings.height).toBeUndefined();
    expect(d.findings.visible).toBe('neitherUp');
    expect(d.findings.tilt).toBeUndefined();
    // 미션 패널의 판정 규칙(f === undefined → unknown): 어떤 보기도 맞았다/틀렸다로 갈리지 않는다
    for (const c of m.choices) expect(c.findings.includes(d.findings.height as never)).toBe(false);
  });

  test('순간 비교에서 두 때 모두 땅 아래: height·moved·tilt 모두 없고 visible 은 neitherUp', () => {
    const di = describeDifference(instantPair(UMI, 'sydney', T_JAN, '2026-01-15T18:00:00.000Z'), data);
    expect(di.findings.height).toBeUndefined();
    expect(di.findings.moved).toBeUndefined();
    expect(di.findings.tilt).toBeUndefined();
    expect(di.findings.visible).toBe('neitherUp');
  });

  test('대상 주제도 두 쪽 모두 땅 아래면 height 가 없다', () => {
    // 토성: 서울 2026-07-15 05:00 UTC(낮 14시) 근처에서 땅 아래인지 계산으로 고른다
    let r: ComparisonRecord | null = null;
    for (let h = 0; h < 24 && !r; h++) {
      const iso = new Date(Date.UTC(2026, 6, 15, h)).toISOString();
      const s = { type: 'target', id: 'saturn' } as const;
      const a = subjectSky(s, place('seoul'), new Date(iso), data);
      const b = subjectSky(s, place('tokyo'), new Date(iso), data);
      if (a.visibility === 'below' && b.visibility === 'below') r = placePair(s, 'seoul', 'tokyo', iso);
    }
    expect(r).not.toBeNull();
    const d = describeDifference(r!, data);
    expect(d.findings.height).toBeUndefined();
    expect(d.findings.visible).toBe('neitherUp');
  });
});

describe('고칠 차례 B: 확대했을 때 한눈에 들어오는가 문장', () => {
  const FITS_A = '쌍안경에서는 한눈에 다 들어오고, 203mm에서는 일부만 보여.';
  test('확대 1 에서는 그대로, 4·16 에서는 "확대하기 전에는 " 이 앞에 붙는다. 판정(findings)은 같다', () => {
    const z1 = describeDifference(equipmentPair('pleiades', BINO, S203_X, T_SAT, 1), data);
    expect(texts(z1)[1]).toBe(FITS_A);
    for (const zoom of [4, 16] as const) {
      const z = describeDifference(equipmentPair('pleiades', BINO, S203_X, T_SAT, zoom), data);
      expect(z.findings.fits).toBe('fitsOnlyA');
      expect(z.findings.fits).toBe(z1.findings.fits);
      expect(texts(z)[1]).toBe(`확대하기 전에는 ${FITS_A}`);
      expect(z.lines[1].basis).toBe(z1.lines[1].basis);
    }
    const z16 = describeDifference(equipmentPair('pleiades', BINO, S203_X, T_SAT, 16), data);
    expect(texts(z16)).toEqual(['두 장비 모두 관측창보다 커.', `확대하기 전에는 ${FITS_A}`]);
  });

  test('두 장비 모두 들어오는 경우도 확대하면 앞에 붙는다', () => {
    const z1 = describeDifference(equipmentPair('m13', BINO, S203_25, '2026-07-01T14:00:00.000Z', 1), data);
    expect(texts(z1)).toContain('두 장비 모두 한눈에 다 들어와.');
    const z4 = describeDifference(equipmentPair('m13', BINO, S203_25, '2026-07-01T14:00:00.000Z', 4), data);
    expect(texts(z4)).toContain('확대하기 전에는 두 장비 모두 한눈에 다 들어와.');
    expect(z4.findings.fits).toBe('fitsBoth');
  });
});
