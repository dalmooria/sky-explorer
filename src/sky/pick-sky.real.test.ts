import { describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { starHorizontal } from '../astro/stars';
import type { Horizontal } from '../astro/types';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { allConstellationSkies, constellationOfHip } from './constellation-geometry';
import { pickSky } from './pick-sky';

const data: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const DEG = Math.PI / 180;
const W = 1280;
const H = 720;

/** 이 시험만의 단순한 바늘구멍 투영: 카메라 뒤면 null, 화면 밖이어도 자리를 돌려준다. */
function projector(view: { azDeg: number; altDeg: number; fovDeg: number }) {
  const vec = (az: number, alt: number): [number, number, number] => [Math.sin(az * DEG) * Math.cos(alt * DEG), Math.cos(az * DEG) * Math.cos(alt * DEG), Math.sin(alt * DEG)];
  const f = vec(view.azDeg, view.altDeg);
  const r: [number, number, number] = [Math.cos(view.azDeg * DEG), -Math.sin(view.azDeg * DEG), 0];
  const u: [number, number, number] = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const focal = W / 2 / Math.tan((view.fovDeg * DEG) / 2);
  return (h: Horizontal) => {
    const d = vec(h.azDeg, h.altDeg);
    const z = dot(d, f);
    if (z <= 0.01) return null;
    return { x: W / 2 + (focal * dot(d, r)) / z, y: H / 2 - (focal * dot(d, u)) / z };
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
  const views = [90, 75, 60, 40].flatMap((fovDeg) => [90, 120, 150, 180, 210, 240, 270].flatMap((azDeg) => [25, 40, 55].map((altDeg) => ({ azDeg, altDeg, fovDeg }))));

  test('every constellation fully above the horizon and in view has a tap point on its lines that returns it', () => {
    const missed: string[] = [];
    let checked = 0;
    for (const view of views) {
      const project = projector(view);
      const onScreen = (p: { x: number; y: number } | null) => !!p && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H;
      for (const c of skies) {
        if (c.visibility !== 'up' || c.segments.length === 0) continue;
        if (!c.stars.every((s) => onScreen(project(s.h)))) continue;
        checked++;
        let found = false;
        outer: for (const [a, b] of c.segments) {
          const pa = project(a)!;
          const pb = project(b)!;
          for (const t of [0.5, 0.25, 0.75]) {
            const tap = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
            if (pickSky(tap, project, { namedStars, constellations: skies }).some((h) => h.type === 'constellation' && h.iau === c.iau)) {
              found = true;
              break outer;
            }
          }
        }
        if (!found) missed.push(`${c.iau}@${view.azDeg}/${view.altDeg}/${view.fovDeg}`);
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(missed).toEqual([]);
  });
});
