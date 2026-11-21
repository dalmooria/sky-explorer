import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { canonicalTimeZone, sameLocation, samePlace, sameTimeZone } from './same-place';

const DELHI = PLACES.find((p) => p.id === 'newdelhi')!;

describe('same place', () => {
  test('두 철자의 같은 시간대는 같다(런타임이 어느 철자를 좋아하든)', () => {
    expect(sameTimeZone('Asia/Kolkata', 'Asia/Calcutta')).toBe(true);
    expect(sameTimeZone('America/Argentina/Buenos_Aires', 'America/Buenos_Aires')).toBe(true);
    expect(sameTimeZone('Asia/Seoul', 'Asia/Tokyo')).toBe(false);
    expect(canonicalTimeZone('Asia/Kolkata')).toBe(canonicalTimeZone('Asia/Calcutta'));
    expect(canonicalTimeZone('Not/AZone')).toBeNull();
    expect(sameTimeZone('Not/AZone', 'Not/AZone')).toBe(false);
  });
  test('samePlace 는 여섯 필드를 보고 시간대는 표준 이름으로 견준다', () => {
    const other = { ...DELHI, timeZone: DELHI.timeZone === 'Asia/Kolkata' ? 'Asia/Calcutta' : 'Asia/Kolkata' };
    expect(samePlace(DELHI, other)).toBe(true);
    expect(samePlace(DELHI, { ...DELHI, nameKo: '다른' })).toBe(false);
    expect(samePlace(DELHI, { ...DELHI, id: 'x' })).toBe(false);
    expect(samePlace(DELHI, { ...DELHI, elevationM: DELHI.elevationM + 1 })).toBe(false);
    expect(samePlace(DELHI, { ...DELHI, latDeg: DELHI.latDeg + 0.1 })).toBe(false);
    expect(samePlace(DELHI, { ...DELHI, lonDeg: DELHI.lonDeg + 0.1 })).toBe(false);
    expect(samePlace(DELHI, { ...DELHI, timeZone: 'Asia/Dhaka' })).toBe(false);
  });
  test('sameLocation 은 위도·경도·시간대만 본다(비교 규칙)', () => {
    expect(sameLocation(DELHI, { ...DELHI, id: 'x', nameKo: '다른', elevationM: 0, timeZone: 'Asia/Calcutta' })).toBe(true);
    expect(sameLocation(DELHI, { ...DELHI, latDeg: 0 })).toBe(false);
  });
});
