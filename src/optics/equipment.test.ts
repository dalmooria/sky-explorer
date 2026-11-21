import { describe, expect, test } from 'vitest';
import type { Equipment } from './equipment';
import {
  BINOCULARS, EYEPIECES, NAKED_EYE, SCOPES, allEquipment, defaultEquipmentFor, equipmentLabel,
  equipmentShortLabel, eyepiecesFor, isValidEquipment,
} from './equipment';

const scope = (id: string) => SCOPES.find((s) => s.id === id)!;

describe('장비 목록 (설계 9절)', () => {
  test('쌍안경 1종', () => {
    expect(BINOCULARS).toHaveLength(1);
    const b = BINOCULARS[0];
    expect([b.apertureMm, b.magnification, b.trueFovDeg]).toEqual([50, 7, 6.6]);
  });
  test('망원경 4종의 구경과 초점거리', () => {
    expect(SCOPES.map((s) => [s.id, s.kind, s.apertureMm, s.focalMm])).toEqual([
      ['astromaster-70az', 'refractor', 70, 900],
      ['starsense-130', 'newtonian', 130, 650],
      ['starsense-8', 'newtonian', 203, 1200],
      ['nexstar-5se', 'sct', 125, 1250],
    ]);
  });
  test('동봉 접안렌즈', () => {
    const bundled = (id: string) =>
      scope(id).bundledEyepieceIds.map((e) => EYEPIECES.find((x) => x.id === e)!.focalMm);
    expect(bundled('astromaster-70az')).toEqual([20, 10]);
    expect(bundled('starsense-130')).toEqual([25, 10]);
    expect(bundled('starsense-8')).toEqual([25]);
    expect(bundled('nexstar-5se')).toEqual([25]);
  });
  test('모든 항목에 https 출처와 확인일이 있다', () => {
    for (const x of [...EYEPIECES, ...SCOPES, ...BINOCULARS]) {
      expect(x.sourceUrl.startsWith('https://')).toBe(true);
      expect(x.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  test('id는 겹치지 않는다', () => {
    const ids = [...EYEPIECES, ...SCOPES, ...BINOCULARS].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('조합', () => {
  test('allEquipment는 12가지', () => {
    const all = allEquipment();
    expect(all).toHaveLength(12);
    expect(all.filter((e) => e.kind === 'eye')).toHaveLength(1);
    expect(all.filter((e) => e.kind === 'binocular')).toHaveLength(1);
    expect(all.filter((e) => e.kind === 'scope')).toHaveLength(10);
    expect(all.every(isValidEquipment)).toBe(true);
  });
  test('eyepiecesFor: 동봉(저배율 먼저) 다음 공용 X-Cel', () => {
    expect(eyepiecesFor('astromaster-70az').map((e) => e.nameKo)).toEqual(['20mm', '10mm', 'X-Cel LX 9mm']);
    expect(eyepiecesFor('starsense-8').map((e) => e.nameKo)).toEqual(['25mm', 'X-Cel LX 9mm']);
    expect(eyepiecesFor('없는 것')).toEqual([]);
  });
  test('defaultEquipmentFor는 동봉 저배율', () => {
    expect(defaultEquipmentFor('astromaster-70az')).toEqual({
      kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: eyepiecesFor('astromaster-70az')[0].id,
    });
    expect(equipmentLabel(defaultEquipmentFor('astromaster-70az'))).toBe('70mm 굴절 망원경 · 20mm');
  });
});

describe('가정 표시 (R2)', () => {
  test('동봉 접안렌즈는 50° 가정, X-Cel LX 9mm는 60° 스펙', () => {
    const xcel = EYEPIECES.filter((e) => e.nameKo === 'X-Cel LX 9mm');
    expect(xcel).toHaveLength(1);
    expect(xcel[0]).toMatchObject({ apparentFovDeg: 60, apparentFovAssumed: false, fieldStopMm: 9.5, focalMm: 9 });
    for (const e of EYEPIECES.filter((x) => x.nameKo !== 'X-Cel LX 9mm')) {
      expect(e.apparentFovDeg).toBe(50);
      expect(e.apparentFovAssumed).toBe(true);
    }
  });
});

describe('이름표 (R11)', () => {
  test('긴 이름과 짧은 이름', () => {
    expect(equipmentLabel(NAKED_EYE)).toBe('맨눈');
    expect(equipmentLabel({ kind: 'binocular', binocularId: 'cometron-7x50' })).toBe('쌍안경 7x50');
    expect(SCOPES.map((s) => s.nameKo)).toEqual([
      '70mm 굴절 망원경', '130mm 반사 망원경', '203mm 반사 망원경', '125mm 복합 망원경',
    ]);
    expect(equipmentShortLabel(NAKED_EYE)).toBe('맨눈');
    expect(equipmentShortLabel({ kind: 'binocular', binocularId: 'cometron-7x50' })).toBe('쌍안경');
    expect(equipmentShortLabel(defaultEquipmentFor('starsense-130'))).toBe('130mm');
  });
});

describe('깨진 장비의 이름표', () => {
  test('isValidEquipment가 거르는 값은 맨눈으로 표시한다', () => {
    const bad = [
      { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'astromaster-10mm' },
      { kind: 'scope', scopeId: '없음', eyepieceId: 'x' },
      { kind: 'binocular', binocularId: '없음' },
    ] as unknown as Equipment[];
    for (const e of bad) {
      expect(equipmentLabel(e)).toBe('맨눈');
      expect(equipmentShortLabel(e)).toBe('맨눈');
    }
  });
});

describe('isValidEquipment', () => {
  test('걸러내는 경우', () => {
    expect(isValidEquipment(NAKED_EYE)).toBe(true);
    expect(isValidEquipment(null)).toBe(false);
    expect(isValidEquipment('eye')).toBe(false);
    expect(isValidEquipment({ kind: 'telescope' })).toBe(false);
    expect(isValidEquipment({ kind: 'binocular', binocularId: '없음' })).toBe(false);
    expect(isValidEquipment({ kind: 'scope', scopeId: '없음', eyepieceId: 'x' })).toBe(false);
    expect(isValidEquipment({ kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'astromaster-10mm' })).toBe(false);
    expect(isValidEquipment({ kind: 'scope', scopeId: 5, eyepieceId: 7 })).toBe(false);
    expect(isValidEquipment({ kind: 'scope', scopeId: 'starsense-8' })).toBe(false);
  });
});
