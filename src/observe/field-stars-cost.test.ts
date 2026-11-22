import { beforeEach, describe, expect, it, vi } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import { opticsOf } from '../optics/optics';
import { targetById } from '../targets/targets';
import { drawCluster } from './draw-cluster';
import { createFakeContext } from './fake-context';
import { starsInView } from './field-stars';
import { makeFrame } from './frame';

// 관측창의 별 비용(최종 검토 C1): 시야의 별을 고르려고 그 날짜의 자리로 옮기는(starAtEpoch) 별의 수.
// 흘려보내기 동안 관측 화면은 프레임마다 다시 그린다. 앱이 싣는 별 8,920개를 모두 옮기지 않고
// 그 날짜의 적위가 시야의 반지름 안에 드는 별만 옮긴다(그 밖의 별은 어차피 시야 밖이다).

const counter = vi.hoisted(() => ({ n: 0 }));
vi.mock('../astro/stars', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/stars')>();
  return {
    ...actual,
    starAtEpoch: (...args: Parameters<typeof actual.starAtEpoch>) => {
      counter.n++;
      return actual.starAtEpoch(...args);
    },
  };
});
const { starAtEpoch, yearsSinceJ2000 } = await vi.importActual<typeof import('../astro/stars')>('../astro/stars');

const seoul = PLACES.find((p) => p.id === 'seoul')!;
const NIGHT = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const SIZE = { width: 360, height: 360 };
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
const when = new Date('2026-11-20T13:00:00Z');

/** 하늘의 별과 주변 별 가운데 그 날짜의 적위가 중심에서 radius 안인 별의 수(독립 계산). */
function inBand(stars: readonly Star[], centreDec: number, radiusDeg: number): number {
  const years = yearsSinceJ2000(when);
  return stars.filter((s) => Math.abs(s.decDeg + (s.pmDecMasYr / 3.6e6) * years - centreDec) <= radiusDeg + 1e-6).length;
}

beforeEach(() => {
  counter.n = 0;
});

describe('관측창의 별: 시야 근처의 별만 그 날짜의 자리로 옮긴다', () => {
  it('산개성단(플레이아데스, 쌍안경)', () => {
    const t = targetById('pleiades')!;
    const frame = makeFrame(SIZE, opticsOf({ kind: 'binocular', binocularId: 'cometron-7x50' }), 1, 30, NIGHT);
    drawCluster(createFakeContext().ctx, frame, { target: t, place: seoul, when, skyStars: SKY });
    const band = inBand([...SKY, ...(t.field?.stars ?? [])] as Star[], t.position!.decDeg, frame.shownFieldDeg / 2);
    expect(band).toBeLessThan(1000);
    expect(counter.n).toBeLessThanOrEqual(band);
  });

  it('이중성(알비레오, 8인치와 X-Cel)과 성운(오리온 대성운, 8인치 25mm)', () => {
    const scopes = [
      { id: 'albireo', eq: { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' } },
      { id: 'orion-nebula', eq: { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' } },
    ] as const;
    for (const { id, eq } of scopes) {
      const t = targetById(id)!;
      const centre = t.position ?? starAtEpoch(t.star!, when);
      const frame = makeFrame(SIZE, opticsOf(eq), 1, 30, NIGHT);
      counter.n = 0;
      starsInView({ target: t, place: seoul, when, skyStars: SKY }, centre, frame);
      const band = inBand([...SKY, ...(t.field?.stars ?? [])] as Star[], centre.decDeg, frame.shownFieldDeg / 2);
      expect(band, id).toBeLessThan(400);
      // 이중성은 주별 자신의 자리를 한 번 더 구한다
      expect(counter.n, id).toBeLessThanOrEqual(band + 1);
    }
  });
});
