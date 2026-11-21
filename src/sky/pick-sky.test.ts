import { describe, expect, test } from 'vitest';
import type { Horizontal } from '../astro/types';
import type { ConstellationSky } from './constellation-geometry';
import { pickSky } from './pick-sky';

/** 시험용 투영: 방위 1° = 10px, 고도 1° = 10px (위가 작은 y). 방위는 [-180, 180) 로 접어 가운데가 0. */
const project = (h: Horizontal) => {
  const az = ((((h.azDeg + 180) % 360) + 360) % 360) - 180;
  return { x: az * 10, y: -h.altDeg * 10 };
};

function sky(iau: string, segments: [Horizontal, Horizontal][]): ConstellationSky {
  return { iau, nameKo: iau, stars: [], segments, centre: { azDeg: 0, altDeg: 10 }, visibility: 'up', tiltDeg: null };
}
const H = (azDeg: number, altDeg: number): Horizontal => ({ azDeg, altDeg });
const none = { namedStars: [], constellations: [] as ConstellationSky[] };

describe('pickSky: distance to a segment', () => {
  const line = sky('Tst', [[H(-10, 10), H(10, 10)]]); // y = -100, x from -100 to 100
  const s = { ...none, constellations: [line] };

  test('10px from the middle of a segment hits, 30px does not', () => {
    expect(pickSky({ x: 0, y: -90 }, project, s)).toEqual([{ type: 'constellation', iau: 'Tst' }]);
    expect(pickSky({ x: 0, y: -70 }, project, s)).toEqual([]);
  });

  test('10px beyond an end of the segment still hits (distance to the end point)', () => {
    expect(pickSky({ x: 110, y: -100 }, project, s)).toEqual([{ type: 'constellation', iau: 'Tst' }]);
    expect(pickSky({ x: 130, y: -100 }, project, s)).toEqual([]);
  });
});

describe('pickSky: the horizon', () => {
  test('a segment with both ends below the horizon is never hit', () => {
    const s = { ...none, constellations: [sky('Tst', [[H(-10, -5), H(10, -5)]])] };
    expect(pickSky({ x: 0, y: 50 }, project, s)).toEqual([]);
  });

  test('a segment with one end below is cut at altitude 0', () => {
    const s = { ...none, constellations: [sky('Tst', [[H(0, 10), H(0, -10)]])] }; // x = 0, y from -100 to +100; cut at y = 0
    expect(pickSky({ x: 0, y: -50 }, project, s)).toHaveLength(1);
    expect(pickSky({ x: 0, y: 10 }, project, s)).toHaveLength(1); // 10px under the cut end is still within reach
    expect(pickSky({ x: 0, y: 50 }, project, s)).toEqual([]);
  });

  test('the cut takes the short way round the azimuth wrap', () => {
    // 359° alt 10 -> 1° alt -10: the crossing is at azimuth 0° (not 180°), which the test projection puts at x = 0
    const s = { ...none, constellations: [sky('Tst', [[H(359, 10), H(1, -10)]])] };
    expect(pickSky({ x: 0, y: 0 }, project, s)).toEqual([{ type: 'constellation', iau: 'Tst' }]);
    expect(pickSky({ x: 1800, y: 0 }, project, s)).toEqual([]);
  });
});

describe('pickSky: viewport edge and the camera', () => {
  test('a projected end outside the viewport still counts (the unclipped projection); an end behind the camera skips the segment', () => {
    const line = sky('Tst', [[H(0, 10), H(60, 10)]]);
    expect(pickSky({ x: 100, y: -100 }, project, { ...none, constellations: [line] })).toHaveLength(1);
    const behind = (h: Horizontal) => (h.azDeg === 60 ? null : project(h));
    expect(pickSky({ x: 100, y: -100 }, behind, { ...none, constellations: [line] })).toEqual([]);
  });
});

describe('pickSky: order', () => {
  const line = sky('Tst', [[H(-10, 10), H(10, 10)]]);

  test('a named star within 22px comes first; a line more than 8px further than it is left out', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 11.5) }], constellations: [line] }; // tap at y = -115: star 0px, line 15px away
    expect(pickSky({ x: 0, y: -115 }, project, s)).toEqual([{ type: 'star', id: 7 }]);
  });

  test('a line nearer than the star still lists the star first, and the line as a further candidate', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 11) }], constellations: [line] }; // star 10px, line 0px
    expect(pickSky({ x: 0, y: -100 }, project, s)).toEqual([
      { type: 'star', id: 7 },
      { type: 'constellation', iau: 'Tst' },
    ]);
  });

  test('a line 8px or less further than the nearest star is a further candidate; 9px is not', () => {
    const near = { namedStars: [{ id: 7, h: H(0, 10) }], constellations: [sky('Tst', [[H(-10, 10.7), H(10, 10.7)]])] }; // star 0px, line 7px
    expect(pickSky({ x: 0, y: -100 }, project, near)).toHaveLength(2);
    const far = { namedStars: [{ id: 7, h: H(0, 10) }], constellations: [sky('Tst', [[H(-10, 10.9), H(10, 10.9)]])] }; // line 9px
    expect(pickSky({ x: 0, y: -100 }, project, far)).toEqual([{ type: 'star', id: 7 }]);
  });

  test('stars below the horizon are not hit', () => {
    expect(pickSky({ x: 0, y: 5 }, project, { ...none, namedStars: [{ id: 1, h: H(0, -0.5) }] })).toEqual([]);
  });

  test('without a star the nearest line comes first and lines within 8px of it follow', () => {
    const a = sky('Aaa', [[H(-10, 10), H(10, 10)]]);
    const b = sky('Bbb', [[H(-10, 10.5), H(10, 10.5)]]); // 5px further up
    const c = sky('Ccc', [[H(-10, 12), H(10, 12)]]); // 20px further: not a tie
    expect(pickSky({ x: 0, y: -100 }, project, { ...none, constellations: [c, b, a] })).toEqual([
      { type: 'constellation', iau: 'Aaa' },
      { type: 'constellation', iau: 'Bbb' },
    ]);
  });

  test('at most 4 hits, no duplicates', () => {
    const many = Array.from({ length: 7 }, (_, i) => sky(`C${i}`, [[H(-10, 10 + i * 0.01), H(10, 10 + i * 0.01)]]));
    const hits = pickSky({ x: 0, y: -100 }, project, { ...none, constellations: many });
    expect(hits).toHaveLength(4);
    expect(new Set(hits.map((h) => JSON.stringify(h))).size).toBe(4);
  });
});

