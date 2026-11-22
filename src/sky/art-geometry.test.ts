import { describe, expect, test } from 'vitest';
import shippedArt from '../../public/data/constellation-art.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import type { Star } from '../data/load';
import { parseArtData, type ArtItem } from './art-data';
import artDataSrc from './art-data.ts?raw';
import { artMesh, gridForRadius, j2000Dir, placeArt, type ArtPlacement, type Vec3 } from './art-geometry';
import artGeometrySrc from './art-geometry.ts?raw';
// 테스트에서만 하늘 층의 별 벡터와 비교한다(star-field 는 three 를 들인다).
import { starVectors } from './star-field';

const RAD = 180 / Math.PI;
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const angleDeg = (a: Vec3, b: Vec3): number => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) * RAD;
const apply = (m: number[], u: number, v: number): Vec3 => [
  m[0] * u + m[1] * v + m[2],
  m[3] * u + m[4] * v + m[5],
  m[6] * u + m[7] * v + m[8],
];

const data = parseArtData(shippedArt);
if (!data) throw new Error('shipped constellation-art.v1.json did not parse');
const items = data.items;
const placements = new Map<string, ArtPlacement>();
for (const it of items) {
  const p = placeArt(it);
  if (p) placements.set(it.iau, p);
}
const placed = (iau: string): ArtPlacement => {
  const p = placements.get(iau);
  if (!p) throw new Error(`not placed: ${iau}`);
  return p;
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const base = (): Record<string, unknown> & { items: Record<string, unknown>[] } =>
  clone(shippedArt) as unknown as Record<string, unknown> & { items: Record<string, unknown>[] };

describe('parseArtData', () => {
  test('reads the shipped file: 76 items and the excluded count only', () => {
    expect(items.length).toBe(76);
    expect(data.excludedCount).toBe(shippedArt.excluded.length);
    expect(Object.keys(data).sort()).toEqual(['excludedCount', 'items']);
    for (const it of items) {
      expect(Object.keys(it).sort()).toEqual(['anchors', 'file', 'iau', 'pixel']);
      for (const a of it.anchors) expect(Object.keys(a).sort()).toEqual(['decDeg', 'hip', 'raDeg', 'u', 'v']);
    }
  });

  test('returns a fresh copy that does not share objects with the input', () => {
    const raw = base();
    const out = parseArtData(raw);
    expect(out).not.toBeNull();
    (raw.items[0].anchors as Record<string, unknown>[])[0].u = 99;
    (raw.items[0] as Record<string, unknown>).file = 'x.webp';
    expect(out!.items[0].anchors[0].u).toBe(shippedArt.items[0].anchors[0].u);
    expect(out!.items[0].file).toBe(shippedArt.items[0].file);
  });

  test('extra fields on items and anchors are dropped', () => {
    const raw = base();
    (raw.items[0] as Record<string, unknown>).evil = 'x';
    ((raw.items[0].anchors as Record<string, unknown>[])[0] as Record<string, unknown>).name = 'y';
    const out = parseArtData(raw)!;
    expect(Object.keys(out.items[0]).sort()).toEqual(['anchors', 'file', 'iau', 'pixel']);
    expect(Object.keys(out.items[0].anchors[0]).sort()).toEqual(['decDeg', 'hip', 'raDeg', 'u', 'v']);
  });

  test('excludedCount is 0 when excluded is missing', () => {
    const raw = base();
    delete raw.excluded;
    expect(parseArtData(raw)!.excludedCount).toBe(0);
  });

  const mutate = (f: (raw: ReturnType<typeof base>) => void): unknown => {
    const raw = base();
    f(raw);
    return raw;
  };
  const item0 = (r: ReturnType<typeof base>) => r.items[0] as Record<string, unknown>;
  const anchor0 = (r: ReturnType<typeof base>) => (r.items[0].anchors as Record<string, unknown>[])[0];
  const bad: [string, unknown][] = [
    ['null', null],
    ['string', 'x'],
    ['array', []],
    ['wrong version', mutate((r) => (r.v = 2))],
    ['items not array', mutate((r) => (r.items = {} as never))],
    ['item null', mutate((r) => (r.items[0] = null as never))],
    ['iau too short', mutate((r) => (item0(r).iau = 'A'))],
    ['iau too long', mutate((r) => (item0(r).iau = 'Abcde'))],
    ['iau not letters', mutate((r) => (item0(r).iau = 'A1'))],
    ['file with path', mutate((r) => (item0(r).file = '../aquila.webp'))],
    ['file with slash', mutate((r) => (item0(r).file = 'a/aquila.webp'))],
    ['file upper case', mutate((r) => (item0(r).file = 'Aquila.webp'))],
    ['file not webp', mutate((r) => (item0(r).file = 'aquila.png'))],
    ['file url', mutate((r) => (item0(r).file = 'https://x/aquila.webp'))],
    ['file missing', mutate((r) => delete item0(r).file)],
    ['pixel not pair', mutate((r) => (item0(r).pixel = [512]))],
    ['pixel zero', mutate((r) => (item0(r).pixel = [0, 512]))],
    ['pixel fraction', mutate((r) => (item0(r).pixel = [512.5, 512]))],
    ['pixel too big', mutate((r) => (item0(r).pixel = [4097, 512]))],
    ['two anchors', mutate((r) => (item0(r).anchors = (item0(r).anchors as unknown[]).slice(0, 2)))],
    ['four anchors', mutate((r) => (item0(r).anchors = [...(item0(r).anchors as unknown[]), anchor0(r)]))],
    ['anchor u NaN', mutate((r) => (anchor0(r).u = NaN))],
    ['anchor u string', mutate((r) => (anchor0(r).u = '0.5'))],
    ['anchor u far outside', mutate((r) => (anchor0(r).u = 1.6))],
    ['anchor v far outside', mutate((r) => (anchor0(r).v = -0.6))],
    ['anchor hip fraction', mutate((r) => (anchor0(r).hip = 1.5))],
    ['anchor hip zero', mutate((r) => (anchor0(r).hip = 0))],
    ['anchor hip negative', mutate((r) => (anchor0(r).hip = -1))],
    ['anchor hip unsafe integer', mutate((r) => (anchor0(r).hip = 2 ** 53))],
    ['anchor ra 360', mutate((r) => (anchor0(r).raDeg = 360))],
    ['anchor ra negative', mutate((r) => (anchor0(r).raDeg = -1))],
    ['anchor dec > 90', mutate((r) => (anchor0(r).decDeg = 90.5))],
    ['anchor dec Infinity', mutate((r) => (anchor0(r).decDeg = Infinity))],
    ['duplicate iau', mutate((r) => (item0(r).iau = (r.items[1] as Record<string, unknown>).iau))],
    ['duplicate file', mutate((r) => (item0(r).file = (r.items[1] as Record<string, unknown>).file))],
  ];
  test.each(bad)('rejects: %s', (_name, raw) => {
    expect(parseArtData(raw)).toBeNull();
  });

  test('accepts anchors slightly outside the picture (-0.5 .. 1.5)', () => {
    const raw = base();
    anchor0(raw).u = -0.5;
    anchor0(raw).v = 1.5;
    expect(parseArtData(raw)).not.toBeNull();
  });
});

describe('j2000Dir', () => {
  test('matches the star layer vector (starVectors) for 20 real stars', () => {
    const rows = shippedStars.stars as number[][];
    const step = Math.floor(rows.length / 20);
    for (let k = 0; k < 20; k++) {
      const r = rows[k * step];
      const star: Star = {
        id: r[0], hip: r[1], raHours: r[2], decDeg: r[3], mag: r[4], ci: r[5], pmRaMasYr: r[6], pmDecMasYr: r[7],
      };
      const want = starVectors(star).dir;
      const got = j2000Dir(star.raHours * 15, star.decDeg);
      for (let i = 0; i < 3; i++) expect(got[i]).toBeCloseTo(want[i], 12);
    }
  });

  test('axes: x toward RA 0h, z toward the north pole', () => {
    const x = j2000Dir(0, 0);
    const z = j2000Dir(123, 90);
    expect(x[0]).toBeCloseTo(1, 12);
    expect(z[2]).toBeCloseTo(1, 12);
    expect(j2000Dir(90, 0)[1]).toBeCloseTo(1, 12);
  });
});

describe('placeArt on all shipped pictures', () => {
  test('every shipped picture is placed', () => {
    expect([...placements.keys()].sort()).toEqual(items.map((i) => i.iau).sort());
  });

  test('the three anchors map to their J2000 directions within 1e-9', () => {
    for (const it of items) {
      const p = placed(it.iau);
      for (const a of it.anchors) {
        const got = apply(p.m, a.u, a.v);
        const want = j2000Dir(a.raDeg, a.decDeg);
        for (let i = 0; i < 3; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(1e-9);
      }
    }
  });

  test('corners are finite and within 90° of the centre; centre is the (0.5, 0.5) direction', () => {
    for (const it of items) {
      const p = placed(it.iau);
      const c = norm(apply(p.m, 0.5, 0.5));
      for (let i = 0; i < 3; i++) expect(p.centre[i]).toBeCloseTo(c[i], 12);
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const d = apply(p.m, u, v);
        expect(d.every(Number.isFinite)).toBe(true);
        expect(angleDeg(norm(d), p.centre)).toBeLessThan(90);
      }
    }
  });

  test('radiusDeg is the farthest corner or edge midpoint; all < 60°, Hydra the largest', () => {
    let largest = '';
    let largestR = -1;
    for (const it of items) {
      const p = placed(it.iau);
      let r = 0;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]]) {
        r = Math.max(r, angleDeg(norm(apply(p.m, u, v)), p.centre));
      }
      expect(p.radiusDeg).toBeCloseTo(r, 9);
      expect(p.radiusDeg).toBeLessThan(60);
      if (p.radiusDeg > largestR) {
        largestR = p.radiusDeg;
        largest = it.iau;
      }
    }
    expect(largest).toBe('Hya');
  });

  test('grid thresholds (synthetic radii just below and above 15° and 35°)', () => {
    expect(gridForRadius(0)).toBe(8);
    expect(gridForRadius(14.999)).toBe(8);
    expect(gridForRadius(15)).toBe(16);
    expect(gridForRadius(15.001)).toBe(16);
    expect(gridForRadius(34.999)).toBe(16);
    expect(gridForRadius(35)).toBe(32);
    expect(gridForRadius(35.001)).toBe(32);
  });

  test('grid follows the radius rule (<15 → 8, <35 → 16, else 32)', () => {
    const counts = { 8: 0, 16: 0, 32: 0 };
    for (const it of items) {
      const p = placed(it.iau);
      const want = p.radiusDeg < 15 ? 8 : p.radiusDeg < 35 ? 16 : 32;
      expect(p.grid).toBe(want);
      counts[p.grid]++;
    }
    // 실제 76장에 위의 규칙을 적용한 결과(85장 원본에 대한 리뷰의 계산은 49·30·6).
    expect(counts).toEqual({ 8: GRID_8, 16: GRID_16, 32: GRID_32 });
  });

  test('handedness: ∂dir/∂u × ∂dir/∂v points away from the origin for every picture', () => {
    let outward = 0;
    const inward: string[] = [];
    for (const it of items) {
      const p = placed(it.iau);
      const h = 1e-4;
      const du = sub(norm(apply(p.m, 0.5 + h, 0.5)), norm(apply(p.m, 0.5 - h, 0.5)));
      const dv = sub(norm(apply(p.m, 0.5, 0.5 + h)), norm(apply(p.m, 0.5, 0.5 - h)));
      if (dot(cross(du, dv), p.centre) > 0) outward++;
      else inward.push(it.iau);
    }
    expect(inward).toEqual([]);
    expect(outward).toBe(items.length);
  });
});

