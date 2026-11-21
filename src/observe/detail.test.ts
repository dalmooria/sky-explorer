import { afterEach, describe, expect, it, vi } from 'vitest';
import { allEquipment, equipmentLabel, type Equipment } from '../optics/equipment';
import { opticsOf, type OpticsResult } from '../optics/optics';
import { targetById, type DoubleComponent, type Target } from '../targets/targets';
import { offsetFromCentre } from './eyepiece-geometry';
import { makeFrame, ZOOM_STEPS } from './frame';
import { CAPABILITIES, RING } from './reference-data';
import { clusterDetail, doubleDetail, isDrawable, moonDetail, saturnDetail, type DetailStep, type RingTier } from './detail';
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
    expect(run(BINO, BINO.o.limitingMag - 3).visibleStars).toBeLessThanOrEqual(run(BINO).visibleStars);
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
    }
    expect(steps.length).toBeGreaterThan(50);
    for (const s of steps) {
      expect(['calculated', 'cited', 'derived', 'assumed']).toContain(s.basis);
      expect(s.textKo.length).toBeGreaterThan(0);
      if (s.basis === 'cited') expect(s.sourceUrl).toMatch(/^https:\/\//);
    }
  });
});
