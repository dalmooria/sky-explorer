import { afterEach, describe, expect, it, vi } from 'vitest';
import { bodyJ2000, bodyState } from '../astro/bodies';
import { jupiterMoons, MOON_MAG_ASSUMED, type JupiterMoon } from '../astro/jupiter-moons';
import { saturnView } from '../astro/saturn-view';
import { PLACES } from '../data/places';
import { allEquipment, equipmentLabel, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { targetById } from '../targets/targets';
import { planetDetail, saturnDetail, type PlanetDetail } from './detail';
import { moonWash } from '../astro/sky-light';
import {
  drawPlanet,
  drawPlanetView,
  DOT_ENLARGED_NOTE,
  DOT_FOR_DISK_NOTE,
  EYE_TOO_FAINT_NOTE,
  JUPITER_BANDS_NOTE,
  MARS_MARKINGS_NOTE,
  MOON_COLOR,
  moonsCountNote,
  moonsHiddenNote,
  moonsOffScreenNote,
  moonsOutOfFieldNote,
  MOONS_TOO_CLOSE_NOTE,
  PLANET_COLORS,
  planetShape,
  planetView,
  SKY_TOO_BRIGHT_NOTE,
  visibleGroups,
  TOO_FAINT_NOTE,
  type OtherPlanet,
  type PlanetViewInput,
} from './draw-planet';
import { drawSaturnView } from './draw-saturn';
import { fieldOffsetDeg, offsetFromCentre, screenAngleDeg, zenithAngleJ2000Deg } from './eyepiece-geometry';
import { j2000ToHorizontal } from '../astro/target-position';
import { createFakeContext, type Call } from './fake-context';
import { DRAWERS, drawFrameBackground, makeFrame, ZOOM_HINT, type ObserveFrame, type SkyState, type Zoom } from './frame';
import { starRadiusPx } from './star-dot';

const DEG = Math.PI / 180;
const seoul = PLACES.find((p) => p.id === 'seoul')!;
const NIGHT: SkyState = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const SIZE = { width: 208, height: 208 }; // 관측창 반지름 100
const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const S70_10: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' };
const SE5: Equipment = { kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'xcel-lx-9mm' };
const XCEL8: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
/** 서울 2026-11-22 05시(한국 시각). 해 고도 −27°. 금성은 가는 초승달, 목성·화성·천왕성이 높다. */
const DAWN = new Date('2026-11-21T20:00:00Z');

const frameOf = (e: Equipment, zoom: Zoom, zenith = 30, sky = NIGHT, size = SIZE): ObserveFrame => makeFrame(size, opticsOf(e), zoom, zenith, sky);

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
  return { result, calls, draws: calls.filter((c) => c.draw), texts: result.notes.map((n) => n.text), roles };
}
const fullCircles = (calls: Call[]) =>
  calls.filter((c) => c.op === 'fill').flatMap((c) => c.shapes.flatMap((s) => (s.type === 'arc' && s.full ? [{ ...s, fillStyle: c.style.fillStyle }] : [])));

/** 그린 원호와 타원의 가운데 점(그린 방향을 따라 절반 지점). */
function midPoint(args: unknown[], isEllipse: boolean): { x: number; y: number } {
  const [x, y, a, b, rot, a0, a1, ccw] = isEllipse ? (args as number[]) : [args[0], args[1], args[2], args[2], 0, args[3], args[4], args[5]] as number[];
  const tau = 2 * Math.PI;
  const sweep = ccw ? (((a0 - a1) % tau) + tau) % tau : (((a1 - a0) % tau) + tau) % tau;
  const t = ccw ? a0 - sweep / 2 : a0 + sweep / 2;
  const lx = a * Math.cos(t);
  const ly = b * Math.sin(t);
  return { x: x + lx * Math.cos(rot) - ly * Math.sin(rot), y: y + lx * Math.sin(rot) + ly * Math.cos(rot) };
}

