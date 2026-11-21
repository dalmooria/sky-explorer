import { describe, expect, it } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { starAtEpoch } from '../astro/stars';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import { opticsOf } from '../optics/optics';
import { targetById, type Target } from '../targets/targets';
import { offsetFromCentre } from './eyepiece-geometry';
import { componentOffsetsArcsec, starsInView } from './field-stars';
import { makeFrame, type Zoom } from './frame';

const seoul = PLACES.find((p) => p.id === 'seoul')!;
const NIGHT = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const SIZE = { width: 208, height: 208 }; // 반지름 100
const BINO = opticsOf({ kind: 'binocular', binocularId: 'cometron-7x50' });
const SCOPE70 = opticsOf({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' });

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
const when = new Date('2026-08-01T13:00:00Z');

describe('starsInView', () => {
  it('하늘의 별과 주변 별에 같은 id 가 있어도 한 번만 나온다', () => {
    const t = targetById('pleiades')!;
    const dup = t.field!.stars[0];
    const input = { target: t, place: seoul, when, skyStars: [...SKY, { ...dup }] };
    const frame = makeFrame(SIZE, BINO, 1, 0, NIGHT);
    const out = starsInView(input, t.position!, frame);
    const ids = out.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(dup.id);
  });

  it('이중성: 주별 자신과, 짝별의 자리에서 60″ 안의 별이 빠진다(알비레오, 미자르)', () => {
    for (const id of ['albireo', 'mizar']) {
      const t = targetById(id)!;
      const centre = starAtEpoch(t.star!, when);
      const frame = makeFrame(SIZE, BINO, 1, 0, NIGHT);
      const out = starsInView({ target: t, place: seoul, when, skyStars: SKY }, centre, frame);
      expect(out.map((s) => s.id)).not.toContain(t.star!.id);
      // 빼지 않았다면 짝별 자리에 하늘의 별이 있다(두 번 그려질 뻔한 별)
      const comps = componentOffsetsArcsec(t);
      const near = (s: { raHours: number; decDeg: number }) => {
        const p = starAtEpoch(s as Star, when);
        const o = offsetFromCentre(centre, p);
        const e = o.sepDeg * 3600 * Math.sin((o.paDeg * Math.PI) / 180);
        const n = o.sepDeg * 3600 * Math.cos((o.paDeg * Math.PI) / 180);
        return comps.some((c) => Math.hypot(c.east - e, c.north - n) <= 60);
      };
      const wouldDuplicate = SKY.filter((s) => s.id !== t.star!.id && near(s));
      expect(wouldDuplicate.length, id).toBeGreaterThan(0);
      for (const s of wouldDuplicate) expect(out.map((o) => o.id)).not.toContain(s.id);
    }
  });

  it('결과의 모든 별이 보이는 시야 안이고 등급이 한계 이내다', () => {
    const t = targetById('pleiades')!;
    for (const [o, zoom, sunAltDeg] of [[BINO, 1, -40], [BINO, 4, -40], [SCOPE70, 1, -40], [BINO, 1, -8]] as const) {
      const frame = makeFrame(SIZE, o, zoom as Zoom, 25, { ...NIGHT, sunAltDeg });
      const out = starsInView({ target: t, place: seoul, when, skyStars: SKY }, t.position!, frame);
      expect(out.length).toBeGreaterThan(0);
      for (const s of out) {
        expect(Math.hypot(s.x, s.y)).toBeLessThanOrEqual(frame.shownFieldDeg / 2 + 1e-12);
        expect(s.mag).toBeLessThanOrEqual(frame.limitingMag);
      }
    }
  });

  it('1900년과 2100년의 자리가 고유운동만큼 다르다', () => {
    const t: Target = { ...targetById('pleiades')!, field: undefined, position: { raHours: 3.79, decDeg: 24.1 } };
    const star: Star = { id: 999999, hip: null, raHours: 3.79, decDeg: 24.1, mag: 5, ci: null, pmRaMasYr: 0, pmDecMasYr: 1000 };
    const frame = makeFrame(SIZE, BINO, 1, 0, NIGHT);
    const at = (iso: string) => starsInView({ target: t, place: seoul, when: new Date(iso), skyStars: [star] }, t.position!, frame).find((s) => s.id === 999999)!;
    const a = at('1900-01-01T12:00:00Z');
    const b = at('2100-01-01T12:00:00Z');
    // 북쪽으로 200년 × 1″ = 200″. 시차각 0, 바로 선 상: 북쪽은 위(y −)
    expect(b.y - a.y).toBeCloseTo(-200 / 3600, 4);
    expect(Math.abs(b.x - a.x)).toBeLessThan(1e-9);
  });
});

describe('componentOffsetsArcsec', () => {
  it('다른 짝별에서 잰 짝별은 그 짝별의 자리에 더한다(거문고자리 엡실론 D 는 C 에서)', () => {
    const t = targetById('epsilon-lyrae')!;
    const o = componentOffsetsArcsec(t);
    const byLabel = Object.fromEntries(o.map((c) => [c.label, c]));
    const comps = t.double!.components;
    const d = comps.find((c) => c.label === 'ε² D')!;
    const pa = (d.paDeg * Math.PI) / 180;
    expect(byLabel['ε² D'].east - byLabel['ε² C'].east).toBeCloseTo(d.sepArcsec * Math.sin(pa), 9);
    expect(byLabel['ε² D'].north - byLabel['ε² C'].north).toBeCloseTo(d.sepArcsec * Math.cos(pa), 9);
  });
});
