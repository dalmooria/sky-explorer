import { Libration, SearchMoonPhase } from 'astronomy-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { moonView } from '../astro/moon-view';
import { saturnView } from '../astro/saturn-view';
import { starAtEpoch } from '../astro/stars';
import { j2000ToHorizontal } from '../astro/target-position';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import type { Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { targetById, type Target } from '../targets/targets';
import { clusterDetail, saturnDetail } from './detail';
import { drawCluster } from './draw-cluster';
import { drawDouble } from './draw-double';
import { cacheSteps, diskToSurface, drawMoonView, MOON_LARGER_NOTE, MOON_TELESCOPE_NOTE, selenographicAt, type MoonViewInput } from './draw-moon';
import { drawPlanet } from './draw-planet';
import { CASSINI_THINNER_NOTE, drawSaturn, drawSaturnView, PLANET_PENDING_NOTE, RING_NOT_DRAWN_NOTE, SATURN_COLOR, type SaturnViewInput } from './draw-saturn';
import { fieldOffsetDeg, screenAngleDeg, zenithAngleJ2000Deg } from './eyepiece-geometry';
import { createFakeContext, type Call, type Shape } from './fake-context';
import { starsInView } from './field-stars';
import { starRadiusPx } from './star-dot';
import { DRAWERS, drawFrameBackground, makeFrame, skyRgb, ZOOM_HINT, type DrawInput, type DrawTarget, type ObserveFrame, type Zoom } from './frame';
import { CAPABILITIES, MOON_MAP, RING } from './reference-data';

const DEG = Math.PI / 180;
const seoul = PLACES.find((p) => p.id === 'seoul')!;
const NIGHT = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const SIZE = { width: 208, height: 208 }; // 관측창 반지름 100 (지름 200)

const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const S70: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const XCEL8: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
const SE5: Equipment = { kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' };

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

const frameOf = (e: Equipment, zoom: Zoom, zenith = 30, size = SIZE, skyState = NIGHT): ObserveFrame => makeFrame(size, opticsOf(e), zoom, zenith, skyState);

/** 진짜 화면과 같은 순서: save → 바탕(자르기) → 그리기 → restore. 그리기 호출만 돌려준다. */
function run(draw: (ctx: CanvasRenderingContext2D) => { notes: { text: string; basis?: string }[] }, frame: ObserveFrame) {
  const { ctx, log } = createFakeContext();
  ctx.save();
  drawFrameBackground(ctx, frame);
  const before = log.calls.length;
  const result = draw(ctx);
  ctx.restore();
  const calls = log.calls.slice(before);
  return { result, calls, draws: calls.filter((c) => c.draw), log, texts: result.notes.map((n) => n.text) };
}

/** 도형의 가장 먼 점(자르기와 상관없이). */
function farthest(s: Shape, cx: number, cy: number): number {
  const d = (p: { x: number; y: number }) => Math.hypot(p.x - cx, p.y - cy);
  if (s.type === 'arc') return d({ x: s.cx, y: s.cy }) + s.r;
  if (s.type === 'ellipse') return d({ x: s.cx, y: s.cy }) + Math.max(s.rx, s.ry);
  if (s.type === 'poly') return Math.max(0, ...s.points.map(d));
  return Math.max(...s.corners.map(d));
}

const filledCircles = (calls: Call[]) =>
  calls.filter((c) => c.op === 'fill').flatMap((c) => c.shapes.flatMap((s) => (s.type === 'arc' && s.full ? [{ ...s, fillStyle: c.style.fillStyle }] : [])));
const filledEllipses = (calls: Call[]) =>
  calls.filter((c) => c.op === 'fill').flatMap((c) => c.shapes.flatMap((s) => (s.type === 'ellipse' ? [{ ...s, fillStyle: c.style.fillStyle }] : [])));
const rects = (calls: Call[]) => calls.filter((c) => c.op === 'fillRect').map((c) => ({ x: c.args[0] as number, y: c.args[1] as number, w: c.args[2] as number, h: c.args[3] as number, style: c.style.fillStyle }));
const greyOf = (style: string) => Number(/rgb\((\d+)/.exec(style)![1]);
const mod180 = (a: number) => ((a % 180) + 180) % 180;
const near180 = (a: number, b: number) => Math.min(mod180(a - b), 180 - mod180(a - b));

// ---------------------------------------------------------------- 달
function moonAt(phaseDeg: number, from: string) {
  const when = SearchMoonPhase(phaseDeg, new Date(from), 40)!.date;
  const v = moonView(seoul, when);
  const q = zenithAngleJ2000Deg({ raHours: v.raHours, decDeg: v.decDeg }, j2000ToHorizontal(seoul, when));
  return { when, v, q };
}

/** 칠한 픽셀(가운데)을 방향 (ux, uy) 에 투영한 값의 범위. */
function projectedExtent(rs: ReturnType<typeof rects>, cx: number, cy: number, ux: number, uy: number) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rs) {
    for (const px of [r.x + 0.5, r.x + r.w - 0.5]) {
      const p = (px - cx) * ux + (r.y + 0.5 - cy) * uy;
      lo = Math.min(lo, p);
      hi = Math.max(hi, p);
    }
  }
  return { lo, hi };
}

const quarterV = () => moonAt(90, '2026-11-01T00:00:00Z').v;

describe('그리기: 달', () => {
  const full = moonAt(180, '2026-11-01T00:00:00Z');
  const quarter = moonAt(90, '2026-11-01T00:00:00Z');

  it('70AZ·20mm: 원판의 지름이 2 × px(각지름 ÷ 2) ± 1px (밝은 쪽 방향에 수직으로 잰다)', () => {
    for (const m of [full, quarter]) {
      const frame = frameOf(S70, 1, m.q);
      const { draws } = run((ctx) => drawMoonView(ctx, frame, m.v), frame);
      const a = screenAngleDeg(m.v.brightLimbPaDeg, m.q, 'upright') * DEG;
      // 밝은 쪽 방향 (sin a, −cos a) 에 수직
      const e = projectedExtent(rects(draws), frame.cx, frame.cy, Math.cos(a), Math.sin(a));
      expect(Math.abs(e.hi - e.lo + 1 - 2 * frame.px(m.v.angularDiameterDeg / 2))).toBeLessThanOrEqual(1);
    }
  });

  it('밝은 쪽의 방향이 screenAngleDeg(brightLimbPaDeg, …) 다 (바로 선 상, 좌우 뒤집힌 상, 180° 돌린 상)', () => {
    for (const e of [S70, SE5, { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' } as Equipment]) {
      const frame = frameOf(e, 1, quarter.q);
      const { draws } = run((ctx) => drawMoonView(ctx, frame, quarter.v), frame);
      let sx = 0;
      let sy = 0;
      for (const r of rects(draws)) {
        sx += (r.x + r.w / 2 - frame.cx) * r.w;
        sy += (r.y + 0.5 - frame.cy) * r.w;
      }
      const got = ((Math.atan2(sx, -sy) / DEG) + 360) % 360;
      const want = screenAngleDeg(quarter.v.brightLimbPaDeg, quarter.q, frame.optics.orientation);
      expect(Math.abs(((got - want + 540) % 360) - 180)).toBeLessThan(3);
    }
  });

  it('조명 비율 0.5 에서 어두운 쪽 절반에는 아무것도 칠하지 않는다', () => {
    const v: MoonViewInput = { angularDiameterDeg: 0.52, illuminatedFraction: 0.5, brightLimbPaDeg: 70, northPolePaDeg: 10 };
    for (const [e, zoom] of [[S70, 1], [BINO, 16], [XCEL8, 1]] as const) {
      const frame = frameOf(e, zoom, -20);
      const { draws } = run((ctx) => drawMoonView(ctx, frame, v), frame);
      expect(draws.length).toBeGreaterThan(0);
      const a = screenAngleDeg(70, -20, frame.optics.orientation) * DEG;
      const ext = projectedExtent(rects(draws), frame.cx, frame.cy, Math.sin(a), -Math.cos(a));
      expect(ext.lo).toBeGreaterThanOrEqual(-1);
    }
  });

  it.runIf(CAPABILITIES.moonMap)('쌍안경: 원판 안에 밝기가 다른 영역이 있다(차이 30 이상)', () => {
    expect(MOON_MAP).not.toBeNull();
    const fb = frameOf(BINO, 1, full.q);
    const b = run((ctx) => drawMoonView(ctx, fb, full.v), fb);
    const greys = rects(b.draws).map((r) => greyOf(r.style));
    expect(Math.max(...greys) - Math.min(...greys)).toBeGreaterThanOrEqual(30);
  });

  // 맨눈의 d = 120″ 로 평균해도 바다(수백 ″ 크기)는 남는다: 확대 16(원판 약 27px)에서 퍼짐이 0 에 가깝지 않다. 맨눈으로도 바다가 보이는 것과 맞다.
  it.runIf(CAPABILITIES.moonMap)('맨눈 확대 16: 무늬를 d = 120″ 로 평균해서 쌍안경 확대 16 보다 밝기의 퍼짐이 작지만, 바다는 남는다', () => {
    const spread = (e: Equipment) => {
      const f = frameOf(e, 16, full.q);
      const greys = rects(run((ctx) => drawMoonView(ctx, f, full.v), f).draws).map((r) => greyOf(r.style));
      return Math.max(...greys) - Math.min(...greys);
    };
    const eye = spread(EYE);
    const bino = spread(BINO);
    console.info(`밝기의 퍼짐: 맨눈 확대 16 = ${eye}, 쌍안경 확대 16 = ${bino}`);
    expect(eye).toBeLessThan(bino);
    expect(eye).toBeGreaterThanOrEqual(30);
  });

  it('달 표면의 방향: 북극은 northPolePaDeg 쪽, 달의 동쪽(+경도, 위난의 바다 쪽)은 그보다 90° 작은 방향각. 상현달에서는 그 쪽이 밝다', () => {
    const at = (paDeg: number, r: number, pole: number) => selenographicAt(r * Math.sin(paDeg * DEG), r * Math.cos(paDeg * DEG), pole);
    for (const pole of [0, 17, 340]) {
      expect(at(pole, 0.9, pole)!.latDeg).toBeCloseTo(Math.asin(0.9) / DEG, 9);
      const east = at(pole - 90, 0.86, pole)!;
      expect(east.lonDeg).toBeCloseTo(Math.asin(0.86) / DEG, 9); // 위난의 바다(경도 약 +59°) 쪽
      expect(east.latDeg).toBeCloseTo(0, 9);
      expect(at(pole + 90, 0.86, pole)!.lonDeg).toBeLessThan(0);
    }
    expect(selenographicAt(0.8, 0.8, 0)).toBeNull();
    // 상현달: 밝은 쪽이 달의 동쪽과 같은 쪽
    expect(Math.abs(((quarter.v.brightLimbPaDeg - (quarter.v.northPolePaDeg - 90) + 540) % 360) - 180)).toBeLessThan(45);
  });

  it.runIf(CAPABILITIES.moonMap)('망원경 안내: 달 지도의 한계. 8"·X-Cel: 달이 시야보다 커서 일부만 보여', () => {
    const f70 = frameOf(S70, 1, full.q);
    const t70 = run((ctx) => drawMoonView(ctx, f70, full.v), f70).texts;
    expect(t70).toContain(MOON_TELESCOPE_NOTE);
    // 같은 말을 두 번 하지 않는다: 지도가 거칠다는 단계의 문장은 1/57 문장으로 대신한다
    expect(t70.some((t) => t.startsWith('이 장비는 더 작은 무늬도 보지만'))).toBe(false);
    expect(MOON_TELESCOPE_NOTE).toBe('이 화면의 달 무늬는 달 지름의 1/57보다 작은 것은 담지 못해.');
    const fb = frameOf(BINO, 1, full.q);
    expect(run((ctx) => drawMoonView(ctx, fb, full.v), fb).texts).not.toContain(MOON_TELESCOPE_NOTE);
    const f8 = frameOf(XCEL8, 1, full.q);
    const r8 = run((ctx) => drawMoonView(ctx, f8, full.v), f8);
    expect(r8.texts).toContain('달이 시야보다 커서 일부만 보여.');
    expect(MOON_LARGER_NOTE).toBe('달이 시야보다 커서 일부만 보여.');
  });

  it('달 지도가 없으면(지도를 null 로 넣는다) 한 가지 밝기의 원판에 위상만, 안내에 "달의 무늬는 이 화면에 그리지 않았어."', () => {
    const f = frameOf(S70, 1, quarter.q);
    const r = run((ctx) => drawMoonView(ctx, f, quarter.v, { map: null }), f);
    expect(r.texts).toContain('달의 무늬는 이 화면에 그리지 않았어.');
    expect(r.texts).not.toContain(MOON_TELESCOPE_NOTE);
    const greys = new Set(rects(r.draws).map((x) => x.style));
    expect(rects(r.draws).length).toBeGreaterThan(0);
    expect(greys.size).toBe(1);
  });

  it('모든 그리기가 관측창으로 잘려 있고, 자르기가 없어도 관측창 밖으로 나가지 않는다 (달이 시야보다 큰 8"·X-Cel)', () => {
    for (const zoom of [1, 4, 16] as const) {
      for (const size of [SIZE, { width: 400, height: 400 }]) {
        const frame = frameOf(XCEL8, zoom, full.q, size);
        const { draws } = run((ctx) => drawMoonView(ctx, frame, full.v), frame);
        expect(draws.length).toBeGreaterThan(0);
        expect(draws.filter((c) => c.op === 'putImageData')).toEqual([]);
        for (const c of draws) {
          expect(c.clipActive).toBe(true);
          for (const s of c.shapes) expect(farthest(s, frame.cx, frame.cy)).toBeLessThanOrEqual(frame.radiusPx + 1e-9);
        }
      }
    }
  });

  it('기기 픽셀(변환의 배율 2)에 맞춰 칠한다: 칸이 0.5 단위', () => {
    const frame = frameOf(S70, 1, full.q);
    const { ctx, log } = createFakeContext();
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.save();
    drawFrameBackground(ctx, frame);
    drawMoonView(ctx, frame, full.v);
    ctx.restore();
    const rs = rects(log.calls.filter((c) => c.op === 'fillRect'));
    expect(rs.length).toBeGreaterThan(0);
    for (const r of rs) {
      expect(r.h).toBe(0.5);
      expect((r.x * 2) % 1).toBe(0);
    }
  });

  it('한 번 그리는 시간 (node, 400px 와 800px 의 관측창)', () => {
    for (const side of [400, 800]) {
      const frame = frameOf(XCEL8, 16, full.q, { width: side + 8, height: side + 8 });
      const { ctx } = createFakeContext();
      drawMoonView(ctx, frame, full.v); // 지도 준비
      const t0 = performance.now();
      const n = 5;
      for (let i = 0; i < n; i++) drawMoonView(createFakeContext().ctx, frame, full.v);
      const ms = (performance.now() - t0) / n;
      console.info(`달 한 번 그리기: 관측창 ${side}px, ${ms.toFixed(1)} ms`);
      expect(ms).toBeLessThan(2000);
    }
  });
});


describe('그리기: 달 (작은 달의 위상, 칭동, 화면의 방향, 그려 둔 원판)', () => {
  const NEAR_NEW = '지금은 달이 거의 보이지 않는 때야.';
  const base = { angularDiameterDeg: 0.52, brightLimbPaDeg: 90, northPolePaDeg: 0, librationDeg: { lon: 0, lat: 0 } };
  const rgbOf = (style: string) => /rgb\((\d+), (\d+), (\d+)\)/.exec(style)!.slice(1).map(Number);

  it('지름 2px 아래의 달: 밝기는 바탕 + (보름의 밝기 − 바탕) × 조명 비율^0.5, 0.02 아래에서는 그리지 않고 안내한다', () => {
    const f = frameOf(EYE, 1, 0);
    expect(f.px(base.angularDiameterDeg)).toBeLessThan(2 * 2);
    const at = (k: number) => run((ctx) => drawMoonView(ctx, f, { ...base, illuminatedFraction: k }), f);
    const r0 = at(0.005);
    expect(r0.draws).toEqual([]);
    expect(r0.result.notes).toContainEqual({ text: NEAR_NEW, basis: 'assumed' });
    const g = [0.1, 0.5, 1].map((k) => {
      const r = at(k);
      expect(r.draws).toHaveLength(1);
      expect(r.texts).not.toContain(NEAR_NEW);
      return rgbOf(r.draws[0].style.fillStyle);
    });
    for (let c = 0; c < 3; c++) {
      expect(g[0][c]).toBeLessThan(g[1][c]);
      expect(g[1][c]).toBeLessThan(g[2][c]);
    }
    const bg = skyRgb(f.skyBrightness);
    for (let c = 0; c < 3; c++) expect(g[0][c]).toBe(Math.round(bg[c] + (g[2][c] - bg[c]) * Math.sqrt(0.1)));
  });

  it('큰 달에서도 조명 비율 0.02 아래면 안내하고, 가는 초승달은 그린다', () => {
    const f = frameOf(S70, 1, 0);
    const r = run((ctx) => drawMoonView(ctx, f, { ...base, illuminatedFraction: 0.015 }), f);
    expect(r.result.notes).toContainEqual({ text: NEAR_NEW, basis: 'assumed' });
    expect(rects(r.draws).length).toBeGreaterThan(0);
    expect(run((ctx) => drawMoonView(ctx, f, { ...base, illuminatedFraction: 0.03 }), f).texts).not.toContain(NEAR_NEW);
  });

  it('칭동: 위난의 바다의 원판 위 자리가 칭동을 따라 옮겨 가고, 따로 계산한 자리와 1px 안에서 맞는다(지름 200px)', () => {
    const days = Array.from({ length: 31 }, (_, d) => new Date(Date.UTC(2026, 10, 1 + d)));
    const libs = days.map((d) => Libration(d));
    const plus = libs.find((l) => l.elon > 4)!;
    const minus = libs.find((l) => l.elon < -4)!;
    expect(plus).toBeDefined();
    expect(minus).toBeDefined();
    // 따로 계산: 달 표면의 점을 z 축으로 −L, y 축으로 +B 돌려 지구를 향한 점을 (1, 0, 0) 에 둔다. 원판의 오른쪽(동) = y, 위(북) = z
    const forward = (L: number, B: number, lon: number, lat: number) => {
      const p = [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
      const cl = Math.cos(-L * DEG), sl = Math.sin(-L * DEG);
      const q1 = [cl * p[0] - sl * p[1], sl * p[0] + cl * p[1], p[2]];
      const cb = Math.cos(B * DEG), sb = Math.sin(B * DEG);
      const q2 = [cb * q1[0] + sb * q1[2], q1[1], -sb * q1[0] + cb * q1[2]];
      return { e: q2[1], n: q2[2] };
    };
    const R = 100;
    const ePlus = forward(plus.elon, plus.elat, 59, 17);
    const eMinus = forward(minus.elon, minus.elat, 59, 17);
    // 경도 칭동이 +면 동쪽 가장자리가 더 보여서 위난의 바다가 가운데 쪽으로 온다
    expect(ePlus.e).toBeLessThan(eMinus.e);
    expect((eMinus.e - ePlus.e) * R).toBeGreaterThan(5);
    for (const [l, p] of [[plus, ePlus], [minus, eMinus]] as const) {
      const s = diskToSurface(p.e, p.n, { lon: l.elon, lat: l.elat })!;
      // 그리는 함수가 이 원판 자리에서 읽는 달 표면의 점이 위난의 바다다: 차이를 원판 위 거리로 1px 안
      const back = forward(l.elon, l.elat, s.lonDeg, s.latDeg);
      expect(Math.hypot(back.e - p.e, back.n - p.n) * R).toBeLessThan(1);
      expect(Math.abs(s.lonDeg - 59)).toBeLessThan(1e-6);
      expect(Math.abs(s.latDeg - 17)).toBeLessThan(1e-6);
    }
  });

  it.runIf(CAPABILITIES.moonMap)('그리기 고리에서: 바로 선 상(북쪽 위)이면 고요의 바다와 위난의 바다(어두움)는 오른쪽, 티코(밝음)는 왼쪽. 좌우가 뒤집힌 상은 반대', () => {
    const v = { ...base, illuminatedFraction: 1, brightLimbPaDeg: 0 };
    for (const [e, sign] of [[S70, 1], [SE5, -1]] as const) {
      const f = frameOf(e, 1, 0);
      const rs = rects(run((ctx) => drawMoonView(ctx, f, v), f).draws);
      const R = f.px(v.angularDiameterDeg / 2);
      const greyAt = (x: number, y: number) => {
        const r = rs.find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
        if (!r) throw new Error(`no pixel at ${x}, ${y}`);
        return greyOf(r.style);
      };
      const at = (lon: number, lat: number, mirror = false) => {
        const ee = Math.cos(lat * DEG) * Math.sin(lon * DEG) * (mirror ? -1 : 1);
        return greyAt(f.cx + sign * R * ee, f.cy - R * Math.sin(lat * DEG));
      };
      expect(at(31, 9) + 15).toBeLessThan(at(31, 9, true)); // 고요의 바다(동쪽)가 거울 자리보다 어둡다
      expect(at(-11, -43)).toBeGreaterThan(at(-11, -43, true) + 15); // 티코(서쪽)가 거울 자리보다 밝다
      expect(at(59, 17)).toBeLessThan(115); // 위난의 바다는 어둡다(둘레의 고지는 140 넘음)
    }
  });

  it('그려 둔 원판: 1분 뒤에는 다시 만들지 않고 drawImage 한 번(자르기 안). 확대나 장비가 바뀌면 다시 만든다', () => {
    let builds = 0;
    const layers: ReturnType<typeof createFakeContext>[] = [];
    const createLayer = (w: number, h: number) => {
      builds++;
      const fc = createFakeContext();
      layers.push(fc);
      return { ctx: fc.ctx, source: { width: w, height: h } as unknown as CanvasImageSource };
    };
    const moonT = targetById('moon')!;
    const t0 = new Date('2026-11-18T10:00:00Z');
    const t1 = new Date(t0.getTime() + 60000);
    const draw = (f: ObserveFrame, when: Date) => run((ctx) => DRAWERS.moon!(ctx, f, { ...input(moonT, when), createLayer }), f);
    const f = frameOf(S70, 1, 30);
    const a = draw(f, t0);
    expect(builds).toBe(1);
    expect(a.draws.filter((c) => c.op === 'drawImage')).toHaveLength(1);
    expect(a.draws.filter((c) => c.op === 'fillRect')).toHaveLength(0);
    const b = draw(f, t1);
    expect(builds).toBe(1);
    expect(b.draws).toHaveLength(1);
    expect(b.draws[0].op).toBe('drawImage');
    expect(b.draws[0].clipActive).toBe(true);
    draw(frameOf(S70, 4, 30), t1);
    expect(builds).toBe(2);
    draw(frameOf(XCEL8, 1, 30), t1);
    expect(builds).toBe(3);
    draw(frameOf(XCEL8, 1, 30), t1);
    expect(builds).toBe(3);
  });

  it('그려 둔 원판을 돌려 놓은 그림이 관측창에 직접 칠한 그림과 같다(바로 선 상, 좌우 뒤집힌 상, 180° 돌린 상)', () => {
    const v = { ...quarterV(), librationDeg: { lon: 5, lat: -3 } };
    for (const e of [S70, SE5, { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' } as Equipment]) {
      const f = frameOf(e, 4, 37); // 무늬가 픽셀보다 커서 반 칸 어긋남의 영향이 작은 크기
      const direct = rects(run((ctx) => drawMoonView(ctx, f, v), f).draws);
      let layer: ReturnType<typeof createFakeContext> | null = null;
      const createLayer = (w: number, h: number) => {
        layer = createFakeContext();
        return { ctx: layer.ctx, source: { width: w, height: h } as unknown as CanvasImageSource };
      };
      const viaLayer = run((ctx) => drawMoonView(ctx, f, v, { createLayer }), f);
      const di = viaLayer.draws.find((c) => c.op === 'drawImage')!;
      const put = (layer as unknown as ReturnType<typeof createFakeContext>).log.calls.find((c) => c.op === 'putImageData')!;
      const img = put.args[0] as { width: number; height: number; data: Uint8ClampedArray };
      const [dx, dy, dw, dh] = di.args.slice(1) as number[];
      const [a, b, c, d, tx, ty] = di.transform;
      const det = a * d - b * c;
      const diffs: number[] = [];
      for (const r of direct) {
        const sx = r.x + 0.5;
        const sy = r.y + 0.5;
        // 화면 → 그림의 지역 좌표(변환의 역) → 그림의 픽셀
        const lx = (d * (sx - tx) - c * (sy - ty)) / det;
        const ly = (-b * (sx - tx) + a * (sy - ty)) / det;
        const px = Math.floor(((lx - dx) / dw) * img.width);
        const py = Math.floor(((ly - dy) / dh) * img.height);
        const k = (py * img.width + px) * 4;
        if (img.data[k + 3] === 0) continue;
        diffs.push(Math.abs(img.data[k] - greyOf(r.style)));
      }
      // 돌려 놓은 그림의 픽셀은 화면 픽셀과 반 칸쯤 어긋나서 무늬의 가장자리에서는 조금 다르다. 방향이 틀리면 거의 모든 곳이 크게 다르다.
      diffs.sort((x, y) => x - y);
      expect(diffs.length).toBeGreaterThan(20);
      expect(diffs[Math.floor(diffs.length / 2)]).toBeLessThanOrEqual(2);
      expect(diffs[Math.floor(diffs.length * 0.95)]).toBeLessThanOrEqual(10);
    }
  });
});

describe('그려 둔 원판의 반올림 폭: 화면에서 0.5px 이하 (기기 픽셀 반지름 Rd 에 맞춤)', () => {
  it('Rd = 143, 286, 1144, 5110 에서 위상·밝은 쪽 방향·칭동의 반올림이 옮기는 거리가 0.5px 이하 (칭동은 실제 사영으로)', () => {
    for (const Rd of [143, 286, 1144, 5110]) {
      const st = cacheSteps(Rd);
      // 위상: 가운데 줄의 경계는 원판에서 −(2k − 1) 에 있다. 반올림 오차는 폭의 절반까지
      for (const k of [0.1, 0.5, 0.9]) expect(Rd * Math.abs(2 * (k + st.k / 2) - 2 * k), `k ${Rd}`).toBeLessThanOrEqual(0.5);
      // 밝은 쪽 방향: 가장자리에서 Rd × 각도
      expect(Rd * (st.limbDeg / 2) * DEG, `limb ${Rd}`).toBeLessThanOrEqual(0.5);
      // 칭동: 같은 원판 자리에서 읽는 달 표면의 점이 움직인 각(호의 길이 ≥ 원판 위의 거리)
      const lib0 = { lon: 3.1, lat: -2.2 };
      const lib1 = { lon: lib0.lon + st.libDeg / 2, lat: lib0.lat + st.libDeg / 2 };
      let maxPx = 0;
      for (let e = -0.95; e <= 0.95; e += 0.05) {
        for (let n = -0.95; n <= 0.95; n += 0.05) {
          const a = diskToSurface(e, n, lib0);
          const b = diskToSurface(e, n, lib1);
          if (!a || !b) continue;
          const v = (s: { lonDeg: number; latDeg: number }) => [Math.cos(s.latDeg * DEG) * Math.cos(s.lonDeg * DEG), Math.cos(s.latDeg * DEG) * Math.sin(s.lonDeg * DEG), Math.sin(s.latDeg * DEG)];
          const [p, q] = [v(a), v(b)];
          const cross = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]);
          maxPx = Math.max(maxPx, Rd * Math.atan2(cross, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
        }
      }
      expect(maxPx, `libration ${Rd}`).toBeLessThanOrEqual(0.5);
    }
  });

  it('큰 달은 작은 위상 변화에도 다시 그리고, 작은 달은 다시 그리지 않는다', () => {
    let builds = 0;
    const createLayer = (w: number, h: number) => {
      builds++;
      return { ctx: createFakeContext().ctx, source: { width: w, height: h } as unknown as CanvasImageSource };
    };
    const v = { ...quarterV(), illuminatedFraction: 0.5 };
    const v2 = { ...v, illuminatedFraction: 0.5 + 2e-4 };
    const huge = frameOf(XCEL8, 16, 30, { width: 580, height: 580 });
    drawMoonView(createFakeContext().ctx, huge, v, { createLayer });
    drawMoonView(createFakeContext().ctx, huge, v2, { createLayer });
    expect(builds).toBe(2);
    const small = frameOf(S70, 1, 30);
    drawMoonView(createFakeContext().ctx, small, v, { createLayer });
    drawMoonView(createFakeContext().ctx, small, v2, { createLayer });
    expect(builds).toBe(3);
  });

  it('가장 큰 경우(8"·X-Cel 확대 16, 관측창 572px, dpr 2) 그림판을 다시 만드는 시간', () => {
    const f = frameOf(XCEL8, 16, 30, { width: 580, height: 580 });
    const ctx2 = () => {
      const c = createFakeContext().ctx;
      c.setTransform(2, 0, 0, 2, 0, 0);
      return c;
    };
    const createLayer = (w: number, h: number) => ({ ctx: createFakeContext().ctx, source: { width: w, height: h } as unknown as CanvasImageSource });
    const v = quarterV();
    drawMoonView(ctx2(), f, v, { createLayer }); // 표면 밝기와 그림판
    const t0 = performance.now();
    const n = 10;
    for (let i = 1; i <= n; i++) drawMoonView(ctx2(), f, { ...v, illuminatedFraction: v.illuminatedFraction + i * 1e-4 }, { createLayer }); // 위상만 바뀜
    const phaseOnly = (performance.now() - t0) / n;
    const t1 = performance.now();
    for (let i = 1; i <= 3; i++) drawMoonView(ctx2(), f, { ...v, librationDeg: { lon: i * 0.01, lat: 0 } }, { createLayer }); // 표면 밝기도 다시
    const withAlbedo = (performance.now() - t1) / 3;
    console.info(`그림판 다시 만들기(1144² 까지): 위상만 ${phaseOnly.toFixed(1)} ms, 표면 밝기까지 ${withAlbedo.toFixed(1)} ms`);
    expect(phaseOnly).toBeLessThan(1000);
  });
});

// ---------------------------------------------------------------- 토성
function saturnAt(iso: string): SaturnViewInput & { when: Date } {
  const when = new Date(iso);
  return { ...saturnView(seoul, when), magnitude: 0.5, when };
}
const OPEN = saturnAt('2030-11-27T12:00:00Z'); // 충 무렵, 기울기 약 −25° (남쪽 면)
const OPEN_NORTH = saturnAt('2020-07-20T12:00:00Z'); // 충 무렵, 기울기 약 +21° (북쪽 면)
const EDGE = saturnAt('2025-03-23T12:00:00Z');

describe('그리기: 토성', () => {
  it('맨눈: 점 하나. 쌍안경: 긴 축이 고리 방향인 길쭉한 점', () => {
    const fe = frameOf(EYE, 1);
    const e = run((ctx) => drawSaturnView(ctx, fe, OPEN), fe);
    expect(e.draws).toHaveLength(1);
    expect(filledCircles(e.draws)).toHaveLength(1);
    for (const zoom of [1, 16] as const) {
      const fb = frameOf(BINO, zoom);
      const b = run((ctx) => drawSaturnView(ctx, fb, OPEN), fb);
      expect(b.draws).toHaveLength(1);
      const [el] = filledEllipses(b.draws);
      expect(el.rx).toBeGreaterThan(el.ry * 1.5);
      const ringAngle = screenAngleDeg(OPEN.northPolePaDeg + 90, fb.zenithAngleDeg, 'upright');
      expect(near180(el.rotation / DEG + 90, ringAngle)).toBeLessThan(1e-6);
    }
  });

  it.runIf(CAPABILITIES.ringDimensions)('70AZ·20mm, 확대 16: 고리(타원)와 원판(원)이 따로, 긴 축이 px(긴 지름) ± 1px, 방향이 북극 + 90°', () => {
    const f = frameOf(S70, 16);
    expect(saturnDetail(OPEN, f.optics).ring).toBe('ring');
    const r = run((ctx) => drawSaturnView(ctx, f, OPEN), f);
    const disks = filledCircles(r.draws);
    expect(disks).toHaveLength(1);
    expect(disks[0].r).toBeCloseTo(f.px(OPEN.diskArcsec / 3600) / 2, 9);
    const els = filledEllipses(r.draws);
    const outer = Math.max(...els.map((e) => e.rx));
    expect(Math.abs(2 * outer - f.px(OPEN.ringMajorArcsec! / 3600))).toBeLessThanOrEqual(1);
    const ringAngle = screenAngleDeg(OPEN.northPolePaDeg + 90, f.zenithAngleDeg, f.optics.orientation);
    for (const e of els) expect(near180(e.rotation / DEG + 90, ringAngle)).toBeLessThan(1e-6);
    // 고리의 띠는 B 고리 안쪽 ~ A 고리 바깥 하나뿐(간극 없음)
    expect(new Set(els.map((e) => e.rx.toFixed(6))).size).toBe(2);
    expect(r.texts).not.toContain(ZOOM_HINT);
    // 색은 하나, 선이나 그림자 없음
    for (const c of r.draws) {
      expect(c.style.fillStyle).toBe(SATURN_COLOR);
      expect(c.op).toBe('fill');
    }
  });

  it.runIf(CAPABILITIES.ringDimensions)('원판이 고리의 먼 쪽을 가리고 가까운 쪽은 원판 앞을 지난다(B 의 부호: 남쪽 면과 북쪽 면)', () => {
    for (const v of [OPEN, OPEN_NORTH]) {
      const f = frameOf(S70, 16);
      const r = run((ctx) => drawSaturnView(ctx, f, v), f);
      const fills = r.draws.filter((c) => c.op === 'fill');
      const diskIndex = fills.findIndex((c) => c.shapes.some((s) => s.type === 'arc'));
      expect(diskIndex).toBeGreaterThan(0);
      expect(diskIndex).toBeLessThan(fills.length - 1);
      // 원판 뒤에 그린 반쪽(가까운 쪽)의 바깥 타원: 그 가운데 점이 B > 0 이면 북극의 반대쪽, B < 0 이면 북극 쪽
      const call = r.calls.filter((c) => c.op === 'ellipse').at(-2)!;
      const [, , rx, ry, rot, start] = call.args as number[];
      const mid = start + Math.PI / 2;
      const px = Math.cos(rot) * rx * Math.cos(mid) - Math.sin(rot) * ry * Math.sin(mid);
      const py = Math.sin(rot) * rx * Math.cos(mid) + Math.cos(rot) * ry * Math.sin(mid);
      const pole = screenAngleDeg(v.northPolePaDeg, f.zenithAngleDeg, f.optics.orientation) * DEG;
      const towardPole = px * Math.sin(pole) - py * Math.cos(pole);
      expect(Math.sign(towardPole)).toBe(v.ringTiltDeg > 0 ? -1 : 1);
    }
    expect(OPEN.ringTiltDeg).toBeLessThan(0);
    expect(OPEN_NORTH.ringTiltDeg).toBeGreaterThan(0);
  });

  it.runIf(CAPABILITIES.ringDimensions)('카시니 간극: cassini 단계에서만. 2px 미만이면 확대 16 에서 1px, 아니면 ZOOM_HINT. 2px 이상이면 실제 폭', () => {
    const f16 = frameOf(XCEL8, 16);
    expect(saturnDetail(OPEN, f16.optics).ring).toBe('cassini');
    const cas = saturnDetail(OPEN, f16.optics).cassiniArcsec;
    expect(f16.px(cas / 3600)).toBeLessThan(2);
    const r16 = run((ctx) => drawSaturnView(ctx, f16, OPEN), f16);
    expect(new Set(filledEllipses(r16.draws).map((e) => e.rx.toFixed(6))).size).toBe(4);
    expect(r16.result.notes).toContainEqual({ text: CASSINI_THINNER_NOTE, basis: 'assumed' });
    expect(CASSINI_THINNER_NOTE).toBe('간극은 실제로는 이보다 가늘어.');
    const radii = [...new Set(filledEllipses(r16.draws).map((e) => e.rx))].sort((a, b) => a - b);
    expect(radii[2] - radii[1]).toBeCloseTo(1, 9); // 1px 선

    const f4 = frameOf(XCEL8, 4);
    const r4 = run((ctx) => drawSaturnView(ctx, f4, OPEN), f4);
    expect(new Set(filledEllipses(r4.draws).map((e) => e.rx.toFixed(6))).size).toBeLessThanOrEqual(2);
    expect(r4.texts).toContain(ZOOM_HINT);

    const big = frameOf(XCEL8, 16, 30, { width: 808, height: 808 });
    expect(big.px(cas / 3600)).toBeGreaterThanOrEqual(2);
    const rb = run((ctx) => drawSaturnView(ctx, big, OPEN), big);
    const rr = [...new Set(filledEllipses(rb.draws).map((e) => e.rx))].sort((a, b) => a - b);
    expect(rr).toHaveLength(4);
    const kmPx = big.px(OPEN.ringMajorArcsec! / 3600) / 2 / RING!.aOuterKm;
    expect(rr[1]).toBeCloseTo(RING!.cassiniInnerKm * kmPx, 9);
    expect(rr[2]).toBeCloseTo(RING!.cassiniOuterKm * kmPx, 9);
    expect(rb.texts).not.toContain(CASSINI_THINNER_NOTE);
  });

  it.runIf(CAPABILITIES.ringDimensions)('실제 크기에서 ring 인데 틈이 2px 이 안 되면 ZOOM_HINT 와 길쭉한 모양 하나', () => {
    const f = frameOf(S70, 1);
    expect(saturnDetail(OPEN, f.optics).ring).toBe('ring');
    const r = run((ctx) => drawSaturnView(ctx, f, OPEN), f);
    expect(r.texts).toContain(ZOOM_HINT);
    expect(r.draws).toHaveLength(1);
    expect(filledEllipses(r.draws)).toHaveLength(1);
  });

  it('고리가 옆으로 선 때: 원판만, 단계의 문장', () => {
    const f = frameOf(S70, 16);
    const r = run((ctx) => drawSaturnView(ctx, f, EDGE), f);
    expect(r.texts).toContain('고리가 옆으로 서 있어서 거의 안 보여.');
    expect(filledCircles(r.draws)).toHaveLength(1);
    expect(f.px(EDGE.ringMinorArcsec! / 3600)).toBeLessThan(1);
    expect(r.draws).toHaveLength(1);
  });

  it('고리가 옆으로 선 때 짧은 지름이 1px 이상이면 긴 지름만큼의 가는 선(1px)을 더 그린다', () => {
    const f = frameOf(S70, 16);
    const tilt = 3;
    const v = { ...OPEN, ringTiltDeg: tilt, ringMinorArcsec: OPEN.ringMajorArcsec! * Math.sin(tilt * DEG) };
    const det = saturnDetail(v, f.optics);
    expect(det.steps.some((x) => x.id === 'saturn-ring-edge-on')).toBe(true);
    expect(f.px(v.ringMinorArcsec / 3600)).toBeGreaterThanOrEqual(1);
    const r = run((ctx) => drawSaturnView(ctx, f, v), f);
    const lines = r.draws.filter((c) => c.op === 'stroke');
    expect(lines).toHaveLength(1);
    expect(lines[0].lineWidthPx).toBe(1);
    const line = lines[0].shapes[0];
    if (line.type !== 'poly') throw new Error('poly');
    const [p0, p1] = line.points;
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y)).toBeCloseTo(f.px(v.ringMajorArcsec! / 3600), 9);
    const ringAngle = screenAngleDeg(v.northPolePaDeg + 90, f.zenithAngleDeg, f.optics.orientation);
    expect(near180(Math.atan2(p1.x - p0.x, -(p1.y - p0.y)) / DEG, ringAngle)).toBeLessThan(1e-6);
    expect(filledCircles(r.draws)).toHaveLength(1);
    expect(r.texts).toContain('고리가 옆으로 서 있어서 거의 안 보여.');
  });

  it('점이나 귀 모양을 실제보다 크게 그릴 때는 그 단계의 문장이나 ZOOM_HINT 가 함께 있다', () => {
    const cases: [Equipment, Zoom, string][] = [
      [EYE, 1, '토성은 작은 점으로 보여.'],
      [BINO, 1, '고리가 토성 양옆으로 튀어나온 귀처럼 보여.'],
      [BINO, 16, '고리가 토성 양옆으로 튀어나온 귀처럼 보여.'],
      [S70, 1, ZOOM_HINT],
      [XCEL8, 1, ZOOM_HINT],
    ];
    for (const [e, zoom, note] of cases) {
      const f = frameOf(e, zoom);
      const r = run((ctx) => drawSaturnView(ctx, f, OPEN), f);
      const sh = r.draws[0].shapes[0];
      const size = sh.type === 'arc' ? sh.r : sh.type === 'ellipse' ? sh.ry : 0;
      expect(size).toBeGreaterThan(f.px(OPEN.diskArcsec / 3600) / 2); // 실제 원판보다 크게 그렸다
      expect(r.texts).toContain(note);
    }
  });

  it('쌍안경, 고리가 거의 옆으로 선 2025-03-23: 귀가 아니라 둥근 점 하나와 옆으로 섰다는 문장', () => {
    for (const zoom of [1, 16] as const) {
      const f = frameOf(BINO, zoom);
      const r = run((ctx) => drawSaturnView(ctx, f, EDGE), f);
      expect(r.draws).toHaveLength(1);
      expect(filledCircles(r.draws)).toHaveLength(1);
      expect(r.draws[0].shapes[0].type).toBe('arc');
      expect(r.texts).toContain('고리가 옆으로 서 있어서 거의 안 보여.');
      expect(r.texts.some((t) => t.includes('귀'))).toBe(false);
    }
  });

  it('RING 이 없으면 원판만 그리고 "고리는 이 화면에 그리지 않았어."', () => {
    const f = frameOf(S70, 16);
    const r = run((ctx) => drawSaturnView(ctx, f, { ...OPEN, ringMajorArcsec: null, ringMinorArcsec: null }), f);
    expect(r.texts).toContain(RING_NOT_DRAWN_NOTE);
    expect(RING_NOT_DRAWN_NOTE).toBe('고리는 이 화면에 그리지 않았어.');
    expect(r.draws).toHaveLength(1);
    expect(filledCircles(r.draws)).toHaveLength(1);
  });

  it('토성 갈래(drawSaturn)는 토성이 아닌 대상을 그리지 않고 "이 대상의 관측 화면은 아직 준비 중이야." 행성 그리기(drawPlanet)는 목성을 그린다(작업 14)', () => {
    const f = frameOf(S70, 1);
    const r = run((ctx) => drawSaturn(ctx, f, { target: targetById('jupiter')!, place: seoul, when: OPEN.when, skyStars: SKY }), f);
    expect(r.draws).toEqual([]);
    expect(r.texts).toEqual([PLANET_PENDING_NOTE]);
    expect(PLANET_PENDING_NOTE).toBe('이 대상의 관측 화면은 아직 준비 중이야.');
    const j = run((ctx) => drawPlanet(ctx, f, { target: targetById('jupiter')!, place: seoul, when: OPEN.when, skyStars: SKY }), f);
    expect(j.draws.length).toBeGreaterThan(0);
    expect(j.texts).not.toContain(PLANET_PENDING_NOTE);
  });
});

// ---------------------------------------------------------------- 알비레오
const albireo = targetById('albireo')!;
const WHEN = new Date('2026-08-01T13:00:00Z');
const input = (t: Target, when = WHEN): DrawInput => ({ target: t, place: seoul, when, skyStars: SKY });

/** 주별 둘레(반지름 rPx 안)에 그린 원. */
function dotsNearCentre(draws: Call[], frame: ObserveFrame, rPx: number) {
  return filledCircles(draws).filter((c) => Math.hypot(c.cx - frame.cx, c.cy - frame.cy) <= rPx);
}

describe('그리기: 알비레오', () => {
  const sepB = albireo.double!.components[0].sepArcsec;

  it('맨눈: 점 하나 (확대 16 에서도)', () => {
    for (const zoom of [1, 16] as const) {
      const f = frameOf(EYE, zoom);
      const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
      expect(dotsNearCentre(r.draws, f, f.px(60 / 3600) + 3)).toHaveLength(1);
    }
  });

  it('쌍안경, 확대 16: 점 둘, 가운데 사이가 px(간격) ± 0.5px, 가장자리 사이에 1px 이상의 틈, 색이 다르다', () => {
    const f = frameOf(BINO, 16);
    const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
    const dots = dotsNearCentre(r.draws, f, f.px(60 / 3600));
    expect(dots).toHaveLength(2);
    const [a, b] = dots;
    const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
    expect(Math.abs(d - f.px(sepB / 3600))).toBeLessThanOrEqual(0.5);
    expect(d - a.r - b.r).toBeGreaterThanOrEqual(1);
    expect(a.fillStyle).not.toBe(b.fillStyle);
    expect(r.texts).not.toContain(ZOOM_HINT);
  });

  it('쌍안경, 실제 크기: 안내에 ZOOM_HINT', () => {
    const f = frameOf(BINO, 1);
    expect(run((ctx) => drawDouble(ctx, f, input(albireo)), f).texts).toContain(ZOOM_HINT);
  });

  it('방향: 70AZ(바로 선 상)와 5SE(좌우 뒤집힘)는 짝별의 x 가 반대이고 y 가 같다. 5SE 와 8"(180°)는 x 가 같고 y 가 반대다', () => {
    const offsetOf = (e: Equipment) => {
      const f = frameOf(e, 16, 37);
      const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
      const dots = dotsNearCentre(r.draws, f, f.px(60 / 3600));
      expect(dots).toHaveLength(2);
      const b = dots.find((c) => Math.hypot(c.cx - f.cx, c.cy - f.cy) > 1e-6)!;
      const s = f.px(sepB / 3600);
      return { x: (b.cx - f.cx) / s, y: (b.cy - f.cy) / s };
    };
    const a70 = offsetOf(S70);
    const a5 = offsetOf(SE5);
    const a8 = offsetOf({ kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' });
    expect(Math.abs(a70.x)).toBeGreaterThan(0.1);
    expect(Math.abs(a70.y)).toBeGreaterThan(0.1);
    expect(a5.x).toBeCloseTo(-a70.x, 9);
    expect(a5.y).toBeCloseTo(a70.y, 9);
    expect(a8.x).toBeCloseTo(a5.x, 9);
    expect(a8.y).toBeCloseTo(-a5.y, 9);
  });

  it('갈라진(split) 쌍은 가장자리 사이에 1px 이상의 틈이 있다. 아니면 확대 16 이 아닐 때 ZOOM_HINT, 확대 16 에서는 점을 줄이고 안내한다', () => {
    const SMALLER = '별의 점은 실제 보이는 것보다 작게 그렸어.';
    const S8 = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' } as Equipment;
    const cases: [string, string, Equipment, Zoom][] = [
      ['acrux', 'B', S70, 16],
      ['acrux', 'B', SE5, 16],
      ['epsilon-lyrae', 'ε¹ B', XCEL8, 16],
      ['albireo', 'B', XCEL8, 1],
      ['albireo', 'B', S8, 1],
    ];
    let shrunk = 0;
    let hinted = 0;
    for (const size of [SIZE, { width: 580, height: 580 }]) {
      for (const [id, label, e, zoom] of cases) {
        const t = targetById(id)!;
        const f = frameOf(e, zoom, 30, size);
        const r = run((ctx) => drawDouble(ctx, f, input(t)), f);
        const sepArcsec = t.double!.components.find((c) => c.label === label)!.sepArcsec;
        const dots = dotsNearCentre(r.draws, f, f.px(sepArcsec / 3600) + 1);
        const tag = `${id} ${label} zoom ${zoom} size ${size.width}`;
        expect(dots, tag).toHaveLength(2);
        const [a, b] = dots;
        const gap = Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.r - b.r;
        if (zoom === 16) {
          expect(gap, tag).toBeGreaterThanOrEqual(1 - 1e-9);
          expect(Math.min(a.r, b.r), tag).toBeGreaterThanOrEqual(0.5);
          if (r.texts.includes(SMALLER)) {
            shrunk++;
            expect(r.result.notes, tag).toContainEqual({ text: SMALLER, basis: 'assumed' });
          }
        } else if (gap < 1 - 1e-9) {
          expect(r.texts, tag).toContain(ZOOM_HINT);
          hinted++;
        }
      }
    }
    // 리뷰의 예(200px): Acrux 70AZ, 5SE 확대 16 은 줄여야 하고, 알비레오 8" 확대 1 은 1px 에 못 미치면 ZOOM_HINT
    expect(shrunk).toBeGreaterThanOrEqual(2);
    expect(hinted + shrunk).toBeGreaterThanOrEqual(2);
  });

  it('확대 16 에서 갈라진 쌍이 2px 보다 가까우면(0.5px 점으로도 1px 틈을 못 낸다) 한 점으로 그리고 "이 화면에서는 두 별을 갈라 그릴 수 없어."', () => {
    // 가짜 장비: 시야가 넓어 확대 16 에서도 1px ≈ 11″. 간격 15″ 는 d(2.67″) 보다 커서 split 이지만 화면에서 1.3px
    const o = { ...opticsOf(S70), trueFovDeg: 10 };
    const f = makeFrame(SIZE, o, 16, 30, NIGHT);
    const t: Target = { ...albireo, double: { ...albireo.double!, components: [{ ...albireo.double!.components[0], sepArcsec: 15 }] } };
    expect(f.px(15 / 3600)).toBeLessThan(2);
    const r = run((ctx) => drawDouble(ctx, f, input(t)), f);
    const dots = dotsNearCentre(r.draws, f, 3);
    expect(dots).toHaveLength(1);
    expect(r.result.notes).toContainEqual({ text: '이 화면에서는 두 별을 갈라 그릴 수 없어.', basis: 'assumed' });
    expect(r.texts).not.toContain('별의 점은 실제 보이는 것보다 작게 그렸어.');
    // 합친 점: 밝기 중심, 합친 등급
    const fa = 10 ** (-0.4 * albireo.double!.primaryMag);
    const fb = 10 ** (-0.4 * albireo.double!.components[0].mag);
    expect(dots[0].r).toBeCloseTo(starRadiusPx(-2.5 * Math.log10(fa + fb), f.limitingMag, f.radiusPx), 9);
  });

  it('줄이지 않아도 되면 점의 크기는 등급대로이고 안내가 없다(알비레오 쌍안경 확대 16)', () => {
    const f = frameOf(BINO, 16);
    const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
    expect(r.texts).not.toContain('별의 점은 실제 보이는 것보다 작게 그렸어.');
    const dots = dotsNearCentre(r.draws, f, f.px(60 / 3600));
    for (const d of dots) expect([starRadiusPx(albireo.double!.primaryMag, f.limitingMag, f.radiusPx), starRadiusPx(albireo.double!.components[0].mag, f.limitingMag, f.radiusPx)].some((x) => Math.abs(x - d.r) < 1e-9)).toBe(true);
  });

  it('하늘의 별 목록의 알비레오 B 를 두 번 그리지 않는다', () => {
    const f = frameOf(S70, 16);
    const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
    expect(filledCircles(r.draws)).toHaveLength(2);
  });

  it('거문고자리 엡실론: 쌍안경에서 D 는 C 에 합쳐진다(A 에 합쳐지지 않는다). 맨눈은 점 하나', () => {
    const eps = targetById('epsilon-lyrae')!;
    const f = frameOf(BINO, 16);
    const r = run((ctx) => drawDouble(ctx, f, input(eps)), f);
    const dots = dotsNearCentre(r.draws, f, f.px(240 / 3600));
    expect(dots).toHaveLength(2);
    // C 와 D 를 합친 점은 밝기 중심에 있다: C 에서 D 쪽으로 D 의 빛의 비율만큼. 자리는 주별에서 (간격·방향각)을 더한 것
    const comps = eps.double!.components;
    const pos = (label: string): { e: number; n: number } => {
      const c = comps.find((x) => x.label === label)!;
      const base = c.from === 'primary' ? { e: 0, n: 0 } : pos(c.from);
      return { e: base.e + c.sepArcsec * Math.sin(c.paDeg * DEG), n: base.n + c.sepArcsec * Math.cos(c.paDeg * DEG) };
    };
    const fC = 10 ** (-0.4 * 5.25);
    const fD = 10 ** (-0.4 * 5.38);
    const C = pos('ε² C');
    const D = pos('ε² D');
    const want = { e: (C.e * fC + D.e * fD) / (fC + fD), n: (C.n * fC + D.n * fD) / (fC + fD) };
    const sep = Math.hypot(want.e, want.n) / 3600;
    const pa = Math.atan2(want.e, want.n) / DEG;
    const v = fieldOffsetDeg(sep, pa, f.zenithAngleDeg, 'upright');
    const cd = dots.find((d) => Math.hypot(d.cx - f.cx, d.cy - f.cy) > 1)!;
    expect(cd.cx).toBeCloseTo(f.cx + f.px(v.x), 9);
    expect(cd.cy).toBeCloseTo(f.cy + f.px(v.y), 9);
    // 합친 점의 크기는 합친 등급의 크기
    expect(cd.r).toBeCloseTo(starRadiusPx(-2.5 * Math.log10(fC + fD), f.limitingMag, f.radiusPx), 9);
    const fe = frameOf(EYE, 1);
    const re = run((ctx) => drawDouble(ctx, fe, input(eps)), fe);
    expect(dotsNearCentre(re.draws, fe, fe.px(240 / 3600) + 1)).toHaveLength(1);
  });

  it('시야 밖의 짝별은 그리지 않고 "짝별 ○○는 시야 밖에 있어."', () => {
    const mizar = targetById('mizar')!;
    const f = frameOf(XCEL8, 4);
    const r = run((ctx) => drawDouble(ctx, f, input(mizar)), f);
    expect(r.texts).toContain('짝별 Alcor는 시야 밖에 있어.');
    expect(r.result.notes).toContainEqual({ text: '짝별 Alcor는 시야 밖에 있어.', basis: 'calculated' });
    expect(r.texts).not.toContain('짝별 B는 시야 밖에 있어.');
    for (const c of filledCircles(r.draws)) expect(Math.hypot(c.cx - f.cx, c.cy - f.cy)).toBeLessThanOrEqual(f.radiusPx);
  });
});

// ---------------------------------------------------------------- 플레이아데스
const pleiades = targetById('pleiades')!;

function mergedAtEpoch(t: Target, when: Date) {
  const seen = new Set<number>();
  const out: { raHours: number; decDeg: number; mag: number }[] = [];
  for (const s of [...SKY, ...(t.field?.stars ?? [])]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push({ ...starAtEpoch(s, when), mag: s.mag });
  }
  return out;
}

describe('그리기: 플레이아데스', () => {
  it('그린 별의 수가 starsInView 의 길이와 같고, 성단 안의 별의 수가 visibleStars 와 같고, 자리가 같다', () => {
    for (const [e, zoom] of [[BINO, 1], [BINO, 4], [S70, 1], [EYE, 1], [EYE, 16]] as const) {
      const f = frameOf(e, zoom);
      const r = run((ctx) => drawCluster(ctx, f, input(pleiades)), f);
      const want = starsInView(input(pleiades), pleiades.position!, f);
      const dots = filledCircles(r.draws);
      expect(dots.length).toBe(want.length);
      expect(r.draws.length).toBe(want.length);
      for (const d of dots) {
        expect(want.some((s) => Math.abs(f.cx + f.px(s.x) - d.cx) < 1e-9 && Math.abs(f.cy + f.px(s.y) - d.cy) < 1e-9)).toBe(true);
      }
      const radiusDeg = pleiades.sizeArcmin!.major / 60 / 2;
      const inside = want.filter((s) => Math.hypot(s.x, s.y) <= radiusDeg).length;
      expect(inside).toBe(clusterDetail(pleiades, mergedAtEpoch(pleiades, WHEN), f.limitingMag, f.shownFieldDeg).visibleStars);
    }
  });

  it('한계 등급이 8 을 넘으면 "자료 안에서 별 N개 이상이 보여."', () => {
    const f = frameOf(BINO, 1);
    expect(f.limitingMag).toBeGreaterThan(8);
    const r = run((ctx) => drawCluster(ctx, f, input(pleiades)), f);
    expect(r.texts.some((t) => /^자료 안에서 별 \d+개 이상이 보여\.$/.test(t))).toBe(true);
  });

  it('8"·X-Cel: "성단이 시야보다 커서 일부만 보여."', () => {
    const f = frameOf(XCEL8, 1);
    expect(run((ctx) => drawCluster(ctx, f, input(pleiades)), f).texts).toContain('성단이 시야보다 커서 일부만 보여.');
  });

  it('해 고도 +5° 에서는 −20° 에서보다 그린 별이 적다 (R7)', () => {
    for (const e of [EYE, BINO]) {
      const day = frameOf(e, 1, 30, SIZE, { sunAltDeg: 5, moonAltDeg: -30, moonWash: 0 });
      const night = frameOf(e, 1, 30, SIZE, { sunAltDeg: -20, moonAltDeg: -30, moonWash: 0 });
      const nd = run((ctx) => drawCluster(ctx, day, input(pleiades)), day).draws.length;
      const nn = run((ctx) => drawCluster(ctx, night, input(pleiades)), night).draws.length;
      expect(nd).toBeLessThan(nn);
    }
  });
});

// ---------------------------------------------------------------- 공통
const CASES: { name: string; drawer: DrawTarget; target: Target; when: Date; e: Equipment; zoom: Zoom }[] = [
  { name: 'moon', drawer: DRAWERS.moon!, target: targetById('moon')!, when: new Date('2026-11-24T12:00:00Z'), e: S70, zoom: 4 },
  { name: 'saturn', drawer: DRAWERS.planet!, target: targetById('saturn')!, when: OPEN.when, e: XCEL8, zoom: 16 },
  { name: 'albireo', drawer: DRAWERS.double!, target: albireo, when: WHEN, e: BINO, zoom: 16 },
  { name: 'pleiades', drawer: DRAWERS.openCluster!, target: pleiades, when: WHEN, e: BINO, zoom: 1 },
];

describe('꾸밈 없음', () => {
  afterEach(() => vi.restoreAllMocks());
  for (const c of CASES) {
    it(`${c.name}: shadowBlur 없음, Math.random 부르지 않음, 같은 입력에 같은 기록`, () => {
      const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
        throw new Error('Math.random');
      });
      const f = frameOf(c.e, c.zoom);
      const a = run((ctx) => c.drawer(ctx, f, input(c.target, c.when)), f);
      const b = run((ctx) => c.drawer(ctx, f, input(c.target, c.when)), f);
      expect(spy).not.toHaveBeenCalled();
      expect(a.draws.length).toBeGreaterThan(0);
      for (const d of a.calls) expect(d.style.shadowBlur).toBe(0);
      expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls));
      expect(a.result).toEqual(b.result);
    });
  }
});

describe('확대와 단계', () => {
  it('확대하면 크기만 커지고 단계는 그대로다', () => {
    // 토성: 8"·X-Cel 확대 4 와 16 은 같은 단계의 문장이고, 원판과 고리의 크기만 네 배
    const sat = (zoom: Zoom) => {
      const f = frameOf(XCEL8, zoom);
      const r = run((ctx) => drawSaturnView(ctx, f, OPEN), f);
      return { steps: r.texts.filter((t) => t !== ZOOM_HINT && t !== CASSINI_THINNER_NOTE), disk: filledCircles(r.draws)[0].r, ring: Math.max(...filledEllipses(r.draws).map((e) => e.rx)) };
    };
    const s4 = sat(4);
    const s16 = sat(16);
    expect(s16.steps).toEqual(s4.steps);
    expect(s16.disk / s4.disk).toBeCloseTo(4, 9);
    expect(s16.ring / s4.ring).toBeCloseTo(4, 9);
    // 알비레오: 맨눈에서 확대 16 으로도 점 하나 (위 시험), 쌍안경 확대 4→16 은 간격만 네 배
    const at = (zoom: Zoom) => {
      const f = frameOf(BINO, zoom);
      const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
      const dots = dotsNearCentre(r.draws, f, f.px(60 / 3600) + 3);
      return Math.hypot(dots[0].cx - dots[1].cx, dots[0].cy - dots[1].cy);
    };
    expect(at(16) / at(4)).toBeCloseTo(4, 9);
  });
});

describe('등록', () => {
  it('DRAWERS 에 moon, planet, double, openCluster 가 있다', () => {
    for (const k of ['moon', 'planet', 'double', 'openCluster'] as const) expect(typeof DRAWERS[k]).toBe('function');
  });
  it('DRAWERS.moon 은 그 순간의 달을 그린다', () => {
    const when = new Date('2026-11-24T12:00:00Z');
    const v = moonView(seoul, when);
    const f = frameOf(S70, 1);
    const a = run((ctx) => DRAWERS.moon!(ctx, f, input(targetById('moon')!, when)), f);
    const b = run((ctx) => drawMoonView(ctx, f, v), f);
    expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls));
  });
});

