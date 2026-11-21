import { afterEach, describe, expect, it, vi } from 'vitest';
import { allEquipment, equipmentLabel, type Equipment } from '../optics/equipment';
import { opticsOf, type OpticsResult } from '../optics/optics';
import { TARGETS, targetById, type DoubleComponent, type Target } from '../targets/targets';
import { offsetFromCentre } from './eyepiece-geometry';
import { makeFrame, ZOOM_STEPS } from './frame';
import { CAPABILITIES, RING } from './reference-data';
import { clusterDetail, doubleDetail, EDGE_ON_HIDDEN_TILT_DEG, fuzzyDetail, isDrawable, moonDetail, PHASE_FRACTION_MAX, planetDetail, planetHiddenReason, saturnDetail, type DetailStep, type RingTier } from './detail';
import type { JupiterMoon } from '../astro/jupiter-moons';
import { mergedStarsFor } from './reference-table';

const COMBOS: { label: string; eq: Equipment; o: OpticsResult }[] = allEquipment().map((eq) => ({
  label: equipmentLabel(eq),
  eq,
  o: opticsOf(eq),
}));
const byLabel = (label: string) => {
  const c = COMBOS.find((x) => x.label === label);
  if (!c) throw new Error(label);
  return c;
};
const EYE = COMBOS[0];
const BINO = COMBOS[1];
const T70_20 = byLabel('70mm 굴절 망원경 · 20mm');
const T70_10 = byLabel('70mm 굴절 망원경 · 10mm');
const T70_X = byLabel('70mm 굴절 망원경 · X-Cel LX 9mm');
const T130_X = byLabel('130mm 반사 망원경 · X-Cel LX 9mm');
const T130_25 = byLabel('130mm 반사 망원경 · 25mm');
const T8_25 = byLabel('203mm 반사 망원경 · 25mm');
const T8_X = byLabel('203mm 반사 망원경 · X-Cel LX 9mm');
const T5_X = byLabel('125mm 복합 망원경 · X-Cel LX 9mm');
const TELESCOPES = COMBOS.filter((c) => c.eq.kind === 'scope');

const RANK: Record<RingTier, number> = { none: 0, ears: 1, ring: 2, cassini: 3 };
const need = (id: string): Target => {
  const t = targetById(id);
  if (!t) throw new Error(id);
  return t;
};
const allSteps = (s: { steps: DetailStep[] }) => s.steps;

/** 목성의 위성 표본(간격 ″). 이오는 원판 안(뒤). */
const SAMPLE_MOONS: JupiterMoon[] = [
  { id: 'io', sepArcsec: 10, paDeg: 250, state: 'behind' },
  { id: 'europa', sepArcsec: 15, paDeg: 70, state: 'visible' },
  { id: 'ganymede', sepArcsec: 300, paDeg: 250, state: 'visible' },
  { id: 'callisto', sepArcsec: 590, paDeg: 70, state: 'visible' },
];
const PLANET_SAMPLES: Parameters<typeof planetDetail>[0][] = [
  { body: 'venus', angularDiameterArcsec: 40, illuminatedFraction: 0.25 },
  { body: 'venus', angularDiameterArcsec: 12, illuminatedFraction: 0.9 },
  { body: 'mars', angularDiameterArcsec: 20, illuminatedFraction: 0.99 },
  { body: 'mars', angularDiameterArcsec: 5, illuminatedFraction: 0.9 },
  { body: 'mercury', angularDiameterArcsec: 7, illuminatedFraction: 0.5 },
  { body: 'jupiter', angularDiameterArcsec: 45, illuminatedFraction: 0.99, moons: SAMPLE_MOONS },
  { body: 'uranus', angularDiameterArcsec: 3.7, illuminatedFraction: 1 },
  { body: 'neptune', angularDiameterArcsec: 2.3, illuminatedFraction: 1 },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the 12 combinations', () => {
  it('have the documented smallest details d', () => {
    expect(COMBOS).toHaveLength(12);
    const d = (c: { o: OpticsResult }) => c.o.smallestDetailArcsec;
    expect(d(EYE)).toBeCloseTo(120, 3);
    expect(d(BINO)).toBeCloseTo(17.14, 2);
    expect(d(T70_20)).toBeCloseTo(2.667, 3);
    expect(d(T70_10)).toBeCloseTo(1.971, 3);
    expect(d(T70_X)).toBeCloseTo(1.971, 3);
    expect(d(T130_25)).toBeCloseTo(4.615, 3);
    expect(d(T130_X)).toBeCloseTo(1.662, 3);
    expect(d(T8_25)).toBeCloseTo(2.5, 3);
    expect(d(T8_X)).toBeCloseTo(0.9, 1);
    expect(d(byLabel('125mm 복합 망원경 · 25mm'))).toBeCloseTo(2.4, 3);
    expect(d(T5_X)).toBeCloseTo(1.104, 3);
  });
});

describe('moonDetail', () => {
  it('disk size is angular diameter / shown field', () => {
    const f = (c: { o: OpticsResult }, z = 1) => moonDetail(0.5, c.o, c.o.trueFovDeg / z).diskFraction;
    expect(f(EYE)).toBeCloseTo(0.0083, 4);
    expect(f(BINO)).toBeCloseTo(0.076, 3);
    expect(f(T70_20)).toBeCloseTo(0.45, 2);
    expect(f(T8_X)).toBeCloseTo(1.1, 2);
    expect(f(T8_X, 4)).toBeCloseTo(4 * f(T8_X), 10);
  });

  it('map-limited features follow the grid cell (angular diameter / 57.3)', () => {
    if (!CAPABILITIES.moonMap) return;
    const cellArcsec = (0.5 * 3600) / (180 / Math.PI);
    expect(cellArcsec).toBeCloseTo(31.4, 1);
    const eye = moonDetail(0.5, EYE.o, EYE.o.trueFovDeg);
    expect(eye.mapLimited).toBe(false);
    expect(eye.featureArcsec).toBe(120);
    for (const c of [BINO, ...TELESCOPES]) {
      const m = moonDetail(0.5, c.o, c.o.trueFovDeg);
      expect(m.mapLimited).toBe(true);
      expect(m.featureArcsec).toBeCloseTo(cellArcsec, 6);
    }
  });

  it('without a moon map nothing is map limited and the screen says so', async () => {
    vi.resetModules();
    vi.doMock('./reference-data', async (orig) => {
      const real = await orig<typeof import('./reference-data')>();
      return { ...real, MOON_MAP: null, CAPABILITIES: { ...real.CAPABILITIES, moonMap: false } };
    });
    const mod = await import('./detail');
    const m = mod.moonDetail(0.5, T8_X.o, T8_X.o.trueFovDeg);
    expect(m.mapLimited).toBe(false);
    expect(m.featureArcsec).toBe(T8_X.o.smallestDetailArcsec);
    expect(m.steps.some((s) => s.textKo.includes('달의 무늬는 이 화면에 그리지 않았어.'))).toBe(true);
    vi.doUnmock('./reference-data');
    vi.resetModules();
  });
});

