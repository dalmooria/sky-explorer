import { SearchMoonPhase } from 'astronomy-engine';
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
import { drawMoonView, MOON_LARGER_NOTE, MOON_TELESCOPE_NOTE, selenographicAt, type MoonViewInput } from './draw-moon';
import { CASSINI_THINNER_NOTE, drawPlanet, drawSaturnView, PLANET_PENDING_NOTE, RING_NOT_DRAWN_NOTE, SATURN_COLOR, type SaturnViewInput } from './draw-saturn';
import { fieldOffsetDeg, screenAngleDeg, zenithAngleJ2000Deg } from './eyepiece-geometry';
import { createFakeContext, type Call, type Shape } from './fake-context';
import { starsInView } from './field-stars';
import { starRadiusPx } from './star-dot';
import { DRAWERS, drawFrameBackground, makeFrame, ZOOM_HINT, type DrawInput, type DrawTarget, type ObserveFrame, type Zoom } from './frame';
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

  it.runIf(CAPABILITIES.moonMap)('쌍안경: 원판 안에 밝기가 다른 영역이 있다(차이 30 이상). 맨눈: 한 가지 밝기', () => {
    expect(MOON_MAP).not.toBeNull();
    const fb = frameOf(BINO, 1, full.q);
    const b = run((ctx) => drawMoonView(ctx, fb, full.v), fb);
    const greys = rects(b.draws).map((r) => greyOf(r.style));
    expect(Math.max(...greys) - Math.min(...greys)).toBeGreaterThanOrEqual(30);
    const fe = frameOf(EYE, 1, full.q);
    const e = run((ctx) => drawMoonView(ctx, fe, full.v), fe);
    const styles = new Set(e.draws.map((c) => c.style.fillStyle));
    expect(styles.size).toBe(1);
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
    expect(run((ctx) => drawMoonView(ctx, f70, full.v), f70).texts).toContain(MOON_TELESCOPE_NOTE);
    expect(MOON_TELESCOPE_NOTE).toBe('이 화면의 달 무늬는 달 지름의 1/57보다 작은 것은 담지 못해.');
    const fb = frameOf(BINO, 1, full.q);
    expect(run((ctx) => drawMoonView(ctx, fb, full.v), fb).texts).not.toContain(MOON_TELESCOPE_NOTE);
    const f8 = frameOf(XCEL8, 1, full.q);
    const r8 = run((ctx) => drawMoonView(ctx, f8, full.v), f8);
    expect(r8.texts).toContain('달이 시야보다 커서 일부만 보여.');
    expect(MOON_LARGER_NOTE).toBe('달이 시야보다 커서 일부만 보여.');
  });

  it.skipIf(CAPABILITIES.moonMap)('달 지도가 없으면 안내에 "달의 무늬는 이 화면에 그리지 않았어."', () => {
    const f = frameOf(S70, 1, full.q);
    expect(run((ctx) => drawMoonView(ctx, f, full.v), f).texts).toContain('달의 무늬는 이 화면에 그리지 않았어.');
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

  it('RING 이 없으면 원판만 그리고 "고리는 이 화면에 그리지 않았어."', () => {
    const f = frameOf(S70, 16);
    const r = run((ctx) => drawSaturnView(ctx, f, { ...OPEN, ringMajorArcsec: null, ringMinorArcsec: null }), f);
    expect(r.texts).toContain(RING_NOT_DRAWN_NOTE);
    expect(RING_NOT_DRAWN_NOTE).toBe('고리는 이 화면에 그리지 않았어.');
    expect(r.draws).toHaveLength(1);
    expect(filledCircles(r.draws)).toHaveLength(1);
  });

  it('다른 행성은 그리지 않고 "이 대상의 관측 화면은 아직 준비 중이야."', () => {
    const f = frameOf(S70, 1);
    const r = run((ctx) => drawPlanet(ctx, f, { target: targetById('jupiter')!, place: seoul, when: OPEN.when, skyStars: SKY }), f);
    expect(r.draws).toEqual([]);
    expect(r.texts).toEqual([PLANET_PENDING_NOTE]);
    expect(PLANET_PENDING_NOTE).toBe('이 대상의 관측 화면은 아직 준비 중이야.');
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
    // 토성: 70AZ 확대 4 와 16 은 같은 단계(ring)이고 원판의 크기만 네 배
    const f4 = frameOf(S70, 4);
    const f16 = frameOf(S70, 16);
    expect(saturnDetail(OPEN, f4.optics).ring).toBe(saturnDetail(OPEN, f16.optics).ring);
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