const sample = (over: Partial<PlanetViewInput> & Pick<PlanetViewInput, 'body'>): PlanetViewInput => ({
  angularDiameterArcsec: 40,
  illuminatedFraction: 1,
  magnitude: -2,
  brightLimbPaDeg: 90,
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe('planetShape: 무엇을 그릴지(모든 갈래)', () => {
  const det = (disk: PlanetDetail['disk'], phase: boolean): PlanetDetail => ({ disk, phase, moonsShown: [], steps: [] });
  it('점 / 2px 아래 원판 / 4px 아래 위상 / 원판 / 위상 (점의 지름 0 일 때)', () => {
    const no = { enlarged: false };
    expect(planetShape(det('point', false), 50, 1, 0)).toEqual({ shape: 'dot', hint: false, ...no });
    expect(planetShape(det('disk', false), 1.9, 1, 0)).toEqual({ shape: 'dot', hint: true, ...no });
    expect(planetShape(det('disk', false), 1.9, 4, 0)).toEqual({ shape: 'dot', hint: true, ...no });
    expect(planetShape(det('disk', false), 1.9, 16, 0)).toEqual({ shape: 'dot', hint: false, ...no });
    expect(planetShape(det('disk', false), 2, 1, 0)).toEqual({ shape: 'disk', hint: false, ...no });
    expect(planetShape(det('disk', true), 3.9, 1, 0)).toEqual({ shape: 'dot', hint: true, ...no });
    expect(planetShape(det('disk', true), 3.9, 16, 0)).toEqual({ shape: 'dot', hint: false, ...no });
    expect(planetShape(det('disk', true), 1, 16, 0)).toEqual({ shape: 'dot', hint: false, ...no });
    expect(planetShape(det('disk', true), 4, 1, 0)).toEqual({ shape: 'phase', hint: false, ...no });
  });

  it('원판(위상)은 화면 지름이 max(2px 또는 4px, 점의 지름) 이상일 때만. 아니면 점이고, 점이 실제보다 크면 enlarged', () => {
    const dotD = 9.15;
    expect(planetShape(det('disk', false), 3.69, 4, dotD)).toEqual({ shape: 'dot', hint: true, enlarged: true });
    expect(planetShape(det('disk', false), 3.69, 16, dotD)).toEqual({ shape: 'dot', hint: false, enlarged: true });
    expect(planetShape(det('disk', false), 9.15, 4, dotD)).toEqual({ shape: 'disk', hint: false, enlarged: false });
    expect(planetShape(det('disk', true), 8.64, 4, dotD)).toEqual({ shape: 'dot', hint: true, enlarged: true });
    expect(planetShape(det('disk', true), 9.2, 4, dotD)).toEqual({ shape: 'phase', hint: false, enlarged: false });
    // 점이 실제보다 작으면(작은 관측창) 위상만 못 그리는 것: enlarged 아님
    expect(planetShape(det('disk', true), 3.5, 1, 3.2)).toEqual({ shape: 'dot', hint: true, enlarged: false });
  });
});

describe('그리기: 행성 (보이는가)', () => {
  it('맨눈: 등급이 6.5 이하인 행성은 점 하나, 해왕성(7.8)은 그리지 않고 "맨눈으로는 안 보여."', () => {
    const f = frameOf(EYE, 1);
    for (const body of ['mercury', 'venus', 'mars', 'jupiter', 'uranus'] as const) {
      const v = planetView(body, seoul, DAWN);
      expect(v.magnitude).toBeLessThanOrEqual(6.5);
      for (const zoom of [1, 16] as const) {
        const fz = frameOf(EYE, zoom);
        const r = run((ctx) => drawPlanetView(ctx, fz, v), fz);
        expect(r.draws, body).toHaveLength(1);
        const [dot] = fullCircles(r.draws);
        expect(dot.r).toBeCloseTo(starRadiusPx(v.magnitude, fz.limitingMag, fz.radiusPx), 9);
        expect(dot.fillStyle).toBe(PLANET_COLORS[body]);
        expect(r.texts).not.toContain(ZOOM_HINT);
        expect(r.texts.some((t) => t.includes('위성'))).toBe(false); // 맨눈: 위성도 위성의 안내도 없다
      }
    }
    const nep = planetView('neptune', seoul, DAWN);
    expect(nep.magnitude).toBeGreaterThan(6.5);
    const r = run((ctx) => drawPlanetView(ctx, f, nep), f);
    expect(r.draws).toEqual([]);
    expect(r.result.notes).toEqual([{ text: EYE_TOO_FAINT_NOTE, basis: 'assumed' }]);
    expect(EYE_TOO_FAINT_NOTE).toBe('맨눈으로는 안 보여.');
  });

  it('낮에 한계 등급이 줄어 행성보다 낮아지면 그리지 않고 "하늘이 밝아서 안 보여." (장비로는 보일 등급)', () => {
    const day: SkyState = { sunAltDeg: 20, moonAltDeg: -30, moonWash: 0 };
    const f = frameOf(BINO, 1, 30, day);
    const v = planetView('uranus', seoul, DAWN);
    expect(v.magnitude).toBeLessThanOrEqual(f.optics.limitingMag);
    expect(v.magnitude).toBeGreaterThan(f.limitingMag);
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    expect(r.draws).toEqual([]);
    expect(r.result.notes).toEqual([{ text: SKY_TOO_BRIGHT_NOTE, basis: 'assumed' }]);
    expect(SKY_TOO_BRIGHT_NOTE).toBe('하늘이 밝아서 안 보여.');
    // 같은 하늘에서 밝은 목성은 그린다
    const jr = run((ctx) => drawPlanetView(ctx, f, planetView('jupiter', seoul, DAWN)), f);
    expect(jr.draws.length).toBeGreaterThan(0);
  });
});

describe('그리기: 금성의 위상', () => {
  it('금성(각지름 40″, 조명 0.25)을 70AZ·10mm 확대 16 으로: 초승달, 밝은 쪽이 해 쪽, 어두운 쪽은 칠하지 않는다 (세 방향의 상)', () => {
    const v = sample({ body: 'venus', angularDiameterArcsec: 40, illuminatedFraction: 0.25, magnitude: -4.5, brightLimbPaDeg: 120 });
    for (const e of [S70_10, SE5, XCEL8]) {
      const f = frameOf(e, 16, 35);
      expect(planetDetail({ body: 'venus', angularDiameterArcsec: 40, illuminatedFraction: 0.25 }, f.optics).phase).toBe(true);
      const R = f.px(40 / 3600) / 2;
      expect(2 * R).toBeGreaterThanOrEqual(4);
      const r = run((ctx) => drawPlanetView(ctx, f, v), f);
      const fills = r.draws.filter((c) => c.op === 'fill');
      expect(fills).toHaveLength(1); // 밝은 부분 하나
      expect(r.draws).toHaveLength(1);
      expect(fills[0].style.fillStyle).toBe(PLANET_COLORS.venus);
      const arc = r.calls.find((c) => c.op === 'arc')!;
      const ell = r.calls.find((c) => c.op === 'ellipse')!;
      // 해 쪽: 화면에서 방향각 brightLimbPaDeg 의 방향
      const sun = fieldOffsetDeg(1, v.brightLimbPaDeg, f.zenithAngleDeg, f.optics.orientation);
      const limb = midPoint(arc.args, false);
      expect(limb.x - f.cx).toBeCloseTo(sun.x * R, 6);
      expect(limb.y - f.cy).toBeCloseTo(sun.y * R, 6);
      expect(arc.args[2]).toBeCloseTo(R, 9);
      // 명암 경계: 해 쪽 축 위에서 중심에서 R(1 − 2k) = 0.5R 만큼 해 쪽 (가는 초승달)
      const term = midPoint(ell.args, true);
      expect(term.x - f.cx).toBeCloseTo(sun.x * R * 0.5, 6);
      expect(term.y - f.cy).toBeCloseTo(sun.y * R * 0.5, 6);
      expect(ell.args[2]).toBeCloseTo(R * 0.5, 9);
      expect(ell.args[3]).toBeCloseTo(R, 9);
      // 화면의 각도로도: screenAngleDeg 와 같다
      const a = screenAngleDeg(v.brightLimbPaDeg, f.zenithAngleDeg, f.optics.orientation) * DEG;
      expect(Math.atan2(limb.x - f.cx, -(limb.y - f.cy))).toBeCloseTo(((a + Math.PI) % (2 * Math.PI)) - Math.PI, 6);
    }
  });

  it('볼록한 위상(조명 0.8): 명암 경계가 해의 반대쪽으로 0.6R', () => {
    const v = sample({ body: 'venus', angularDiameterArcsec: 15, illuminatedFraction: 0.8, magnitude: -4, brightLimbPaDeg: 250 });
    const f = frameOf(XCEL8, 16);
    const R = f.px(15 / 3600) / 2;
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const ell = r.calls.find((c) => c.op === 'ellipse')!;
    const sun = fieldOffsetDeg(1, v.brightLimbPaDeg, f.zenithAngleDeg, f.optics.orientation);
    const term = midPoint(ell.args, true);
    expect(term.x - f.cx).toBeCloseTo(-sun.x * R * 0.6, 6);
    expect(term.y - f.cy).toBeCloseTo(-sun.y * R * 0.6, 6);
  });

  it('실제 금성(2026-11-22 새벽): 밝은 쪽은 해가 있는 쪽이다(해의 J2000 자리를 관측창에 놓은 방향)', () => {
    const v = planetView('venus', seoul, DAWN);
    expect(v.illuminatedFraction).toBeLessThan(0.3);
    const venus = bodyJ2000('venus', seoul, DAWN);
    const sunAt = offsetFromCentre(venus, bodyJ2000('sun', seoul, DAWN));
    const f = frameOf(S70_10, 16, 40);
    const sunDir = fieldOffsetDeg(sunAt.sepDeg, sunAt.paDeg, f.zenithAngleDeg, f.optics.orientation);
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const limb = midPoint(r.calls.find((c) => c.op === 'arc')!.args, false);
    const cos = ((limb.x - f.cx) * sunDir.x + (limb.y - f.cy) * sunDir.y) / (Math.hypot(limb.x - f.cx, limb.y - f.cy) * Math.hypot(sunDir.x, sunDir.y));
    expect(cos).toBeGreaterThan(0.9999);
  });

  it('위상이 있어도 원판이 4px 보다 작으면 점과 ZOOM_HINT (확대 16 에서는 안내 없이 점)', () => {
    const v = sample({ body: 'venus', angularDiameterArcsec: 12, illuminatedFraction: 0.5, magnitude: -4 });
    const f1 = frameOf(S70_10, 1);
    expect(planetDetail({ body: 'venus', angularDiameterArcsec: 12, illuminatedFraction: 0.5 }, f1.optics).phase).toBe(true);
    expect(f1.px(12 / 3600)).toBeLessThan(4);
    const r = run((ctx) => drawPlanetView(ctx, f1, v), f1);
    expect(r.draws).toHaveLength(1);
    expect(fullCircles(r.draws)).toHaveLength(1);
    expect(r.texts).toContain(ZOOM_HINT);
  });
});

describe('그리기: 목성과 위성', () => {
  it('쌍안경 확대 16: 작은 원판(실제 크기)과 moonsShown 의 위성이 fieldOffsetDeg 의 자리에 (1px 규칙으로 합친 것만 빼고)', () => {
    const f = frameOf(BINO, 16, 25);
    const v = planetView('jupiter', seoul, DAWN);
    expect(v.angularDiameterArcsec).toBeGreaterThanOrEqual(f.optics.smallestDetailArcsec);
    const det = planetDetail({ ...v, limitingMag: f.limitingMag }, f.optics);
    expect(det.disk).toBe('disk');
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const circles = fullCircles(r.draws);
    const planet = circles.find((c) => c.fillStyle === PLANET_COLORS.jupiter)!;
    const R = f.px(v.angularDiameterArcsec / 3600) / 2;
    expect(R * 2).toBeGreaterThanOrEqual(2);
    expect(planet.r).toBeCloseTo(R, 9);
    expect(planet.cx).toBe(f.cx);
    const moonR = starRadiusPx(MOON_MAG_ASSUMED, f.limitingMag, f.radiusPx);
    const expected = det.moonsShown
      .map((id) => v.moons!.find((m) => m.id === id)!)
      .filter((m) => m.sepArcsec / 3600 <= f.shownFieldDeg / 2)
      .map((m) => {
        const o = fieldOffsetDeg(m.sepArcsec / 3600, m.paDeg, f.zenithAngleDeg, f.optics.orientation);
        return { x: f.cx + f.px(o.x), y: f.cy + f.px(o.y) };
      })
      .filter((p) => Math.hypot(p.x - f.cx, p.y - f.cy) - R - moonR >= 1);
    expect(expected.length).toBeGreaterThan(0);
    const moons = circles.filter((c) => c.fillStyle === MOON_COLOR);
    expect(moons).toHaveLength(expected.length);
    for (const p of expected) expect(moons.some((m) => Math.abs(m.cx - p.x) < 1e-6 && Math.abs(m.cy - p.y) < 1e-6 && Math.abs(m.r - moonR) < 1e-9)).toBe(true);
  });

  it('위성의 동서: 바로 선 상에서 방향각이 동쪽(0~180°)인 위성은 목성의 왼쪽(천정각 0)', () => {
    const f = frameOf(S70_10, 1, 0);
    const v = planetView('jupiter', seoul, DAWN);
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const moons = fullCircles(r.draws).filter((c) => c.fillStyle === MOON_COLOR);
    expect(moons.length).toBeGreaterThan(0);
    for (const m of moons) {
      const match = v.moons!.find((mm) => {
        const o = fieldOffsetDeg(mm.sepArcsec / 3600, mm.paDeg, 0, 'upright');
        return Math.abs(f.cx + f.px(o.x) - m.cx) < 1e-6;
      })!;
      const east = Math.sin(match.paDeg * DEG) > 0;
      expect(m.cx < f.cx).toBe(east);
    }
  });

  it('목성의 원판 가장자리와 1px 보다 가까운 위성은 따로 그리지 않고 안내도 없다', () => {
    const f = frameOf(XCEL8, 1);
    const R = f.px(45 / 3600) / 2;
    const moonR = starRadiusPx(MOON_MAG_ASSUMED, f.limitingMag, f.radiusPx);
    const arcsecPerPx = 3600 / f.px(1);
    const atGap = (gapPx: number): JupiterMoon => ({ id: 'europa', sepArcsec: (R + moonR + gapPx) * arcsecPerPx, paDeg: 90, state: 'visible' });
    const close = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons: [atGap(0.9)] })), f);
    expect(fullCircles(close.draws).filter((c) => c.fillStyle === MOON_COLOR)).toHaveLength(0);
    expect(close.texts.some((t) => t.includes('유로파'))).toBe(false);
    const apart = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons: [atGap(1.1)] })), f);
    expect(fullCircles(apart.draws).filter((c) => c.fillStyle === MOON_COLOR)).toHaveLength(1);
  });

  it('시야 밖의 위성은 그리지 않고 한 문장으로, 목성 앞뒤의 위성은 "○○는 지금 목성 앞이나 뒤에 있어서 안 보여."', () => {
    const f = frameOf(XCEL8, 16);
    // 시야 밖 = 진짜 시야(장비의 시야) 밖(전체 검토 고침 5). 확대한 화면 밖은 다른 문장이다(아래 시험).
    const field = (f.optics.trueFovDeg * 3600) / 2;
    const moons: JupiterMoon[] = [
      { id: 'io', sepArcsec: 10, paDeg: 80, state: 'transit' },
      { id: 'europa', sepArcsec: 12, paDeg: 260, state: 'behind' },
      { id: 'ganymede', sepArcsec: field + 30, paDeg: 80, state: 'visible' },
      { id: 'callisto', sepArcsec: field + 100, paDeg: 260, state: 'visible' },
    ];
    const r = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons })), f);
    expect(fullCircles(r.draws).filter((c) => c.fillStyle === MOON_COLOR)).toHaveLength(0);
    expect(r.result.notes).toContainEqual({ text: '위성 가니메데, 칼리스토는 시야 밖에 있어.', basis: 'calculated' });
    expect(r.result.notes).toContainEqual({ text: '이오, 유로파는 지금 목성 앞이나 뒤에 있어서 안 보여.', basis: 'calculated' });
    expect(moonsOutOfFieldNote(['칼리스토'])).toBe('위성 칼리스토는 시야 밖에 있어.');
    expect(moonsHiddenNote(['이오'])).toBe('이오는 지금 목성 앞이나 뒤에 있어서 안 보여.');
  });

  it('맨눈: 위성도 위성의 안내도 없다 (앞뒤에 있어도)', () => {
    const f = frameOf(EYE, 16);
    const moons: JupiterMoon[] = [{ id: 'io', sepArcsec: 5, paDeg: 80, state: 'transit' }, { id: 'callisto', sepArcsec: 500, paDeg: 80, state: 'visible' }];
    const r = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons })), f);
    expect(r.draws).toHaveLength(1);
    expect(r.texts.some((t) => t.includes('위성') || t.includes('이오'))).toBe(false);
  });

  it('띠무늬 없음: 원판이 4px 이상이면 "띠무늬는 이 화면에 그리지 않았어.", 점이면 그 말이 없다. 칠하기만, 한 가지 색', () => {
    const v = sample({ body: 'jupiter', angularDiameterArcsec: 45, moons: [] });
    const big = frameOf(XCEL8, 16);
    const r = run((ctx) => drawPlanetView(ctx, big, v), big);
    expect(r.texts).toContain(JUPITER_BANDS_NOTE);
    expect(JUPITER_BANDS_NOTE).toBe('띠무늬는 이 화면에 그리지 않았어.');
    for (const c of r.draws) {
      expect(c.op).toBe('fill');
      expect(c.style.fillStyle).toBe(PLANET_COLORS.jupiter);
    }
    const eye = frameOf(EYE, 1);
    expect(run((ctx) => drawPlanetView(ctx, eye, v), eye).texts).not.toContain(JUPITER_BANDS_NOTE);
  });
});