describe('saturnDetail', () => {
  const tier = (c: { o: OpticsResult }, major = 40, tilt = 20) =>
    saturnDetail({ ringMajorArcsec: major, ringTiltDeg: tilt }, c.o).ring;

  it('reference points for a 40 arcsec ring at 20 degrees tilt', () => {
    if (!CAPABILITIES.ringDimensions) return;
    expect(tier(EYE)).toBe('none');
    expect(tier(BINO)).toBe('ears');
    expect(tier(T70_20)).toBe('ring');
    expect(tier(T70_X)).toBe('ring');
    expect(tier(T130_X)).toBe('ring');
    expect(tier(T8_25)).toBe('ring');
    expect(tier(T5_X)).toBe('ring');
    expect(tier(T8_X)).toBe('cassini');
    for (const c of COMBOS) if (c !== T8_X) expect(tier(c)).not.toBe('cassini');
    expect(tier(T8_X, 40, 5)).toBe('ring');
  });

  it.runIf(CAPABILITIES.ringDimensions)('Cassini denied only by the tilt: the step says the rings are too flat (8" X-Cel at 133x, tilt 6 deg)', () => {
    const flat = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: -6 }, T8_X.o);
    expect(flat.ring).toBe('ring');
    const step = flat.steps.find((s) => s.id === 'saturn-no-cassini')!;
    expect(step.textKo).toBe('지금은 고리가 많이 누워 있어서 고리 사이의 가는 선이 안 보여.');
    expect(step.basis).toBe('assumed');
    // magnification or width short: the old wording stays
    const low = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: -6 }, T70_20.o);
    expect(low.steps.find((s) => s.id === 'saturn-no-cassini')!.textKo).toBe('고리 사이의 가는 어두운 선은 이 장비로는 아직 안 보여.');
    const open = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, T5_X.o); // 139x but the division is narrower than its resolution
    expect(open.steps.find((s) => s.id === 'saturn-no-cassini')!.textKo).toBe('고리 사이의 가는 어두운 선은 이 장비로는 아직 안 보여.');
  });

  it.runIf(CAPABILITIES.ringDimensions)('nearly edge-on (|tilt| < 3 deg, assumed) turns would-be ears into a dot with the edge-on sentence; binocular keeps ears from 3 deg', () => {
    for (const tilt of [0.02, 2.9, -2.9]) {
      const s = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: tilt }, BINO.o);
      expect(s.ring, `tilt ${tilt}`).toBe('none');
      expect(s.steps.map((x) => x.textKo)).toContain('고리가 옆으로 서 있어서 거의 안 보여.');
      expect(s.steps.some((x) => x.textKo.includes('귀'))).toBe(false);
      expect(s.steps.some((x) => x.id === 'saturn-ring-guide')).toBe(false);
    }
    for (const tilt of [3.0, -3.0, 20]) {
      const s = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: tilt }, BINO.o);
      expect(s.ring, `tilt ${tilt}`).toBe('ears');
      expect(s.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(false);
    }
    // 고리가 따로 보이는 장비는 3° 아래라도 ears 가 아니면 그대로(8"·X-Cel 기울기 2.9°)
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 2.9 }, T8_X.o).ring).toBe('ring');
    expect(EDGE_ON_HIDDEN_TILT_DEG).toBe(3);
  });

  it('gap and Cassini width follow the ring geometry', () => {
    if (!CAPABILITIES.ringDimensions || !RING) return;
    const s = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, T8_X.o);
    expect(s.gapArcsec).toBeCloseTo(4.64, 2);
    expect(s.cassiniArcsec).toBeCloseTo(0.707, 3);
  });

  it('never steps down as d gets smaller; flat rings stay at ears or below', () => {
    const sorted = [...COMBOS].sort((a, b) => b.o.smallestDetailArcsec - a.o.smallestDetailArcsec);
    for (const [major, tilt] of [[40, 20], [20, 26], [15, 10], [45, 27]] as const) {
      const ranks = sorted.map((c) => RANK[tier(c, major, tilt)]);
      for (let i = 1; i < ranks.length; i++) expect(ranks[i]).toBeGreaterThanOrEqual(ranks[i - 1]);
    }
    for (const c of COMBOS) expect(RANK[tier(c, 40, 0.5)]).toBeLessThanOrEqual(RANK.ears);
  });

  it('a telescope of at least 50 mm at 25x or more shows the rings (Celestron guide)', () => {
    if (!CAPABILITIES.ringDimensions) return;
    for (const c of COMBOS) {
      if (c.o.apertureMm >= 50 && c.o.magnification >= 25) expect(RANK[tier(c)]).toBeGreaterThanOrEqual(RANK.ears);
    }
  });

  it('is never cassini when the ring dimensions are missing', async () => {
    vi.resetModules();
    vi.doMock('./reference-data', async (orig) => {
      const real = await orig<typeof import('./reference-data')>();
      return { ...real, RING: null, CAPABILITIES: { ...real.CAPABILITIES, ringDimensions: false } };
    });
    const mod = await import('./detail');
    for (const c of COMBOS) {
      const s = mod.saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, c.o);
      expect(s.ring).not.toBe('cassini');
      expect(s.ring).not.toBe('ring');
    }
    vi.doUnmock('./reference-data');
    vi.resetModules();
  });

  it('draws no ring when the ring size is not known', () => {
    const s = saturnDetail({ ringMajorArcsec: null, ringTiltDeg: 20 }, T8_X.o);
    expect(s.ring).toBe('none');
    expect(s.steps.some((x) => x.textKo.includes('고리'))).toBe(true);
  });
});