describe('pickSky: a line star is its own answer (ruling)', () => {
  const own = sky('Own', [[H(-10, 10), H(10, 10)]]);
  const other = sky('Oth', [[H(-10, 10.4), H(10, 10.4)]]); // 4px above the star's line

  test('a tap exactly on a line star gives only the star', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 10), lineOf: 'Own' }], constellations: [own] };
    expect(pickSky({ x: 0, y: -100 }, project, s)).toEqual([{ type: 'star', id: 7 }]);
  });

  test('another constellation within 8px is still a candidate next to the line star', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 10), lineOf: 'Own' }], constellations: [own, other] };
    expect(pickSky({ x: 0, y: -100 }, project, s)).toEqual([
      { type: 'star', id: 7 },
      { type: 'constellation', iau: 'Oth' },
    ]);
  });

  test('8 to 22px from a line star, its own line within the tie distance is a candidate again', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 11.5), lineOf: 'Own' }], constellations: [own] }; // star 15px from the tap, line 0px
    expect(pickSky({ x: 0, y: -100 }, project, s)).toEqual([
      { type: 'star', id: 7 },
      { type: 'constellation', iau: 'Own' },
    ]);
    const near = { namedStars: [{ id: 7, h: H(0, 10.8), lineOf: 'Own' }], constellations: [own] }; // 8px: still the star alone
    expect(pickSky({ x: 0, y: -100 }, project, near)).toEqual([{ type: 'star', id: 7 }]);
  });

  test('the middle of a line with no star within 22px gives only the constellation', () => {
    const s = { namedStars: [{ id: 7, h: H(0, 10), lineOf: 'Own' }], constellations: [own] };
    expect(pickSky({ x: 80, y: -100 }, project, s)).toEqual([{ type: 'constellation', iau: 'Own' }]);
  });
});

describe('pickSky: a constellation whose whole line lies within 8px of its own named stars (ruling)', () => {
  // 14px 한 선분, 두 끝이 모두 이름 있는 선의 별: 선의 모든 점이 어느 별에서 8px 안이다
  const short = sky('Cmp', [[H(0, 10), H(1.4, 10)]]);
  const both = [{ id: 1, h: H(0, 10), lineOf: 'Cmp' }, { id: 2, h: H(1.4, 10), lineOf: 'Cmp' }];

  test('a tap anywhere on its line (or on its star) also offers the constellation, after the star', () => {
    for (const x of [0, 3.5, 7, 10.5, 14]) {
      const hits = pickSky({ x, y: -100 }, project, { namedStars: both, constellations: [short] });
      expect(hits[0].type).toBe('star');
      expect(hits).toContainEqual({ type: 'constellation', iau: 'Cmp' });
    }
  });

  test('one end not a named star: points near that end are farther than 8px from every own named star, so the old rule stays', () => {
    const one = [{ id: 1, h: H(0, 10), lineOf: 'Cmp' }];
    const long = sky('Cmp', [[H(0, 10), H(2, 10)]]); // 20px: the far end is 20px from the star
    expect(pickSky({ x: 0, y: -100 }, project, { namedStars: one, constellations: [long] })).toEqual([{ type: 'star', id: 1 }]);
  });

  test('a long line stays star-only at its star even if another of its segments is short', () => {
    const mixed = sky('Cmp', [[H(0, 10), H(1.4, 10)], [H(1.4, 10), H(20, 10)]]);
    expect(pickSky({ x: 0, y: -100 }, project, { namedStars: both, constellations: [mixed] })).toEqual([{ type: 'star', id: 1 }]);
  });

  test('only the on-screen part counts when the screen size is given', () => {
    // 긴 선이지만 화면(0..30 × -200..0) 안의 부분은 두 별의 8px 안뿐이다
    const mixed = sky('Cmp', [[H(0, 10), H(1.4, 10)], [H(1.4, 10), H(20, 10)]]);
    const screenRight = { width: 18, height: 200 };
    const shifted = (h: Horizontal) => {
      const p = project(h);
      return { x: p.x, y: p.y + 200 };
    };
    expect(pickSky({ x: 0, y: 100 }, shifted, { namedStars: both, constellations: [mixed] })).toEqual([{ type: 'star', id: 1 }]);
    expect(pickSky({ x: 0, y: 100 }, shifted, { namedStars: both, constellations: [mixed] }, screenRight)).toContainEqual({ type: 'constellation', iau: 'Cmp' });
  });
});
