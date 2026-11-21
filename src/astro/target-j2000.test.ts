import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { targetById } from '../targets/targets';
import { bodyState } from './bodies';
import { starHorizontal } from './stars';
import { j2000ToHorizontal, targetHorizontal, targetJ2000 } from './target-position';

const seoul = PLACES.find((p) => p.id === 'seoul')!;
const when = new Date('2026-11-20T12:00:00Z');

describe('targetJ2000', () => {
  test('달과 행성의 J2000 좌표를 세차를 넣어 지평 좌표로 옮기면 bodyState 의 방위·고도와 같다(bodyState 는 그 날짜의 적도에서 구한다)', () => {
    for (const id of ['moon', 'saturn', 'jupiter', 'venus']) {
      const t = targetById(id)!;
      const c = targetJ2000(t, seoul, when);
      const h = j2000ToHorizontal(seoul, when)(c.raHours, c.decDeg);
      const b = bodyState(t.body!, seoul, when).horizontal;
      expect(Math.abs(h.altDeg - b.altDeg), id).toBeLessThan(0.02);
      expect(Math.abs(((h.azDeg - b.azDeg + 540) % 360) - 180), id).toBeLessThan(0.02);
    }
  });
  test('고정 대상은 목록의 J2000 좌표, 이중성은 고유운동을 넣은 좌표', () => {
    expect(targetJ2000(targetById('lmc')!, seoul, when)).toEqual(targetById('lmc')!.position);
    const albireo = targetById('albireo')!;
    const c = targetJ2000(albireo, seoul, when);
    const h = j2000ToHorizontal(seoul, when)(c.raHours, c.decDeg);
    const want = starHorizontal(albireo.star!, seoul, when);
    expect(Math.abs(h.altDeg - want.altDeg)).toBeLessThan(1e-9);
    expect(targetHorizontal(albireo, seoul, when).altDeg).toBeCloseTo(want.altDeg, 9);
  });
});