describe('planetDetail', () => {
  const pd = (c: { o: OpticsResult }, body: Parameters<typeof planetDetail>[0]['body'], diam: number, k = 1, extra: Partial<Parameters<typeof planetDetail>[0]> = {}) =>
    planetDetail({ body, angularDiameterArcsec: diam, illuminatedFraction: k, ...extra }, c.o);

  it('원판은 각지름 ≥ d 일 때, 아니면 점 (경계 포함)', () => {
    for (const c of COMBOS) {
      const d = c.o.smallestDetailArcsec;
      expect(pd(c, 'uranus', d).disk).toBe('disk');
      expect(pd(c, 'uranus', d * 0.999).disk).toBe('point');
    }
    expect(pd(EYE, 'jupiter', 45).disk).toBe('point'); // 120″ > 45″
    expect(pd(BINO, 'jupiter', 40).disk).toBe('disk'); // 40″ ≥ 17.1″
    expect(pd(BINO, 'venus', 12).disk).toBe('point');
    expect(pd(T8_X, 'neptune', 2.3).disk).toBe('disk');
    expect(pd(T130_25, 'uranus', 3.7).disk).toBe('point'); // d = 4.6″
  });

  it('위상은 수성·금성·화성에서 원판이고 조명 비율 < 0.95 일 때만', () => {
    expect(PHASE_FRACTION_MAX).toBe(0.95);
    expect(pd(T70_10, 'venus', 40, 0.25).phase).toBe(true);
    expect(pd(T70_10, 'venus', 40, 0.95).phase).toBe(false);
    expect(pd(T70_10, 'venus', 40, 0.9499).phase).toBe(true);
    expect(pd(T70_10, 'mercury', 7, 0.5).phase).toBe(true);
    expect(pd(T70_10, 'mars', 5, 0.9).phase).toBe(true);
    expect(pd(T70_10, 'mars', 20, 0.99).phase).toBe(false);
    expect(pd(BINO, 'venus', 12, 0.25).phase).toBe(false); // 점
    expect(pd(EYE, 'venus', 40, 0.25).phase).toBe(false);
    for (const body of ['jupiter', 'uranus', 'neptune'] as const) expect(pd(T8_X, body, 40, 0.5).phase).toBe(false);
  });

  it('위성: 맨눈에서는 없고, 그 밖에는 visible 이며 목성 중심에서 간격 ≥ d 이고 등급이 한계 등급 안인 것', () => {
    expect(pd(EYE, 'jupiter', 45, 1, { moons: SAMPLE_MOONS }).moonsShown).toEqual([]);
    expect(pd(EYE, 'jupiter', 45, 1, { moons: SAMPLE_MOONS }).steps.some((s) => s.id === 'planet-moons')).toBe(false);
    // 쌍안경 d = 17.1″: 유로파(15″)는 못 가르고 이오는 뒤에 있다
    expect(pd(BINO, 'jupiter', 45, 1, { moons: SAMPLE_MOONS }).moonsShown).toEqual(['ganymede', 'callisto']);
    expect(pd(T70_10, 'jupiter', 45, 1, { moons: SAMPLE_MOONS }).moonsShown).toEqual(['europa', 'ganymede', 'callisto']);
    // 경계: 간격 = d 이면 보인다
    const d = BINO.o.smallestDetailArcsec;
    const at = (sep: number): JupiterMoon[] => [{ id: 'europa', sepArcsec: sep, paDeg: 0, state: 'visible' }];
    expect(pd(BINO, 'jupiter', 45, 1, { moons: at(d) }).moonsShown).toEqual(['europa']);
    expect(pd(BINO, 'jupiter', 45, 1, { moons: at(d * 0.999) }).moonsShown).toEqual([]);
    // 한계 등급(부르는 쪽이 넘긴다)이 위성보다 밝으면 안 보인다
    expect(pd(T70_10, 'jupiter', 45, 1, { moons: SAMPLE_MOONS, limitingMag: 4 }).moonsShown).toEqual([]);
    expect(pd(T70_10, 'jupiter', 45, 1, { moons: SAMPLE_MOONS, limitingMag: 7 }).moonsShown).toEqual(['europa', 'ganymede', 'callisto']);
    // 목성이 아니면 위성 없음
    expect(pd(T70_10, 'mars', 20, 1, { moons: SAMPLE_MOONS }).moonsShown).toEqual([]);
  });

  it('단계의 근거: d 와 견준 것은 계산이 아니다', () => {
    for (const c of COMBOS) {
      for (const p of PLANET_SAMPLES) {
        for (const s of planetDetail(p, c.o).steps) expect(['derived', 'assumed']).toContain(s.basis);
      }
    }
  });

  it('보이지 않는 이유: 장비의 한계 등급보다 어두우면 장비, 하늘에 줄어든 한계보다만 어두우면 하늘', () => {
    expect(planetHiddenReason(7.8, 6.5, 6.5)).toBe('instrument');
    expect(planetHiddenReason(5.7, 6.5, 6.5)).toBeNull();
    expect(planetHiddenReason(5.7, 6.5, 3)).toBe('sky');
    expect(planetHiddenReason(6.5, 6.5, 6.5)).toBeNull();
    expect(planetHiddenReason(-4, 6.5, -5)).toBe('sky');
  });
});

describe('doubleDetail', () => {
  const tiers = (t: Target, c: { o: OpticsResult }, zoom = 1) =>
    Object.fromEntries(doubleDetail(t, c.o, c.o.trueFovDeg / zoom).components.map((x) => [x.label, x]));

  it('Albireo', () => {
    const t = need('albireo');
    expect(tiers(t, EYE).B.tier).toBe('single');
    for (const c of [BINO, ...TELESCOPES]) expect(tiers(t, c).B.tier).toBe('split');
  });

  it('Mizar', () => {
    const t = need('mizar');
    expect(tiers(t, EYE).Alcor.tier).toBe('split');
    expect(tiers(t, EYE).B.tier).toBe('single');
    expect(tiers(t, T70_20).B.tier).toBe('split');
  });

  it('Epsilon Lyrae close pair (2.1 arcsec)', () => {
    if (!t5HasWds()) return;
    const t = need('epsilon-lyrae');
    expect(tiers(t, T70_20)['ε¹ B'].tier).toBe('elongated');
    expect(tiers(t, T70_10)['ε¹ B'].tier).toBe('split');
    expect(tiers(t, BINO)['ε¹ B'].tier).toBe('single');
  });

  it('judges each component against the star it was measured from', () => {
    if (!t5HasWds()) return;
    const t = need('epsilon-lyrae');
    const d = tiers(t, T70_20);
    expect(d['ε² C'].tier).toBe('split'); // 210.9" from ε¹ B
    expect(d['ε² D'].tier).toBe('elongated'); // 2.4" from ε² C, d = 2.667"
  });

  const fake = (sep: number): Target => ({
    ...need('albireo'),
    double: {
      primaryMag: 3,
      primaryCi: null,
      components: [{ label: 'X', from: 'primary', sepArcsec: sep, paDeg: 90, mag: 5, ci: null, epochYear: 2000, wdsId: 'x' } as DoubleComponent],
    },
  });

  it('a companion at 2000 arcsec is outside the 70mm X-Cel field', () => {
    const r = doubleDetail(fake(2000), T70_X.o, T70_X.o.trueFovDeg);
    expect(T70_X.o.trueFovDeg * 1800).toBeCloseTo(1089, 0);
    expect(r.components[0].inField).toBe(false);
  });

  it('Alcor (715.5 arcsec) is in every telescope field at real size; at zoom 4 only where the radius is larger', () => {
    const t = need('mizar');
    for (const c of TELESCOPES) {
      expect(tiers(t, c).Alcor.inField).toBe(true);
      const shown = c.o.trueFovDeg / 4;
      expect(tiers(t, c, 4).Alcor.inField).toBe(shown * 1800 >= 715.5);
    }
    expect(tiers(t, T130_25, 4).Alcor.inField).toBe(true);
    expect(tiers(t, T70_X, 4).Alcor.inField).toBe(false);
  });

  it('chains positions: a component measured from another is placed relative to the primary', () => {
    const t: Target = {
      ...need('albireo'),
      double: {
        primaryMag: 3,
        primaryCi: null,
        components: [
          { label: 'B', from: 'primary', sepArcsec: 1000, paDeg: 90, mag: 5, ci: null, epochYear: 2000, wdsId: 'x' },
          { label: 'C', from: 'B', sepArcsec: 1000, paDeg: 90, mag: 5, ci: null, epochYear: 2000, wdsId: 'x' },
        ],
      },
    };
    const r = doubleDetail(t, EYE.o, 1); // radius 1800"
    expect(r.components.find((x) => x.label === 'B')!.inField).toBe(true);
    expect(r.components.find((x) => x.label === 'C')!.inField).toBe(false); // 2000" from the primary
  });

  it('cites the naked-eye Mizar and Alcor split and the Epsilon Lyrae binocular split', () => {
    const m = doubleDetail(need('mizar'), EYE.o, EYE.o.trueFovDeg);
    expect(m.steps.some((s) => s.basis === 'cited' && s.sourceUrl?.startsWith('https://science.nasa.gov/'))).toBe(true);
    if (!t5HasWds()) return;
    const e = doubleDetail(need('epsilon-lyrae'), BINO.o, BINO.o.trueFovDeg);
    expect(e.steps.some((s) => s.basis === 'cited' && s.sourceUrl?.startsWith('https://www.celestron.com/'))).toBe(true);
  });
});

function t5HasWds(): boolean {
  return need('epsilon-lyrae').double?.components.some((c) => c.label === 'ε¹ B') ?? false;
}