describe('artMesh on all shipped pictures', () => {
  test('vertex and triangle counts, unit vectors, uv layout', () => {
    for (const it of items) {
      const p = placed(it.iau);
      const n = p.grid;
      const mesh = artMesh(p);
      expect(mesh.positions.length).toBe((n + 1) ** 2 * 3);
      expect(mesh.uvs.length).toBe((n + 1) ** 2 * 2);
      expect(mesh.indices.length).toBe(2 * n * n * 3);
      for (let k = 0; k < (n + 1) ** 2; k++) {
        const l = Math.hypot(mesh.positions[k * 3], mesh.positions[k * 3 + 1], mesh.positions[k * 3 + 2]);
        expect(Math.abs(l - 1)).toBeLessThan(1e-6);
      }
      // 행 순서: v 가 바깥, u 가 안쪽. v=0 이 그림의 위.
      expect([mesh.uvs[0], mesh.uvs[1]]).toEqual([0, 0]);
      expect([mesh.uvs[2], mesh.uvs[3]]).toEqual([1 / n, 0].map(Math.fround));
      expect([mesh.uvs[(n + 1) * 2], mesh.uvs[(n + 1) * 2 + 1]]).toEqual([0, 1 / n].map(Math.fround));
      const last = (n + 1) ** 2 - 1;
      expect([mesh.uvs[last * 2], mesh.uvs[last * 2 + 1]]).toEqual([1, 1]);
      // 꼭짓점 (0,0)은 그림 왼쪽 위의 방향.
      const tl = norm(apply(p.m, 0, 0));
      for (let i = 0; i < 3; i++) expect(mesh.positions[i]).toBeCloseTo(tl[i], 6);
      for (const idx of mesh.indices) expect(idx).toBeLessThan((n + 1) ** 2);
    }
  });

  test('every triangle faces the origin (front face seen from inside the sphere)', () => {
    for (const it of items) {
      const mesh = artMesh(placed(it.iau));
      const P = (i: number): Vec3 => [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const a = P(mesh.indices[t]);
        const b = P(mesh.indices[t + 1]);
        const c = P(mesh.indices[t + 2]);
        const nrm = cross(sub(b, a), sub(c, a));
        expect(dot(nrm, a)).toBeLessThan(0);
      }
    }
  });

  test('barycentric interpolation in the indexed triangles reaches each anchor within 0.06°', () => {
    let worst = 0;
    let worstIau = '';
    let anchors = 0;
    for (const it of items) {
      const mesh = artMesh(placed(it.iau));
      const P = (i: number): Vec3 => [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
      const UV = (i: number): [number, number] => [mesh.uvs[i * 2], mesh.uvs[i * 2 + 1]];
      for (const a of it.anchors) {
        // 그리는 삼각형(mesh.indices) 가운데 그 uv 를 품은 것을 찾는다. 그림 밖의 앵커(−0.5 … 1.5)는 가장 가까운 삼각형으로 늘려 잰다.
        let best: { tri: number; w: [number, number, number]; min: number } | null = null;
        for (let t = 0; t < mesh.indices.length; t += 3) {
          const [ia, ib, ic] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
          const [au, av] = UV(ia);
          const [bu, bv] = UV(ib);
          const [cu, cv] = UV(ic);
          const det = (bu - au) * (cv - av) - (cu - au) * (bv - av);
          const wb = ((a.u - au) * (cv - av) - (cu - au) * (a.v - av)) / det;
          const wc = ((bu - au) * (a.v - av) - (a.u - au) * (bv - av)) / det;
          const w: [number, number, number] = [1 - wb - wc, wb, wc];
          const min = Math.min(...w);
          if (!best || min > best.min) best = { tri: t, w, min };
        }
        const { tri, w } = best!;
        const s: Vec3 = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          const q = P(mesh.indices[tri + k]);
          for (let x = 0; x < 3; x++) s[x] += q[x] * w[k];
        }
        anchors++;
        const err = angleDeg(norm(s), j2000Dir(a.raDeg, a.decDeg));
        if (err > worst) {
          worst = err;
          worstIau = it.iau;
        }
        expect(err).toBeLessThan(0.06);
      }
    }
    expect(anchors).toBe(items.length * 3);
    expect(worstIau).toBe(WORST_INTERP);
  });
});

