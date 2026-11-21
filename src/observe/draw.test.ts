import { Libration, SearchMoonPhase } from 'astronomy-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { bodyState } from '../astro/bodies';
import { moonView } from '../astro/moon-view';
import { moonWash } from '../astro/sky-light';
import { saturnView } from '../astro/saturn-view';
import { starAtEpoch } from '../astro/stars';
import { j2000ToHorizontal } from '../astro/target-position';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import { allEquipment, equipmentLabel, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { HAS_WDS, TARGETS, targetById, type DoubleComponent, type Target } from '../targets/targets';
import { clusterDetail, doubleDetail, fieldGeometryBasis, saturnDetail } from './detail';
import { drawCluster } from './draw-cluster';
import { CANNOT_SPLIT_NOTE, drawDouble, offScreenNote, outOfFieldNote, skyHidesCompanionsNote, SMALLER_DOTS_NOTE, tooFaintCompanionsNote } from './draw-double';
import { cacheSteps, diskToSurface, drawMoonView, MOON_LARGER_NOTE, MOON_LARGER_SCREEN_NOTE, MOON_TELESCOPE_NOTE, selenographicAt, type MoonViewInput } from './draw-moon';
import { drawPlanet } from './draw-planet';
import { CASSINI_THINNER_NOTE, DOT_ENLARGED_NOTE, drawSaturn, ENLARGED_SHAPE_NOTE, drawSaturnView, PLANET_PENDING_NOTE, RING_NOT_DRAWN_NOTE, SATURN_COLOR, type SaturnViewInput } from './draw-saturn';
import { fieldOffsetDeg, screenAngleDeg, zenithAngleJ2000Deg } from './eyepiece-geometry';
import { createFakeContext, type Call, type Shape } from './fake-context';
import { catalogueNotice, completeToMagOf, fieldStarsAtEpoch, starsInView } from './field-stars';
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
  const raw = draw(ctx);
  // 안내의 역할(role)은 화면이 줄일 때 쓰는 표시다. 여기서는 글과 근거만 견주고, 역할은 roles 로 따로 본다.
  const result = { ...raw, notes: raw.notes.map(({ text, basis }) => (basis === undefined ? { text } : { text, basis })) };
  const roles = raw.notes.map((n) => (n as { role?: string }).role);
  ctx.restore();
  const calls = log.calls.slice(before);
  return { result, calls, draws: calls.filter((c) => c.draw), log, texts: result.notes.map((n) => n.text), roles };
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

  it('달이 넘치는 것은 진짜 시야(확대 1)와 견준다: 진짜 시야보다 크면 "시야보다", 진짜 시야에는 들어오고 확대한 화면만 넘으면 "확대한 화면보다" (전체 검토 고침 12)', () => {
    const texts = (e: Equipment, zoom: Zoom) => {
      const f = frameOf(e, zoom, full.q);
      return run((ctx) => drawMoonView(ctx, f, full.v), f).result.notes;
    };
    expect(MOON_LARGER_SCREEN_NOTE).toBe('달이 확대한 화면보다 커서 일부만 보여.');
    // 70AZ·20mm: 진짜 시야 1.11° 에 달(약 0.5°)이 들어온다. 확대 4(0.28°)와 16(0.07°)에서는 화면만 넘친다.
    expect(full.v.angularDiameterDeg).toBeLessThan(opticsOf(S70).trueFovDeg);
    expect(texts(S70, 1).map((n) => n.text)).not.toContain(MOON_LARGER_NOTE);
    expect(texts(S70, 1).map((n) => n.text)).not.toContain(MOON_LARGER_SCREEN_NOTE);
    for (const z of [4, 16] as const) {
      const n = texts(S70, z);
      expect(n.map((x) => x.text), `zoom ${z}`).toContain(MOON_LARGER_SCREEN_NOTE);
      expect(n.map((x) => x.text), `zoom ${z}`).not.toContain(MOON_LARGER_NOTE);
      expect(n.find((x) => x.text === MOON_LARGER_SCREEN_NOTE)!.basis).toBe('derived'); // 가정한 시야(동봉 접안렌즈)에서 나온 값
    }
    // 8"·X-Cel: 진짜 시야(0.45°)보다 달이 크다 → 어느 확대에서도 "시야보다"
    expect(full.v.angularDiameterDeg).toBeGreaterThan(opticsOf(XCEL8).trueFovDeg);
    for (const z of [1, 4, 16] as const) {
      const n = texts(XCEL8, z).map((x) => x.text);
      expect(n, `zoom ${z}`).toContain(MOON_LARGER_NOTE);
      expect(n, `zoom ${z}`).not.toContain(MOON_LARGER_SCREEN_NOTE);
    }
    expect(texts(XCEL8, 1).find((x) => x.text === MOON_LARGER_NOTE)!.basis).toBe('calculated');
    // 맨눈 확대 16(3.75°)에도 달은 들어온다: 넘친다는 말이 없다
    expect(texts(EYE, 16).map((x) => x.text).some((t) => t.startsWith('달이') && t.includes('커서'))).toBe(false);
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

  it('그려 둔 원판: 1분 뒤에는 다시 만들지 않고 drawImage 한 번(자르기 안). 확대나 장비가 바뀌면 다시 그린다', () => {
    // 다시 그린 수 = 그림판에 putImageData 한 수(그림판 자체는 크기가 같으면 다시 쓴다: 전체 검토 고침 7)
    const layers: ReturnType<typeof createFakeContext>[] = [];
    let builds = 0;
    const createLayer = (w: number, h: number) => {
      const fc = createFakeContext();
      layers.push(fc);
      const put = fc.ctx.putImageData.bind(fc.ctx);
      fc.ctx.putImageData = ((...a: Parameters<CanvasRenderingContext2D['putImageData']>) => {
        builds++;
        put(...a);
      }) as CanvasRenderingContext2D['putImageData'];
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
    // 다시 그린 수 = 그림판에 putImageData 한 수(그림판은 크기가 같으면 다시 쓴다)
    let builds = 0;
    const createLayer = (w: number, h: number) => {
      const c = createFakeContext().ctx;
      const put = c.putImageData.bind(c);
      c.putImageData = ((...a: Parameters<CanvasRenderingContext2D['putImageData']>) => {
        builds++;
        put(...a);
      }) as CanvasRenderingContext2D['putImageData'];
      return { ctx: c, source: { width: w, height: h } as unknown as CanvasImageSource };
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

describe('전체 검토 고침 7: 그려 둔 원판의 그림판을 다시 쓴다', () => {
  /** 만든 그림판의 수와 각 그림판에 다시 그린(putImageData) 수를 세는 가짜 공장. */
  const countingFactory = () => {
    const made: ReturnType<typeof createFakeContext>[] = [];
    const createLayer = (w: number, h: number) => {
      const fc = createFakeContext();
      made.push(fc);
      return { ctx: fc.ctx, source: { width: w, height: h } as unknown as CanvasImageSource };
    };
    const puts = () => made.reduce((n, fc) => n + fc.log.calls.filter((c) => c.op === 'putImageData').length, 0);
    const lastImage = () => {
      const all = made.flatMap((fc) => fc.log.calls.filter((c) => c.op === 'putImageData'));
      return all[all.length - 1].args[0] as { width: number; height: number; data: Uint8ClampedArray };
    };
    return { createLayer, made, puts, lastImage };
  };

  it('같은 크기 N 에서 120번 다시 그려도 그림판은 하나, N 이 바뀌면 둘', () => {
    const c = countingFactory();
    const f = frameOf(S70, 1, 30);
    const v = quarterV();
    for (let i = 0; i < 120; i++) {
      drawMoonView(createFakeContext().ctx, f, { ...v, illuminatedFraction: 0.1 + i * 0.006 }, { createLayer: c.createLayer });
    }
    expect(c.puts(), '120번 모두 다시 그렸다').toBe(120);
    expect(c.made).toHaveLength(1);
    drawMoonView(createFakeContext().ctx, frameOf(S70, 4, 30), v, { createLayer: c.createLayer });
    expect(c.made).toHaveLength(2);
  });

  it('다시 쓴 그림판의 픽셀은 새로 만든 그림판과 바이트까지 같다(앞의 그림이 남지 않는다)', () => {
    const f = frameOf(S70, 1, 30);
    const v = quarterV();
    const reused = countingFactory();
    // 보름달에 가까운 그림 다음에 가는 초승달: 지우지 않으면 앞의 밝은 픽셀이 남는다
    drawMoonView(createFakeContext().ctx, f, { ...v, illuminatedFraction: 0.95 }, { createLayer: reused.createLayer });
    drawMoonView(createFakeContext().ctx, f, { ...v, illuminatedFraction: 0.5 }, { createLayer: reused.createLayer });
    drawMoonView(createFakeContext().ctx, f, { ...v, illuminatedFraction: 0.2 }, { createLayer: reused.createLayer });
    expect(reused.made).toHaveLength(1);
    const fresh = countingFactory();
    drawMoonView(createFakeContext().ctx, f, { ...v, illuminatedFraction: 0.2 }, { createLayer: fresh.createLayer });
    const a = reused.lastImage();
    const b = fresh.lastImage();
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    expect(a.data.length).toBe(b.data.length);
    let differ = 0;
    for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) differ++;
    expect(differ, '다른 바이트의 수').toBe(0);
    expect(b.data.some((x) => x > 0), '빈 그림이 아니다').toBe(true);
  });
});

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

describe('토성: 확대하면 작아지지 않는다 (작업 14 고침 1)', () => {
  /** 칠한 도형이 가운데에서 가장 멀리 간 거리와, 고리 방향에 수직인 폭의 절반. */
  const extent = (calls: Call[], cx: number, cy: number) => {
    let far = 0;
    let minorHalf = 0;
    for (const c of calls) {
      for (const sh of c.shapes) {
        far = Math.max(far, farthest(sh, cx, cy));
        if (sh.type === 'arc') minorHalf = Math.max(minorHalf, sh.r);
        if (sh.type === 'ellipse') minorHalf = Math.max(minorHalf, Math.min(sh.rx, sh.ry));
      }
    }
    return { far, minorHalf };
  };
  it('12 조합 × 세 날(열림, 북쪽 면, 옆으로 섬) × 관측창 200/572px: 가장 먼 끝이 확대 1 ≤ 4 ≤ 16', () => {
    const rows: string[] = [];
    for (const v of [OPEN, OPEN_NORTH, EDGE]) {
      for (const { e, label } of allEquipment().map((x) => ({ e: x, label: equipmentLabel(x) }))) {
        for (const size of [SIZE, { width: 580, height: 580 }]) {
          const fs = ([1, 4, 16] as const).map((z) => frameOf(e, z, 30, size));
          const ex = fs.map((f) => extent(run((ctx) => drawSaturnView(ctx, f, v), f).draws, f.cx, f.cy));
          const tag = `${label} ${size.width} ${v.when.toISOString().slice(0, 10)}: ${ex.map((x) => x.far.toFixed(2)).join(' → ')}`;
          expect(ex[1].far, tag).toBeGreaterThanOrEqual(ex[0].far - 1e-9);
          expect(ex[2].far, tag).toBeGreaterThanOrEqual(ex[1].far - 1e-9);
          rows.push(tag);
          expect(ex[1].minorHalf, tag).toBeGreaterThanOrEqual(ex[0].minorHalf - 1e-9);
          expect(ex[2].minorHalf, tag).toBeGreaterThanOrEqual(ex[1].minorHalf - 1e-9);
        }
      }
    }
    expect(rows).toHaveLength(3 * 12 * 2);
  });

  it('귀(길쭉한) 모양을 실제보다 크게 그리면 "실제 크기보다 크게 그렸어."("점은"이 아니다), 실제 크기면 없다. 점 단계(맨눈)에는 없다', () => {
    expect(ENLARGED_SHAPE_NOTE).toBe('실제 크기보다 크게 그렸어.');
    const fb = frameOf(BINO, 1);
    const rb = run((ctx) => drawSaturnView(ctx, fb, OPEN), fb);
    expect(rb.result.notes).toContainEqual({ text: ENLARGED_SHAPE_NOTE, basis: 'assumed' });
    expect(rb.texts).not.toContain(DOT_ENLARGED_NOTE);
    const fx = frameOf(XCEL8, 16);
    expect(run((ctx) => drawSaturnView(ctx, fx, OPEN), fx).texts).not.toContain(ENLARGED_SHAPE_NOTE);
    const fe = frameOf(EYE, 1);
    const re = run((ctx) => drawSaturnView(ctx, fe, OPEN), fe).texts;
    expect(re).not.toContain(ENLARGED_SHAPE_NOTE);
    expect(re).not.toContain(DOT_ENLARGED_NOTE);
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
    // 갈라 그릴 수 없어 합친 쌍은 "두 별로 갈라져 보여."를 말하지 않는다(안내 하나만)
    expect(r.texts).not.toContain('B: 두 별로 갈라져 보여.');
    expect(r.texts.filter((x) => x.includes('갈라'))).toEqual(['이 화면에서는 두 별을 갈라 그릴 수 없어.']);
    // 합친 점: 밝기 중심, 합친 등급
    const fa = 10 ** (-0.4 * albireo.double!.primaryMag);
    const fb = 10 ** (-0.4 * albireo.double!.components[0].mag);
    expect(dots[0].r).toBeCloseTo(starRadiusPx(-2.5 * Math.log10(fa + fb), f.limitingMag, f.radiusPx), 9);
  });

  it('합쳐진 별에서 잰 나중 짝별은 그 별의 참 자리(합친 밝기 중심이 아니라)에서 갈라지는지 본다', () => {
    // 가짜 장비(시야 10°, 확대 16 에서 1px ≈ 11.25″). 같은 등급의 B(15″, 1.3px)는 갈라 그릴 수 없어 주별에 합쳐지고(밝기 중심은 0.67px 옮겨진다),
    // 그 뒤의 X 는 주별에서 잰다. 주별의 참 자리에서 X 까지의 틈은 1.2px(갈라 그릴 수 있다), 합친 자리에서는 1px 보다 작다.
    const o = { ...opticsOf(S70), trueFovDeg: 10 };
    const f = makeFrame(SIZE, o, 16, 30, NIGHT);
    const base = albireo.double!.components[0];
    const mag = 5;
    const r0 = starRadiusPx(mag, f.limitingMag, f.radiusPx);
    const sepX = ((2 * r0 + 1.2) / f.px(1 / 3600)); // 주별에서 X 까지(″). B 와 같은 방향각이라 합친 쪽으로 옮겨 간다
    const comp = (label: string, from: string, sepArcsec: number): DoubleComponent => ({ ...base, label, from, sepArcsec, paDeg: 90, mag });
    const t: Target = { ...albireo, double: { primaryMag: mag, primaryCi: null, components: [comp('B', 'primary', 15), comp('X', 'primary', sepX)] } };
    const r = run((ctx) => drawDouble(ctx, f, input(t)), f);
    const dots = dotsNearCentre(r.draws, f, f.px(sepX / 3600) + 3);
    expect(dots).toHaveLength(2);
    expect(r.texts).toContain('이 화면에서는 두 별을 갈라 그릴 수 없어.');
    expect(r.texts).not.toContain('별의 점은 실제 보이는 것보다 작게 그렸어.');
    expect(r.texts).not.toContain('B: 두 별로 갈라져 보여.');
    // X 는 참 자리에 그대로(주별에서 X 의 간격·방향각) 있고 크기도 등급대로다
    const dist = (d: { cx: number; cy: number }) => Math.hypot(d.cx - f.cx, d.cy - f.cy);
    const x = dots.reduce((m, d) => (dist(d) > dist(m) ? d : m));
    const v = fieldOffsetDeg(sepX / 3600, 90, f.zenithAngleDeg, 'upright');
    expect(x.cx).toBeCloseTo(f.cx + f.px(v.x), 9);
    expect(x.cy).toBeCloseTo(f.cy + f.px(v.y), 9);
    expect(x.r).toBeCloseTo(r0, 9);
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

  it('화면 밖의 짝별은 그리지 않고 "짝별 ○○는 확대한 화면 밖에 있어." (8"·X-Cel 확대 4: Alcor 는 진짜 시야 안, 전체 검토 고침 5)', () => {
    const mizar = targetById('mizar')!;
    const f = frameOf(XCEL8, 4);
    const r = run((ctx) => drawDouble(ctx, f, input(mizar)), f);
    expect(r.texts).toContain('짝별 Alcor는 확대한 화면 밖에 있어.');
    expect(r.result.notes).toContainEqual({ text: '짝별 Alcor는 확대한 화면 밖에 있어.', basis: 'calculated' });
    expect(r.texts).not.toContain('짝별 Alcor는 시야 밖에 있어.');
    expect(r.texts).not.toContain('짝별 B는 확대한 화면 밖에 있어.');
    for (const c of filledCircles(r.draws)) expect(Math.hypot(c.cx - f.cx, c.cy - f.cy)).toBeLessThanOrEqual(f.radiusPx);
  });

  it('화면 밖 짝별 안내의 근거: 가정한 시야(70AZ·20mm)면 근사, 계산한 시야(8"·X-Cel)면 계산', () => {
    const mizar = targetById('mizar')!;
    const f = frameOf(S70, 16);
    expect(f.optics.trueFovBasis).toBe('assumed');
    const r = run((ctx) => drawDouble(ctx, f, input(mizar)), f);
    expect(r.result.notes).toContainEqual({ text: '짝별 Alcor는 확대한 화면 밖에 있어.', basis: 'derived' });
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

  it('한계 등급이 8 을 넘으면 "자료 안에서 성단의 별 N개 이상이 보여."', () => {
    const f = frameOf(BINO, 1);
    expect(f.limitingMag).toBeGreaterThan(8);
    const r = run((ctx) => drawCluster(ctx, f, input(pleiades)), f);
    expect(r.texts.some((t) => /^자료 안에서 성단의 별 \d+개 이상이 보여\.$/.test(t))).toBe(true);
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


// ---------------------------------------------------------------- 전수 시험: 모든 이중성과 산개성단 × 12가지 장비 × 확대 1·4·16 × 관측창 지름 200·572px
const COMBOS12 = allEquipment().map((e) => ({ e, label: equipmentLabel(e) }));
const ZOOMS: Zoom[] = [1, 4, 16];
const SIZES = [SIZE, { width: 580, height: 580 }]; // 관측창 반지름 100, 286
const DAY = { sunAltDeg: 5, moonAltDeg: -30, moonWash: 0 };
const NO_BASIS_OK = new Set([ZOOM_HINT]); // 지시문이다(주장이 아니다)
const OUT_NOTE = /^짝별 .+는 시야 밖에 있어\.$/;
const OFF_SCREEN_NOTE = /^짝별 .+는 확대한 화면 밖에 있어\.$/;
const ZERO_NOTES = ['자료 안에서는 보이는 별이 없어.', '이 장비로는 성단의 별이 보이지 않아.', '하늘이 밝아서 성단의 별이 안 보여.'];
const flux = (mag: number) => 10 ** (-0.4 * mag);
const magOfFlux = (f: number) => -2.5 * Math.log10(f);

/** 별 목록을 대상 둘레 5° 안으로 줄인다(시험 속도). 그리는 쪽은 시야 안의 별만 쓰므로 그림은 같고, 아래에서 한 번 전체 목록과 견준다. */
function skyNear(c: { raHours: number; decDeg: number }): Star[] {
  return SKY.filter((s) => {
    if (Math.abs(s.decDeg - c.decDeg) > 5) return false;
    const a = (s.raHours - c.raHours) * 15 * DEG;
    const cosSep = Math.sin(s.decDeg * DEG) * Math.sin(c.decDeg * DEG) + Math.cos(s.decDeg * DEG) * Math.cos(c.decDeg * DEG) * Math.cos(a);
    return Math.acos(Math.min(1, cosSep)) / DEG <= 5;
  });
}

/**
 * 시험 안의 투영(그리는 쪽의 fieldOffsetDeg 를 쓰지 않는다). 간격 s(도), 방향각 PA, 시차각 q 에서 θ = PA − q:
 * 바로 선 상 x = −s·sin θ, y = −s·cos θ (오른쪽·아래가 +). 좌우가 뒤집힌 상은 x 를 반대로, 180° 돌린 상은 x 와 y 를 둘 다 반대로.
 * 화면 길이 = 지름 × 각도 ÷ 보이는 시야.
 */
function projectSepPa(sepDeg: number, paRad: number, f: ObserveFrame): { x: number; y: number } {
  const th = paRad - f.zenithAngleDeg * DEG;
  let x = -sepDeg * Math.sin(th);
  let y = -sepDeg * Math.cos(th);
  if (f.optics.orientation === 'mirrored') x = -x;
  else if (f.optics.orientation === 'rotated180') {
    x = -x;
    y = -y;
  }
  const scale = (2 * f.radiusPx) / f.shownFieldDeg;
  return { x: f.cx + x * scale, y: f.cy + y * scale };
}
const projectArcsec = (e: number, n: number, f: ObserveFrame) => projectSepPa(Math.hypot(e, n) / 3600, Math.atan2(e, n), f);
/** 중심에서 본 별의 간격(도, 하버사인)과 방향각(라디안, 북에서 동으로). */
function sepPaOf(c: { raHours: number; decDeg: number }, st: { raHours: number; decDeg: number }): { sepDeg: number; paRad: number } {
  const d1 = c.decDeg * DEG;
  const d2 = st.decDeg * DEG;
  const dRa = (st.raHours - c.raHours) * 15 * DEG;
  const h = Math.sin((d2 - d1) / 2) ** 2 + Math.cos(d1) * Math.cos(d2) * Math.sin(dRa / 2) ** 2;
  return {
    sepDeg: (2 * Math.asin(Math.sqrt(h))) / DEG,
    paRad: Math.atan2(Math.sin(dRa) * Math.cos(d2), Math.cos(d1) * Math.sin(d2) - Math.sin(d1) * Math.cos(d2) * Math.cos(dRa)),
  };
}
/** 시야 안(반지름 = 보이는 시야 ÷ 2)이고 한계 등급 이내인 별과 그 화면 자리. */
function expectedStars(stars: readonly { raHours: number; decDeg: number; mag: number }[], centre: { raHours: number; decDeg: number }, f: ObserveFrame) {
  const out: { x: number; y: number; r: number }[] = [];
  for (const st of stars) {
    if (st.mag > f.limitingMag) continue;
    const o = sepPaOf(centre, st);
    if (o.sepDeg > f.shownFieldDeg / 2) continue;
    out.push({ ...projectSepPa(o.sepDeg, o.paRad, f), r: starRadiusPx(st.mag, f.limitingMag, f.radiusPx) });
  }
  return out;
}

interface Dot { x: number; y: number; r: number; mag: number }
/** 짝별 하나가 화면에서 맞는 갈래. 짝별마다 꼭 하나다. */
type Outcome = 'drawn' | 'merged' | 'outside' | 'offScreen' | 'hidden' | 'fromHidden' | 'allHidden';
interface DoubleModel {
  dots: Dot[];
  hint: boolean;
  drawn: Map<string, boolean>;
  smaller: boolean;
  cannot: boolean;
  merged: string[];
  outOfField: string[];
  offScreen: string[];
  /** 하늘 탓, 장비 탓으로 그리지 않은 짝별(짝별 순서) */
  skyHidden: string[];
  faintHidden: string[];
  /** 이중성의 점을 하나도 그리지 않는다. 그때의 한 문장 */
  allHidden: string | null;
  outcome: Map<string, Outcome>;
}

/**
 * 이중성 그림의 기대값. 그리는 쪽의 코드를 쓰지 않고 doubleDetail 의 단계와 갈라짐 규칙(틈 ≥ 1px, 확대 16 에서 점 줄이기, 2px 아래면 한 점),
 * 밝기 규칙(묶음의 등급 > 지금의 한계 등급이면 그리지 않고, 한쪽이 안 보이는 쌍은 당기거나 재지 않는다)만으로 짠다.
 */
function modelDouble(t: Target, f: ObserveFrame): DoubleModel {
  const comps = t.double!.components;
  const det = doubleDetail(t, f.optics, f.shownFieldDeg);
  const tier = new Map(det.components.map((c) => [c.label, c]));
  const at = (label: string): { e: number; n: number } => {
    if (label === 'primary') return { e: 0, n: 0 };
    const c = comps.find((x) => x.label === label)!;
    const b = at(c.from);
    return { e: b.e + c.sepArcsec * Math.sin(c.paDeg * DEG), n: b.n + c.sepArcsec * Math.cos(c.paDeg * DEG) };
  };
  const mags = new Map<string, number>([['primary', t.double!.primaryMag], ...comps.map((c) => [c.label, c.mag] as [string, number])]);
  const labels = ['primary', ...comps.map((c) => c.label)];
  const parent = new Map(labels.map((l) => [l, l]));
  const root = (l: string): string => (parent.get(l) === l ? l : root(parent.get(l)!));
  for (const c of comps) if (tier.get(c.label)!.tier === 'single' && root(c.label) !== root(c.from)) parent.set(root(c.label), root(c.from));
  interface G extends Dot { inField: boolean; inTrue: boolean; faint: boolean; away: boolean; partner?: G; tx?: number; ty?: number; tr?: number }
  const groups = new Map<string, G>();
  for (const r of new Set(labels.map(root))) {
    const ms = labels.filter((l) => root(l) === r);
    const fl = ms.map((l) => flux(mags.get(l)!));
    const sum = fl.reduce((a, b) => a + b, 0);
    const e = ms.reduce((a, l, i) => a + at(l).e * fl[i], 0) / sum;
    const n = ms.reduce((a, l, i) => a + at(l).n * fl[i], 0) / sum;
    const p = projectArcsec(e, n, f);
    const mag = magOfFlux(sum);
    const inField = ms.some((l) => l === 'primary' || tier.get(l)!.inField);
    groups.set(r, {
      x: p.x, y: p.y, mag, r: starRadiusPx(mag, f.limitingMag, f.radiusPx),
      inField, away: false,
      // 장비의 진짜 시야(반지름 = trueFovDeg ÷ 2) 안인가: 시험 안에서 따로 잰다
      inTrue: ms.some((l) => l === 'primary' || Math.hypot(at(l).e, at(l).n) <= (f.optics.trueFovDeg * 3600) / 2),
      faint: inField && mag > f.limitingMag,
    });
  }
  const G = (l: string) => groups.get(root(l))!;
  const out: DoubleModel = {
    dots: [], drawn: new Map(), hint: false, smaller: false, cannot: false, merged: [], outOfField: [], offScreen: [],
    skyHidden: [], faintHidden: [], allHidden: null, outcome: new Map(),
  };
  // 겹친 두 점: 밝기 중심은 두고 가운데 사이를 0.8(r + r) 까지 당긴다
  for (const c of comps) {
    if (tier.get(c.label)!.tier !== 'elongated') continue;
    const a = G(c.label);
    const b = G(c.from);
    if (a === b || a.faint || b.faint) continue;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const max = 0.8 * (a.r + b.r);
    if (d <= max || d === 0) continue;
    const k = max / d;
    const cx = (a.x * flux(a.mag) + b.x * flux(b.mag)) / (flux(a.mag) + flux(b.mag));
    const cy = (a.y * flux(a.mag) + b.y * flux(b.mag)) / (flux(a.mag) + flux(b.mag));
    for (const p of [a, b]) {
      p.x = cx + (p.x - cx) * k;
      p.y = cy + (p.y - cy) * k;
    }
  }
  // 갈라진 쌍
  for (const c of comps) {
    const info = tier.get(c.label)!;
    if (info.tier !== 'split' || !info.inField) continue;
    const a = G(c.label);
    const b = G(c.from);
    if (a === b || a.faint || b.faint) continue;
    const pa = { x: a.tx ?? a.x, y: a.ty ?? a.y, r: a.tr ?? a.r };
    const pb = { x: b.tx ?? b.x, y: b.ty ?? b.y, r: b.tr ?? b.r };
    const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    if (d >= pa.r + pb.r + 1) continue;
    if (f.zoom < 16) {
      out.hint = true;
      continue;
    }
    if (d < 2 * 0.5 + 1) {
      const sum = flux(a.mag) + flux(b.mag);
      b.tx ??= b.x;
      b.ty ??= b.y;
      b.tr ??= b.r;
      b.x = (a.x * flux(a.mag) + b.x * flux(b.mag)) / sum;
      b.y = (a.y * flux(a.mag) + b.y * flux(b.mag)) / sum;
      b.mag = magOfFlux(sum);
      b.r = starRadiusPx(b.mag, f.limitingMag, f.radiusPx);
      a.away = true;
      a.partner = b;
      out.cannot = true;
      out.merged.push(c.label);
      continue;
    }
    const k = Math.max(0, (d - 1) / (a.r + b.r));
    a.r = Math.max(0.5, Math.min(a.r, a.r * k));
    b.r = Math.max(0.5, Math.min(b.r, b.r * k));
    out.smaller = true;
  }
  for (const c of comps) if (!G(c.label).inField) (G(c.label).inTrue ? out.offScreen : out.outOfField).push(c.label);
  out.dots = [...groups.values()].filter((g) => g.inField && !g.away && !g.faint);
  const isDrawn = (g: G): boolean => (g.away ? isDrawn(g.partner!) : g.inField && !g.faint);
  for (const c of comps) out.drawn.set(c.label, isDrawn(G(c.label)));
  if (out.dots.length === 0) {
    const brightest = Math.min(...[...groups.values()].filter((g) => g.inField).map((g) => g.mag));
    out.allHidden = brightest > f.optics.limitingMag ? (f.optics.kind === 'eye' ? '맨눈으로는 안 보여.' : '이 장비로는 너무 어두워서 안 보여.') : '하늘이 밝아서 안 보여.';
  }
  // 짝별마다 갈래 하나: 자리(시야·화면 밖) → 합침 → 밝기(자신, 그다음 기준 별) → 그림
  for (const c of comps) {
    let o: Outcome;
    if (out.allHidden) o = 'allHidden';
    else if (!G(c.label).inField) o = G(c.label).inTrue ? 'offScreen' : 'outside';
    else if (out.merged.includes(c.label)) o = 'merged';
    else if (G(c.label).faint) o = 'hidden';
    else if (G(c.from).faint) o = 'fromHidden';
    else o = 'drawn';
    out.outcome.set(c.label, o);
    if (o === 'hidden') (G(c.label).mag > f.optics.limitingMag ? out.faintHidden : out.skyHidden).push(c.label);
  }
  return out;
}

/** 그린 원 목록에서 기대하는 원(위치 tol 안, 반지름 1e-6 안)을 하나 찾아 뺀다. 못 찾으면 false. */
function takeCircle(list: { cx: number; cy: number; r: number }[], x: number, y: number, r: number, tol: number): boolean {
  let best = -1;
  let bestD = Infinity;
  list.forEach((c, i) => {
    const d = Math.hypot(c.cx - x, c.cy - y);
    if (d <= tol && Math.abs(c.r - r) <= 1e-6 && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  if (best < 0) return false;
  list.splice(best, 1);
  return true;
}

function expectCommon(r: ReturnType<typeof run>, f: ObserveFrame, tag: string): void {
  expect(r.draws.every((c) => c.clipActive), `${tag}: 모든 그리기가 자르기 안`).toBe(true);
  expect(r.log.drawnOutside(f.cx, f.cy, f.radiusPx), `${tag}: 관측창 밖`).toEqual([]);
  expect(r.calls.every((c) => c.style.shadowBlur === 0), `${tag}: shadowBlur`).toBe(true);
  const texts = r.texts;
  expect(new Set(texts).size, `${tag}: 같은 안내가 둘`).toBe(texts.length);
  for (const n of r.result.notes) expect(n.basis !== undefined || NO_BASIS_OK.has(n.text), `${tag}: 근거 없는 안내 ${n.text}`).toBe(true);
}

const OUTCOMES: readonly Outcome[] = ['drawn', 'merged', 'outside', 'offScreen', 'hidden', 'fromHidden', 'allHidden'];
const SKY_HIDES = /^하늘이 밝아서 짝별 (.+)는 안 보여\.$/;
const TOO_FAINT = /^(?:이 장비로는|맨눈으로는) 짝별 (.+)가 너무 어두워서 안 보여\.$/;
const listedIn = (texts: readonly string[], re: RegExp): string[] => texts.flatMap((x) => re.exec(x)?.[1].split(', ') ?? []);
const labelOfStep = (id: string): string | null => {
  if (id === 'double-alcor-cited') return 'Alcor';
  if (id === 'double-epsilon-cited') return 'ε² C';
  const k = /^double-(.+?)(-nasa)?$/.exec(id);
  return k ? k[1] : null;
};

/** 이중성 한 경우를 그리고 독립 기대값(modelDouble)과 견준다. seen 에 갈래의 수를 더한다. */
function checkDoubleCase(t: Target, inp: DrawInput, f: ObserveFrame, tag: string, seen: Record<string, number>): void {
  const centre = starAtEpoch(t.star!, inp.when);
  const r = run((ctx) => drawDouble(ctx, f, inp), f);
  expectCommon(r, f, tag);
  const again = run((ctx) => drawDouble(ctx, f, inp), f);
  expect(JSON.stringify(again.calls), `${tag}: 같은 입력에 같은 기록`).toBe(JSON.stringify(r.calls));
  expect(again.result).toEqual(r.result);

  const det = doubleDetail(t, f.optics, f.shownFieldDeg);
  const m = modelDouble(t, f);
  const circles = filledCircles(r.draws).map((c) => ({ cx: c.cx, cy: c.cy, r: c.r }));
  expect(circles.length, `${tag}: 원의 수`).toBe(r.draws.length);
  // 둘레의 별(하늘의 별 + 대상의 주변 별. 이중성 자신은 직접 그리므로 빠진다)
  const stars = expectedStars(fieldStarsAtEpoch(inp), centre, f);
  for (const s of stars) expect(takeCircle(circles, s.x, s.y, s.r, 0.05), `${tag}: 둘레의 별`).toBe(true);
  // 남은 원이 이중성의 점이다
  expect(circles.length, `${tag}: 이중성의 점의 수 (기대 ${m.dots.length})`).toBe(m.dots.length);
  for (const d of m.dots) {
    expect(takeCircle(circles, d.x, d.y, d.r, 0.05), `${tag}: 점 (${d.x.toFixed(2)}, ${d.y.toFixed(2)}) r ${d.r.toFixed(2)}`).toBe(true);
    expect(Math.hypot(d.x - f.cx, d.y - f.cy), `${tag}: 점이 관측창 안`).toBeLessThanOrEqual(f.radiusPx + 0.5);
  }
  // 안내
  if (m.allHidden) {
    // 하나도 그리지 않았다: 그 까닭 한 문장뿐(단계 문장, ZOOM_HINT 없음)
    expect(r.result.notes, `${tag}: 다 안 보일 때의 안내`).toEqual([{ text: m.allHidden, basis: 'assumed' }]);
  } else {
    expect(r.texts.includes(ZOOM_HINT), `${tag}: ZOOM_HINT`).toBe(m.hint);
    expect(r.texts.includes(SMALLER_DOTS_NOTE), `${tag}: 점을 줄였다는 안내`).toBe(m.smaller);
    expect(r.texts.includes(CANNOT_SPLIT_NOTE), `${tag}: 갈라 그릴 수 없다는 안내`).toBe(m.cannot);
    expect(r.texts.filter((x) => OUT_NOTE.test(x)).sort(), `${tag}: 시야 밖 안내는 한 번씩`).toEqual(m.outOfField.map(outOfFieldNote).sort());
    expect(r.texts.filter((x) => OFF_SCREEN_NOTE.test(x)).sort(), `${tag}: 확대한 화면 밖 안내는 한 번씩`).toEqual(m.offScreen.map(offScreenNote).sort());
    expect(r.texts.filter((x) => SKY_HIDES.test(x)), `${tag}: 하늘 탓 안내`).toEqual(m.skyHidden.length > 0 ? [skyHidesCompanionsNote(m.skyHidden)] : []);
    expect(r.texts.filter((x) => TOO_FAINT.test(x)), `${tag}: 장비 탓 안내`).toEqual(m.faintHidden.length > 0 ? [tooFaintCompanionsNote(m.faintHidden, f.optics.kind === 'eye')] : []);
    expect(r.texts, `${tag}: 일부만 안 보일 때 "하늘이 밝아서 안 보여."는 없다`).not.toContain('하늘이 밝아서 안 보여.');
  }
  // R16(전체 검토 고침 3): 이중성을 그렸고 한계 등급이 자료의 등급보다 깊으면 마지막 줄. 안내는 다섯 줄까지.
  const complete = t.field ? t.field.completeToMag : 6.5;
  const r16 = `이 화면의 별은 ${complete}등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.`;
  const noticeWanted = m.allHidden === null && f.limitingMag > complete;
  expect(r.texts.includes(r16), `${tag}: R16 안내`).toBe(noticeWanted);
  if (noticeWanted) expect(r.result.notes[r.result.notes.length - 1], `${tag}: R16 안내는 마지막`).toEqual({ text: r16, basis: 'cited' });
  expect(r.texts.length, `${tag}: 안내는 다섯 줄까지`).toBeLessThanOrEqual(5);
  if (noticeWanted) seen.r16 = (seen.r16 ?? 0) + 1;
  // 단계 문장은 그 짝별이 그려진 갈래('drawn')일 때만 보인다. 단계를 출처로 거듭 말하는 문장은 다섯 줄을 넘을 때 빠질 수 있다.
  for (const st of det.steps) {
    const l = labelOfStep(st.id);
    expect(l, `${tag}: 단계 ${st.id}`).not.toBeNull();
    const shown = r.texts.includes(st.textKo);
    const repeats = /^double-(alcor-cited|epsilon-cited|.+-nasa)$/.test(st.id);
    if (repeats && !shown && m.outcome.get(l!) === 'drawn') {
      expect(noticeWanted && r.texts.length === 5, `${tag}: ${st.id} 는 다섯 줄을 넘을 때만 빠진다`).toBe(true);
      seen.capped = (seen.capped ?? 0) + 1;
      continue;
    }
    expect(shown, `${tag}: 단계 문장 ${st.textKo}`).toBe(m.outcome.get(l!) === 'drawn');
  }
  // 짝별마다 갈래 꼭 하나, 그리고 보인 단계 문장은 그린 점(묶음)에 맞는다
  const skyListed = listedIn(r.texts, SKY_HIDES);
  const faintListed = listedIn(r.texts, TOO_FAINT);
  for (const c of t.double!.components) {
    const o = m.outcome.get(c.label)!;
    const stepShown = det.steps.some((st) => st.id === `double-${c.label}` && r.texts.includes(st.textKo));
    const drawnForIt = m.drawn.get(c.label)!;
    const fromDrawn = c.from === 'primary' ? m.drawn.size === 0 || m.dots.length > 0 : m.drawn.get(c.from)!;
    const facts = {
      step: stepShown,
      drawn: drawnForIt,
      outside: r.texts.includes(outOfFieldNote(c.label)),
      offScreen: r.texts.includes(offScreenNote(c.label)),
      listed: skyListed.includes(c.label) || faintListed.includes(c.label),
      merged: m.merged.includes(c.label) && r.texts.includes(CANNOT_SPLIT_NOTE),
      single: r.result.notes.length === 1 && m.allHidden !== null,
    };
    const want: Record<Outcome, Partial<typeof facts>> = {
      drawn: { step: true, drawn: true, outside: false, offScreen: false, listed: false, merged: false },
      merged: { step: false, drawn: true, outside: false, offScreen: false, listed: false, merged: true },
      outside: { step: false, outside: true, offScreen: false, listed: false },
      offScreen: { step: false, outside: false, offScreen: true, listed: false },
      hidden: { step: false, drawn: false, outside: false, offScreen: false, listed: true, merged: false },
      fromHidden: { step: false, drawn: true, outside: false, offScreen: false, listed: false, merged: false },
      allHidden: { step: false, drawn: false, listed: false, single: true },
    };
    for (const [k, v] of Object.entries(want[o])) expect(facts[k as keyof typeof facts], `${tag}: ${c.label} 갈래 ${o} 의 ${k}`).toBe(v);
    if (stepShown) expect(drawnForIt && fromDrawn, `${tag}: ${c.label} 의 단계 문장은 그린 점에 맞는다`).toBe(true);
    seen[o] = (seen[o] ?? 0) + 1;
  }
  if (m.cannot) expect(r.texts.some((x) => x.endsWith('두 별로 갈라져 보여.') && m.merged.some((l) => x.startsWith(`${l}:`))), `${tag}: 합친 짝에 갈라졌다는 말`).toBe(false);
  for (const c of det.components) seen[c.tier] = (seen[c.tier] ?? 0) + 1;
  seen.hint = (seen.hint ?? 0) + (m.hint ? 1 : 0);
  seen.smaller = (seen.smaller ?? 0) + (m.smaller ? 1 : 0);
  seen.cannot = (seen.cannot ?? 0) + (m.cannot ? 1 : 0);
  seen.out = (seen.out ?? 0) + m.outOfField.length + m.offScreen.length;
  if (m.allHidden) seen[`all:${m.allHidden}`] = (seen[`all:${m.allHidden}`] ?? 0) + 1;
  if (m.faintHidden.length > 0) seen.instrument = (seen.instrument ?? 0) + 1;
}

describe('전수: 모든 이중성 × 12가지 장비 × 확대 3단계 × 관측창 2가지', () => {
  const doubles = TARGETS.filter((t) => t.kind === 'double');
  it('이중성 5개가 모두 들어 있다', () => {
    expect(doubles.map((t) => t.id).sort()).toEqual(['acrux', 'albireo', 'almach', 'epsilon-lyrae', 'mizar']);
    expect(COMBOS12).toHaveLength(12);
  });

  it('그림이 던지지 않고, 관측창으로 잘리고, 단계·갈라짐 규칙·자리·안내가 독립 기대값과 맞는다', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    let cases = 0;
    const seen: Record<string, number> = {};
    const started = performance.now();
    try {
      for (const t of doubles) {
        const inp: DrawInput = { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.star!) };
        for (const { e, label } of COMBOS12) {
          for (const zoom of ZOOMS) {
            for (const size of SIZES) {
              cases++;
              checkDoubleCase(t, inp, frameOf(e, zoom, 37, size), `${t.id} | ${label} | 확대 ${zoom} | ${size.width}`, seen);
            }
          }
        }
      }
    } finally {
      spy.mockRestore();
    }
    const ms = performance.now() - started;
    console.info(`이중성 전수: ${cases}가지, ${ms.toFixed(0)}ms`, JSON.stringify(seen));
    expect(cases).toBe(5 * 12 * 3 * 2);
    // 표본이 규칙의 모든 갈래를 지났다
    expect(seen.hint).toBeGreaterThan(0);
    expect(seen.smaller).toBeGreaterThan(0);
    expect(seen.out).toBeGreaterThan(0);
    expect(seen.elongated).toBeGreaterThan(0);
    expect(seen.split).toBeGreaterThan(0);
    expect(seen.single).toBeGreaterThan(0);
    expect(seen.drawn).toBeGreaterThan(0);
    expect(seen.offScreen).toBeGreaterThan(0);
    expect(seen.r16).toBeGreaterThan(0);
    expect(seen.capped).toBeGreaterThan(0); // 엡실론 쌍안경 확대 1: R16 안내 때문에 출처 문장 하나가 빠진다
    expect(ms).toBeLessThan(5000);
  });

  it('밝은 하늘(해 −3°, 해 +10°, 밝은 달)과 가짜 쌍: 짝별의 모든 갈래(그림, 합침, 시야 밖, 화면 밖, 밝기, 기준 별의 밝기, 다 안 보임)를 지난다', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    const BRIGHT_SKIES = [
      ['해 −3°', { sunAltDeg: -3, moonAltDeg: -30, moonWash: 0 }],
      // 짝별 일부만 어두워지는 하늘: 해 −1° 에서 쌍안경의 한계 3.8(알비레오 B, 미자르 B·Alcor 가 빠진다),
      // 해 −2.5° 에서 70mm 의 한계 5.8(엡실론의 ε¹ B 6.1 은 빠지고 그 별에서 잰 ε² C 5.25 는 남는다)
      ['해 −1°', { sunAltDeg: -1, moonAltDeg: -30, moonWash: 0 }],
      ['해 −2.5°', { sunAltDeg: -2.5, moonAltDeg: -30, moonWash: 0 }],
      ['해 +10°', { sunAltDeg: 10, moonAltDeg: -30, moonWash: 0 }],
      ['밝은 달', { sunAltDeg: -40, moonAltDeg: 40, moonWash: 1 }],
    ] as const;
    const mizar = targetById('mizar')!;
    const albireo = targetById('albireo')!;
    const withComps = (base: Target, id: string, primaryMag: number, comps: Partial<DoubleComponent>[]): Target => ({
      ...base,
      id,
      double: {
        primaryMag,
        primaryCi: null,
        components: comps.map((c, i) => ({ label: `X${i}`, from: 'primary', sepArcsec: 60, paDeg: 90, mag: 5, ci: null, epochYear: 2000, wdsId: 'x', ...c })),
      },
    });
    // 가짜 쌍: 진짜 시야 밖의 짝별, 장비의 한계보다 어두운 짝별, 다 어두운 쌍
    const SYNTHETIC: Target[] = [
      withComps(mizar, 'fake-far', 2.2, [{ sepArcsec: 20000, mag: 4 }]),
      withComps(albireo, 'fake-faint', 3, [{ sepArcsec: 40, mag: 12 }]),
      withComps(albireo, 'fake-all-faint', 12, [{ sepArcsec: 40, mag: 12.5 }]),
    ];
    let cases = 0;
    const seen: Record<string, number> = {};
    const started = performance.now();
    try {
      for (const [skyName, skyState] of BRIGHT_SKIES) {
        for (const t of doubles) {
          const inp: DrawInput = { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.star!) };
          for (const { e, label } of COMBOS12) {
            for (const zoom of ZOOMS) {
              for (const size of SIZES) {
                cases++;
                checkDoubleCase(t, inp, frameOf(e, zoom, 37, size, skyState), `${t.id} | ${label} | 확대 ${zoom} | ${size.width} | ${skyName}`, seen);
              }
            }
          }
        }
      }
      for (const t of SYNTHETIC) {
        const inp: DrawInput = { target: t, place: seoul, when: WHEN, skyStars: [] };
        for (const { e, label } of COMBOS12) {
          for (const zoom of ZOOMS) {
            cases++;
            checkDoubleCase(t, inp, frameOf(e, zoom, 37, SIZES[1]), `${t.id} | ${label} | 확대 ${zoom}`, seen);
          }
        }
      }
      // 합침: 실제 이중성과 장비로는 나오지 않는다(갈라짐은 간격 ≥ d 이고, 확대 16 에서 d 는 화면에서 2px 보다 크다).
      // 간격이 d 를 겨우 넘는 가짜 쌍을 200px 관측창 확대 16 에서 본다(겉보기 시야가 넓은 접안렌즈에서 2px 아래로 떨어진다).
      for (const { e, label } of COMBOS12) {
        const f = frameOf(e, 16, 37, SIZE);
        const t = withComps(albireo, 'fake-close', 3, [{ sepArcsec: f.optics.smallestDetailArcsec * 1.001, mag: 3.2 }]);
        cases++;
        checkDoubleCase(t, { target: t, place: seoul, when: WHEN, skyStars: [] }, f, `${t.id} | ${label} | 확대 16`, seen);
      }
    } finally {
      spy.mockRestore();
    }
    const ms = performance.now() - started;
    console.info(`이중성 전수(밝은 하늘, 가짜 쌍): ${cases}가지, ${ms.toFixed(0)}ms`, JSON.stringify(seen));
    expect(cases).toBe(BRIGHT_SKIES.length * 5 * 12 * 3 * 2 + SYNTHETIC.length * 12 * 3 + 12);
    for (const o of OUTCOMES) expect(seen[o] ?? 0, `갈래 ${o}`).toBeGreaterThan(0);
    expect(seen['all:하늘이 밝아서 안 보여.'] ?? 0).toBeGreaterThan(0);
    expect(seen['all:이 장비로는 너무 어두워서 안 보여.'] ?? 0).toBeGreaterThan(0);
    expect(seen['all:맨눈으로는 안 보여.'] ?? 0).toBeGreaterThan(0);
    expect(seen.instrument ?? 0).toBeGreaterThan(0);
    expect(ms).toBeLessThan(15000);
  });

  it('줄인 별 목록은 전체 별 목록과 같은 그림을 준다 (시험 속도를 위한 줄이기가 그림을 바꾸지 않는다)', () => {
    for (const t of doubles) {
      const f = frameOf(BINO, 4, 37);
      const a = run((ctx) => drawDouble(ctx, f, { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.star!) }), f);
      const b = run((ctx) => drawDouble(ctx, f, { target: t, place: seoul, when: WHEN, skyStars: SKY }), f);
      expect(JSON.stringify(a.calls), t.id).toBe(JSON.stringify(b.calls));
    }
  });
});

describe('전수: 모든 산개성단 × 12가지 장비 × 확대 3단계 × 관측창 2가지 × 밤·낮', () => {
  const clusters = TARGETS.filter((t) => t.kind === 'openCluster');
  const sepDeg = (a: { raHours: number; decDeg: number }, b: { raHours: number; decDeg: number }) => {
    // 하버사인
    const dDec = (b.decDeg - a.decDeg) * DEG;
    const dRa = (b.raHours - a.raHours) * 15 * DEG;
    const h = Math.sin(dDec / 2) ** 2 + Math.cos(a.decDeg * DEG) * Math.cos(b.decDeg * DEG) * Math.sin(dRa / 2) ** 2;
    return (2 * Math.asin(Math.sqrt(h))) / DEG;
  };
  it('산개성단 5개가 모두 들어 있다', () => {
    expect(clusters.map((t) => t.id).sort()).toEqual(['beehive', 'double-cluster', 'hyades', 'jewel-box', 'pleiades']);
  });

  it('그린 별의 수와 자리가 starsInView 와 같고, 성단 안의 별의 수·시야에 다 들어옴·안내 문장이 독립 계산과 맞는다', () => {
    let cases = 0;
    let zero = 0;
    let nonZero = 0;
    const zeroTexts = new Set<string>();
    const started = performance.now();
    for (const t of clusters) {
      const inp: DrawInput = { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.position!) };
      const stars = fieldStarsAtEpoch(inp);
      const major = t.sizeArcmin!.major; // 다섯 성단 모두 크기가 있다(크기 모름은 아래의 가짜 성단으로 시험한다)
      const clusterRadiusDeg = major / 120;
      const completeTo = t.field!.completeToMag;
      for (const { e, label } of COMBOS12) {
        for (const zoom of ZOOMS) {
          for (const size of SIZES) {
            for (const [skyName, skyState] of [['밤', NIGHT], ['낮', DAY]] as const) {
              cases++;
              const tag = `${t.id} | ${label} | 확대 ${zoom} | ${size.width} | ${skyName}`;
              const f = frameOf(e, zoom, 37, size, skyState);
              const r = run((ctx) => drawCluster(ctx, f, inp), f);
              expectCommon(r, f, tag);
              expect(JSON.stringify(run((ctx) => drawCluster(ctx, f, inp), f).calls), `${tag}: 같은 입력에 같은 기록`).toBe(JSON.stringify(r.calls));
              // 독립 기대: 시야 안(반지름 = 보이는 시야 ÷ 2)이고 한계 등급 이내
              const R = f.shownFieldDeg / 2;
              const visible = stars.filter((s) => s.mag <= f.limitingMag && sepDeg(t.position!, s) <= R);
              expect(starsInView(inp, t.position!, f).length, `${tag}: starsInView`).toBe(visible.length);
              const circles = filledCircles(r.draws).map((c) => ({ cx: c.cx, cy: c.cy, r: c.r }));
              expect(circles.length, `${tag}: 그린 별의 수`).toBe(visible.length);
              for (const s of expectedStars(visible, t.position!, f)) expect(takeCircle(circles, s.x, s.y, s.r, 0.05), `${tag}: 별 자리`).toBe(true);
              // 성단 안의 별
              const inside = visible.filter((s) => sepDeg(t.position!, s) <= clusterRadiusDeg).length;
              const det = clusterDetail(t, stars, f.limitingMag, f.shownFieldDeg, f.optics.trueFovBasis);
              expect(det.visibleStars, `${tag}: visibleStars`).toBe(inside);
              const dataLimited = f.limitingMag > completeTo;
              expect(det.dataLimited).toBe(dataLimited);
              // 0 개일 때: 장비의 한계 등급으로는 성단 안에 별이 있으면 하늘 탓, 없으면 장비 탓(전체 검토 고침 4)
              const insideByInstrument = stars.filter((s) => s.mag <= f.optics.limitingMag && sepDeg(t.position!, s) <= R && sepDeg(t.position!, s) <= clusterRadiusDeg).length;
              const skyLoss = f.optics.limitingMag > f.limitingMag;
              const zeroText = dataLimited ? ZERO_NOTES[0] : skyLoss && insideByInstrument > 0 ? ZERO_NOTES[2] : ZERO_NOTES[1];
              const countText = inside === 0 ? zeroText : dataLimited ? `자료 안에서 성단의 별 ${inside}개 이상이 보여.` : `성단 안에서 별 ${inside}개가 보여.`;
              expect(r.texts.filter((x) => /별 \d+개|보이는 별이 없어|성단의 별이 보이지 않아|성단의 별이 안 보여/.test(x)), `${tag}: 별의 수 안내는 하나`).toEqual([countText]);
              expect(r.result.notes.find((n) => n.text === countText)!.basis, `${tag}: 별의 수의 근거`).toBe(skyLoss ? 'assumed' : 'derived');
              // R16: 한계 등급이 자료의 등급보다 깊으면 마지막 줄(전체 검토 고침 3). 예전 문장은 없다.
              const r16 = `이 화면의 별은 ${completeTo}등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.`;
              expect(r.texts.includes(r16), `${tag}: R16 안내`).toBe(dataLimited);
              if (r.texts.includes(r16)) expect(r.result.notes[r.result.notes.length - 1]).toEqual({ text: r16, basis: 'cited' });
              expect(r.texts).not.toContain('이 장비는 더 어두운 별도 보지만 우리 자료에는 그 별들이 없어.');
              expect(r.texts.length, `${tag}: 안내는 다섯 줄까지`).toBeLessThanOrEqual(5);
              expect(r.texts.some((x) => ZERO_NOTES.includes(x)), `${tag}: 별이 없다는 안내는 성단 안의 별이 0 일 때만`).toBe(inside === 0);
              if (inside === 0) {
                zero++;
                zeroTexts.add(countText);
              }
              else nonZero++;
              // 시야에 다 들어옴
              const fits = major / 60 <= f.shownFieldDeg;
              expect(det.fitsInField, `${tag}: fitsInField`).toBe(fits);
              expect(r.texts.includes('성단이 시야에 다 들어와.'), `${tag}: 시야에 다 들어옴 문장`).toBe(fits);
              // 시야 = 장비의 진짜 시야. 진짜 시야에는 들어오는데 확대한 화면보다 크면 화면의 문장(전체 검토 고침 5)
              const fitsTrue = major / 60 <= f.optics.trueFovDeg;
              expect(r.texts.includes('성단이 시야보다 커서 일부만 보여.'), `${tag}: 시야보다 큼`).toBe(!fitsTrue);
              expect(r.texts.includes('성단이 확대한 화면보다 커서 일부만 보여.'), `${tag}: 화면보다 큼`).toBe(!fits && fitsTrue);
            }
          }
        }
      }
    }
    const ms = performance.now() - started;
    console.info(`산개성단 전수: ${cases}가지, ${ms.toFixed(0)}ms (별 0개 ${zero}, 있음 ${nonZero})`);
    expect(cases).toBe(5 * 12 * 3 * 2 * 2);
    expect([...zeroTexts].sort()).toEqual([...ZERO_NOTES].sort()); // 두 가지 문장이 모두 실제로 나온다
    expect(zero).toBeGreaterThan(0); // "이 장비로는 성단의 별이 보이지 않아." 가 실제로 나오는 조합이 있다
    expect(nonZero).toBeGreaterThan(0);
    expect(ms).toBeLessThan(5000);
  });

  it('줄인 별 목록은 전체 별 목록과 같은 그림을 준다', () => {
    for (const t of clusters) {
      const f = frameOf(BINO, 1, 37);
      const a = run((ctx) => drawCluster(ctx, f, { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.position!) }), f);
      const b = run((ctx) => drawCluster(ctx, f, { target: t, place: seoul, when: WHEN, skyStars: SKY }), f);
      expect(JSON.stringify(a.calls), t.id).toBe(JSON.stringify(b.calls));
    }
  });

  it('크기를 모르는 성단(가짜): 시야 가운데 0.5° 안(시야가 더 작으면 시야 안)의 별만 세고 그 안내를 한다', () => {
    const t: Target = { ...targetById('pleiades')!, sizeArcmin: null };
    const inp: DrawInput = { target: t, place: seoul, when: WHEN, skyStars: skyNear(t.position!) };
    const stars = fieldStarsAtEpoch(inp);
    for (const { e } of COMBOS12.filter((c) => c.e.kind !== 'eye')) {
      const f = frameOf(e, 1, 37);
      const r = run((ctx) => drawCluster(ctx, f, inp), f);
      const R = Math.min(0.5, f.shownFieldDeg / 2);
      const inside = stars.filter((s) => s.mag <= f.limitingMag && sepPaOf(t.position!, s).sepDeg <= R).length;
      expect(r.texts).toContain('성단의 크기를 몰라서 시야 가운데 가까운 별만 세었어.');
      expect(r.texts.some((x) => x.startsWith('성단이 시야'))).toBe(false);
      const det = clusterDetail(t, stars, f.limitingMag, f.shownFieldDeg, f.optics.trueFovBasis);
      expect(det.visibleStars).toBe(inside);
      expect(det.fitsInField).toBe(false);
    }
  });

  it('이중성단은 쌍안경에서 fitsInField, 8"·X-Cel 에서는 아니다. 히아데스와 보석상자성단은 밝기 자료가 없어도(null) 별은 그대로 그린다', () => {
    const dc = targetById('double-cluster')!;
    const inp = (t: Target): DrawInput => ({ target: t, place: seoul, when: WHEN, skyStars: skyNear(t.position!) });
    const fb = frameOf(BINO, 1, 37);
    expect(clusterDetail(dc, fieldStarsAtEpoch(inp(dc)), fb.limitingMag, fb.shownFieldDeg, fb.optics.trueFovBasis).fitsInField).toBe(true);
    expect(run((ctx) => drawCluster(ctx, fb, inp(dc)), fb).texts).toContain('성단이 시야에 다 들어와.');
    const fx = frameOf(XCEL8, 1, 37);
    expect(run((ctx) => drawCluster(ctx, fx, inp(dc)), fx).texts).toContain('성단이 시야보다 커서 일부만 보여.');
    for (const id of ['hyades', 'jewel-box']) {
      const t = targetById(id)!;
      expect(t.mag).toBeNull();
      const f = frameOf(BINO, 1, 37);
      const r = run((ctx) => drawCluster(ctx, f, inp(t)), f);
      expect(r.draws.length, id).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------- 미자르와 거문고자리 엡실론
describe('그리기: 미자르와 거문고자리 엡실론 (작업 15)', () => {
  const mizar = targetById('mizar')!;
  const eps = targetById('epsilon-lyrae')!;
  const S70_10: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' };
  const XCEL70: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'xcel-lx-9mm' };
  const comp = (t: Target, label: string) => t.double!.components.find((c) => c.label === label)!;
  const inp = (t: Target): DrawInput => ({ target: t, place: seoul, when: WHEN, skyStars: skyNear(t.star!) });
  const px = (f: ObserveFrame, e: number, n: number) => projectArcsec(e, n, f);

  it.runIf(HAS_WDS)('미자르: 맨눈의 확대 16 에서 미자르와 알코르가 두 점이고, 알코르 자리는 간격·방향각대로다 (알코르는 맨눈으로 갈라진다고 출처가 있다)', () => {
    for (const size of SIZES) {
      const f = frameOf(EYE, 16, 37, size);
      const alcor = comp(mizar, 'Alcor');
      const r = run((ctx) => drawDouble(ctx, f, inp(mizar)), f);
      const dots = dotsNearCentre(r.draws, f, f.px(alcor.sepArcsec / 3600) + 3);
      expect(dots).toHaveLength(2);
      const a = px(f, alcor.sepArcsec * Math.sin(alcor.paDeg * DEG), alcor.sepArcsec * Math.cos(alcor.paDeg * DEG));
      expect(dots.some((d) => Math.hypot(d.cx - a.x, d.cy - a.y) <= 0.5)).toBe(true);
      expect(dots.some((d) => Math.hypot(d.cx - f.cx, d.cy - f.cy) <= 0.5)).toBe(true); // 미자르 A+B 는 한 점(맨눈)
      expect(r.texts).toContain('Alcor: 두 별로 갈라져 보여.');
      expect(r.result.notes.some((n) => n.basis === 'cited' && n.text.includes('맨눈으로도 따로 보인다'))).toBe(true);
    }
  });

  it.runIf(HAS_WDS)('미자르: 70AZ·20mm 에서 미자르가 다시 둘로 갈라지고(확대 16) 알코르도 시야 안에 있다(확대 1)', () => {
    const b = comp(mizar, 'B');
    const f16 = frameOf(S70, 16, 37, SIZES[1]);
    const r16 = run((ctx) => drawDouble(ctx, f16, inp(mizar)), f16);
    const dots = dotsNearCentre(r16.draws, f16, f16.px(b.sepArcsec / 3600) + 2);
    expect(dots).toHaveLength(2);
    const pb = px(f16, b.sepArcsec * Math.sin(b.paDeg * DEG), b.sepArcsec * Math.cos(b.paDeg * DEG));
    expect(dots.some((d) => Math.hypot(d.cx - pb.x, d.cy - pb.y) <= 0.5)).toBe(true);
    expect(Math.hypot(dots[0].cx - dots[1].cx, dots[0].cy - dots[1].cy) - dots[0].r - dots[1].r).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(r16.texts).toContain('B: 두 별로 갈라져 보여.');
    const f1 = frameOf(S70, 1, 37, SIZES[1]);
    const r1 = run((ctx) => drawDouble(ctx, f1, inp(mizar)), f1);
    const alcor = comp(mizar, 'Alcor');
    const pa = px(f1, alcor.sepArcsec * Math.sin(alcor.paDeg * DEG), alcor.sepArcsec * Math.cos(alcor.paDeg * DEG));
    expect(filledCircles(r1.draws).some((d) => Math.hypot(d.cx - pa.x, d.cy - pa.y) <= 0.5)).toBe(true);
    expect(r1.texts).not.toContain('짝별 Alcor는 시야 밖에 있어.');
  });

  it.runIf(HAS_WDS)('엡실론 쌍안경: 점이 둘(A+B, C+D). 각 점의 밝기는 묶음의 빛을 더한 값이고 자리는 밝기 중심이다 (자료에서 잰 숫자)', () => {
    // 자료: A 5.15, B 6.1 (A 에서 2.1″·342°), C 5.25 (B 에서 210.9″·172°), D 5.38 (C 에서 2.4″·74°)
    const AB = { e: -0.19092897581284987, n: 0.5876189656289398, mag: 4.771675460218844 }; // 주별에서 본 동·북(″)
    const CD = { e: 29.787210054350652, n: -206.53933053112098, mag: 4.560480487575954 };
    // 자료에서 다시 센 등급: 빛을 더한 값(손으로 쓴 값 4.7717, 4.5605 과 0.0005 안에서 같다)
    const mg = (l: string) => (l === 'A' ? 5.15 : comp(eps, l).mag);
    expect(eps.double!.primaryMag).toBe(5.15);
    expect(Math.abs(magOfFlux(flux(mg('A')) + flux(mg('ε¹ B'))) - 4.7717)).toBeLessThan(0.0005);
    expect(Math.abs(magOfFlux(flux(mg('ε² C')) + flux(mg('ε² D'))) - 4.5605)).toBeLessThan(0.0005);
    expect(Math.abs(AB.mag - 4.7717)).toBeLessThan(0.0005);
    expect(Math.abs(CD.mag - 4.5605)).toBeLessThan(0.0005);
    for (const size of SIZES) {
      const f = frameOf(BINO, 16, 37, size);
      const r = run((ctx) => drawDouble(ctx, f, inp(eps)), f);
      const dots = dotsNearCentre(r.draws, f, f.px(240 / 3600));
      expect(dots).toHaveLength(2);
      const want = [AB, CD].map((g) => ({ ...px(f, g.e, g.n), r: starRadiusPx(g.mag, f.limitingMag, f.radiusPx) }));
      for (const w of want) expect(dots.some((d) => Math.hypot(d.cx - w.x, d.cy - w.y) <= 0.01 && Math.abs(d.r - w.r) <= 1e-9), `${size.width}: (${w.x}, ${w.y})`).toBe(true);
      expect(det(eps, BINO).map((c) => `${c.label}:${c.tier}`)).toEqual(['ε¹ B:single', 'ε² C:split', 'ε² D:single']);
    }
    function det(t: Target, e: Equipment) {
      const f = frameOf(e, 16);
      return doubleDetail(t, f.optics, f.shownFieldDeg).components;
    }
  });

  it.runIf(HAS_WDS)('엡실론: 좁은 짝은 70AZ·10mm 와 X-Cel 에서 갈라지고(ε¹ B, ε² D), 다른 짝별에서 잰 자리는 그 짝별에서 잰 간격·방향각과 같다', () => {
    for (const e of [S70_10, XCEL70]) {
      const f = frameOf(e, 4, 37, SIZES[1]);
      const d = doubleDetail(eps, f.optics, f.shownFieldDeg);
      expect(d.components.map((c) => `${c.label}:${c.tier}:${c.inField}`)).toEqual(['ε¹ B:split:true', 'ε² C:split:true', 'ε² D:split:true']);
      const r = run((ctx) => drawDouble(ctx, f, inp(eps)), f);
      const B = comp(eps, 'ε¹ B');
      const C = comp(eps, 'ε² C');
      const D = comp(eps, 'ε² D');
      const ang = (c: DoubleComponent) => ({ e: c.sepArcsec * Math.sin(c.paDeg * DEG), n: c.sepArcsec * Math.cos(c.paDeg * DEG) });
      const pB = px(f, ang(B).e, ang(B).n);
      const pC = px(f, ang(B).e + ang(C).e, ang(B).n + ang(C).n);
      const pD = px(f, ang(B).e + ang(C).e + ang(D).e, ang(B).n + ang(C).n + ang(D).n);
      const dots = filledCircles(r.draws);
      const near = (p: { x: number; y: number }) => dots.filter((c) => Math.hypot(c.cx - p.x, c.cy - p.y) <= 0.05);
      for (const [name, p] of [['B', pB], ['C', pC], ['D', pD]] as const) expect(near(p).length, `${e.kind} ${name}`).toBeGreaterThanOrEqual(1);
      expect(r.texts).not.toContain(outOfFieldNote('ε² C'));
    }
  });

  it.runIf(HAS_WDS)('엡실론: 확대해서 화면 밖으로 나간 짝별은 그리지 않고 한 번씩 "확대한 화면 밖"이라고 안내한다', () => {
    const f = frameOf(XCEL8, 16, 37, SIZES[1]);
    const r = run((ctx) => drawDouble(ctx, f, inp(eps)), f);
    expect(r.texts.filter((x) => OFF_SCREEN_NOTE.test(x)).sort()).toEqual([offScreenNote('ε² C'), offScreenNote('ε² D')].sort());
    expect(r.texts.filter((x) => OUT_NOTE.test(x))).toEqual([]);
    expect(r.result.notes).toContainEqual({ text: offScreenNote('ε² C'), basis: 'calculated' });
    const dots = dotsNearCentre(r.draws, f, f.radiusPx);
    for (const d of dots) expect(Math.hypot(d.cx - f.cx, d.cy - f.cy)).toBeLessThanOrEqual(f.radiusPx);
  });
});

describe('전체 검토 고침 5: "시야 밖"은 진짜 시야로, 확대한 화면 밖은 따로 말한다', () => {
  const T130_25: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };
  it('미자르 130mm·25mm 확대 16: Alcor 는 "짝별 Alcor는 확대한 화면 밖에 있어." (진짜 시야 안)', () => {
    const mizar = targetById('mizar')!;
    const f = frameOf(T130_25, 16);
    expect(715.5).toBeLessThan((f.optics.trueFovDeg * 3600) / 2);
    expect(715.5).toBeGreaterThan((f.shownFieldDeg * 3600) / 2);
    const r = run((ctx) => drawDouble(ctx, f, input(mizar)), f);
    expect(r.result.notes).toContainEqual({ text: offScreenNote('Alcor'), basis: fieldGeometryBasis(f.optics) });
    expect(offScreenNote('Alcor')).toBe('짝별 Alcor는 확대한 화면 밖에 있어.');
    expect(r.texts).not.toContain(outOfFieldNote('Alcor'));
    expect(r.texts.some((t) => t.startsWith('Alcor:'))).toBe(false);
  });
  it('70AZ·20mm(가정한 시야) 확대 16: 확대한 화면 밖 안내의 근거는 근사, 진짜 시야 밖(가짜 쌍)이면 "시야 밖에 있어."', () => {
    const mizar = targetById('mizar')!;
    const f = frameOf(S70, 16);
    const r = run((ctx) => drawDouble(ctx, f, input(mizar)), f);
    expect(r.result.notes).toContainEqual({ text: offScreenNote('Alcor'), basis: 'derived' });
    // 진짜 시야 밖: 실제 짝별은 모든 장비의 진짜 시야 안이라 Alcor 를 멀리 옮긴 가짜 쌍으로 본다
    const fx = frameOf(XCEL8, 1);
    const far: Target = { ...mizar, double: { ...mizar.double!, components: mizar.double!.components.map((c) => (c.label === 'Alcor' ? { ...c, sepArcsec: (fx.optics.trueFovDeg * 3600) / 2 + 60 } : c)) } };
    const rx = run((ctx) => drawDouble(ctx, fx, input(far)), fx);
    expect(rx.result.notes).toContainEqual({ text: outOfFieldNote('Alcor'), basis: 'calculated' });
    expect(rx.texts).not.toContain(offScreenNote('Alcor'));
  });
  it('산개성단: 플레이아데스 쌍안경 확대 4 는 "성단이 확대한 화면보다 커서 일부만 보여.", 확대 1 은 "성단이 시야에 다 들어와."', () => {
    const p = targetById('pleiades')!;
    const r4 = run((ctx) => drawCluster(ctx, frameOf(BINO, 4), input(p)), frameOf(BINO, 4));
    expect(r4.texts).toContain('성단이 확대한 화면보다 커서 일부만 보여.');
    const r1 = run((ctx) => drawCluster(ctx, frameOf(BINO, 1), input(p)), frameOf(BINO, 1));
    expect(r1.texts).toContain('성단이 시야에 다 들어와.');
    const r70 = run((ctx) => drawCluster(ctx, frameOf(S70, 4), input(p)), frameOf(S70, 4));
    expect(r70.texts).toContain('성단이 시야보다 커서 일부만 보여.');
  });
});

describe('전체 검토 고침 2: 이중성의 안내는 그린 묶음만 말한다 (밝은 하늘)', () => {
  const T130_25: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };
  const realSky = (when: Date) => {
    const moon = bodyState('moon', seoul, when);
    return { sunAltDeg: bodyState('sun', seoul, when).horizontal.altDeg, moonAltDeg: moon.horizontal.altDeg, moonWash: moonWash(moon.horizontal.altDeg, moon.illuminatedFraction) };
  };
  const doubleDots = (r: ReturnType<typeof run>, f: ObserveFrame, t: Target, when: Date) =>
    filledCircles(r.draws).length - starsInView({ target: t, place: seoul, when, skyStars: SKY }, starAtEpoch(t.star!, when), f).length;

  it('보고된 경우: 미자르, 서울 2026-07-21 19:46(한국 시각), 7×50 확대 16 — 주별만 그리고 "하늘이 밝아서 짝별 B, Alcor는 안 보여."', () => {
    const when = new Date('2026-07-21T10:46:00Z');
    const mizar = targetById('mizar')!;
    const f = frameOf(BINO, 16, 30, SIZE, realSky(when));
    expect(f.limitingMag).toBeCloseTo(2.38, 1);
    const r = run((ctx) => drawDouble(ctx, f, input(mizar, when)), f);
    expect(doubleDots(r, f, mizar, when)).toBe(1);
    expect(r.texts.some((x) => x.startsWith('B:') || x.startsWith('Alcor:'))).toBe(false);
    expect(r.result.notes).toContainEqual({ text: '하늘이 밝아서 짝별 B, Alcor는 안 보여.', basis: 'assumed' });
    expect(r.texts).not.toContain(ZOOM_HINT);
  });

  it('보고된 경우: 알비레오 130mm·25mm, 서울 2026-11-21 15:00(한국 시각) 낮 — 아무것도 그리지 않고 "하늘이 밝아서 안 보여." 하나', () => {
    const when = new Date('2026-11-21T06:00:00Z');
    const albireo = targetById('albireo')!;
    for (const zoom of ZOOMS) {
      const f = frameOf(T130_25, zoom, 30, SIZE, realSky(when));
      const r = run((ctx) => drawDouble(ctx, f, input(albireo, when)), f);
      expect(doubleDots(r, f, albireo, when), `확대 ${zoom}`).toBe(0);
      expect(r.result.notes, `확대 ${zoom}`).toEqual([{ text: '하늘이 밝아서 안 보여.', basis: 'assumed' }]);
    }
  });

  it('해가 −2° 인 쌍안경: 알비레오 A 는 그리고 B 는 그리지 않는다 — 갈라진다는 말 없이 "하늘이 밝아서 짝별 B는 안 보여."', () => {
    const albireo = targetById('albireo')!;
    const f = frameOf(BINO, 1, 30, SIZE, { sunAltDeg: -2, moonAltDeg: -30, moonWash: 0 });
    expect(albireo.double!.primaryMag).toBeLessThanOrEqual(f.limitingMag);
    expect(albireo.double!.components[0].mag).toBeGreaterThan(f.limitingMag);
    const r = run((ctx) => drawDouble(ctx, f, input(albireo)), f);
    expect(doubleDots(r, f, albireo, WHEN)).toBe(1);
    expect(r.texts.some((x) => x.startsWith('B:'))).toBe(false);
    expect(r.result.notes).toContainEqual({ text: skyHidesCompanionsNote(['B']), basis: 'assumed' });
    expect(r.texts).not.toContain(ZOOM_HINT);
  });

  it('장비의 한계 때문이면(가짜 쌍): "이 장비로는 짝별 X가 너무 어두워서 안 보여.", 다 안 보이면 장비의 문장 하나', () => {
    const base = targetById('albireo')!;
    const fake = (primaryMag: number, mag: number): Target => ({
      ...base,
      double: { primaryMag, primaryCi: null, components: [{ label: 'X', from: 'primary', sepArcsec: 60, paDeg: 90, mag, ci: null, epochYear: 2000, wdsId: 'x' }] },
    });
    const f = frameOf(BINO, 1);
    expect(f.optics.limitingMag).toBeLessThan(12);
    const r = run((ctx) => drawDouble(ctx, f, input(fake(3, 12))), f);
    expect(r.result.notes).toContainEqual({ text: '이 장비로는 짝별 X가 너무 어두워서 안 보여.', basis: 'assumed' });
    expect(r.texts.some((x) => x.startsWith('X:'))).toBe(false);
    const all = run((ctx) => drawDouble(ctx, f, input(fake(12, 12.5))), f);
    expect(all.result.notes).toEqual([{ text: '이 장비로는 너무 어두워서 안 보여.', basis: 'assumed' }]);
    const fe = frameOf(EYE, 1);
    const eye = run((ctx) => drawDouble(ctx, fe, input(fake(7, 8))), fe);
    expect(eye.result.notes).toEqual([{ text: '맨눈으로는 안 보여.', basis: 'assumed' }]);
    expect(tooFaintCompanionsNote(['X'], true)).toBe('맨눈으로는 짝별 X가 너무 어두워서 안 보여.');
  });
});

describe('전체 검토 고침 4: 산개성단 — 낮에는 하늘 탓', () => {
  it('플레이아데스 쌍안경, 해 +5°: "하늘이 밝아서 성단의 별이 안 보여." (가정)', () => {
    const f = frameOf(BINO, 1, 37, SIZE, DAY);
    const r = run((ctx) => drawCluster(ctx, f, input(pleiades)), f);
    expect(r.result.notes).toContainEqual({ text: '하늘이 밝아서 성단의 별이 안 보여.', basis: 'assumed' });
    expect(r.texts).not.toContain('이 장비로는 성단의 별이 보이지 않아.');
  });
});

describe('전체 검토 고침 3: 자료의 등급 안내(R16)는 세 그리기가 같은 한 문장으로', () => {
  const R16_8 = '이 화면의 별은 8등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.';
  const notesOf = (draw: DrawTarget, t: Target, e: Equipment, skyState = NIGHT) => {
    const f = frameOf(e, 1, 37, SIZE, skyState);
    return run((ctx) => draw(ctx, f, input(t)), f).result.notes;
  };
  it('이중성: 알비레오 70AZ·20mm 밤에는 마지막 줄, 맨눈 밤(한계 6.5 ≤ 8)과 낮에는 없다', () => {
    const albireo = targetById('albireo')!;
    const n = notesOf(drawDouble, albireo, S70);
    expect(n[n.length - 1]).toEqual({ text: R16_8, basis: 'cited' });
    expect(notesOf(drawDouble, albireo, EYE).map((x) => x.text)).not.toContain(R16_8);
    expect(notesOf(drawDouble, albireo, S70, DAY).map((x) => x.text)).not.toContain(R16_8);
  });
  it('산개성단: 플레이아데스 쌍안경 밤에는 같은 문장(예전 "이 장비는 더 어두운 별도 보지만…"은 없다), 맨눈 밤에는 없다', () => {
    const n = notesOf(drawCluster, pleiades, BINO);
    expect(n[n.length - 1]).toEqual({ text: R16_8, basis: 'cited' });
    expect(n.map((x) => x.text)).not.toContain('이 장비는 더 어두운 별도 보지만 우리 자료에는 그 별들이 없어.');
    expect(n.some((x) => /개 이상이 보여\.$/.test(x.text))).toBe(true); // "이 수 이상"의 문장은 그대로
    expect(notesOf(drawCluster, pleiades, EYE).map((x) => x.text)).not.toContain(R16_8);
    expect(notesOf(drawCluster, pleiades, BINO, DAY).map((x) => x.text)).not.toContain(R16_8);
  });
  it('구상성단·성운·은하: M13 8"·X-Cel 밤에는 같은 문장(시야 안에 자료의 별이 하나도 없어도: 빈 시야가 자료의 한계 때문이다), 맨눈 밤에는 없다', () => {
    const m13 = targetById('m13')!;
    const f = frameOf(XCEL8, 1, 37, SIZE);
    expect(starsInView(input(m13), m13.position!, f)).toHaveLength(0);
    const n = notesOf(DRAWERS.globular!, m13, XCEL8);
    expect(n[n.length - 1]).toEqual({ text: R16_8, basis: 'cited' });
    expect(notesOf(DRAWERS.globular!, m13, EYE).map((x) => x.text)).not.toContain(R16_8);
  });
  it('도우미: 주변 별 자료가 없으면 6.5등급, 한계가 자료의 등급과 같거나 얕으면 말하지 않는다', () => {
    const bare: Target = { ...targetById('albireo')!, field: undefined };
    expect(completeToMagOf(bare)).toBe(6.5);
    expect(catalogueNotice(bare, { limitingMag: 7 })).toEqual({ text: '이 화면의 별은 6.5등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.', basis: 'cited', role: 'catalogue' });
    expect(catalogueNotice(bare, { limitingMag: 6.5 })).toBeNull();
    expect(catalogueNotice(targetById('albireo')!, { limitingMag: 8 })).toBeNull();
    expect(catalogueNotice(targetById('albireo')!, { limitingMag: 8.01 })).toEqual({ text: R16_8, basis: 'cited', role: 'catalogue' });
  });
});

describe('안내의 역할과 그렸는지 (재검토 N4)', () => {
  const run2 = (e: Equipment, id: string, when: string, sky = NIGHT, zoom: Zoom = 1) => {
    const t = targetById(id)!;
    const f = frameOf(e, zoom, 30, SIZE, sky);
    return DRAWERS[t.kind]!(createFakeContext().ctx, f, { target: t, place: seoul, when: new Date(when), skyStars: SKY });
  };
  it('보이지 않는 까닭은 visibility, 그때는 그리지 않았다(drew false)', () => {
    const r = run2(EYE, 'albireo', '2026-11-21T03:00:00Z', { sunAltDeg: 30, moonAltDeg: -30, moonWash: 0 });
    expect(r).toEqual({ notes: [{ text: '하늘이 밝아서 안 보여.', basis: 'assumed', role: 'visibility' }], drew: false });
  });
  it('밤의 알비레오 70AZ·20mm: 단계 문장은 tier, 8등급 안내는 catalogue, 가까이 보기 안내는 hint, 그렸다(drew true)', () => {
    const r = run2(S70, 'albireo', '2026-11-21T12:00:00Z');
    expect(r.drew).toBe(true);
    const role = (text: string) => r.notes.find((n) => n.text === text)?.role;
    expect(role('B: 두 별로 갈라져 보여.')).toBe('tier');
    expect(role('이 화면의 별은 8등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.')).toBe('catalogue');
    expect(role(ZOOM_HINT)).toBe('hint');
  });
  it('출처로 다시 말하는 문장은 cited-extra(거문고자리 엡실론 쌍안경), 화면 밖 짝별은 offscreen', () => {
    const r = run2(BINO, 'epsilon-lyrae', '2026-11-21T12:00:00Z', NIGHT, 4);
    expect(r.notes.find((n) => n.text.includes('안내 자료에 적혀 있어'))?.role).toBe('cited-extra');
    const m = run2(XCEL8, 'mizar', '2026-11-21T12:00:00Z', NIGHT, 4);
    expect(m.notes.find((n) => n.text === offScreenNote('Alcor'))?.role).toBe('offscreen');
  });
  it('모든 그리기의 모든 안내에 역할이 있고 drew 는 참/거짓이다', () => {
    for (const t of TARGETS) {
      for (const e of [EYE, BINO, S70, XCEL8]) {
        for (const sky of [NIGHT, { sunAltDeg: 30, moonAltDeg: -30, moonWash: 0 }]) {
          const r = run2(e, t.id, '2026-11-21T12:00:00Z', sky);
          expect(typeof r.drew, t.id).toBe('boolean');
          for (const n of r.notes) expect(n.role, `${t.id}: ${n.text}`).toBeDefined();
        }
      }
    }
  });
});