describe('clusterDetail', () => {
  const t = need('pleiades');
  const merged = mergedStarsFor(t);
  const run = (c: { o: OpticsResult }, limit = c.o.limitingMag, zoom = 1) =>
    clusterDetail(t, merged, limit, c.o.trueFovDeg / zoom);

  it('naked eye count equals the sky stars within the cluster radius', () => {
    const radiusDeg = t.sizeArcmin!.major / 60 / 2;
    const expected = merged.filter(
      (s) => s.mag <= 6.5 && offsetFromCentre(t.position!, s).sepDeg <= radiusDeg,
    ).length;
    const eye = run(EYE);
    expect(eye.visibleStars).toBe(expected);
    expect(eye.visibleStars).toBeGreaterThanOrEqual(6);
  });

  it('binoculars see more; fit and data limits', () => {
    expect(run(BINO).visibleStars).toBeGreaterThan(run(EYE).visibleStars);
    expect(run(BINO).fitsInField).toBe(true);
    expect(run(T8_X).fitsInField).toBe(false);
    expect(run(EYE).dataLimited).toBe(false);
    for (const c of [BINO, ...TELESCOPES]) expect(run(c).dataLimited).toBe(true);
  });

  it('a brighter sky (limit 3 magnitudes lower) shows fewer stars', () => {
    expect(run(EYE, EYE.o.limitingMag - 3).visibleStars).toBeLessThan(run(EYE).visibleStars);
    // 자료가 8.0등급에서 끊겨 있어 한계 11 → 8 에서도 수가 같다(그래서 이 수는 아래쪽 한계다).
    expect(run(BINO, BINO.o.limitingMag - 3).visibleStars).toBe(run(BINO).visibleStars);
    expect(run(BINO).atLeast).toBe(true);
    expect(run(EYE).atLeast).toBe(false);
  });

  it('zooming in never adds stars', () => {
    for (const c of COMBOS) expect(run(c, c.o.limitingMag, 4).visibleStars).toBeLessThanOrEqual(run(c).visibleStars);
  });

  it('a cluster without a field is limited by the sky stars alone', () => {
    const bare: Target = { ...t, field: undefined };
    const r = clusterDetail(bare, merged, 7, 6.6);
    expect(r.dataLimited).toBe(true);
    expect(clusterDetail(bare, merged, 6.5, 6.6).dataLimited).toBe(false);
  });
});

describe('isDrawable', () => {
  const sky = { sunAltDeg: -30, moonAltDeg: -30, moonWash: 0 };
  const frame16 = (o: OpticsResult) => makeFrame({ width: 208, height: 208 }, o, 16, 0, sky);

  it('is true at 2 px and above', () => {
    const f = { px: (deg: number) => deg * 3600 }; // 1 px per arcsec
    expect(isDrawable(2, f)).toBe(true);
    expect(isDrawable(1.99, f)).toBe(false);
  });

  it('at zoom 16 on a 200 px circle every comfortably split pair is drawable', () => {
    expect(ZOOM_STEPS).toContain(16);
    for (const c of COMBOS) {
      const frame = frame16(c.o);
      expect(frame.radiusPx).toBe(100);
      const d = c.o.smallestDetailArcsec;
      for (const id of ['albireo', 'mizar', 'epsilon-lyrae', 'almach', 'acrux']) {
        const target = need(id);
        const r = doubleDetail(target, c.o, frame.shownFieldDeg);
        for (const comp of target.double?.components ?? []) {
          const res = r.components.find((x) => x.label === comp.label)!;
          if (res.tier === 'split' && comp.sepArcsec >= 1.5 * d) {
            expect(isDrawable(comp.sepArcsec, frame), `${id} ${comp.label} ${c.label}`).toBe(true);
          }
        }
      }
    }
  });
});

describe('basis', () => {
  it('every step has a basis, and cited steps have a source url', () => {
    const steps: DetailStep[] = [];
    for (const c of COMBOS) {
      steps.push(...allSteps(moonDetail(0.5, c.o, c.o.trueFovDeg)));
      steps.push(...allSteps(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, c.o)));
      steps.push(...allSteps(saturnDetail({ ringMajorArcsec: null, ringTiltDeg: 20 }, c.o)));
      for (const id of ['albireo', 'mizar', 'epsilon-lyrae', 'almach', 'acrux']) {
        steps.push(...allSteps(doubleDetail(need(id), c.o, c.o.trueFovDeg)));
      }
      const p = need('pleiades');
      steps.push(...allSteps(clusterDetail(p, mergedStarsFor(p), c.o.limitingMag, c.o.trueFovDeg)));
      for (const pi of PLANET_SAMPLES) steps.push(...allSteps(planetDetail(pi, c.o)));
    }
    expect(steps.length).toBeGreaterThan(50);
    for (const s of steps) {
      expect(['calculated', 'cited', 'derived', 'assumed']).toContain(s.basis);
      expect(s.textKo.length).toBeGreaterThan(0);
      if (s.basis === 'cited') expect(s.sourceUrl).toMatch(/^https:\/\//);
    }
  });
});