describe('degenerate inputs', () => {
  const good = (): ArtItem => clone(items[0]);
  test('collinear (u, v) → null', () => {
    const it = good();
    it.anchors[0].u = 0.1; it.anchors[0].v = 0.1;
    it.anchors[1].u = 0.5; it.anchors[1].v = 0.5;
    it.anchors[2].u = 0.9; it.anchors[2].v = 0.9;
    expect(placeArt(it)).toBeNull();
  });
  test('tiny (u, v) triangle → null', () => {
    const it = good();
    it.anchors[0].u = 0.5; it.anchors[0].v = 0.5;
    it.anchors[1].u = 0.51; it.anchors[1].v = 0.5;
    it.anchors[2].u = 0.5; it.anchors[2].v = 0.51;
    expect(placeArt(it)).toBeNull();
  });
  test('three directions on one great circle (plane through the origin) → null', () => {
    const it = good();
    it.anchors[0].raDeg = 10; it.anchors[0].decDeg = 0;
    it.anchors[1].raDeg = 20; it.anchors[1].decDeg = 0;
    it.anchors[2].raDeg = 30; it.anchors[2].decDeg = 0;
    expect(placeArt(it)).toBeNull();
  });
  test('two identical directions → null', () => {
    const it = good();
    it.anchors[1].raDeg = it.anchors[0].raDeg;
    it.anchors[1].decDeg = it.anchors[0].decDeg;
    expect(placeArt(it)).toBeNull();
  });
  test('picture whose corners would be more than 90° from the centre → null', () => {
    const it = good();
    // 아주 가까운 세 (u, v) 에 멀리 떨어진 세 별 → 그림 모서리가 하늘 반대편까지 늘어난다.
    it.anchors[0].u = 0.45; it.anchors[0].v = 0.45;
    it.anchors[1].u = 0.55; it.anchors[1].v = 0.45;
    it.anchors[2].u = 0.45; it.anchors[2].v = 0.55;
    it.anchors[0].raDeg = 0; it.anchors[0].decDeg = 10;
    it.anchors[1].raDeg = 60; it.anchors[1].decDeg = 10;
    it.anchors[2].raDeg = 0; it.anchors[2].decDeg = 70;
    expect(placeArt(it)).toBeNull();
  });
});

