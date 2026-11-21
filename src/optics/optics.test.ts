import { describe, expect, test } from 'vitest';
import { NAKED_EYE, SCOPES, allEquipment, eyepiecesFor, type Equipment } from './equipment';
import { opticsOf, overMagnifiedBy, sizeInField } from './optics';

const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const scopeEq = (scopeId: string, focalMm: number): Equipment => {
  const ep = eyepiecesFor(scopeId).find((e) => e.focalMm === focalMm)!;
  return { kind: 'scope', scopeId, eyepieceId: ep.id };
};
const XCEL = (scopeId: string) => scopeEq(scopeId, 9);
const o = (e: Equipment) => opticsOf(e);

describe('배율과 사출동공', () => {
  test('배율', () => {
    expect(o(scopeEq('astromaster-70az', 20)).magnification).toBeCloseTo(45, 2);
    expect(o(scopeEq('astromaster-70az', 10)).magnification).toBeCloseTo(90, 2);
    expect(o(XCEL('astromaster-70az')).magnification).toBeCloseTo(100, 2);
    expect(o(scopeEq('starsense-130', 25)).magnification).toBeCloseTo(26, 2);
    expect(o(scopeEq('starsense-130', 10)).magnification).toBeCloseTo(65, 2);
    expect(o(XCEL('starsense-130')).magnification).toBeCloseTo(72.22, 2);
    expect(o(scopeEq('starsense-8', 25)).magnification).toBeCloseTo(48, 2);
    expect(o(XCEL('starsense-8')).magnification).toBeCloseTo(133.33, 2);
    expect(o(scopeEq('nexstar-5se', 25)).magnification).toBeCloseTo(50, 2);
    expect(o(XCEL('nexstar-5se')).magnification).toBeCloseTo(138.89, 2);
    expect(o(BINO).magnification).toBe(7);
    expect(o(NAKED_EYE).magnification).toBe(1);
  });
  test('사출동공', () => {
    expect(o(scopeEq('astromaster-70az', 20)).exitPupilMm).toBeCloseTo(1.556, 3);
    expect(o(BINO).exitPupilMm).toBeCloseTo(7.143, 3);
  });
});

describe('집광력, 분해능, 한계 등급', () => {
  const at = (id: string) => o(defaultOf(id));
  const defaultOf = (id: string): Equipment => ({ kind: 'scope', scopeId: id, eyepieceId: eyepiecesFor(id)[0].id });
  test('집광력', () => {
    expect(o(BINO).lightGrasp).toBeCloseTo(51.0, 1);
    expect(at('astromaster-70az').lightGrasp).toBeCloseTo(100, 1);
    expect(at('nexstar-5se').lightGrasp).toBeCloseTo(318.9, 1);
    expect(at('starsense-130').lightGrasp).toBeCloseTo(344.9, 1);
    expect(at('starsense-8').lightGrasp).toBeCloseTo(841, 1);
    expect(o(NAKED_EYE).lightGrasp).toBe(1);
  });
  test('분해능', () => {
    expect(at('astromaster-70az').resolutionArcsec).toBeCloseTo(1.971, 3);
    expect(at('starsense-130').resolutionArcsec).toBeCloseTo(1.062, 3);
    expect(at('starsense-8').resolutionArcsec).toBeCloseTo(0.68, 3);
  });
  test('한계 등급', () => {
    expect(o(BINO).limitingMag).toBeCloseTo(10.99, 2);
    expect(at('astromaster-70az').limitingMag).toBeCloseTo(11.73, 2);
    expect(at('nexstar-5se').limitingMag).toBeCloseTo(12.98, 2);
    expect(at('starsense-130').limitingMag).toBeCloseTo(13.07, 2);
    expect(at('starsense-8').limitingMag).toBeCloseTo(14.04, 2);
    expect(o(NAKED_EYE).limitingMag).toBe(6.5);
  });
});

