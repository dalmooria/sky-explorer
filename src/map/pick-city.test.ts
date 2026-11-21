import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { PICK_RADIUS_PX, PICK_TIE_PX, pickCity } from './pick-city';
import { toMap, type MapRect } from './projection';

const rect: MapRect = { x: 0, y: 0, width: 360, height: 180 };
const place = (id: string) => PLACES.find((p) => p.id === id)!;
const at = (id: string) => {
  const p = place(id);
  return toMap(rect, p.latDeg, p.lonDeg);
};
const ids = (list: { id: string }[]) => list.map((p) => p.id);

describe('pickCity', () => {
  it('상수', () => {
    expect(PICK_RADIUS_PX).toBe(22);
    expect(PICK_TIE_PX).toBe(8);
  });

  it('바로 위: 서울만', () => {
    const s = at('seoul');
    expect(ids(pickCity(rect, PLACES, s.x, s.y))).toEqual(['seoul']);
  });

  it('사이: 서울에서 도쿄 쪽으로 5px', () => {
    const s = at('seoul');
    const t = at('tokyo');
    const d = Math.hypot(t.x - s.x, t.y - s.y);
    const x = s.x + ((t.x - s.x) * 5) / d;
    const y = s.y + ((t.y - s.y) * 5) / d;
    expect(Math.hypot(t.x - x, t.y - y)).toBeCloseTo(7.9, 1);
    expect(ids(pickCity(rect, PLACES, x, y))).toEqual(['seoul', 'tokyo']);
  });

  it('붙은 도시들은 각자 첫 항목', () => {
    for (const id of ['london', 'paris', 'rome', 'bangkok', 'singapore', 'istanbul', 'cairo']) {
      const p = at(id);
      expect(pickCity(rect, PLACES, p.x, p.y)[0].id).toBe(id);
    }
  });

  it('없음: 태평양 한가운데, 23px 떨어진 자리', () => {
    const p = toMap(rect, 0, -140);
    expect(pickCity(rect, PLACES, p.x, p.y)).toEqual([]);
    const s = at('seoul');
    expect(pickCity(rect, [place('seoul')], s.x + 23, s.y)).toEqual([]);
  });

  it('먼 도시: 트롬쇠와 우수아이아', () => {
    for (const id of ['tromso', 'ushuaia']) {
      const p = at(id);
      expect(ids(pickCity(rect, PLACES, p.x, p.y))).toEqual([id]);
    }
  });

  it('거리가 같으면 places의 순서', () => {
    const a = place('seoul');
    const b = { ...place('tokyo'), id: 'twin', latDeg: a.latDeg, lonDeg: a.lonDeg };
    const s = at('seoul');
    expect(ids(pickCity(rect, [b, a], s.x, s.y))).toEqual(['twin', 'seoul']);
  });
});