describe('그리기: 화성, 천왕성, 해왕성, 수성', () => {
  it('화성: 원판 4px 이상이면 "표면의 무늬는 이 화면에 그리지 않았어.", 점이면 없다', () => {
    const v = sample({ body: 'mars', angularDiameterArcsec: 20, illuminatedFraction: 0.99, magnitude: -1 });
    const f = frameOf(XCEL8, 16);
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    expect(r.texts).toContain(MARS_MARKINGS_NOTE);
    expect(MARS_MARKINGS_NOTE).toBe('표면의 무늬는 이 화면에 그리지 않았어.');
    expect(fullCircles(r.draws)).toHaveLength(1);
    expect(fullCircles(r.draws)[0].r).toBeCloseTo(f.px(20 / 3600) / 2, 9);
    const eye = frameOf(EYE, 1);
    expect(run((ctx) => drawPlanetView(ctx, eye, v), eye).texts).not.toContain(MARS_MARKINGS_NOTE);
  });

  it('천왕성과 해왕성: 작은 원판 또는 점, 색은 옅은 청록 하나(둘이 같은 색)', () => {
    expect(PLANET_COLORS.uranus).toBe(PLANET_COLORS.neptune);
    const [r, g, b] = /rgb\((\d+), (\d+), (\d+)\)/.exec(PLANET_COLORS.uranus)!.slice(1).map(Number);
    expect(g).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(r);
    for (const body of ['uranus', 'neptune'] as const) {
      const v = planetView(body, seoul, DAWN);
      for (const e of [BINO, S70_10, XCEL8]) {
        for (const zoom of [1, 16] as const) {
          const f = frameOf(e, zoom);
          const run1 = run((ctx) => drawPlanetView(ctx, f, v), f);
          expect(run1.draws, `${body} ${zoom}`).toHaveLength(1);
          const [c] = fullCircles(run1.draws);
          expect(c.fillStyle).toBe(PLANET_COLORS[body]);
          const det = planetDetail(v, f.optics);
          const D = f.px(v.angularDiameterArcsec / 3600);
          if (det.disk === 'disk' && D >= 2) expect(c.r).toBeCloseTo(D / 2, 9);
          else expect(c.r).toBeCloseTo(starRadiusPx(v.magnitude, f.limitingMag, f.radiusPx), 9);
        }
      }
    }
  });

  it('원판인데 화면에서 2px 보다 작으면 점과 ZOOM_HINT (천왕성, 8"·X-Cel 실제 크기. 확대 16 의 갈래는 planetShape 시험)', () => {
    const v = sample({ body: 'uranus', angularDiameterArcsec: 3.7, magnitude: 5.7 });
    const f1 = frameOf(XCEL8, 1);
    expect(planetDetail(v, f1.optics).disk).toBe('disk');
    expect(f1.px(3.7 / 3600)).toBeLessThan(2);
    const r1 = run((ctx) => drawPlanetView(ctx, f1, v), f1);
    expect(fullCircles(r1.draws)[0].r).toBeCloseTo(starRadiusPx(5.7, f1.limitingMag, f1.radiusPx), 9);
    expect(r1.texts).toContain(ZOOM_HINT);
  });

  it('여섯 행성 × 장비: 띠, 무늬, 극관을 그리지 않는다: 행성의 칠하기는 한 번(위성 빼고), 선 없음, shadowBlur 0, Math.random 없음, 같은 입력에 같은 기록', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    for (const body of ['mercury', 'venus', 'mars', 'jupiter', 'uranus', 'neptune'] as const) {
      const v = planetView(body, seoul, DAWN);
      for (const e of [EYE, BINO, S70_10, XCEL8]) {
        for (const zoom of [1, 16] as const) {
          const f = frameOf(e, zoom);
          const a = run((ctx) => drawPlanetView(ctx, f, v), f);
          const b = run((ctx) => drawPlanetView(ctx, f, v), f);
          expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls));
          expect(a.result).toEqual(b.result);
          for (const c of a.calls) expect(c.style.shadowBlur).toBe(0);
          expect(a.draws.filter((c) => c.op !== 'fill')).toEqual([]);
          expect(a.draws.filter((c) => c.style.fillStyle === PLANET_COLORS[body]).length).toBeLessThanOrEqual(1);
          expect(a.calls.some((c) => c.op === 'createLinearGradient' || c.op === 'createRadialGradient')).toBe(false);
        }
      }
    }
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('행성의 값과 등록', () => {
  it('planetView 는 bodyState 의 각지름·조명 비율·등급과, 목성에서만 jupiterMoons 를 쓴다', () => {
    for (const body of ['mercury', 'venus', 'mars', 'jupiter', 'uranus', 'neptune'] as const) {
      const v = planetView(body, seoul, DAWN);
      const s = bodyState(body, seoul, DAWN);
      expect(v.angularDiameterArcsec).toBe(s.angularDiameterArcsec);
      expect(v.illuminatedFraction).toBe(s.illuminatedFraction);
      expect(v.magnitude).toBe(s.magnitude);
      if (body === 'jupiter') expect(v.moons).toEqual(jupiterMoons(seoul, DAWN));
      else expect(v.moons).toBeUndefined();
    }
  });

  it('DRAWERS.planet: 토성은 지금까지의 토성 그리기와 같고, 다른 행성은 이 그리기다(준비 중 안내 없음)', () => {
    expect(DRAWERS.planet).toBe(drawPlanet);
    const f = frameOf(XCEL8, 16);
    const sat = targetById('saturn')!;
    const a = run((ctx) => DRAWERS.planet!(ctx, f, { target: sat, place: seoul, when: DAWN, skyStars: [] }), f);
    const b = run((ctx) => drawSaturnView(ctx, f, { ...saturnView(seoul, DAWN), magnitude: bodyState('saturn', seoul, DAWN).magnitude }), f);
    expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls));
    expect(a.result).toEqual(b.result);
    for (const id of ['mercury', 'venus', 'mars', 'jupiter', 'uranus', 'neptune']) {
      const t = targetById(id)!;
      expect(t.kind).toBe('planet');
      const x = run((ctx) => DRAWERS.planet!(ctx, f, { target: t, place: seoul, when: DAWN, skyStars: [] }), f);
      const y = run((ctx) => drawPlanetView(ctx, f, planetView(t.body as OtherPlanet, seoul, DAWN)), f);
      expect(JSON.stringify(x.calls)).toBe(JSON.stringify(y.calls));
      expect(x.texts.some((s) => s.includes('준비 중'))).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- 고침 1
const PLANETS6 = ['mercury', 'venus', 'mars', 'jupiter', 'uranus', 'neptune'] as const;
/** 행성의 색으로 칠한 도형의 가장 큰 지름(px). 원(점·원판)과 위상의 원호. */
function drawnPlanetDiameter(calls: Call[], body: OtherPlanet): number {
  let d = 0;
  for (const c of calls) {
    if (c.op !== 'fill' || c.style.fillStyle !== PLANET_COLORS[body]) continue;
    for (const sh of c.shapes) if (sh.type === 'arc') d = Math.max(d, 2 * sh.r);
  }
  return d;
}
/** 서울 2026-11-21 새벽과 2027-02-10 저녁(목성 충 무렵): 크기와 위상이 다른 두 날 */
const DATES = [DAWN, new Date('2027-02-10T12:00:00Z')];

describe('고침 1: 확대하면 행성이 작아지지 않는다', () => {
  it('여섯 행성 × 12 조합 × 두 날 × 관측창 200/572px: 그린 지름이 확대 1 ≤ 4 ≤ 16', () => {
    let checked = 0;
    for (const when of DATES) {
      for (const body of PLANETS6) {
        const v = planetView(body, seoul, when);
        for (const e of allEquipment()) {
          for (const size of [{ width: 208, height: 208 }, { width: 580, height: 580 }]) {
            const ds = ([1, 4, 16] as const).map((zoom) => {
              const f = frameOf(e, zoom, 30, NIGHT, size);
              return drawnPlanetDiameter(run((ctx) => drawPlanetView(ctx, f, v), f).calls, body);
            });
            const label = `${body} ${equipmentLabel(e)} ${size.width} ${when.toISOString()}: ${ds.map((x) => x.toFixed(2)).join(' → ')}`;
            expect(ds[1], label).toBeGreaterThanOrEqual(ds[0] - 1e-9);
            expect(ds[2], label).toBeGreaterThanOrEqual(ds[1] - 1e-9);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(2 * 6 * 12 * 2);
  });

  it('보고된 경우: 목성 쌍안경(572px)은 점 9.15px → 점 → 원판. 원판 단계를 점으로 그리면 "이 장비로는 작은 원판으로 보이지만, 이 화면에서는 점으로 그렸어."와 확대 16 아래에서 ZOOM_HINT (고침 2)', () => {
    expect(DOT_FOR_DISK_NOTE).toBe('이 장비로는 작은 원판으로 보이지만, 이 화면에서는 점으로 그렸어.');
    const v = sample({ body: 'jupiter', angularDiameterArcsec: 38.3, magnitude: -2.2, moons: [] });
    const big = { width: 580, height: 580 };
    const res = ([1, 4, 16] as const).map((zoom) => {
      const f = frameOf(BINO, zoom, 30, NIGHT, big);
      const r = run((ctx) => drawPlanetView(ctx, f, v), f);
      return { f, r, d: drawnPlanetDiameter(r.calls, 'jupiter'), trueD: f.px(38.3 / 3600) };
    });
    const dotD = 2 * starRadiusPx(-2.2, res[0].f.limitingMag, res[0].f.radiusPx);
    expect(res[0].d).toBeCloseTo(dotD, 9);
    expect(res[1].trueD).toBeLessThan(dotD);
    expect(res[1].d).toBeCloseTo(dotD, 9); // 예전에는 3.69px 원판으로 줄었다
    expect(res[2].d).toBeCloseTo(res[2].trueD, 9);
    for (const i of [0, 1]) {
      expect(res[i].r.result.notes).toContainEqual({ text: DOT_FOR_DISK_NOTE, basis: 'assumed' });
      expect(res[i].r.texts).not.toContain(DOT_ENLARGED_NOTE); // 같은 뜻의 두 문장을 함께 쓰지 않는다
      expect(res[i].r.texts).not.toContain('목성은 작은 원판으로 보여.');
      expect(res[i].r.texts).toContain(ZOOM_HINT);
    }
    expect(res[2].r.texts).not.toContain(DOT_FOR_DISK_NOTE);
    expect(res[2].r.texts).toContain('목성은 작은 원판으로 보여.');
    // 확대 16 에서도 점이 실제보다 크면 그 안내만(ZOOM_HINT 없음): 천왕성 쌍안경 확대 16 은 점 단계라 안내가 없고, 원판 단계에서 본다
    const u = sample({ body: 'uranus', angularDiameterArcsec: 3.8, magnitude: 5.6 });
    const f16 = frameOf(SE5, 16, 30, NIGHT, big);
    const D = f16.px(3.8 / 3600);
    const ud = 2 * starRadiusPx(5.6, f16.limitingMag, f16.radiusPx);
    if (D < ud) {
      const r = run((ctx) => drawPlanetView(ctx, f16, u), f16);
      expect(r.texts).toContain(DOT_FOR_DISK_NOTE);
      expect(r.texts).not.toContain(ZOOM_HINT);
    }
    // 점 단계(각지름 < d)의 점에는 이 안내가 없다
    const eye = frameOf(EYE, 1, 30, NIGHT, big);
    expect(run((ctx) => drawPlanetView(ctx, eye, v), eye).texts).not.toContain(DOT_FOR_DISK_NOTE);
  });

  it('확대 16 에서 원판 단계를 점으로 그리면 "…점으로 그렸어."만 (ZOOM_HINT 없음, 고침 2)', () => {
    const big = { width: 580, height: 580 };
    const f = frameOf(XCEL8, 16, 30, NIGHT, big);
    // 원판 단계이지만 확대 16 에서도 점보다 작은 지름을 고른다
    const dotD = 2 * starRadiusPx(5.6, f.limitingMag, f.radiusPx);
    const diam = ((dotD * 0.6) / f.px(1)) * 3600;
    expect(diam).toBeGreaterThanOrEqual(f.optics.smallestDetailArcsec);
    const r = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'uranus', angularDiameterArcsec: diam, magnitude: 5.6 })), f);
    expect(r.result.notes).toEqual([{ text: DOT_FOR_DISK_NOTE, basis: 'assumed' }]);
  });
});

describe('고침 1: 위성의 수는 그린 위성만 센다', () => {
  const moonDots = (calls: Call[]) => fullCircles(calls).filter((c) => c.fillStyle === MOON_COLOR).length;
  it('그린 위성이 있으면 "목성 곁에 위성 N개가 보여." (N = 화면에서 따로 보이는 점의 수), 따로 알아볼 수 있다는 단계 문장은 화면에 없다', () => {
    expect(moonsCountNote(2)).toBe('목성 곁에 위성 2개가 보여.');
    const f = frameOf(S70_10, 1, 25);
    const v = planetView('jupiter', seoul, DAWN);
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const n = moonDots(r.draws);
    expect(n).toBeGreaterThan(0);
    expect(r.result.notes).toContainEqual({ text: moonsCountNote(n), basis: 'assumed' });
    expect(r.texts.some((t) => t.includes('따로 알아볼 수 있어'))).toBe(false);
  });

  it('서로 1px 보다 가까이 붙어 한 덩어리로 보이는 위성 점은 하나로 센다 (쌍안경 확대 4, 572px: 이오·유로파가 겹친다)', () => {
    expect(visibleGroups([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 10, y: 0 }], 5)).toBe(2);
    expect(visibleGroups([], 5)).toBe(0);
    const f = frameOf(BINO, 4, 25, NIGHT, { width: 580, height: 580 });
    const v = planetView('jupiter', seoul, new Date('2026-11-23T20:40:00Z'));
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    const dots = fullCircles(r.draws).filter((c) => c.fillStyle === MOON_COLOR);
    const rr = dots[0].r;
    const groups = visibleGroups(dots.map((d) => ({ x: d.cx, y: d.cy })), 2 * rr + 1);
    expect(groups).toBeLessThan(dots.length);
    expect(r.texts).toContain(moonsCountNote(groups));
  });

  it('70AZ·10mm 확대 16: 네 위성 모두 확대한 화면 밖이면(진짜 시야 안) 화면 밖 안내만(수의 문장 없음)', () => {
    const f = frameOf(S70_10, 16, 25);
    const v = planetView('jupiter', seoul, new Date('2026-11-23T20:40:00Z'));
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    expect(moonDots(r.draws)).toBe(0);
    for (const m of v.moons!) if (m.state === 'visible') expect(m.sepArcsec / 3600).toBeLessThan(f.optics.trueFovDeg / 2);
    expect(r.texts.some((t) => t.startsWith('위성 ') && t.endsWith('는 확대한 화면 밖에 있어.'))).toBe(true);
    expect(r.texts.some((t) => t.startsWith('위성 ') && t.endsWith('는 시야 밖에 있어.'))).toBe(false);
    expect(r.texts.some((t) => t.includes('목성 곁') || t.includes('알아볼 수'))).toBe(false);
    expect(r.texts).not.toContain(MOONS_TOO_CLOSE_NOTE);
  });

  it('쌍안경 확대 1(200px): 위성이 모두 목성의 점에 합쳐지면 ZOOM_HINT, 확대 16 에서 그래도 합쳐지면 "위성이 목성에 너무 가까워서 이 화면에서는 따로 그릴 수 없어."', () => {
    expect(MOONS_TOO_CLOSE_NOTE).toBe('위성이 목성에 너무 가까워서 이 화면에서는 따로 그릴 수 없어.');
    const f = frameOf(BINO, 1);
    const v = planetView('jupiter', seoul, new Date('2026-11-23T20:40:00Z'));
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    expect(moonDots(r.draws)).toBe(0);
    expect(r.texts).toContain(ZOOM_HINT);
    expect(r.texts.some((t) => t.includes('목성 곁') || t.includes('알아볼 수'))).toBe(false);
    // 확대 16 에서도 합쳐지는 위성(목성 가장자리에서 0.5px)
    const f16 = frameOf(XCEL8, 16);
    const R = f16.px(45 / 3600) / 2;
    const moonR = starRadiusPx(MOON_MAG_ASSUMED, f16.limitingMag, f16.radiusPx);
    const sep = ((R + moonR + 0.5) / f16.px(1)) * 3600;
    const r16 = run((ctx) => drawPlanetView(ctx, f16, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons: [{ id: 'europa', sepArcsec: sep, paDeg: 90, state: 'visible' }] })), f16);
    expect(moonDots(r16.draws)).toBe(0);
    expect(r16.result.notes).toContainEqual({ text: MOONS_TOO_CLOSE_NOTE, basis: 'assumed' });
    expect(r16.texts).not.toContain(ZOOM_HINT);
  });

  it('따로 알아볼 위성이 하나도 없으면(장비·하늘) 단계의 문장 "목성의 위성은 지금 따로 알아볼 수 없어."는 그대로', () => {
    const day: SkyState = { sunAltDeg: -1, moonAltDeg: -30, moonWash: 0 };
    const f = frameOf(BINO, 16, 30, day);
    expect(f.limitingMag).toBeLessThan(MOON_MAG_ASSUMED);
    const r = run((ctx) => drawPlanetView(ctx, f, planetView('jupiter', seoul, DAWN)), f);
    expect(moonDots(r.draws)).toBe(0);
    expect(r.texts).toContain('목성의 위성은 지금 따로 알아볼 수 없어.');
  });

  it('시야 밖 안내의 근거: 시야가 계산이거나 출처가 있으면 계산, 가정한 시야면 근사', () => {
    const moons: JupiterMoon[] = [{ id: 'callisto', sepArcsec: 5000, paDeg: 80, state: 'visible' }];
    const note = (e: Equipment) => {
      const f = frameOf(e, 16);
      return run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons })), f).result.notes.find((n) => n.text === moonsOutOfFieldNote(['칼리스토']));
    };
    expect(opticsOf(XCEL8).trueFovBasis).toBe('calculated');
    expect(note(XCEL8)?.basis).toBe('calculated');
    const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
    expect(opticsOf(S70_20).trueFovBasis).toBe('assumed');
    expect(note(S70_20)?.basis).toBe('derived');
  });
});

