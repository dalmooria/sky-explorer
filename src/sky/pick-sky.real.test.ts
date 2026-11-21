import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { starHorizontal } from '../astro/stars';
import type { Horizontal } from '../astro/types';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { allConstellationSkies, constellationOfHip } from './constellation-geometry';
import { horizontalToScene, orientCamera } from './orientation';
import { pickSky } from './pick-sky';

const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

type Pt = { x: number; y: number };

/**
 * 장면과 같은 투영(SkyScene.projectUnclipped): 원점의 PerspectiveCamera, fovDeg 는 세로 시야각, 가로는 aspect 로.
 * 카메라 뒤면 null, 화면 밖이어도 자리를 돌려준다. 같은 Horizontal 은 한 번만 투영한다.
 */
function projector(view: { azDeg: number; altDeg: number; fovDeg: number }, W: number, H: number) {
  const camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 3000);
  orientCamera(camera, view);
  camera.updateMatrixWorld();
  const cache = new WeakMap<Horizontal, Pt | null>();
  return (h: Horizontal): Pt | null => {
    const hit = cache.get(h);
    if (hit !== undefined) return hit;
    const v = new THREE.Vector3(...horizontalToScene(h));
    let out: Pt | null = null;
    if (v.clone().applyMatrix4(camera.matrixWorldInverse).z < 0) {
      v.project(camera);
      out = { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
    }
    cache.set(h, out);
    return out;
  };
}

describe('pickSky on the real catalogue: every constellation can be reached by a tap on its lines', () => {
  const place = placeById('seoul')!;
  const when = new Date('2026-01-15T12:00:00Z');
  const skies = allConstellationSkies(data, place, when);
  const named = data.stars.filter((s) => data.names.has(s.id));
  const namedStars = named.map((s) => ({
    id: s.id,
    h: starHorizontal(s, place, when),
    lineOf: (s.hip === null ? null : constellationOfHip(s.hip, data.constellations)) ?? undefined,
  }));
  const sky = { namedStars, constellations: skies };

  test('the projection is the scene\'s: the vertical field of view spans the screen height', () => {
    const W = 640;
    const H = 360;
    const project = projector({ azDeg: 180, altDeg: 0, fovDeg: 60 }, W, H);
    // 시선에서 위로 30°(세로 시야의 절반)면 화면 맨 위, 가운데
    const top = project({ azDeg: 180, altDeg: 30 })!;
    expect(top.x).toBeCloseTo(W / 2, 6);
    expect(top.y).toBeCloseTo(0, 6);
    expect(project({ azDeg: 0, altDeg: 0 })).toBeNull(); // 뒤
  });

  test.each([
    [1280, 720],
    [640, 360],
    [568, 320],
    [360, 640],
  ])('at %ix%i, fov 40/60/70/75/90: every constellation fully up and partly on screen is returned by a tap on its lines (≤ 2 px steps)', (W, H) => {
    const views = [90, 75, 70, 60, 40].flatMap((fovDeg) => [90, 120, 150, 180, 210, 240, 270].flatMap((azDeg) => [25, 40, 55].map((altDeg) => ({ azDeg, altDeg, fovDeg }))));
    const onScreen = (p: Pt) => p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H;
    const missed: string[] = [];
    let checked = 0;
    for (const view of views) {
      const project = projector(view, W, H);
      for (const c of skies) {
        if (c.visibility !== 'up' || c.segments.length === 0) continue;
        // 화면 위의 선 위의 점(2 px 이하 간격). 가운데부터 고른다.
        const taps: Pt[] = [];
        for (const [a, b] of c.segments) {
          const pa = project(a);
          const pb = project(b);
          if (!pa || !pb) continue;
          const n = Math.max(1, Math.ceil(Math.hypot(pb.x - pa.x, pb.y - pa.y) / 2));
          const order = [...Array(n + 1).keys()].sort((i, j) => Math.abs(i / n - 0.5) - Math.abs(j / n - 0.5));
          for (const i of order) {
            const t = { x: pa.x + ((pb.x - pa.x) * i) / n, y: pa.y + ((pb.y - pa.y) * i) / n };
            if (onScreen(t)) taps.push(t);
          }
        }
        if (taps.length === 0) continue;
        checked++;
        const found = taps.some((tap) => pickSky(tap, project, sky, { width: W, height: H }).some((h) => h.type === 'constellation' && h.iau === c.iau));
        if (!found) missed.push(`${c.iau}@${view.azDeg}/${view.altDeg}/${view.fovDeg}`);
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(missed).toEqual([]);
  });

  test('regression: Canis Minor (one short segment between two named stars) at 640×360, az 120 alt 25 fov 90', () => {
    const W = 640;
    const H = 360;
    const project = projector({ azDeg: 120, altDeg: 25, fovDeg: 90 }, W, H);
    const cmi = skies.find((c) => c.iau === 'CMi')!;
    expect(cmi.visibility).toBe('up');
    expect(cmi.segments).toHaveLength(1);
    const pa = project(cmi.segments[0][0])!;
    const pb = project(cmi.segments[0][1])!;
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    expect(len).toBeLessThan(16); // 두 끝의 8 px 안에 선의 모든 점이 든다
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const tap = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
      const hits = pickSky(tap, project, sky, { width: W, height: H });
      expect(hits).toContainEqual({ type: 'constellation', iau: 'CMi' });
    }
  });
});
