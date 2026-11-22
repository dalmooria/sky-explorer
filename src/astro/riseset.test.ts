import { afterAll, describe, expect, test } from 'vitest';
import riseset from '../../tests/fixtures/horizons-riseset.v1.json';
import { targetById } from '../targets/targets';
import { bodyState } from './bodies';
import { targetHorizontal } from './target-position';
import type { Place } from './types';

// 앱이 "지평선 아래"를 정하는 고도(observability.ts: altDeg < 0)가 0° 를 지나는 순간을
// Horizons 의 굴절 없는 고도(1분 간격)에서 보간한 순간과 비교한다(설계 13절: 출몰 시각 ±2분).
// 해는 관측 대상이 아니라 observability 가 쓰는 bodyState('sun'), 달과 행성은 targetHorizontal.

type Body = 'sun' | 'moon' | 'jupiter' | 'saturn';
interface Sample {
  utc: string;
  altDeg: number;
}
type Row =
  | { body: Body; place: string; date: string; kind: 'rise' | 'set'; before: Sample; after: Sample; refUtc: string }
  | { body: Body; place: string; date: string; kind: 'none'; midnight: Sample; noon: Sample };

const fixture = riseset as unknown as { source: { places: Record<string, [number, number, number]> }; rows: Row[] };

const places: Record<string, Place> = Object.fromEntries(
  Object.entries(fixture.source.places).map(([id, [lonDeg, latDeg, altKm]]) => [
    id,
    { id, nameKo: id, latDeg, lonDeg, elevationM: altKm * 1000, timeZone: 'UTC' },
  ]),
);

function appAltDeg(body: Body, place: Place, ms: number): number {
  const when = new Date(ms);
  if (body === 'sun') return bodyState('sun', place, when).horizontal.altDeg;
  const t = targetById(body);
  if (!t) throw new Error(`no target ${body}`);
  return targetHorizontal(t, place, when).altDeg;
}

const MIN = 60000;
const MAX_DIFF_S = 120;
const posTol = (body: Body) => (body === 'moon' ? 0.1 : 0.05);
const below = (alt: number) => alt < 0;

/** 앱 고도가 kind 방향으로 0° 를 지나는 순간 가운데 ref 에 가장 가까운 것(30초 간격으로 ±60분을 훑고 이분법). */
function appCrossingMs(body: Body, place: Place, refMs: number, kind: 'rise' | 'set'): number | null {
  const f = (ms: number) => appAltDeg(body, place, ms);
  const step = 30000;
  let best: number | null = null;
  let prevT = refMs - 60 * MIN;
  let prev = f(prevT);
  for (let t = prevT + step; t <= refMs + 60 * MIN; t += step) {
    const cur = f(t);
    if (below(prev) !== below(cur) && (kind === 'rise') === below(prev)) {
      let lo = prevT;
      let hi = t;
      while (hi - lo > 10) {
        const mid = (lo + hi) / 2;
        if (below(f(mid)) === below(prev)) lo = mid;
        else hi = mid;
      }
      const root = (lo + hi) / 2;
      if (best === null || Math.abs(root - refMs) < Math.abs(best - refMs)) best = root;
    }
    prevT = t;
    prev = cur;
  }
  return best;
}

const maxDiff = new Map<string, number>();
const maxAltDiff = new Map<string, number>();
const note = (m: Map<string, number>, key: string, v: number) => m.set(key, Math.max(m.get(key) ?? 0, v));

describe('지평선 통과 시각 vs Horizons 굴절 없는 고도 (horizons-riseset)', () => {
  test('fixture: 4 bodies x 4 places x 2 dates are all present', () => {
    const days = new Set(fixture.rows.map((r) => `${r.place}|${r.body}|${r.date}`));
    expect(days.size).toBe(32);
    expect(fixture.rows.filter((r) => r.kind !== 'none').length).toBeGreaterThan(40);
  });

  for (const row of fixture.rows) {
    const place = places[row.place];
    const key = `${row.body}|${row.place}`;
    if (row.kind === 'none') {
      test(`${row.body} ${row.place} ${row.date}: 하루 종일 지평선을 지나지 않음`, () => {
        const start = Date.parse(row.midnight.utc);
        expect(Date.parse(row.noon.utc) - start).toBe(12 * 60 * MIN);
        for (const s of [row.midnight, row.noon]) {
          const d = Math.abs(appAltDeg(row.body, place, Date.parse(s.utc)) - s.altDeg);
          note(maxAltDiff, key, d);
          expect(d).toBeLessThanOrEqual(posTol(row.body));
        }
        const first = below(appAltDeg(row.body, place, start));
        expect(first).toBe(below(row.midnight.altDeg));
        for (let m = 1; m <= 24 * 60; m++) expect(below(appAltDeg(row.body, place, start + m * MIN)), `minute ${m}`).toBe(first);
      });
    } else {
      test(`${row.body} ${row.place} ${row.kind} ${row.refUtc}: ±${MAX_DIFF_S} s, bracketing altitudes within ${posTol(row.body)}°`, () => {
        for (const s of [row.before, row.after]) {
          const d = Math.abs(appAltDeg(row.body, place, Date.parse(s.utc)) - s.altDeg);
          note(maxAltDiff, key, d);
          expect(d).toBeLessThanOrEqual(posTol(row.body));
        }
        const ref = Date.parse(row.refUtc);
        const app = appCrossingMs(row.body, place, ref, row.kind);
        expect(app).not.toBeNull();
        const diffS = Math.abs(app! - ref) / 1000;
        note(maxDiff, key, diffS);
        expect(diffS).toBeLessThanOrEqual(MAX_DIFF_S);
      });
    }
  }

  afterAll(() => {
    const lines = [...new Set([...maxDiff.keys(), ...maxAltDiff.keys()])]
      .sort()
      .map((k) => `${k}: max |Δt| ${maxDiff.has(k) ? `${maxDiff.get(k)!.toFixed(1)} s` : '-'}, max |Δalt| ${maxAltDiff.get(k)!.toFixed(4)}°`);
    console.log(`horizon crossings vs Horizons\n${lines.join('\n')}`);
  });
});