describe('실제 시야', () => {
  test('근거와 값', () => {
    const a = o(scopeEq('astromaster-70az', 20));
    expect(a.trueFovDeg).toBeCloseTo(1.111, 3);
    expect(a.trueFovBasis).toBe('assumed');
    const x = o(XCEL('astromaster-70az'));
    expect(x.trueFovDeg).toBeCloseTo(0.6048, 3);
    expect(x.trueFovBasis).toBe('calculated');
    expect(o(BINO)).toMatchObject({ trueFovDeg: 6.6, trueFovBasis: 'cited' });
    expect(o(NAKED_EYE)).toMatchObject({ trueFovDeg: 60, trueFovBasis: 'assumed' });
  });
  test('시야 조리개 식과 겉보기 시야 식이 2% 이내로 같다 (설계 13절)', () => {
    for (const s of SCOPES) {
      const r = o(XCEL(s.id));
      const byApparent = 60 / r.magnification;
      expect(Math.abs(r.trueFovDeg - byApparent) / byApparent).toBeLessThan(0.02);
    }
    expect(o(XCEL('astromaster-70az')).trueFovDeg).toBeCloseTo(0.6048, 3);
    expect(60 / o(XCEL('astromaster-70az')).magnification).toBeCloseTo(0.6, 3);
    expect(o(XCEL('starsense-130')).trueFovDeg).toBeCloseTo(0.8375, 3);
    expect(60 / o(XCEL('starsense-130')).magnification).toBeCloseTo(0.8308, 3);
  });
});

describe('맨눈의 관례값', () => {
  test('구경 7, 사출동공 7, 집광력 1, 분해능과 가장 작은 세부 120', () => {
    const r = o(NAKED_EYE);
    expect(r.apertureMm).toBe(7);
    expect(r.exitPupilMm).toBe(7);
    expect(r.lightGrasp).toBe(1);
    expect(r.resolutionArcsec).toBe(120);
    expect(r.smallestDetailArcsec).toBe(120);
  });
});

describe('가장 작은 세부 (R4)', () => {
  test('값', () => {
    expect(o(NAKED_EYE).smallestDetailArcsec).toBeCloseTo(120, 6);
    expect(o(BINO).smallestDetailArcsec).toBeCloseTo(17.14, 2);
    expect(o(scopeEq('astromaster-70az', 20)).smallestDetailArcsec).toBeCloseTo(2.667, 3);
    expect(o(XCEL('starsense-8')).smallestDetailArcsec).toBeCloseTo(0.9, 3);
  });
});

describe('최대 유효 배율', () => {
  test('70mm는 140, 12가지 모두 넘지 않는다', () => {
    expect(o(scopeEq('astromaster-70az', 20)).maxUsefulMagnification).toBe(140);
    expect(o(NAKED_EYE).maxUsefulMagnification).toBe(1);
    for (const e of allEquipment()) expect(o(e).overMagnified).toBe(false);
  });
  test('가짜 조합(50mm, 150배)은 넘는다', () => {
    expect(overMagnifiedBy(50, 150)).toBe(true);
    expect(overMagnifiedBy(50, 100)).toBe(false);
  });
});