describe('fix round 1', () => {
  const eps = () => need('epsilon-lyrae');
  const comp = (id: string, o: OpticsResult, label: string, zoom = 1) =>
    doubleDetail(need(id), o, o.trueFovDeg / zoom).components.find((x) => x.label === label)!;

  it('Epsilon Lyrae to the naked eye is one star (two sources), and its close pairs are not split either', () => {
    const d = doubleDetail(eps(), EYE.o, EYE.o.trueFovDeg);
    for (const c of d.components) expect(c.tier).toBe('single');
    const cited = d.steps.filter((s) => s.basis === 'cited');
    expect(cited.some((s) => s.sourceUrl?.startsWith('https://www.celestron.com/'))).toBe(true);
    expect(cited.some((s) => s.sourceUrl?.startsWith('https://science.nasa.gov/'))).toBe(true);
    // 눈의 d 는 그대로다
    expect(EYE.o.smallestDetailArcsec).toBe(120);
    // 다른 장비는 그대로 갈라진다
    expect(comp('epsilon-lyrae', BINO.o, 'ε² C').tier).toBe('split');
    // 알코르는 맨눈에서 여전히 갈라진다
    expect(comp('mizar', EYE.o, 'Alcor').tier).toBe('split');
  });

  it('edge-on ring: no "rings are visible" citation; the edge-on sentence is cited instead (below 3 deg the tier is a dot: task 12 ruling)', () => {
    for (const tilt of [0, 2]) {
      const s = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: tilt }, T8_25.o);
      expect(s.ring).toBe('none');
      expect(s.steps.some((x) => x.id === 'saturn-ring-guide')).toBe(false);
      const edge = s.steps.find((x) => x.id === 'saturn-ring-edge-on');
      // |기울기| < 3° 라서 보여 주는 것(가정의 규칙)이므로 근거는 가정이다. 출처는 "옆으로 서면 거의 사라진다"는 사실에 대해서만 있다.
      expect(edge?.basis).toBe('assumed');
      expect(edge?.sourceUrl).toBe('https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn');
      expect(edge?.textKo).toBe('고리가 옆으로 서 있어서 거의 안 보여.');
      expect(s.steps.some((x) => x.textKo.includes('귀'))).toBe(false);
    }
    // 3° 이상: 틈(4.6″)은 d(2.67″) 이상인데 짧은 지름(2.09″)이 d 보다 작다 — 규칙(계산)이 말하는 옆으로 섬이라 출처 있음이다
    const rule = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 3 }, T70_20.o);
    expect(rule.ring).toBe('ears');
    expect(rule.steps.find((x) => x.id === 'saturn-ring-edge-on')?.basis).toBe('cited');
    const open = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, T8_25.o);
    expect(open.steps.some((x) => x.id === 'saturn-ring-guide')).toBe(true);
    expect(open.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(false);
  });

  it('cluster counts that hit the data limit read as lower bounds', () => {
    const t = need('pleiades');
    const r = clusterDetail(t, mergedStarsFor(t), BINO.o.limitingMag, BINO.o.trueFovDeg);
    expect(r.atLeast).toBe(true);
    const text = r.steps.find((s) => s.id === 'cluster-count')!.textKo;
    expect(text).toContain(`${r.visibleStars}개 이상`);
    const eye = clusterDetail(t, mergedStarsFor(t), 6.5, EYE.o.trueFovDeg);
    expect(eye.steps.find((s) => s.id === 'cluster-count')!.textKo).not.toContain('이상');
  });

  it('kind is passed explicitly: a hypothetical 15x binocular keeps the binocular citation, a 1x telescope would not be an eye', () => {
    expect(BINO.o.kind).toBe('binocular');
    expect(EYE.o.kind).toBe('eye');
    for (const c of TELESCOPES) expect(c.o.kind).toBe('telescope');
    const b15: OpticsResult = { ...BINO.o, magnification: 15 };
    const e = doubleDetail(eps(), b15, b15.trueFovDeg);
    expect(e.steps.some((s) => s.basis === 'cited' && s.sourceUrl?.startsWith('https://www.celestron.com/'))).toBe(true);
    const scope1x: OpticsResult = { ...T70_20.o, magnification: 1 };
    const m = doubleDetail(need('mizar'), scope1x, 60);
    expect(m.steps.some((s) => s.basis === 'cited')).toBe(false);
  });

  it('cluster guards: non-finite limit, unknown size', () => {
    const t = need('pleiades');
    const merged = mergedStarsFor(t);
    const bad = clusterDetail(t, merged, Number.NaN, 6.6);
    expect(bad.visibleStars).toBe(0);
    expect(bad.dataLimited).toBe(true);
    for (const s of bad.steps) expect(s.textKo).not.toMatch(/NaN|undefined|Infinity/);
    const inf = clusterDetail(t, merged, Number.POSITIVE_INFINITY, 6.6);
    expect(inf.visibleStars).toBe(0);
    const noSize: Target = { ...t, sizeArcmin: null };
    const r = clusterDetail(noSize, merged, 14, 6.6);
    const expected = merged.filter((s) => offsetFromCentre(t.position!, s).sepDeg <= 0.5).length;
    expect(r.visibleStars).toBe(expected);
    expect(r.fitsInField).toBe(false);
    const step = r.steps.find((s) => s.id === 'cluster-size-unknown');
    expect(step?.basis).toBe('assumed');
    const small = clusterDetail(noSize, merged, 14, 0.4);
    expect(small.visibleStars).toBe(merged.filter((s) => offsetFromCentre(t.position!, s).sepDeg <= 0.2).length);
  });

  it('exact boundaries', () => {
    // 배율 정확히 100, 기울기 정확히 8°
    const base = T8_X.o;
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, { ...base, magnification: 100 }).ring).toBe('cassini');
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, { ...base, magnification: 99.99 }).ring).toBe('ring');
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 8 }, base).ring).toBe('cassini');
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: -8 }, base).ring).toBe('cassini');
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 7.99 }, base).ring).toBe('ring');
    // 틈 = d 이면 ring
    const gap = (40 * (RING!.bInnerKm - RING!.saturnRadiusKm)) / (2 * RING!.aOuterKm);
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, { ...T8_25.o, smallestDetailArcsec: gap }).ring).toBe('ring');
    expect(saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, { ...T8_25.o, smallestDetailArcsec: gap * 1.0000001 }).ring).toBe('ears');
    // 간격 = d, d / 2
    const o = T70_20.o;
    const d = o.smallestDetailArcsec;
    const one = (sep: number) => doubleDetail(fakeDouble(sep), o, 1).components[0].tier;
    expect(one(d)).toBe('split');
    expect(one(d * 0.9999999)).toBe('elongated');
    expect(one(d / 2)).toBe('elongated');
    expect(one((d / 2) * 0.9999999)).toBe('single');
  });

  it('no step is "calculated" unless its inputs are (field from a field stop, or a cited field)', () => {
    const disk = (c: { o: OpticsResult }) => moonDetail(0.5, c.o, c.o.trueFovDeg).steps.find((s) => s.id === 'moon-disk')!.basis;
    expect(disk(T70_X)).toBe('calculated'); // 시야 조리개 식
    expect(disk(BINO)).toBe('calculated'); // 제조사가 적은 시야
    expect(disk(T70_20)).toBe('derived'); // 겉보기 시야를 가정
    expect(disk(EYE)).toBe('derived');
    const p = need('pleiades');
    const fits = (c: { o: OpticsResult }) =>
      clusterDetail(p, mergedStarsFor(p), c.o.limitingMag, c.o.trueFovDeg, c.o.trueFovBasis).steps.find((s) => s.id === 'cluster-fits')!.basis;
    expect(fits(T70_20)).toBe('derived');
    expect(fits(T70_X)).toBe('calculated');
    expect(fits(BINO)).toBe('calculated');
    for (const c of COMBOS) {
      const r = clusterDetail(p, mergedStarsFor(p), c.o.limitingMag, c.o.trueFovDeg);
      expect(r.steps.find((s) => s.id === 'cluster-count')!.basis).toBe('derived');
      // 자료의 한계 안내는 단계가 아니라 그리는 쪽의 R16 한 문장이다(전체 검토 고침 3). 자료의 한계 판정은 그대로 남는다.
      expect(r.steps.some((x) => x.id === 'cluster-data-limit')).toBe(false);
      expect(r.dataLimited).toBe(c.o.limitingMag > 8);
    }
  });

  it('children-facing texts have no technical parentheses or arcsecond numbers', () => {
    for (const c of COMBOS) {
      const texts = [
        ...saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, c.o).steps,
        ...doubleDetail(need('mizar'), c.o, c.o.trueFovDeg).steps,
        ...doubleDetail(eps(), c.o, c.o.trueFovDeg).steps,
        ...clusterDetail(need('pleiades'), mergedStarsFor(need('pleiades')), c.o.limitingMag, c.o.trueFovDeg).steps,
        ...moonDetail(0.5, c.o, c.o.trueFovDeg).steps,
        ...PLANET_SAMPLES.flatMap((pi) => planetDetail(pi, c.o).steps),
      ].map((s) => s.textKo);
      for (const x of texts) expect(x).not.toMatch(/[(（]|″/);
    }
  });
});

function fakeDouble(sep: number): Target {
  return {
    ...need('albireo'),
    double: {
      primaryMag: 3,
      primaryCi: null,
      components: [{ label: 'X', from: 'primary', sepArcsec: sep, paDeg: 90, mag: 5, ci: null, epochYear: 2000, wdsId: 'x' }],
    },
  };
}