describe('고침 1: 그 밖', () => {
  it('장비의 한계보다 어두운 행성(가상의 16등급): 맨눈이 아니면 "이 장비로는 너무 어두워서 안 보여."', () => {
    expect(TOO_FAINT_NOTE).toBe('이 장비로는 너무 어두워서 안 보여.');
    const f = frameOf(BINO, 1);
    const r = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'neptune', angularDiameterArcsec: 2.3, magnitude: 16 })), f);
    expect(r.draws).toEqual([]);
    expect(r.result.notes).toEqual([{ text: TOO_FAINT_NOTE, basis: 'assumed' }]);
  });

  it('금성의 밝은 쪽: 방위·고도에서 따로 구한 해의 방향(접평면)과 맞는다. 서울 저녁, 시드니 저녁 × 세 방향의 상', () => {
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    const cases = [
      { place: seoul, when: new Date('2026-08-15T10:30:00Z') },
      { place: sydney, when: new Date('2026-08-15T08:00:00Z') },
    ];
    const unit = (azDeg: number, altDeg: number) => [Math.cos(altDeg * DEG) * Math.sin(azDeg * DEG), Math.cos(altDeg * DEG) * Math.cos(azDeg * DEG), Math.sin(altDeg * DEG)]; // 동, 북, 위
    for (const { place, when } of cases) {
      const ven = bodyState('venus', place, when).horizontal;
      const sun = bodyState('sun', place, when).horizontal;
      // 금성 자리의 접평면: 고도가 커지는 쪽(위), 방위가 커지는 쪽. 올려다보면 방위가 커지는 쪽이 오른쪽이다.
      const A = ven.azDeg * DEG;
      const h = ven.altDeg * DEG;
      const up = [-Math.sin(h) * Math.sin(A), -Math.sin(h) * Math.cos(A), Math.cos(h)];
      const right = [Math.cos(A), -Math.sin(A), 0];
      const s = unit(sun.azDeg, sun.altDeg);
      const sx = s[0] * right[0] + s[1] * right[1] + s[2] * right[2];
      const sy = -(s[0] * up[0] + s[1] * up[1] + s[2] * up[2]);
      const v = planetView('venus', place, when);
      expect(v.illuminatedFraction).toBeLessThan(0.95);
      const centre = bodyJ2000('venus', place, when);
      // 관측창의 시차각은 화면과 같은 식(J2000 북쪽 기준)으로
      const q = zenithAngleJ2000Deg(centre, j2000ToHorizontal(place, when));
      for (const [e, flip] of [[S70_10, [1, 1]], [SE5, [-1, 1]], [XCEL8, [-1, -1]]] as const) {
        const f = frameOf(e, 16, q);
        const r = run((ctx) => drawPlanetView(ctx, f, v), f);
        const limb = midPoint(r.calls.find((c) => c.op === 'arc')!.args, false);
        const lx = limb.x - f.cx;
        const ly = limb.y - f.cy;
        const ex = sx * flip[0];
        const ey = sy * flip[1];
        const cos = (lx * ex + ly * ey) / (Math.hypot(lx, ly) * Math.hypot(ex, ey));
        expect(cos, `${place.id} ${equipmentLabel(e)}`).toBeGreaterThan(Math.cos(0.5 * DEG));
      }
    }
  });
});

