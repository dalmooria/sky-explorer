// 별자리가 그 장소·순간의 하늘 어디에 있는지, 얼마나 떠 있는지, 얼마나 기울었는지. 화면이 없는 순수 모듈이다(three.js 를 쓰지 않는다).
import { starHorizontal } from '../astro/stars';
import type { Horizontal, Place } from '../astro/types';
import type { Constellation, SkyData, Star } from '../data/load';

export type Visibility = 'up' | 'partial' | 'below';

export interface ConstellationSky {
  iau: string;
  nameKo: string;
  /** 선에 든 서로 다른 별(고유운동 적용). byHip 에 없는 HIP 는 빠진다 */
  stars: { hip: number; h: Horizontal; mag: number }[];
  /** 두 끝이 모두 있는 선분 */
  segments: [Horizontal, Horizontal][];
  /** stars 의 단위 벡터 평균의 방향 (이름표의 자리와 같은 규칙) */
  centre: Horizontal;
  /** stars 가 모두 고도 0° 이상이면 up, 하나도 없으면 below */
  visibility: Visibility;
  /** 가운데에서 가장 밝은 별(등급이 같으면 HIP 가 작은 것)로 가는 방향이 천정 쪽과 이루는 각. 시계 방향, [0, 360). 별이 없으면 null.
   *  가운데 C 에서 잰 값이다: 시선이 C 를 가리킬 때(고도 [0°, 85°], `aimAtSubject`) 화면의 방향과 같고, 그 밖에서는 조금 다르다. */
  tiltDeg: number | null;
}

const DEG = Math.PI / 180;
/** 가운데가 천정에서 이만큼 안이면 "천정 쪽"이 정해지지 않아 기울기는 null. */
const ZENITH_GUARD_DEG = 0.5;
/** 가장 밝은 별이 가운데와 이보다 가까우면 방향이 없어 기울기는 null. */
const SAME_POINT_DEG = 1e-6;

let conversions = 0;
/** 별의 지평 좌표를 계산한 횟수. @internal 시험 전용(앱 코드는 쓰지 않는다). */
export function starConversionCount(): number {
  return conversions;
}

function horizontalOf(star: Star, place: Place, when: Date): Horizontal {
  conversions++;
  return starHorizontal(star, place, when);
}

/** (북, 동, 천정) 단위 벡터. */
function unit(h: Horizontal): [number, number, number] {
  const a = h.altDeg * DEG;
  const z = h.azDeg * DEG;
  return [Math.cos(a) * Math.cos(z), Math.cos(a) * Math.sin(z), Math.sin(a)];
}

/**
 * 가운데 C 에서 B 로 가는 방향이 "천정 쪽(고도가 느는 쪽)"과 이루는 각. 방위가 느는 쪽이 +(하늘을 마주 보면 시계 방향:
 * 지평선을 보고 서면 방위는 오른쪽으로 는다. 북반구에서 남쪽을 보면 서쪽이 오른쪽이다). [0, 360).
 * 지평 좌표를 고도 = 위도, 방위 = 경도로 본 구면 위의 처음 방위각 식:
 *   θ = atan2( sin ΔA · cos a_B,  cos a_C · sin a_B − sin a_C · cos a_B · cos ΔA ),  ΔA = A_B − A_C
 * C 가 천정에서 0.5° 안이거나 B 가 C 와 같은 점(1e-6° 안)이면 null.
 */