describe('fix round 2', () => {
  it('edge-on wording only when the gap could be separated but the minor axis cannot', () => {
    const b = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 20 }, BINO.o);
    expect(b.ring).toBe('ears');
    expect(b.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(false);
    expect(b.steps.some((x) => x.textKo.includes('서 있어서'))).toBe(false);
    expect(b.steps.some((x) => x.id === 'saturn-ring-ears')).toBe(true);
    // 8"·X-Cel (d 0.9") : 기울기 2° 면 짧은 지름 1.4" 라 이미 고리가 따로 보인다
    for (const tilt of [0, 1]) {
      const s = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: tilt }, T8_X.o);
      expect(s.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(true);
    }
    // 틈이 d 보다 작으면 기울기 3° 이상에서는 옆으로 섰다고 말하지 않는다(70mm·20mm 의 d 를 틈보다 크게).
    // 3° 아래에서는 작업 12 의 판정대로 고리가 안 보이는 점이다.
    const coarse = { ...T70_20.o, smallestDetailArcsec: 6 };
    const c = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 5 }, coarse);
    expect(c.ring).toBe('ears');
    expect(c.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(false);
    const c0 = saturnDetail({ ringMajorArcsec: 40, ringTiltDeg: 0 }, coarse);
    expect(c0.ring).toBe('none');
    expect(c0.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(true);
  });

  it('a zero count reads as zero, not as "0 or more"', () => {
    const t = need('pleiades');
    const limited = clusterDetail(t, [], 11, 6.6);
    expect(limited.visibleStars).toBe(0);
    expect(limited.steps.find((x) => x.id === 'cluster-count')!.textKo).toBe('자료 안에서는 보이는 별이 없어.');
    const plain = clusterDetail(t, [], 6.5, 6.6);
    expect(plain.steps.find((x) => x.id === 'cluster-count')!.textKo).toBe('이 장비로는 성단의 별이 보이지 않아.');
  });

  it('a Moon larger than the field says so instead of a percentage over 100', () => {
    const big = moonDetail(0.5, T8_X.o, T8_X.o.trueFovDeg);
    expect(big.diskFraction).toBeGreaterThan(1);
    expect(big.steps[0].textKo).toBe('달이 시야보다 커. 한 번에 다 들어오지 않아.');
    const small = moonDetail(0.5, T70_20.o, T70_20.o.trueFovDeg);
    expect(small.steps[0].textKo).toBe('달은 보이는 시야의 45%를 채워.');
  });
});