describe('제조사 스펙표와 대조 (설계 13절)', () => {
  test('makerSpec이 있는 망원경마다 집광력 2%, 분해능 5% 이내', () => {
    let n = 0;
    for (const s of SCOPES) {
      const r = o({ kind: 'scope', scopeId: s.id, eyepieceId: eyepiecesFor(s.id)[0].id });
      const m = s.makerSpec;
      if (!m) continue;
      n += 1;
      // 5SE의 스펙표 집광력(329)은 구경 127 mm 기준이라 아래에서 따로 단언한다.
      if (m.lightGrasp !== undefined && s.id !== 'nexstar-5se') {
        expect(Math.abs(r.lightGrasp - m.lightGrasp) / m.lightGrasp).toBeLessThan(0.02);
      }
      if (m.resolutionArcsec !== undefined) {
        expect(Math.abs(r.resolutionArcsec - m.resolutionArcsec) / m.resolutionArcsec).toBeLessThan(0.05);
      }
      // 최고 유효 배율: 스펙표(165, 307, 480, 295)는 구경 × 2(140, 260, 406, 250)와 다르다. 단언하지 않는다.
      // 차이는 보고서 참조.
    }
    expect(n).toBe(4);
  });
  test('5SE 스펙표 집광력 329는 127 mm 기준이라 125 mm 계산값과 3% 넘게 다르다 (조사 문서 4절)', () => {
    const s = SCOPES.find((x) => x.id === 'nexstar-5se')!;
    const r = o({ kind: 'scope', scopeId: s.id, eyepieceId: eyepiecesFor(s.id)[0].id });
    expect(s.makerSpec?.lightGrasp).toBe(329);
    expect(Math.abs(r.lightGrasp - 329) / 329).toBeGreaterThan(0.03);
    expect(Math.abs((127 / 7) ** 2 - 329) / 329).toBeLessThan(0.01);
  });
});

describe('상의 방향 (R20)', () => {
  test('방향', () => {
    expect(o(NAKED_EYE).orientation).toBe('upright');
    expect(o(BINO).orientation).toBe('upright');
    expect(o(scopeEq('astromaster-70az', 20)).orientation).toBe('upright');
    expect(o(scopeEq('nexstar-5se', 25)).orientation).toBe('mirrored');
    expect(o(scopeEq('starsense-130', 25)).orientation).toBe('rotated180');
    expect(o(scopeEq('starsense-8', 25)).orientation).toBe('rotated180');
  });
});

describe('크기 식 (설계 7절)', () => {
  test('각지름 ÷ 시야', () => {
    expect(sizeInField(0.5, 1)).toBe(0.5);
    expect(sizeInField(0.5, 0.5)).toBe(1);
    expect(sizeInField(1, 0.5)).toBe(2);
  });
});

describe('값마다의 근거 (전체 검토 고침 4): 가정한 입력에서 나온 값은 그보다 강한 근거를 갖지 않는다', () => {
  test('맨눈: 동공 7mm(가정)에서 나온 구경·사출동공·집광력과 시력 120″(가정)에서 나온 분해능·가장 작은 세부·한계 등급은 가정', () => {
    expect(o(NAKED_EYE).bases).toEqual({
      magnification: 'calculated', aperture: 'assumed', exitPupil: 'assumed', lightGrasp: 'assumed', resolution: 'assumed',
      smallestDetail: 'assumed', limitingMag: 'assumed', maxUsefulMagnification: 'derived', orientation: 'derived',
    });
  });
  test('쌍안경: 배율과 구경은 제조사 값(출처 있음), 집광력은 가정한 동공으로 나눈 근사', () => {
    expect(o(BINO).bases).toEqual({
      magnification: 'cited', aperture: 'cited', exitPupil: 'calculated', lightGrasp: 'derived', resolution: 'calculated',
      smallestDetail: 'derived', limitingMag: 'derived', maxUsefulMagnification: 'derived', orientation: 'derived',
    });
  });
  test('망원경: 배율은 두 초점거리의 계산, 구경은 출처 있음, 집광력은 근사', () => {
    for (const e of allEquipment().filter((x) => x.kind === 'scope')) {
      expect(o(e).bases, JSON.stringify(e)).toEqual({
        magnification: 'calculated', aperture: 'cited', exitPupil: 'calculated', lightGrasp: 'derived', resolution: 'calculated',
        smallestDetail: 'derived', limitingMag: 'derived', maxUsefulMagnification: 'derived', orientation: 'derived',
      });
    }
  });
  test('값은 그대로다(근거만 붙었다)', () => {
    expect(o(NAKED_EYE)).toMatchObject({ exitPupilMm: 7, lightGrasp: 1, resolutionArcsec: 120, limitingMag: 6.5 });
    expect(o(BINO).lightGrasp).toBeCloseTo(51.02, 2);
  });
});
