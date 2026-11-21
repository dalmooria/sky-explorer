import { describe, expect, it } from 'vitest';
import horizons from '../../tests/fixtures/horizons-phase3.v1.json';
import { PLACES } from '../data/places';
import { offsetFromCentre } from '../observe/eyepiece-geometry';
import { CAPABILITIES } from '../observe/reference-data';
import { bodyState } from './bodies';
import { jupiterMoons, MOON_IDS, type MoonId } from './jupiter-moons';

const DEG = Math.PI / 180;
const place = (id: string) => {
  const p = PLACES.find((q) => q.id === id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const seoul = place('seoul');
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** 간격·방향각 → 동쪽·북쪽(″) */
const en = (m: { sepArcsec: number; paDeg: number }) => ({ east: m.sepArcsec * Math.sin(m.paDeg * DEG), north: m.sepArcsec * Math.cos(m.paDeg * DEG) });
const byId = (list: ReturnType<typeof jupiterMoons>, id: MoonId) => list.find((m) => m.id === id)!;
/** 목성의 원판 반지름(″) = bodyState 의 각지름 ÷ 2 (적도 반지름) */
const jupiterRadiusArcsec = (when: Date) => bodyState('jupiter', seoul, when).angularDiameterArcsec / 2;

/** 2026-11-20 부터 6시간마다 60일 */
const SCAN = Array.from({ length: 240 }, (_, i) => new Date(Date.UTC(2026, 10, 20) + i * 6 * 3600 * 1000));

describe('jupiterMoons', () => {
  it('네 위성을 이오, 유로파, 가니메데, 칼리스토 순서로 돌려준다. 방향각은 [0, 360)', () => {
    const list = jupiterMoons(seoul, new Date('2026-11-21T15:00:00Z'));
    expect(list.map((m) => m.id)).toEqual(['io', 'europa', 'ganymede', 'callisto']);
    expect(MOON_IDS).toEqual(['io', 'europa', 'ganymede', 'callisto']);
    for (const m of list) {
      expect(m.paDeg).toBeGreaterThanOrEqual(0);
      expect(m.paDeg).toBeLessThan(360);
      expect(['visible', 'behind', 'transit']).toContain(m.state);
    }
  });

  it('네 위성의 간격이 모두 목성 반지름의 30배 안이고, 60일 동안의 최대 간격이 이오 < 유로파 < 가니메데 < 칼리스토', () => {
    const max: Record<MoonId, number> = { io: 0, europa: 0, ganymede: 0, callisto: 0 };
    for (const when of SCAN) {
      const r = jupiterRadiusArcsec(when);
      for (const m of jupiterMoons(seoul, when)) {
        expect(m.sepArcsec / r, `${m.id} ${when.toISOString()}`).toBeLessThan(30);
        max[m.id] = Math.max(max[m.id], m.sepArcsec / r);
      }
    }
    expect(max.io).toBeLessThan(max.europa);
    expect(max.europa).toBeLessThan(max.ganymede);
    expect(max.ganymede).toBeLessThan(max.callisto);
  });

  it('빛 이동 시간: 이오가 가장 빨리 움직이는 때(간격이 최대의 절반 아래)에 같은 순간의 값을 쓴 것과 3″ 넘게 다르다', () => {
    const maxIo = Math.max(...SCAN.map((w) => byId(jupiterMoons(seoul, w), 'io').sepArcsec));
    // 기준: 60일 중 처음으로 이오의 간격이 최대의 절반보다 작은 순간(정해진 규칙으로 고른다)
    const when = SCAN.find((w) => byId(jupiterMoons(seoul, w), 'io').sepArcsec < maxIo / 2)!;
    expect(when).toBeDefined();
    const a = en(byId(jupiterMoons(seoul, when), 'io'));
    const b = en(byId(jupiterMoons(seoul, when, { lightTime: false }), 'io'));
    expect(Math.hypot(a.east - b.east, a.north - b.north)).toBeGreaterThan(3);
  });

  it('behind 와 transit 은 간격이 목성의 원판 반지름보다 작을 때만, 그 밖은 visible', () => {
    let hidden = 0;
    for (const when of SCAN) {
      const r = jupiterRadiusArcsec(when);
      for (const m of jupiterMoons(seoul, when)) {
        if (m.state === 'visible') expect(m.sepArcsec).toBeGreaterThanOrEqual(r * 0.999);
        else {
          hidden++;
          expect(m.sepArcsec).toBeLessThan(r * 1.001);
        }
      }
    }
    expect(hidden).toBeGreaterThan(0);
  });

  it('앞뒤의 부호를 움직임으로 따로 확인한다: 목성 앞(transit)을 지나는 위성은 동에서 서로, 뒤(behind)는 서에서 동으로 움직인다', () => {
    // 순행하는 위성은 지구 쪽(가까운 쪽)에서 하늘의 서쪽으로, 먼 쪽에서 동쪽으로 간다. 우리 식의 시선 성분과는 따로 정해진다.
    const seen = { transit: 0, behind: 0 };
    const step = 10 * 60 * 1000;
    for (let t = Date.UTC(2026, 10, 20); t < Date.UTC(2026, 11, 10); t += 30 * 60 * 1000) {
      const now = jupiterMoons(seoul, new Date(t));
      const later = jupiterMoons(seoul, new Date(t + step));
      for (const m of now) {
        if (m.state === 'visible') continue;
        const dEast = en(byId(later, m.id)).east - en(m).east;
        if (m.state === 'transit') {
          expect(dEast, `${m.id} transit ${new Date(t).toISOString()}`).toBeLessThan(0);
          seen.transit++;
        } else {
          expect(dEast, `${m.id} behind ${new Date(t).toISOString()}`).toBeGreaterThan(0);
          seen.behind++;
        }
      }
    }
    expect(seen.transit).toBeGreaterThan(0);
    expect(seen.behind).toBeGreaterThan(0);
  });

  it('같은 입력에 같은 값', () => {
    const w = new Date('2026-11-21T15:00:00Z');
    expect(jupiterMoons(seoul, w)).toEqual(jupiterMoons(seoul, w));
  });

  it.runIf(CAPABILITIES.horizonsJupiterMoons)('Horizons 기준값: 간격이 5% 또는 2″ 이내, 방향각이 3° 이내(간격 10″ 넘는 위성) (4곳 × 6시각)', () => {
    const r = compareWithHorizons(CAPABILITIES.horizonsJupiterMoons, () => horizons.jupiterMoons);
    if (!r.compared) throw new Error('compared');
    expect(r.rows).toBe(24);
    console.info(
      `Horizons 대조(목성의 위성): ${MOON_IDS.map((id) => `${id} max Δ간격 ${r.worst[id].sep.toFixed(3)}″, max Δ방향각 ${r.worst[id].pa.toFixed(3)}°`).join('; ')}`,
    );
  });

  it('기준값이 없으면(능력 거짓을 넣는다) Horizons 자료를 읽지 않고 "대조하지 못함"', () => {
    const r = compareWithHorizons(false, () => {
      throw new Error('Horizons 자료를 읽으면 안 된다');
    });
    expect(r).toEqual({ compared: false, reason: '대조하지 못함' });
  });
});

type MoonRow = (typeof horizons.jupiterMoons)[number];
type Worst = Record<MoonId, { sep: number; pa: number }>;
/**
 * Horizons 기준값과 대조한다. 기준값은 Horizons 의 천체력 좌표(quantity 1: astrometric, ICRF, 관측자 기준)다.
 * 목성과 위성 모두 같은 틀이라 간격과 방향각을 그 둘의 차이에서 바로 계산한다(광행차는 차이에서 거의 사라진다).
 * capable 이 거짓이면 rows 를 부르지 않고 "대조하지 못함"을 돌려준다.
 */
function compareWithHorizons(
  capable: boolean,
  rows: () => readonly MoonRow[],
): { compared: false; reason: string } | { compared: true; rows: number; worst: Worst } {
  if (!capable) return { compared: false, reason: '대조하지 못함' };
  const list = rows();
  const worst: Worst = { io: { sep: 0, pa: 0 }, europa: { sep: 0, pa: 0 }, ganymede: { sep: 0, pa: 0 }, callisto: { sep: 0, pa: 0 } };
  for (const r of list) {
    const centre = { raHours: r.jupiter.raDeg / 15, decDeg: r.jupiter.decDeg };
    const mine = jupiterMoons(place(r.place), new Date(r.utc));
    for (const id of MOON_IDS) {
      const m = r.moons[id];
      const ref = offsetFromCentre(centre, { raHours: m.raDeg / 15, decDeg: m.decDeg });
      const refSep = ref.sepDeg * 3600;
      const got = byId(mine, id);
      const label = `${r.place} ${r.utc} ${id}`;
      const dSep = Math.abs(got.sepArcsec - refSep);
      expect(dSep <= 2 || dSep <= 0.05 * refSep, `${label}: ${got.sepArcsec} vs ${refSep}`).toBe(true);
      worst[id].sep = Math.max(worst[id].sep, dSep);
      if (refSep > 10) {
        const dPa = angleDiff(got.paDeg, ref.paDeg);
        expect(dPa, label).toBeLessThan(3);
        worst[id].pa = Math.max(worst[id].pa, dPa);
      }
    }
  }
  return { compared: true, rows: list.length, worst };
}