// ---------------------------------------------------------------- 고침 2
describe('고침 2: 안내는 그린 모양을 말한다', () => {
  const PHASE_SENTENCE = '해를 받은 쪽만 밝아서 둥글지 않은 모양으로 보여.';
  it('여섯 행성 × 12 조합 × 확대 1/4/16 × 200/572px × 두 날: 점이면 원판·위상·둥근 모양을 말하지 않고, 위상을 그리면 위상을 말하고, 안내는 넷까지', () => {
    let dots = 0;
    let phases = 0;
    for (const when of DATES) {
      for (const body of PLANETS6) {
        const v = planetView(body, seoul, when);
        for (const e of allEquipment()) {
          for (const size of [{ width: 208, height: 208 }, { width: 580, height: 580 }]) {
            for (const zoom of [1, 4, 16] as const) {
              const f = frameOf(e, zoom, 30, NIGHT, size);
              const r = run((ctx) => drawPlanetView(ctx, f, v), f);
              const tag = `${body} ${equipmentLabel(e)} z${zoom} ${size.width} ${when.toISOString().slice(0, 10)}: ${r.texts.join(' | ')}`;
              const planetFills = r.draws.filter((c) => c.op === 'fill' && c.style.fillStyle === PLANET_COLORS[body]);
              const isPhase = r.calls.some((c) => c.op === 'ellipse');
              const isDot = planetFills.length === 1 && !isPhase && Math.abs(fullCircles(planetFills)[0].r - starRadiusPx(v.magnitude, f.limitingMag, f.radiusPx)) < 1e-9;
              if (isDot) {
                dots++;
                for (const t of r.texts) expect(t, tag).not.toMatch(/해를 받은|둥글게 다 밝아|작은 원판으로 보여\./);
              }
              if (isPhase) {
                phases++;
                expect(r.texts, tag).toContain(PHASE_SENTENCE);
              } else expect(r.texts, tag).not.toContain(PHASE_SENTENCE);
              expect(r.texts.length, tag).toBeLessThanOrEqual(4);
            }
          }
        }
      }
    }
    expect(dots).toBeGreaterThan(100);
    expect(phases).toBeGreaterThan(20);
  });

  it('보고된 경우: 수성 130mm·25mm 확대 16 572px (점 9.15px > 실제 8.71px) — 점이라고만 말한다', () => {
    const ok = allEquipment().find((e) => equipmentLabel(e) === '130mm 반사 망원경 · 25mm')!;
    const f = frameOf(ok, 16, 30, NIGHT, { width: 580, height: 580 });
    const v = sample({ body: 'mercury', angularDiameterArcsec: (8.71 / f.px(1)) * 3600, illuminatedFraction: 0.6, magnitude: -0.6 });
    expect(planetDetail(v, f.optics).disk).toBe('disk');
    const r = run((ctx) => drawPlanetView(ctx, f, v), f);
    expect(r.calls.some((c) => c.op === 'ellipse')).toBe(false);
    expect(r.result.notes).toEqual([{ text: DOT_FOR_DISK_NOTE, basis: 'assumed' }]);
  });
});