// ---------------------------------------------------------------- 구상성단, 성운, 은하 (작업 16)
describe('fuzzyDetail', () => {
  const FUZZY = TARGETS.filter((t) => t.kind === 'globular' || t.kind === 'nebula' || t.kind === 'galaxy');
  const dark = (o: OpticsResult) => ({ limitingMag: o.limitingMag, skyBrightness: 0 });
  const fz = (id: string, c: { o: OpticsResult }, sky = dark(c.o)) => fuzzyDetail(need(id), c.o, sky, c.o.trueFovDeg);
  const texts = (d: { steps: DetailStep[] }) => d.steps.map((s) => s.textKo);
  const R19 = '큰 망원경으로는 가장자리의 별이 낱낱이 보이기 시작해. 이 화면에는 그 별들의 자료가 없어서 그리지 않았어.';

  it('target data: the eleven targets with the values the tests below rely on', () => {
    expect(FUZZY.map((t) => t.id).sort()).toEqual(
      ['47-tucanae', 'andromeda', 'carina-nebula', 'lagoon-nebula', 'lmc', 'm13', 'm81', 'm82', 'omega-centauri', 'orion-nebula', 'ring-nebula'].sort(),
    );
    expect(need('carina-nebula').magBand).toBe('B');
    expect(need('andromeda').sizeArcmin).toMatchObject({ major: 177.83, minor: 69.66, paDeg: 35 });
  });

  it('naked eye (limit 6.5): Andromeda and the LMC are faint or better, M13, M57 and M81 are none', () => {
    expect(['faint', 'clear']).toContain(fz('andromeda', EYE).visible);
    expect(['faint', 'clear']).toContain(fz('lmc', EYE).visible);
    for (const id of ['m13', 'ring-nebula', 'm81']) expect(fz(id, EYE).visible, id).toBe('none');
  });

  it('visible follows the written-out rule: none above limit − 1, clear at or below limit − 4, faint between', () => {
    for (const c of COMBOS) {
      for (const t of FUZZY) {
        const limit = c.o.limitingMag;
        const want = t.mag! > limit - 1 ? 'none' : t.mag! <= limit - 4 ? 'clear' : 'faint';
        expect(fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg).visible, `${t.id} | ${c.label}`).toBe(want);
      }
    }
  });

  it('opacity is pinned: 8" with the 25 mm eyepiece 0.4456, with the 9 mm 0.2948 (dark night, clear target)', () => {
    // 25 mm: 배율 1200 ÷ 25 = 48, exit pupil 203 ÷ 48 = 4.229 mm → 0.6 × (0.35 + 0.65 × 4.229 ÷ 7) = 0.4456
    expect(T8_25.o.exitPupilMm).toBeCloseTo(4.229, 3);
    expect(fz('orion-nebula', T8_25).visible).toBe('clear');
    expect(fz('orion-nebula', T8_25).opacity).toBeCloseTo(0.4456, 3);
    // 9 mm: 1200 ÷ 9 = 133.3, exit pupil 1.5225 mm → 0.6 × (0.35 + 0.65 × 1.5225 ÷ 7) = 0.2948
    expect(T8_X.o.exitPupilMm).toBeCloseTo(1.5225, 3);
    expect(fz('orion-nebula', T8_X).opacity).toBeCloseTo(0.2948, 3);
    expect(fz('orion-nebula', T8_X).opacity).toBeLessThan(fz('orion-nebula', T8_25).opacity);
  });

  it('opacity: written-out formula over every target × combination × sky, never above 0.6, 0 when none', () => {
    for (const c of COMBOS) {
      for (const t of [...FUZZY, { ...need('m13'), mag: null } as Target]) {
        for (const sb of [0, 0.3, 0.8]) {
          const sky = { limitingMag: c.o.limitingMag - 2 * sb, skyBrightness: sb };
          const d = fuzzyDetail(t, c.o, sky, c.o.trueFovDeg);
          const tier = t.mag === null ? 'unknown' : t.mag > sky.limitingMag - 1 ? 'none' : t.mag <= sky.limitingMag - 4 ? 'clear' : 'faint';
          const want = tier === 'none' ? 0 : Math.min(0.6, 0.6 * (0.35 + 0.65 * Math.min(1, c.o.apertureMm / c.o.magnification / 7)) * (tier === 'clear' ? 1 : 0.5) * (1 - sb));
          expect(d.opacity, `${t.id} | ${c.label} | ${sb}`).toBeCloseTo(want, 9);
          expect(d.opacity).toBeLessThanOrEqual(0.6);
        }
      }
    }
  });

  it('a brighter sky, a bright Moon or a high Sun, makes more targets none', () => {
    const noneCount = (sky: (o: OpticsResult) => { limitingMag: number; skyBrightness: number }) =>
      COMBOS.reduce((n, c) => n + FUZZY.filter((t) => fuzzyDetail(t, c.o, sky(c.o), c.o.trueFovDeg).visible === 'none').length, 0);
    const base = noneCount(dark);
    const moon = noneCount((o) => ({ limitingMag: o.limitingMag - 1.5, skyBrightness: 0.15 }));
    const dusk = noneCount((o) => ({ limitingMag: o.limitingMag - 8, skyBrightness: 0.5 }));
    expect(moon).toBeGreaterThan(base);
    expect(dusk).toBeGreaterThan(moon);
  });

  it('a target without a magnitude is unknown: drawn faint with its own sentence', () => {
    const t: Target = { ...need('m13'), mag: null, magBand: null };
    const d = fuzzyDetail(t, T8_25.o, dark(T8_25.o), T8_25.o.trueFovDeg);
    expect(d.visible).toBe('unknown');
    expect(d.opacity).toBeCloseTo(0.6 * (0.35 + 0.65 * (T8_25.o.exitPupilMm / 7)) * 0.5, 9);
    expect(texts(d)).toContain('이 대상은 밝기 자료가 없어서 흐리게 그렸어.');
    expect(d.steps[0].textKo).toBe('이 대상은 밝기 자료가 없어서 흐리게 그렸어.');
  });

  it('none: only the visibility sentence; the sky sentence when the instrument alone would show it', () => {
    const eye = fz('m13', EYE);
    expect(texts(eye)).toEqual(['이 장비로는 보이지 않아.']);
    expect(eye.opacity).toBe(0);
    // 8" in a bright sky: the instrument limit (14) would show Orion (4), the sky limit does not
    const bright = fuzzyDetail(need('orion-nebula'), T8_25.o, { limitingMag: 2, skyBrightness: 0.9 }, T8_25.o.trueFovDeg);
    expect(bright.visible).toBe('none');
    expect(texts(bright)).toEqual(['하늘이 밝아서 안 보여.']);
    // Ring Nebula (8.8) in the binocular (7x50 limit 7.5 + 5·log10(5) = 11.0) is clear; at the sky limit 6 it is sky-hidden
    expect(texts(fuzzyDetail(need('ring-nebula'), BINO.o, { limitingMag: 6, skyBrightness: 0.5 }, BINO.o.trueFovDeg))).toEqual(['하늘이 밝아서 안 보여.']);
    for (const s of bright.steps) expect(s.basis).toBe('assumed');
  });

  it('pointLike is major axis < d: the Ring Nebula (76″) is point-like to the eye (d 120″) but not in the binocular (d 17.1″)', () => {
    expect(fz('ring-nebula', EYE).pointLike).toBe(true);
    const b = fz('ring-nebula', BINO);
    expect(b.pointLike).toBe(false);
    for (const c of COMBOS) for (const t of FUZZY) expect(fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg).pointLike, `${t.id} | ${c.label}`).toBe(t.sizeArcmin!.major * 60 < c.o.smallestDetailArcsec);
    // visible and point-like: the sentence says so
    const t: Target = { ...need('ring-nebula'), mag: 3 };
    expect(texts(fuzzyDetail(t, EYE.o, dark(EYE.o), EYE.o.trueFovDeg))).toContain('작은 점처럼 보여.');
  });

  it('Andromeda in 8"·X-Cel does not fit; the sentence says only the middle shows. Smaller objects fit', () => {
    const d = fz('andromeda', T8_X);
    expect(d.fitsInField).toBe(false);
    expect(texts(d)).toContain('시야보다 훨씬 커서 가운데만 보여.');
    expect(fz('m82', T8_X).fitsInField).toBe(true);
    for (const c of COMBOS) for (const t of FUZZY) expect(fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg).fitsInField, `${t.id} | ${c.label}`).toBe(t.sizeArcmin!.major / 60 <= c.o.trueFovDeg);
  });

  it('every nebula and galaxy that is visible says the eye sees it grey; globulars do not', () => {
    for (const c of COMBOS) {
      for (const t of FUZZY) {
        const d = fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg);
        const has = texts(d).includes('사진과 달리 눈으로는 회색으로 보여.');
        expect(has, `${t.id} | ${c.label}`).toBe(d.visible !== 'none' && t.kind !== 'globular');
      }
    }
  });

  it('B-band target (Carina Nebula) says the magnitude is blue-light based, others do not', () => {
    const d = fz('carina-nebula', BINO);
    expect(d.visible).not.toBe('none');
    expect(texts(d)).toContain('밝기는 파란빛 기준의 값이야.');
    expect(texts(fz('orion-nebula', BINO))).not.toContain('밝기는 파란빛 기준의 값이야.');
  });

  it('orientation sentence only when the minor axis exists and differs from the major axis (a circle has no orientation to miss)', () => {
    const NOORI = '방향 자료가 없어서 가로로 그렸어.';
    for (const c of COMBOS) {
      for (const t of FUZZY) {
        const d = fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg);
        const sz = t.sizeArcmin!;
        const want = d.visible !== 'none' && !d.pointLike && sz.minor !== null && sz.minor !== sz.major && sz.paDeg === null;
        expect(texts(d).includes(NOORI), `${t.id} | ${c.label}`).toBe(want);
      }
    }
    expect(texts(fz('orion-nebula', BINO))).toContain(NOORI);
    expect(texts(fz('carina-nebula', BINO))).not.toContain(NOORI);
    expect(texts(fz('m13', T8_X))).not.toContain(NOORI);
    expect(texts(fz('andromeda', BINO))).not.toContain(NOORI);
  });

  it('the unresolved-stars sentence: globulars only, aperture ≥ 100 mm and magnification ≥ 100', () => {
    for (const c of COMBOS) {
      for (const t of FUZZY) {
        const d = fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg);
        const want = t.kind === 'globular' && d.visible !== 'none' && c.o.apertureMm >= 100 && c.o.magnification >= 100;
        expect(texts(d).includes(R19), `${t.id} | ${c.label}`).toBe(want);
      }
    }
    expect(texts(fz('m13', T8_X))).toContain(R19);
    expect(texts(fz('m13', T8_25))).not.toContain(R19); // 48x
    expect(texts(fz('m13', T70_X))).not.toContain(R19); // 70 mm
    // 이 조합만 그 문장을 한다
    const labels = COMBOS.filter((c) => texts(fz('m13', c)).includes(R19)).map((c) => c.label);
    expect(labels.sort()).toEqual(['125mm 복합 망원경 · X-Cel LX 9mm', '203mm 반사 망원경 · X-Cel LX 9mm']);
  });

  it('steps: order, no duplicates, and every step is assumed except the pure field geometry', () => {
    for (const c of COMBOS) {
      for (const t of [...FUZZY, { ...need('m13'), mag: null } as Target]) {
        const d = fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg);
        expect(new Set(d.steps.map((s) => s.id)).size).toBe(d.steps.length);
        expect(new Set(texts(d)).size).toBe(d.steps.length);
        for (const s of d.steps) {
          if (s.id === 'fuzzy-fits' || s.id === 'fuzzy-larger' || s.id === 'fuzzy-much-larger' || s.id === 'fuzzy-larger-screen') {
            const field = c.o.trueFovBasis === 'calculated' || c.o.trueFovBasis === 'cited';
            expect(s.basis, `${t.id} | ${c.label}`).toBe(field && t.sizeArcmin!.basis === 'cited' ? 'calculated' : 'derived');
          } else expect(s.basis, `${t.id} | ${c.label} | ${s.id}`).toBe('assumed');
        }
        // visibility sentence first
        if (d.visible === 'none' || d.visible === 'unknown') expect(d.steps[0].id).toMatch(/^fuzzy-(none|unknown)/);
        // size sentence before the grey/band/orientation/R19 sentences
        const ids = d.steps.map((s) => s.id);
        const order = ['fuzzy-point', 'fuzzy-fits', 'fuzzy-larger', 'fuzzy-much-larger', 'fuzzy-larger-screen', 'fuzzy-grey', 'fuzzy-band-b', 'fuzzy-no-orientation', 'fuzzy-globular-stars'];
        const idx = ids.map((i) => order.indexOf(i)).filter((i) => i >= 0);
        expect(idx).toEqual([...idx].sort((a, b) => a - b));
        if (d.visible === 'none') expect(ids.length).toBe(1);
      }
    }
  });

  it('the pure visibility rule is the one in astro/observability (same call as the target sheet)', async () => {
    const { detectability } = await import('../astro/observability');
    for (const c of COMBOS) for (const t of FUZZY) expect(fuzzyDetail(t, c.o, dark(c.o), c.o.trueFovDeg).visible).toBe(detectability(t.kind, t.mag, c.o.limitingMag));
  });

  it('a size that is missing is not invented: a dot with its own sentence', () => {
    const t: Target = { ...need('m13'), sizeArcmin: null };
    const d = fuzzyDetail(t, BINO.o, dark(BINO.o), BINO.o.trueFovDeg);
    expect(d.pointLike).toBe(false);
    expect(d.fitsInField).toBe(false);
    expect(texts(d)).toContain('크기를 몰라서 작은 점으로 그렸어.');
  });
});