describe('no three.js in the art modules', () => {
  test.each([
    ['art-data.ts', artDataSrc],
    ['art-geometry.ts', artGeometrySrc],
  ])('%s imports nothing that pulls in three', (_name, src) => {
    const imports = src.split('\n').filter((l) => /^\s*import\b/.test(l) || /\bfrom\s+['"]/.test(l));
    for (const line of imports) {
      expect(line).not.toMatch(/three/);
      expect(line).not.toMatch(/star-field|sky-scene|bodies-layer|constellation-lines|milky-way|labels|meteors/);
    }
    expect(src).not.toMatch(/import\(/);
    // 들이는 것은 서로뿐이다.
    for (const line of imports) expect(line).toMatch(/from '\.\/art-(data|geometry)'/);
  });
});

// 실제 자료로 계산해 고정한 값(보고서 참조). 이 수는 지금 실은 76장의 자료에 대한 확인일 뿐이다(규칙 자체는 위의 합성 경계 시험).
// 용자리(Dra)의 radiusDeg 는 35.03° 로 35° 경계 바로 위라 32 칸이다: 자료가 조금만 바뀌어도 16 과 32 의 수가 바뀔 수 있다.
const GRID_8 = 49;
const GRID_16 = 22;
const GRID_32 = 5;
const WORST_INTERP = 'Lyn';