describe('전체 검토 고침 1: 토성도 하늘 밝기로 줄어든 한계 등급을 따른다', () => {
  const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
  /** 관측 화면과 같은 하늘: 해의 고도, 달의 고도, 달빛(moonWash). */
  const realSky = (when: Date): SkyState => {
    const moon = bodyState('moon', seoul, when);
    return { sunAltDeg: bodyState('sun', seoul, when).horizontal.altDeg, moonAltDeg: moon.horizontal.altDeg, moonWash: moonWash(moon.horizontal.altDeg, moon.illuminatedFraction) };
  };
  const saturnTarget = targetById('saturn')!;

  it('보고된 경우: 서울 2026-01-21 12:00(한국 시각) 낮, 맨눈·쌍안경·70AZ·20mm — 모양 없이 "하늘이 밝아서 안 보여." 하나', () => {
    const when = new Date('2026-01-21T03:00:00Z');
    const sky = realSky(when);
    const mag = bodyState('saturn', seoul, when).magnitude;
    expect(mag).toBeCloseTo(1.04, 1);
    expect(makeFrame(SIZE, opticsOf(EYE), 1, 30, sky).limitingMag).toBeCloseTo(-5.57, 1);
    for (const e of [EYE, BINO, S70_20]) {
      const f = frameOf(e, 1, 30, sky);
      expect(mag, equipmentLabel(e)).toBeGreaterThan(f.limitingMag);
      const r = run((ctx) => drawPlanet(ctx, f, { target: saturnTarget, place: seoul, when, skyStars: [] }), f);
      expect(r.draws, equipmentLabel(e)).toEqual([]);
      expect(r.result.notes, equipmentLabel(e)).toEqual([{ text: SKY_TOO_BRIGHT_NOTE, basis: 'assumed' }]);
    }
  });

  it('해가 지는 동안(해 고도 −18°~+2°): 한계 등급을 넘는 순간 모양과 안내가 함께 바뀐다', () => {
    const v = { ...saturnView(seoul, DAWN), magnitude: 1.0 };
    let hiddenSeen = 0;
    let shownSeen = 0;
    for (const e of [EYE, BINO, S70_20]) {
      for (let sun = -18; sun <= 2; sun += 0.25) {
        const f = frameOf(e, 1, 30, { sunAltDeg: sun, moonAltDeg: -30, moonWash: 0 });
        const r = run((ctx) => drawSaturnView(ctx, f, v), f);
        const tag = `${equipmentLabel(e)} | 해 ${sun}°`;
        if (v.magnitude > f.limitingMag) {
          hiddenSeen++;
          expect(r.draws, tag).toEqual([]);
          expect(r.result.notes, tag).toEqual([{ text: SKY_TOO_BRIGHT_NOTE, basis: 'assumed' }]);
        } else {
          shownSeen++;
          expect(r.draws.length, tag).toBeGreaterThan(0);
          expect(r.texts, tag).not.toContain(SKY_TOO_BRIGHT_NOTE);
          expect(r.texts[0], tag).toMatch(/^(토성은 작은 점으로 보여\.|고리가 )/);
        }
      }
    }
    expect(hiddenSeen).toBeGreaterThan(0);
    expect(shownSeen).toBeGreaterThan(0);
  });

  it('어두운 밤에는 그대로: 단계 문장으로 시작하고 모양을 그린다', () => {
    const v = { ...saturnView(seoul, DAWN), magnitude: bodyState('saturn', seoul, DAWN).magnitude };
    for (const e of [EYE, BINO, S70_20, XCEL8]) {
      const f = frameOf(e, 1, 30, NIGHT);
      const r = run((ctx) => drawSaturnView(ctx, f, v), f);
      expect(r.draws.length, equipmentLabel(e)).toBeGreaterThan(0);
      expect(r.texts, equipmentLabel(e)).not.toContain(SKY_TOO_BRIGHT_NOTE);
      expect(r.texts[0], equipmentLabel(e)).toBe(saturnDetail({ ringMajorArcsec: v.ringMajorArcsec, ringTiltDeg: v.ringTiltDeg }, f.optics).steps[0].textKo);
    }
  });

  it('장비의 한계보다 어두운 토성(가짜 등급): 맨눈은 "맨눈으로는 안 보여.", 쌍안경은 "이 장비로는 너무 어두워서 안 보여."', () => {
    const base = saturnView(seoul, DAWN);
    const fe = frameOf(EYE, 1, 30, NIGHT);
    const re = run((ctx) => drawSaturnView(ctx, fe, { ...base, magnitude: 7 }), fe);
    expect(re.draws).toEqual([]);
    expect(re.result.notes).toEqual([{ text: EYE_TOO_FAINT_NOTE, basis: 'assumed' }]);
    const fb = frameOf(BINO, 1, 30, NIGHT);
    const rb = run((ctx) => drawSaturnView(ctx, fb, { ...base, magnitude: 12 }), fb);
    expect(rb.draws).toEqual([]);
    expect(rb.result.notes).toEqual([{ text: TOO_FAINT_NOTE, basis: 'assumed' }]);
  });
});

