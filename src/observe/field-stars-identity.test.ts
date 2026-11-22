import { describe, expect, it } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { decAtEpoch, starAtEpoch, yearsSinceJ2000 } from '../astro/stars';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import { allEquipment, NAKED_EYE, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { TARGETS, type Target } from '../targets/targets';
import { clusterDetail } from './detail';
import { drawCluster } from './draw-cluster';
import { createFakeContext } from './fake-context';
import { catalogueNotice, COMPONENT_MATCH_ARCSEC, componentOffsetsArcsec, inView, starsInView, type EpochStar } from './field-stars';
import { offsetFromCentre } from './eyepiece-geometry';
import { makeFrame, type DrawInput, type DrawResult, type Note, type ObserveFrame, type Zoom } from './frame';
import { stepNote } from './note-role';
import { fillDot, starColor, starRadiusPx } from './star-dot';

// 최종 검토 C1: 시야 근처의 별만 옮기도록 바꾼 뒤에도 관측창의 별(고른 별, 자리, 밝기, 순서)과 성단의 별 세기가
// 바꾸기 전과 똑같다. 기준(oracle)은 바꾸기 전(080aa76)의 fieldStarsAtEpoch 와 drawCluster 를 그대로 옮긴 것이다.

const DEG = Math.PI / 180;
/** 080aa76 의 starAtEpoch 본문(이 작업이 그 함수의 적위 식을 decAtEpoch 로 떼어 냈다). */
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
function oldStarAtEpoch(star: { raHours: number; decDeg: number; pmRaMasYr: number; pmDecMasYr: number }, when: Date) {
  const years = (when.getTime() - J2000_MS) / (365.25 * 86400000);
  if (star.pmRaMasYr === 0 && star.pmDecMasYr === 0) {
    return { raHours: star.raHours, decDeg: star.decDeg };
  }
  const cosDec = Math.max(Math.cos(star.decDeg * DEG), 1e-9);
  const dRaDeg = (star.pmRaMasYr / cosDec / 3.6e6) * years;
  const dDecDeg = (star.pmDecMasYr / 3.6e6) * years;
  return { raHours: star.raHours + dRaDeg / 15, decDeg: star.decDeg + dDecDeg };
}
function oldEastNorthArcsec(centre: { raHours: number; decDeg: number }, star: { raHours: number; decDeg: number }) {
  const o = offsetFromCentre(centre, star);
  const s = o.sepDeg * 3600;
  return { east: s * Math.sin(o.paDeg * DEG), north: s * Math.cos(o.paDeg * DEG) };
}
function oldFieldStarsAtEpoch(input: DrawInput): EpochStar[] {
  const t = input.target;
  const seen = new Set<number>();
  const out: EpochStar[] = [];
  const primary = t.star && t.double ? oldStarAtEpoch(t.star, input.when) : null;
  const comps = primary ? componentOffsetsArcsec(t) : [];
  const nearComponent = (p: { raHours: number; decDeg: number }): boolean => {
    if (!primary) return false;
    if (Math.abs(p.decDeg - primary.decDeg) > 1) return false;
    const en = oldEastNorthArcsec(primary, p);
    return comps.some((c) => Math.hypot(c.east - en.east, c.north - en.north) <= COMPONENT_MATCH_ARCSEC);
  };
  for (const s of [...input.skyStars, ...(t.field?.stars ?? [])]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    if (primary && t.star && s.id === t.star.id) continue;
    const p = oldStarAtEpoch(s, input.when);
    if (nearComponent(p)) continue;
    out.push({ id: s.id, raHours: p.raHours, decDeg: p.decDeg, mag: s.mag, ci: s.ci });
  }
  return out;
}
function oldDrawCluster(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  const t = input.target;
  const centre = t.position;
  if (!centre) return { notes: [], drew: false };
  const stars = oldFieldStarsAtEpoch(input);
  const detail = clusterDetail(t, stars, frame.limitingMag, frame.shownFieldDeg, frame.optics.trueFovBasis, {
    trueFovDeg: frame.optics.trueFovDeg,
    instrumentLimitMag: frame.optics.limitingMag,
  });
  const notes: Note[] = detail.steps.map(stepNote);
  const shown = inView(stars, centre, frame);
  for (const s of shown) {
    fillDot(ctx, frame.cx + frame.px(s.x), frame.cy + frame.px(s.y), starRadiusPx(s.mag, frame.limitingMag, frame.radiusPx), starColor(s.ci));
  }
  const notice = catalogueNotice(t, frame);
  if (notice) notes.push(notice);
  return { notes, drew: shown.length > 0 };
}

function sky(): Star[] {
  const f = shippedStars.fields as string[];
  const idx = (k: string) => f.indexOf(k);
  return (shippedStars.stars as (number | null)[][]).map((r) => ({
    id: r[idx('id')] as number,
    hip: r[idx('hip')],
    raHours: r[idx('raHours')] as number,
    decDeg: r[idx('decDeg')] as number,
    mag: r[idx('mag')] as number,
    ci: r[idx('ci')],
    pmRaMasYr: r[idx('pmRaMasYr')] as number,
    pmDecMasYr: r[idx('pmDecMasYr')] as number,
  }));
}
const SKY = sky();
const seoul = PLACES.find((p) => p.id === 'seoul')!;
const NIGHT = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const SIZE = { width: 360, height: 360 };
/** 앱의 날짜 범위(1900~2100)의 양 끝과 그 사이. */
const INSTANTS = ['1900-01-01T00:00:00Z', '1950-06-15T12:00:00Z', '2000-01-01T12:00:00Z', '2026-11-20T13:00:00Z', '2063-03-01T03:00:00Z', '2100-12-31T23:59:00Z'].map((s) => new Date(s));
const STAR_TARGETS = TARGETS.filter((t) => t.kind !== 'moon' && t.kind !== 'planet');
const cases = (): { eq: Equipment; zoom: Zoom }[] => [
  ...allEquipment().map((eq) => ({ eq, zoom: 1 as Zoom })),
  { eq: NAKED_EYE, zoom: 16 },
  { eq: { kind: 'binocular', binocularId: 'cometron-7x50' }, zoom: 4 },
];
const centreOf = (t: Target, when: Date) => t.position ?? oldStarAtEpoch(t.star!, when);

describe('관측창의 별이 바꾸기 전과 같다(앱의 모든 별 대상, 모든 장비, 날짜 범위 전체)', () => {
  it('starAtEpoch 와 decAtEpoch 가 앱의 별 8,920개 모두에서 바꾸기 전의 식과 같은 값이다(날짜 범위의 양 끝 포함)', () => {
    expect(SKY).toHaveLength(8920);
    for (const when of INSTANTS) {
      const years = yearsSinceJ2000(when);
      for (const s of SKY) {
        const want = oldStarAtEpoch(s, when);
        expect(starAtEpoch(s, when)).toEqual(want);
        expect(decAtEpoch(s, years)).toBe(want.decDeg);
      }
    }
  });

  it('대상이 21개이고 장비가 12가지다(목록이 줄어 시험이 비지 않게)', () => {
    expect(STAR_TARGETS).toHaveLength(21);
    expect(allEquipment()).toHaveLength(12);
  });

  for (const t of STAR_TARGETS) {
    it(`${t.id}: starsInView 가 고른 별·자리·밝기·순서가 같다`, () => {
      let compared = 0;
      for (const when of INSTANTS) {
        const input = { target: t, place: seoul, when, skyStars: SKY };
        const centre = centreOf(t, when);
        for (const { eq, zoom } of cases()) {
          const frame = makeFrame(SIZE, opticsOf(eq), zoom, 37, NIGHT);
          const want = inView(oldFieldStarsAtEpoch(input), centre, frame);
          expect(starsInView(input, centre, frame), `${t.id} ${when.toISOString()} ${JSON.stringify(eq)} x${zoom}`).toEqual(want);
          compared += want.length;
        }
      }
      expect(compared).toBeGreaterThan(0);
    });
  }

  it('같은 id 는 거르기 전에 먼저 나온 것으로 정한다: 시야 밖의 하늘의 별이 같은 id 의 주변 별을 막고, 하늘의 별끼리 같은 id 도 그렇다', () => {
    const t = STAR_TARGETS.find((x) => x.id === 'pleiades')!;
    const when = INSTANTS[3];
    const frame = makeFrame(SIZE, opticsOf({ kind: 'binocular', binocularId: 'cometron-7x50' }), 1, 37, NIGHT);
    const field = t.field!.stars[0];
    const far = { ...field, decDeg: field.decDeg - 40 } as Star; // 같은 id, 시야 밖
    const near = SKY.find((s) => Math.abs(s.decDeg - t.position!.decDeg) < 1 && offsetFromCentre(t.position!, s).sepDeg < 2)!;
    const skies: Star[][] = [
      [...SKY, far], // 하늘의 별끼리는 같은 id 가 없다
      [{ ...near, decDeg: near.decDeg - 40 }, ...SKY], // 하늘의 별끼리 같은 id: 먼저 나온 시야 밖의 것
      [far, ...SKY, far],
    ];
    for (const skyStars of skies) {
      const input = { target: t, place: seoul, when, skyStars };
      const want = inView(oldFieldStarsAtEpoch(input), t.position!, frame);
      expect(starsInView(input, t.position!, frame)).toEqual(want);
    }
    expect(starsInView({ target: t, place: seoul, when, skyStars: skies[0] }, t.position!, frame).map((s) => s.id)).not.toContain(field.id);
    expect(starsInView({ target: t, place: seoul, when, skyStars: skies[1] }, t.position!, frame).map((s) => s.id)).not.toContain(near.id);
  });

  for (const t of STAR_TARGETS.filter((x) => x.kind === 'openCluster')) {
    it(`${t.id}: drawCluster 의 캔버스 호출과 안내(별의 수)가 같다`, () => {
      for (const when of INSTANTS) {
        const input = { target: t, place: seoul, when, skyStars: SKY };
        for (const { eq, zoom } of cases()) {
          const frame = makeFrame(SIZE, opticsOf(eq), zoom, 37, NIGHT);
          const a = createFakeContext();
          const b = createFakeContext();
          const want = oldDrawCluster(a.ctx, frame, input);
          const got = drawCluster(b.ctx, frame, input);
          const tag = `${t.id} ${when.toISOString()} ${JSON.stringify(eq)} x${zoom}`;
          expect(got, tag).toEqual(want);
          expect(b.log.calls, tag).toEqual(a.log.calls);
        }
      }
    });
  }
});