export function bearingFromUpDeg(c: Horizontal, b: Horizontal): number | null {
  if (c.altDeg > 90 - ZENITH_GUARD_DEG) return null;
  const u = unit(c);
  const v = unit(b);
  const cross = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  const sep = Math.atan2(cross, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / DEG;
  if (sep < SAME_POINT_DEG) return null;
  const aC = c.altDeg * DEG;
  const aB = b.altDeg * DEG;
  const dA = (b.azDeg - c.azDeg) * DEG;
  const y = Math.sin(dA) * Math.cos(aB);
  const x = Math.cos(aC) * Math.sin(aB) - Math.sin(aC) * Math.cos(aB) * Math.cos(dA);
  const deg = Math.atan2(y, x) / DEG;
  const r = ((deg % 360) + 360) % 360;
  return r >= 360 ? 0 : r;
}

function buildSky(c: Constellation, horizontalOfHip: (hip: number) => Horizontal | null, magOf: (hip: number) => number): ConstellationSky {
  const stars: ConstellationSky['stars'] = [];
  const seen = new Map<number, Horizontal | null>();
  const at = (hip: number): Horizontal | null => {
    if (seen.has(hip)) return seen.get(hip)!;
    const h = horizontalOfHip(hip);
    seen.set(hip, h);
    if (h) stars.push({ hip, h, mag: magOf(hip) });
    return h;
  };
  const segments: [Horizontal, Horizontal][] = [];
  for (const line of c.lines) {
    for (let i = 0; i < line.length; i++) {
      const b = at(line[i]);
      if (i === 0) continue;
      const a = seen.get(line[i - 1]) ?? null;
      if (a && b) segments.push([a, b]);
    }
  }

  if (stars.length === 0) {
    return { iau: c.iau, nameKo: c.nameKo, stars, segments, centre: { azDeg: 0, altDeg: -90 }, visibility: 'below', tiltDeg: null };
  }

  // 이름표(sky-scene 의 anchorDirection)와 같은 규칙: 서로 다른 별들의 단위 벡터를 더해 그 방향.
  // 장면은 J2000 에서 더한 뒤 회전하지만, 회전은 선형이라 지평 좌표에서 더해도 방향은 같다.
  const sum = [0, 0, 0];
  for (const s of stars) {
    const v = unit(s.h);
    sum[0] += v[0];
    sum[1] += v[1];
    sum[2] += v[2];
  }
  const n = Math.hypot(sum[0], sum[1], sum[2]);
  let centre: Horizontal;
  if (n < 1e-9) {
    centre = { ...stars[0].h };
  } else {
    centre = {
      azDeg: ((Math.atan2(sum[1], sum[0]) / DEG) % 360 + 360) % 360,
      altDeg: Math.asin(Math.max(-1, Math.min(1, sum[2] / n))) / DEG,
    };
    if (centre.azDeg >= 360) centre.azDeg = 0;
  }

  const up = stars.filter((s) => s.h.altDeg >= 0).length;
  const visibility: Visibility = up === stars.length ? 'up' : up === 0 ? 'below' : 'partial';

  let brightest = stars[0];
  for (const s of stars) {
    if (s.mag < brightest.mag || (s.mag === brightest.mag && s.hip < brightest.hip)) brightest = s;
  }
  const tiltDeg = bearingFromUpDeg(centre, brightest.h);

  return { iau: c.iau, nameKo: c.nameKo, stars, segments, centre, visibility, tiltDeg };
}

export function constellationSky(c: Constellation, data: Pick<SkyData, 'byHip'>, place: Place, when: Date): ConstellationSky {
  return buildSky(
    c,
    (hip) => {
      const star = data.byHip.get(hip);
      return star ? horizontalOf(star, place, when) : null;
    },
    (hip) => data.byHip.get(hip)!.mag,
  );
}

let memo: {
  byHip: SkyData['byHip'];
  constellations: readonly Constellation[];
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  ms: number;
  skies: readonly ConstellationSky[];
} | null = null;

/** 그 장소·순간의 88개. 같은 (장소, 순간)으로 다시 부르면 저장해 둔 것을 돌려준다(하나만 기억).
 *  여러 호출자가 같은 배열을 받으므로 배열과 각 원소를 얼려 둔다(얕게). 고치려면 복사해서 쓴다. */
export function allConstellationSkies(data: Pick<SkyData, 'byHip' | 'constellations'>, place: Place, when: Date): readonly ConstellationSky[] {
  const ms = when.getTime();
  if (
    memo &&
    memo.byHip === data.byHip &&
    memo.constellations === data.constellations &&
    memo.latDeg === place.latDeg &&
    memo.lonDeg === place.lonDeg &&
    memo.elevationM === place.elevationM &&
    memo.ms === ms
  ) {
    return memo.skies;
  }
  // 여러 별자리에 함께 든 별도 한 번만 계산한다.
  const shared = new Map<number, Horizontal | null>();
  const horizontalOfHip = (hip: number): Horizontal | null => {
    if (shared.has(hip)) return shared.get(hip)!;
    const star = data.byHip.get(hip);
    const h = star ? horizontalOf(star, place, when) : null;
    shared.set(hip, h);
    return h;
  };
  const skies = Object.freeze(data.constellations.map((c) => Object.freeze(buildSky(c, horizontalOfHip, (hip) => data.byHip.get(hip)!.mag))));
  memo = {
    byHip: data.byHip,
    constellations: data.constellations,
    latDeg: place.latDeg,
    lonDeg: place.lonDeg,
    elevationM: place.elevationM,
    ms,
    skies,
  };
  return skies;
}

/** 그 별이 선에 든 별자리의 IAU 약자. 두 별자리에 함께 든 별은 자료의 순서에서 먼저 나오는 별자리. 없으면 null. */
export function constellationOfHip(hip: number, constellations: readonly Constellation[]): string | null {
  for (const c of constellations) {
    for (const line of c.lines) if (line.includes(hip)) return c.iau;
  }
  return null;
}

const DIRECTIONS = ['북쪽', '북동쪽', '동쪽', '남동쪽', '남쪽', '남서쪽', '서쪽', '북서쪽'] as const;
/** 가운데가 이 고도 이상이면 방위가 뜻이 없어 "머리 위 가까이"라고 한다. */
const OVERHEAD_ALT_DEG = 80;

/** 방위는 8방(45° 칸의 가운데가 그 방위), 고도는 가운데의 고도로: 30° 미만 낮게, 60° 미만 그냥, 그 이상 높이. 80° 이상은 머리 위 가까이. */
export function positionSentence(sky: ConstellationSky): string {
  if (sky.visibility === 'below') return '지금은 땅 아래에 있어.';
  if (sky.visibility === 'partial') return '지금 일부만 땅 위에 있어.';
  const alt = sky.centre.altDeg;
  if (alt >= OVERHEAD_ALT_DEG) return '지금 머리 위 가까이에 떠 있어.';
  const az = ((sky.centre.azDeg % 360) + 360) % 360;
  const dir = DIRECTIONS[Math.round(az / 45) % 8];
  if (alt < 30) return `지금 ${dir} 하늘에 낮게 떠 있어.`;
  if (alt < 60) return `지금 ${dir} 하늘에 떠 있어.`;
  return `지금 ${dir} 하늘에 높이 떠 있어.`;
}