describe('전체 검토 고침 5: 목성의 위성 — 진짜 시야 밖과 확대한 화면 밖', () => {
  it('8"·X-Cel 확대 16: 화면 밖이지만 진짜 시야 안이면 "위성 ○○는 확대한 화면 밖에 있어.", 진짜 시야 밖이면 "위성 ○○는 시야 밖에 있어."', () => {
    const f = frameOf(XCEL8, 16);
    const screen = (f.shownFieldDeg * 3600) / 2;
    const field = (f.optics.trueFovDeg * 3600) / 2;
    const moons: JupiterMoon[] = [
      { id: 'ganymede', sepArcsec: screen + 30, paDeg: 80, state: 'visible' },
      { id: 'callisto', sepArcsec: field + 100, paDeg: 260, state: 'visible' },
    ];
    const r = run((ctx) => drawPlanetView(ctx, f, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons })), f);
    expect(fullCircles(r.draws).filter((c) => c.fillStyle === MOON_COLOR)).toHaveLength(0);
    expect(r.result.notes).toContainEqual({ text: '위성 가니메데는 확대한 화면 밖에 있어.', basis: 'calculated' });
    expect(r.result.notes).toContainEqual({ text: '위성 칼리스토는 시야 밖에 있어.', basis: 'calculated' });
    expect(moonsOffScreenNote(['가니메데'])).toBe('위성 가니메데는 확대한 화면 밖에 있어.');
    // 확대 1 에서는 가니메데가 화면 안이라 그린다
    const f1 = frameOf(XCEL8, 1);
    const r1 = run((ctx) => drawPlanetView(ctx, f1, sample({ body: 'jupiter', angularDiameterArcsec: 45, moons })), f1);
    expect(r1.texts).not.toContain('위성 가니메데는 확대한 화면 밖에 있어.');
    expect(r1.texts).toContain('위성 칼리스토는 시야 밖에 있어.');
  });
});