describe('전체 검토 고침 5·6: 진짜 시야와 확대한 화면을 나눈다', () => {
  it('doubleDetail: 미자르 130mm·25mm 확대 16 — Alcor(715.5″)는 진짜 시야 안, 확대한 화면 밖', () => {
    const o = T130_25.o;
    expect(715.5).toBeLessThan((o.trueFovDeg * 3600) / 2);
    const a16 = doubleDetail(need('mizar'), o, o.trueFovDeg / 16).components.find((x) => x.label === 'Alcor')!;
    expect(a16.inField).toBe(false);
    expect(a16.inTrueField).toBe(true);
    const a1 = doubleDetail(need('mizar'), o, o.trueFovDeg).components.find((x) => x.label === 'Alcor')!;
    expect([a1.inField, a1.inTrueField]).toEqual([true, true]);
    // 실제 이중성의 짝별은 모든 장비의 진짜 시야 안이다(가장 좁은 진짜 시야도 Alcor 715.5″ 보다 넓다). 진짜 시야 밖은 가짜 쌍으로.
    for (const c of COMBOS) expect(doubleDetail(need('mizar'), c.o, c.o.trueFovDeg / 16).components.every((x) => x.inTrueField), c.label).toBe(true);
    const far = (T8_X.o.trueFovDeg * 3600) / 2 + 50;
    const x = doubleDetail(fakeDouble(far), T8_X.o, T8_X.o.trueFovDeg).components[0];
    expect([x.inField, x.inTrueField]).toEqual([false, false]);
  });

  it('clusterDetail: 진짜 시야보다 크면 "성단이 시야보다 커서 일부만 보여.", 진짜 시야에는 들어오는데 확대한 화면보다 크면 "성단이 확대한 화면보다 커서 일부만 보여."', () => {
    const p = need('pleiades');
    const merged = mergedStarsFor(p);
    const fits = (c: { o: OpticsResult }, zoom: number) => {
      const r = clusterDetail(p, merged, c.o.limitingMag, c.o.trueFovDeg / zoom, c.o.trueFovBasis, { trueFovDeg: c.o.trueFovDeg });
      return r.steps.find((s) => s.id === 'cluster-fits')!.textKo;
    };
    expect(p.sizeArcmin!.major / 60).toBeLessThanOrEqual(BINO.o.trueFovDeg);
    expect(p.sizeArcmin!.major / 60).toBeGreaterThan(BINO.o.trueFovDeg / 4);
    expect(fits(BINO, 1)).toBe('성단이 시야에 다 들어와.');
    expect(fits(BINO, 4)).toBe('성단이 확대한 화면보다 커서 일부만 보여.');
    expect(p.sizeArcmin!.major / 60).toBeGreaterThan(T70_20.o.trueFovDeg);
    expect(fits(T70_20, 1)).toBe('성단이 시야보다 커서 일부만 보여.');
    expect(fits(T70_20, 4)).toBe('성단이 시야보다 커서 일부만 보여.');
    // 진짜 시야를 넘기지 않으면(예전 부르기) 보이는 시야를 진짜 시야로 본다
    expect(clusterDetail(p, merged, BINO.o.limitingMag, BINO.o.trueFovDeg / 4).steps.find((s) => s.id === 'cluster-fits')!.textKo).toBe('성단이 시야보다 커서 일부만 보여.');
  });

  it('fuzzyDetail: "훨씬"은 긴 축 > 진짜 시야 × 1.5 일 때만, 그 아래는 "시야보다 커서 일부만 보여.", 확대한 화면만 넘으면 "확대한 화면보다 커서 일부만 보여."', () => {
    const o = T70_20.o;
    const fovArcmin = o.trueFovDeg * 60;
    const fake = (major: number): Target => ({ ...need('m13'), sizeArcmin: { major, minor: null, paDeg: null, basis: 'cited' } });
    const sizeText = (major: number, zoom: number) => {
      const d = fuzzyDetail(fake(major), o, { limitingMag: o.limitingMag, skyBrightness: 0 }, o.trueFovDeg / zoom);
      return d.steps.find((s) => s.id.startsWith('fuzzy-fits') || s.id.startsWith('fuzzy-larger') || s.id === 'fuzzy-much-larger')?.textKo;
    };
    expect(sizeText(fovArcmin * 0.9, 1)).toBe('시야에 다 들어와.');
    expect(sizeText(fovArcmin * 1.01, 1)).toBe('시야보다 커서 일부만 보여.');
    expect(sizeText(fovArcmin * 1.5, 1)).toBe('시야보다 커서 일부만 보여.');
    expect(sizeText(fovArcmin * 1.51, 1)).toBe('시야보다 훨씬 커서 가운데만 보여.');
    expect(sizeText(fovArcmin * 1.2, 4)).toBe('시야보다 커서 일부만 보여.');
    expect(sizeText(fovArcmin * 0.9, 4)).toBe('확대한 화면보다 커서 일부만 보여.');
    expect(sizeText(fovArcmin * 0.2, 4)).toBe('시야에 다 들어와.');
    // 안드로메다는 70AZ·20mm 의 진짜 시야보다 1.5배 넘게 크다
    const and = need('andromeda');
    expect(and.sizeArcmin!.major).toBeGreaterThan(1.5 * fovArcmin);
    expect(fuzzyDetail(and, o, { limitingMag: o.limitingMag, skyBrightness: 0 }, o.trueFovDeg).steps.map((s) => s.textKo)).toContain('시야보다 훨씬 커서 가운데만 보여.');
  });
});

describe('전체 검토 고침 4: 성단의 별이 안 보일 때 하늘 탓과 장비 탓을 가른다', () => {
  const p = need('pleiades');
  const merged = mergedStarsFor(p);
  const count = (limit: number, instrument: number | undefined) =>
    clusterDetail(p, merged, limit, BINO.o.trueFovDeg, BINO.o.trueFovBasis, { instrumentLimitMag: instrument }).steps.find((s) => s.id === 'cluster-count')!;

  it('밝은 하늘에서 0개: "하늘이 밝아서 성단의 별이 안 보여." (가정)', () => {
    expect(count(-5, BINO.o.limitingMag)).toEqual({ id: 'cluster-count', textKo: '하늘이 밝아서 성단의 별이 안 보여.', basis: 'assumed' });
  });
  it('장비의 한계로도 0개: "이 장비로는 성단의 별이 보이지 않아." (하늘 탓이 없으면 근사, 있으면 가정)', () => {
    // 플레이아데스에서 가장 밝은 별은 2.8등급쯤: 한계 1 이면 장비로도 하나도 안 보인다
    expect(count(1, 1)).toEqual({ id: 'cluster-count', textKo: '이 장비로는 성단의 별이 보이지 않아.', basis: 'derived' });
    expect(count(-5, 1)).toEqual({ id: 'cluster-count', textKo: '이 장비로는 성단의 별이 보이지 않아.', basis: 'assumed' });
  });
  it('별이 보이는 수의 근거: 하늘이 한계를 줄였으면 가정, 아니면 근사. 장비의 한계를 넘기지 않으면(예전 부르기) 그대로 근사', () => {
    expect(count(5, BINO.o.limitingMag).basis).toBe('assumed');
    expect(count(5, BINO.o.limitingMag).textKo).toMatch(/^성단 안에서 별 \d+개가 보여\.$/);
    expect(count(BINO.o.limitingMag, BINO.o.limitingMag).basis).toBe('derived');
    expect(count(5, undefined).basis).toBe('derived');
  });
});
