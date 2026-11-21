// 구상성단, 성운, 은하 그리기 시험 (작업 16). 기대값은 이 파일 안에서 따로 적은 식으로 구한다(그리는 쪽의 도우미를 부르지 않는다).
import { afterEach, describe, expect, it, vi } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import type { Star } from '../data/load';
import { PLACES } from '../data/places';
import { allEquipment, equipmentLabel, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { TARGETS, targetById, type Target } from '../targets/targets';
import { drawCluster } from './draw-cluster';
import { drawFuzzy, layerAlphas, profileFor } from './draw-fuzzy';
import { DOT_ENLARGED_NOTE } from './draw-saturn';
import { createFakeContext, type Call } from './fake-context';
import { starsInView } from './field-stars';
import { DRAWERS, drawFrameBackground, makeFrame, ZOOM_HINT, type DrawInput, type ObserveFrame, type SkyState, type Zoom } from './frame';
import { starRadiusPx } from './star-dot';

const seoul = PLACES.find((p) => p.id === 'seoul')!;
const WHEN = new Date('2026-12-01T14:00:00Z');
const NIGHT: SkyState = { sunAltDeg: -40, moonAltDeg: -30, moonWash: 0 };
const MOONLIT: SkyState = { sunAltDeg: -40, moonAltDeg: 40, moonWash: 0.8 };
const TWILIGHT: SkyState = { sunAltDeg: -6, moonAltDeg: -30, moonWash: 0 };
const DAY: SkyState = { sunAltDeg: 5, moonAltDeg: -30, moonWash: 0 };
const SMALL = { width: 208, height: 208 }; // 관측창 반지름 100
const BIG = { width: 580, height: 580 }; // 관측창 반지름 286
const ZOOMS: Zoom[] = [1, 4, 16];
const COMBOS = allEquipment().map((e) => ({ e, label: equipmentLabel(e) }));
const FUZZY = TARGETS.filter((t) => t.kind === 'globular' || t.kind === 'nebula' || t.kind === 'galaxy');

const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const T8_X: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
const T8_25: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' };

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
const input = (t: Target): DrawInput => ({ target: t, place: seoul, when: WHEN, skyStars: SKY });
const frameOf = (e: Equipment, zoom: Zoom, zenith = 37, size = SMALL, state = NIGHT): ObserveFrame => makeFrame(size, opticsOf(e), zoom, zenith, state);
const need = (id: string): Target => {
  const t = targetById(id);
  if (!t) throw new Error(id);
  return t;
};

/** 진짜 화면과 같은 순서: save → 바탕(자르기) → 그리기 → restore. */
function run(t: Target, frame: ObserveFrame) {
  const { ctx, log } = createFakeContext();
  ctx.save();
  drawFrameBackground(ctx, frame);
  const before = log.calls.length;
  const result = drawFuzzy(ctx, frame, input(t));
  ctx.restore();
  const calls = log.calls.slice(before);
  return { result, calls, log, texts: result.notes.map((n) => n.text) };
}

interface Layer { cx: number; cy: number; rx: number; ry: number; rotation: number; alpha: number; fillStyle: string; clip: boolean; index: number }
/** 얼룩의 조각: 타원으로 채운 것(별은 호다). */
function layersOf(calls: Call[]): Layer[] {
  const out: Layer[] = [];
  calls.forEach((c, index) => {
    if (c.op !== 'fill') return;
    for (const s of c.shapes) if (s.type === 'ellipse') out.push({ cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry, rotation: s.rotation, alpha: c.style.globalAlpha, fillStyle: c.style.fillStyle, clip: c.clipActive, index });
  });
  return out;
}
function starFills(calls: Call[]) {
  const out: { cx: number; cy: number; r: number; alpha: number; index: number }[] = [];
  calls.forEach((c, index) => {
    if (c.op !== 'fill') return;
    for (const s of c.shapes) if (s.type === 'arc' && s.full) out.push({ cx: s.cx, cy: s.cy, r: s.r, alpha: c.style.globalAlpha, index });
  });
  return out;
}
const rgbOf = (style: string) => {
  const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(style);
  if (!m) throw new Error(style);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};

// ---- 기대값: 이 파일 안에서 따로 적은 식
const DEG = Math.PI / 180;
const EYE_PUPIL = 7;
function tierOf(mag: number | null, limit: number): 'none' | 'faint' | 'clear' | 'unknown' {
  if (mag === null) return 'unknown';
  return mag > limit - 1 ? 'none' : mag <= limit - 4 ? 'clear' : 'faint';
}
function opacityOf(tier: string, f: ObserveFrame): number {
  if (tier === 'none') return 0;
  const pupil = 0.35 + 0.65 * Math.min(1, f.optics.apertureMm / f.optics.magnification / EYE_PUPIL);
  return Math.min(0.6, 0.6 * pupil * (tier === 'clear' ? 1 : 0.5) * (1 - f.skyBrightness));
}
/** 긴 축의 화면 각도(위에서 시계 방향). 방향각 PA, 시차각 q. 바로 선 상: q − PA, 좌우 뒤집힌 상: PA − q, 180° 돌린 상: q − PA + 180. */
function screenAxisDeg(pa: number, q: number, orientation: string): number {
  if (orientation === 'mirrored') return pa - q;
  if (orientation === 'rotated180') return q - pa + 180;
  return q - pa;
}
/** 타원의 긴 축이 가로에서 시계 방향으로 얼마나 기울었나(캔버스의 rotation). 위로 향한 축(θ = 0)은 −90°. */
const rotationOfAxis = (thetaDeg: number) => thetaDeg - 90;
const mod180 = (a: number) => ((a % 180) + 180) % 180;
const near180 = (a: number, b: number) => Math.min(mod180(a - b), 180 - mod180(a - b));

/**
 * 겹의 표(이 파일에서 따로 적은 식). 겹 수 N, 지수 p. i = 0 이 가장 바깥.
 * 반지름 비율 r_i = (N − i) ÷ N, 그 겹까지 쌓인 진하기(opacity 에 대한 비율) = (1 − r_(i+1))^p, r_N = 0 이라 가장 안쪽이 1.
 * (1 − r_(i+1)) = (i + 1) ÷ N 이다. N 은 화면에서 긴 반지름(CSS px) ÷ 2 를 반올림해 [최소, 64] 로 자른 값이다(최소: 구상성단 40, 성운·은하 24).
 * 프레임이 dpr 을 알려 주지 않아 기기 픽셀 ÷ 3 대신 CSS px ÷ 2 를 쓴다.
 */
const PROFILE_P = { globular: 2.2, extended: 1.3 } as const;
const N_MIN = { globular: 40, extended: 24 } as const;
const N_MAX = 64;
const layerCount = (kind: 'globular' | 'extended', semiMajorPx: number) => Math.min(N_MAX, Math.max(N_MIN[kind], Math.round(semiMajorPx / 2)));
const radiusFraction = (n: number, i: number) => (n - i) / n;
const cumulativeShare = (n: number, p: number, i: number) => ((i + 1) / n) ** p;

/** R16 의 안내(전체 검토 고침 3). 둘레의 별을 그리는 화면에서 한계 등급이 자료의 등급(주변 별이 있으면 8, 없으면 6.5)보다 깊을 때 마지막 줄. */
const R16 = (mag: number) => `이 화면의 별은 ${mag}등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.`;
const R16_RE = /^이 화면의 별은 .+등급까지만 들어 있어\. 진짜 하늘에는 더 어두운 별이 많아\.$/;
const r16Expected = (t: Target, f: ObserveFrame): string | null => {
  const complete = t.field ? t.field.completeToMag : 6.5;
  return f.limitingMag > complete ? R16(complete) : null;
};
const T = {
  none: { inst: '이 장비로는 보이지 않아.', sky: '하늘이 밝아서 안 보여.' },
  unknown: '이 대상은 밝기 자료가 없어서 흐리게 그렸어.',
  point: '작은 점처럼 보여.',
  fits: '시야에 다 들어와.',
  larger: '시야보다 커서 일부만 보여.',
  muchLarger: '시야보다 훨씬 커서 가운데만 보여.',
  largerScreen: '확대한 화면보다 커서 일부만 보여.',
  grey: '사진과 달리 눈으로는 회색으로 보여.',
  blue: '밝기는 파란빛 기준의 값이야.',
  noOri: '방향 자료가 없어서 가로로 그렸어.',
  r19: '큰 망원경으로는 가장자리의 별이 낱낱이 보이기 시작해. 이 화면에는 그 별들의 자료가 없어서 그리지 않았어.',
};

interface Expected {
  tier: string;
  opacity: number;
  shape: 'none' | 'dot' | 'patch';
  majorPx: number;
  minorPx: number;
  notes: string[];
}
function expectedFor(t: Target, f: ObserveFrame): Expected {
  const limit = f.limitingMag;
  const tier = tierOf(t.mag, limit);
  const opacity = opacityOf(tier, f);
  const sz = t.sizeArcmin!;
  const majorPx = ((sz.major / 60) / f.shownFieldDeg) * 2 * f.radiusPx;
  const minorPx = sz.minor === null ? majorPx : ((sz.minor / 60) / f.shownFieldDeg) * 2 * f.radiusPx;
  if (tier === 'none') {
    const instrumentShows = tierOf(t.mag, f.optics.limitingMag) !== 'none';
    const notice = r16Expected(t, f);
    return { tier, opacity, shape: 'none', majorPx, minorPx, notes: [instrumentShows ? T.none.sky : T.none.inst, ...(notice ? [notice] : [])] };
  }
  const pointLike = sz.major * 60 < f.optics.smallestDetailArcsec;
  const dot = pointLike || majorPx < 2;
  const notes: string[] = [];
  if (tier === 'unknown') notes.push(T.unknown);
  if (pointLike) notes.push(T.point);
  // 시야 = 장비의 진짜 시야. 1.5배를 넘으면 "훨씬", 진짜 시야에는 들고 확대한 화면만 넘으면 화면의 문장(전체 검토 고침 5·6)
  else if (!dot) {
    const m = sz.major / 60;
    const fov = f.optics.trueFovDeg;
    notes.push(m <= f.shownFieldDeg ? T.fits : m <= fov ? T.largerScreen : m > 1.5 * fov ? T.muchLarger : T.larger);
  }
  if (t.kind === 'nebula' || t.kind === 'galaxy') notes.push(T.grey);
  if (t.magBand === 'B') notes.push(T.blue);
  if (!dot && sz.minor !== null && sz.minor !== sz.major && sz.paDeg === null) notes.push(T.noOri);
  if (t.kind === 'globular' && f.optics.apertureMm >= 100 && f.optics.magnification >= 100) notes.push(T.r19);
  if (dot) {
    if (!pointLike && f.zoom < 16) notes.push(ZOOM_HINT);
    else if (majorPx < 2) notes.push(DOT_ENLARGED_NOTE);
  }
  const notice = r16Expected(t, f);
  if (notice) notes.push(notice);
  return { tier, opacity, shape: dot ? 'dot' : 'patch', majorPx, minorPx, notes };
}

const hits = new Map<string, number>();
const hit = (k: string) => hits.set(k, (hits.get(k) ?? 0) + 1);

/** 한 장면의 모든 성질을 따로 적은 기대와 견준다. */
function expectScene(t: Target, f: ObserveFrame, tag: string): { drawnMajorPx: number } {
  const r = run(t, f);
  const want = expectedFor(t, f);
  const layers = layersOf(r.calls);
  const stars = starFills(r.calls);

  // 공통: 자르기 안, 관측창 밖으로 안 나감, 그림자 없음, 같은 안내가 둘 아님, 근거
  expect(r.calls.filter((c) => c.draw).every((c) => c.clipActive), `${tag}: 자르기`).toBe(true);
  expect(r.log.drawnOutside(f.cx, f.cy, f.radiusPx), `${tag}: 관측창 밖`).toEqual([]);
  expect(r.calls.every((c) => c.style.shadowBlur === 0), `${tag}: shadowBlur`).toBe(true);
  expect(new Set(r.texts).size, `${tag}: 같은 안내가 둘`).toBe(r.texts.length);
  for (const n of r.result.notes) expect(n.basis !== undefined || n.text === ZOOM_HINT, `${tag}: 근거 없는 안내 ${n.text}`).toBe(true);
  expect(r.texts, `${tag}: 안내`).toEqual(want.notes);
  for (const n of r.result.notes) if (n.text !== ZOOM_HINT && !/시야에 다 들어와|시야보다 (훨씬 )?커서|확대한 화면보다 커서/.test(n.text)) expect(n.basis, `${tag}: ${n.text}`).toBe(R16_RE.test(n.text) ? 'cited' : 'assumed');
  expect(r.texts.length, `${tag}: 안내는 다섯 줄까지`).toBeLessThanOrEqual(5);

  // 주변의 별: starsInView 와 같고, 얼룩보다 나중에, 투명하지 않게
  const expectedStars = starsInView(input(t), t.position!, f);
  expect(stars.length, `${tag}: 별의 수`).toBe(expectedStars.length);
  for (const s of stars) expect(s.alpha, `${tag}: 별은 투명하지 않다`).toBe(1);
  for (const s of expectedStars) {
    const x = f.cx + f.px(s.x);
    const y = f.cy + f.px(s.y);
    const rr = starRadiusPx(s.mag, f.limitingMag, f.radiusPx);
    expect(stars.some((d) => Math.hypot(d.cx - x, d.cy - y) < 0.05 && Math.abs(d.r - rr) < 1e-6), `${tag}: 별 자리`).toBe(true);
  }
  if (layers.length > 0 && stars.length > 0) expect(Math.max(...layers.map((l) => l.index)) < Math.min(...stars.map((s) => s.index)), `${tag}: 별은 얼룩 위`).toBe(true);

  hit(`tier:${want.tier}`);
  if (want.shape === 'none') {
    expect(layers, `${tag}: none 에는 얼룩이 없다`).toEqual([]);
    hit('shape:none');
    if (stars.length > 0) hit('none-with-stars');
    return { drawnMajorPx: 0 };
  }

  // 얼룩: 회색, 같은 중심, 같은 비율과 방향
  const kind = t.kind === 'globular' ? 'globular' : 'extended';
  const spec = { n: layerCount(kind, want.majorPx / 2), p: PROFILE_P[kind] };
  const R = f.radiusPx;
  const sz0 = t.sizeArcmin!;
  // 관측창을 통째로 덮는 겹(짧은 반지름 ≥ 관측창 반지름)은 한 번의 원으로 접어 그린다: 마지막으로 덮는 겹 m 까지.
  let m = -1;
  if (want.shape === 'patch') for (let i = 0; i < spec.n; i++) if ((want.minorPx / 2) * radiusFraction(spec.n, i) >= R) m = i;
  const n = want.shape === 'dot' ? 1 : (m >= 0 ? 1 : 0) + (spec.n - 1 - m);
  expect(layers.length, `${tag}: 조각의 수`).toBe(n);
  for (const l of layers) {
    const [rr, gg, bb] = rgbOf(l.fillStyle);
    expect(Math.max(rr, gg, bb) - Math.min(rr, gg, bb), `${tag}: 회색`).toBeLessThanOrEqual(5);
    expect(l.clip).toBe(true);
    expect(Math.hypot(l.cx - f.cx, l.cy - f.cy), `${tag}: 같은 중심`).toBeLessThan(1e-9);
    expect(l.alpha).toBeGreaterThan(0);
    expect(l.alpha).toBeLessThan(1);
    expect(Math.max(l.rx, l.ry), `${tag}: 큰 타원을 캔버스에 보내지 않는다`).toBeLessThanOrEqual(8 * R + 1e-6);
  }
  // 칸마다 쌓인 진하기(덮어 그리기 규칙): 1 − Π(1 − a)
  let keep = 1;
  const accumulated = layers.map((l) => (keep *= 1 - l.alpha, 1 - keep));
  const centre = accumulated[accumulated.length - 1];
  expect(Math.abs(centre - want.opacity), `${tag}: 가운데의 진하기 ±0.002`).toBeLessThanOrEqual(0.002);
  expect(centre, `${tag}: 가운데의 진하기는 0.6 을 넘지 않는다`).toBeLessThanOrEqual(0.6 + 1e-9);
  for (let i = 1; i < accumulated.length; i++) expect(accumulated[i], `${tag}: 안쪽일수록 진하다`).toBeGreaterThan(accumulated[i - 1]);

  if (want.shape === 'dot') {
    hit('shape:dot');
    const drawn = 2 * layers[0].rx;
    const pointLike = sz0.major * 60 < f.optics.smallestDetailArcsec;
    // 점: 지름 max(2px, 실제 크기)(작은 점처럼 보이는 것) 또는 2px
    expect(layers[0].rx).toBeCloseTo(layers[0].ry, 9);
    expect(drawn, `${tag}: 점의 지름`).toBeCloseTo(pointLike ? Math.max(2, want.majorPx) : 2, 6);
    // 점에 대한 안내는 둘 이하(둘레의 별에 대한 R16 안내는 세지 않는다)
    if (!pointLike) expect(r.texts.filter((x) => !R16_RE.test(x)).length, `${tag}: 점에는 안내가 둘 이하`).toBeLessThanOrEqual(2);
    expect(r.texts.includes(T.fits), `${tag}: 점에는 "시야에 다 들어와."가 없다`).toBe(false);
    return { drawnMajorPx: drawn };
  }
  hit('shape:patch');
  hit(t.kind === 'globular' ? 'patch:globular' : 'patch:extended');
  if (m >= 0) hit('folded');
  // 접힌 원은 관측창과 같은 크기의 원이다
  if (m >= 0) {
    expect(layers[0].rx, `${tag}: 접힌 원`).toBeCloseTo(R, 9);
    expect(layers[0].ry).toBeCloseTo(R, 9);
  }
  const first = m >= 0 ? 1 : 0; // 접히지 않은 첫 겹의 칸
  const idxOf = (k: number) => (k < first ? m : k - first + m + 1);
  layers.forEach((l, k) => {
    const i = idxOf(k);
    expect(accumulated[k] / want.opacity, `${tag}: 쌓인 진하기 ${i}`).toBeCloseTo(cumulativeShare(spec.n, spec.p, i), 6);
    if (k < first) return;
    expect(l.rx, `${tag}: 긴 반지름 ${i}`).toBeCloseTo((want.majorPx / 2) * radiusFraction(spec.n, i), 6);
    expect(l.ry, `${tag}: 짧은 반지름 ${i}`).toBeCloseTo((want.minorPx / 2) * radiusFraction(spec.n, i), 6);
    expect(l.rotation, `${tag}: 같은 방향`).toBeCloseTo(layers[first].rotation, 9);
  });
  if (m < 0) {
    expect(2 * layers[0].rx, `${tag}: 바깥 지름 = frame.px(긴 축)`).toBeCloseTo(f.px(sz0.major / 60), 6);
    expect(2 * layers[0].ry, `${tag}: 짧은 축`).toBeCloseTo(f.px((sz0.minor ?? sz0.major) / 60), 6);
  }
  // 방향: 타원일 때만(원에는 방향이 없다). 방향각이 없으면 가로.
  const sz = sz0;
  if (sz.minor !== null && sz.minor !== sz.major) {
    if (first < layers.length) {
      const theta = sz.paDeg === null ? 90 : screenAxisDeg(sz.paDeg, f.zenithAngleDeg, f.optics.orientation);
      expect(near180(layers[first].rotation / DEG, rotationOfAxis(theta)), `${tag}: 긴 축의 방향`).toBeLessThan(1e-6);
      hit(sz.paDeg === null ? 'ellipse:horizontal' : 'ellipse:pa');
    }
  } else hit('circle');
  if (sz.major / 60 > f.optics.trueFovDeg * 1.5) hit('muchLarger');
  else if (sz.major / 60 > f.optics.trueFovDeg) hit('larger');
  else if (sz.major / 60 > f.shownFieldDeg) hit('largerScreen');
  else hit('fits');
  return { drawnMajorPx: want.majorPx };
}

describe('구상성단, 성운, 은하 그리기', () => {
  afterEach(() => vi.restoreAllMocks());

  it('DRAWERS 에 일곱 종류가 모두 있고, 구상성단·성운·은하는 drawFuzzy 다', () => {
    for (const k of ['moon', 'planet', 'double', 'openCluster', 'globular', 'nebula', 'galaxy'] as const) expect(typeof DRAWERS[k], k).toBe('function');
    expect(Object.keys(DRAWERS).sort()).toEqual(['double', 'galaxy', 'globular', 'moon', 'nebula', 'openCluster', 'planet']);
    for (const k of ['globular', 'nebula', 'galaxy'] as const) expect(DRAWERS[k]).toBe(drawFuzzy);
  });

  it('자료: 열한 대상이 모두 있고 방향각·짧은 축이 없는 것은 없는 그대로다', () => {
    expect(FUZZY.length).toBe(11);
    expect(need('m13').sizeArcmin).toMatchObject({ minor: null, paDeg: null });
    expect(need('orion-nebula').sizeArcmin).toMatchObject({ major: 90, minor: 60, paDeg: null });
    expect(need('carina-nebula')).toMatchObject({ magBand: 'B' });
  });

  it('안드로메다 은하의 긴 축: 방향각 35°, 천정각 0 에서 바로 선 상은 왼쪽 위에서 오른쪽 아래로(캔버스 회전 55°), 좌우 뒤집힌 상은 125°', () => {
    const and = need('andromeda');
    // 북이 위, 동이 왼쪽: 북동(35°)은 왼쪽 위. 선은 왼쪽 위에서 오른쪽 아래로 간다.
    const eye = frameOf(EYE, 1, 0);
    const l = layersOf(run(and, eye).calls).at(-1)!;
    expect(mod180(l.rotation / DEG)).toBeCloseTo(55, 6);
    const sct = frameOf({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' }, 1, 0); // 좌우 뒤집힌 상
    expect(sct.optics.orientation).toBe('mirrored');
    expect(mod180(layersOf(run(and, sct).calls).at(-1)!.rotation / DEG)).toBeCloseTo(125, 6);
    const newt = frameOf({ kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' }, 1, 0); // 180° 돌린 상
    expect(newt.optics.orientation).toBe('rotated180');
    expect(mod180(layersOf(run(and, newt).calls).at(-1)!.rotation / DEG)).toBeCloseTo(55, 6);
    // 천정각이 있으면 장이 돌아간다: 천정각 +20° 면 축은 20° 더 왼쪽으로 기운다(바로 선 상: θ = q − PA)
    expect(mod180(layersOf(run(and, frameOf(EYE, 1, 20)).calls).at(-1)!.rotation / DEG)).toBeCloseTo(mod180(55 + 20), 6);
  });

  it('방향각이 없고 짧은 축이 있는 성운(오리온·석호)은 가로로 긴 타원이고 안내가 있다. 카리나(120×120)와 구상성단은 원이고 그 안내가 없다', () => {
    for (const id of ['orion-nebula', 'lagoon-nebula']) {
      const f = frameOf(BINO, 1, 77);
      const r = run(need(id), f);
      const l = layersOf(r.calls)[0];
      expect(l.rotation).toBeCloseTo(0, 9);
      expect(l.rx).toBeGreaterThan(l.ry);
      expect(r.texts).toContain(T.noOri);
    }
    for (const id of ['carina-nebula', 'm13', 'omega-centauri', '47-tucanae']) {
      const f = frameOf(BINO, 1, 77);
      const r = run(need(id), f);
      const l = layersOf(r.calls)[0];
      expect(l.rx, id).toBeCloseTo(l.ry, 9);
      expect(r.texts, id).not.toContain(T.noOri);
    }
  });

  it('고리성운을 쌍안경으로 보면 점이 아닌 아주 작은 얼룩이고, 2px 이 안 되면 ZOOM_HINT 가 있다', () => {
    const ring = need('ring-nebula');
    const f1 = frameOf(BINO, 1);
    const r1 = run(ring, f1);
    const l1 = layersOf(r1.calls);
    expect(l1.length).toBe(1); // 2px 이 안 돼서 점
    expect(2 * l1[0].rx).toBeCloseTo(2, 9);
    expect(r1.texts).toEqual([T.grey, ZOOM_HINT, R16(8)]); // 점에는 "시야에 다 들어와."가 없다. 마지막은 둘레의 별의 R16 안내
    expect(r1.texts).toContain(ZOOM_HINT);
    expect(r1.texts).not.toContain(T.point);
    const f16 = frameOf(BINO, 16);
    const r16 = run(ring, f16);
    const l16 = layersOf(r16.calls);
    expect(l16.length).toBe(24); // 지름 10px 의 얼룩: 최소 24겹
    expect(2 * l16[0].rx).toBeCloseTo(f16.px(76.2 / 3600), 6);
    expect(r16.texts).not.toContain(ZOOM_HINT);
  });

  it('안드로메다 은하를 8"·X-Cel 로 보면 시야보다 커서 가운데만 보인다는 안내가 있고, 바깥 타원은 관측창 밖으로 크게 나가 잘린다', () => {
    const f = frameOf(T8_X, 1, 10);
    const r = run(need('andromeda'), f);
    expect(r.texts).toContain(T.muchLarger);
    const l = layersOf(r.calls);
    expect(l[0].rx).toBeCloseTo(f.radiusPx, 9); // 관측창을 덮는 바깥 겹들은 한 번의 원으로 접힌다
    for (const x of l) expect(Math.max(x.rx, x.ry)).toBeLessThanOrEqual(8 * f.radiusPx);
    expect(r.log.drawnOutside(f.cx, f.cy, f.radiusPx)).toEqual([]);
  });

  it('맨눈: 안드로메다와 대마젤란은 그려지고 M13, M57, M81 은 얼룩이 없다. 둘레의 별은 그대로 그린다', () => {
    const f = frameOf(EYE, 1, 0);
    for (const id of ['andromeda', 'lmc']) expect(layersOf(run(need(id), f).calls).length, id).toBeGreaterThan(0);
    for (const id of ['m13', 'ring-nebula', 'm81']) {
      const r = run(need(id), f);
      expect(layersOf(r.calls), id).toEqual([]);
      expect(r.texts, id).toEqual([T.none.inst]);
    }
    const r = run(need('m13'), f);
    expect(starFills(r.calls).length).toBe(starsInView(input(need('m13')), need('m13').position!, f).length);
    expect(starFills(r.calls).length).toBeGreaterThan(0);
  });

  it('하늘이 밝으면 장비로는 보이는데 하늘이 가린 대상은 "하늘이 밝아서 안 보여."', () => {
    const f = frameOf(EYE, 1, 0, SMALL, TWILIGHT);
    const r = run(need('andromeda'), f);
    expect(f.optics.limitingMag).toBe(6.5);
    expect(r.texts).toEqual([T.none.sky]);
    expect(layersOf(r.calls)).toEqual([]);
  });

  it('밝기 자료가 없는 대상(가짜)은 흐리게 그리고 그 안내를 한다', () => {
    const t: Target = { ...need('orion-nebula'), mag: null, magBand: null };
    const f = frameOf(T8_25, 1, 0);
    const r = run(t, f);
    expect(r.texts[0]).toBe(T.unknown);
    const l = layersOf(r.calls);
    expect(l.length).toBeGreaterThan(1);
    expect(l.length).toBeLessThanOrEqual(64);
    let keep = 1;
    for (const x of l) keep *= 1 - x.alpha;
    expect(1 - keep).toBeCloseTo(opacityOf('unknown', f), 3);
  });

  it('점: 작은 점처럼 보이는 대상(가짜: 고리성운이 맨눈에서 3등급)은 점으로, 크기가 작아질수록 점의 지름이 줄지 않는다', () => {
    const t: Target = { ...need('ring-nebula'), mag: 3 };
    const sizes: number[] = [];
    for (const zoom of ZOOMS) {
      const f = frameOf(EYE, zoom);
      const r = run(t, f);
      const l = layersOf(r.calls);
      expect(l.length).toBe(1);
      expect(r.texts).toContain(T.point);
      expect(r.texts).not.toContain(ZOOM_HINT); // 점처럼 보이는 것은 확대해도 낫지 않는다
      sizes.push(2 * l[0].rx);
      expect(2 * l[0].rx).toBeCloseTo(Math.max(2, f.px(76.2 / 3600)), 9);
      expect(r.texts.includes(DOT_ENLARGED_NOTE)).toBe(f.px(76.2 / 3600) < 2); // 실제 크기가 2px 이 안 되면 "크게 그렸어"
    }
    expect(sizes[1]).toBeGreaterThanOrEqual(sizes[0]);
    expect(sizes[2]).toBeGreaterThanOrEqual(sizes[1]);
  });

  it('아주 작은 대상(가짜, 1″): 8"·X-Cel 에서 확대 1·4 는 점과 ZOOM_HINT, 확대 16 은 점과 "점은 실제 크기보다 크게 그렸어."', () => {
    const tiny: Target = { ...need('ring-nebula'), mag: 3, sizeArcmin: { major: 1 / 60, minor: null, paDeg: null, basis: 'cited' } };
    for (const zoom of ZOOMS) {
      const f = frameOf(T8_X, zoom);
      expect(f.optics.smallestDetailArcsec).toBeLessThan(1);
      const r = run(tiny, f);
      expect(layersOf(r.calls).length).toBe(1);
      expect(2 * layersOf(r.calls)[0].rx).toBeCloseTo(2, 9);
      if (zoom < 16) {
        expect(r.texts).toContain(ZOOM_HINT);
        expect(r.texts).not.toContain(DOT_ENLARGED_NOTE);
      } else {
        expect(r.texts).toContain(DOT_ENLARGED_NOTE);
        expect(r.texts).not.toContain(ZOOM_HINT);
      }
    }
  });

  it('확대해도 그린 크기는 작아지지 않는다: 열한 대상 × 12가지 장비 × 확대 1·4·16 × 관측창 2가지, 그리고 점에서 얼룩으로 넘어가는 가짜 대상', () => {
    const tinyOnes: Target[] = [0.25, 0.5, 1 / 60].map((major) => ({ ...need('ring-nebula'), id: `tiny-${major}`, mag: 3, sizeArcmin: { major, minor: null, paDeg: null, basis: 'cited' as const } }));
    let checked = 0;
    for (const size of [SMALL, BIG]) {
      for (const { e, label } of COMBOS) {
        for (const t of [...FUZZY, ...tinyOnes]) {
          const drawn = ZOOMS.map((zoom) => {
            const f = frameOf(e, zoom, 37, size);
            const l = layersOf(run(t, f).calls);
            return l.length === 0 ? 0 : Math.min(2 * l[0].rx, 2 * f.radiusPx); // 관측창보다 큰 부분은 잘리므로 보이는 크기는 지름까지
          });
          expect(drawn[1], `${t.id} | ${label} | ${size.width}`).toBeGreaterThanOrEqual(drawn[0] - 1e-9);
          expect(drawn[2], `${t.id} | ${label} | ${size.width}`).toBeGreaterThanOrEqual(drawn[1] - 1e-9);
          checked++;
        }
      }
    }
    expect(checked).toBe(2 * 12 * (11 + 3));
  }, 60000);

  describe('겹의 표: 부드러운 윤곽(고리가 보이지 않는다)', () => {
    const OPACITIES = [0.6, 0.4456, 0.2948, 0.1, 0.02];
    for (const [name, kind] of [['구상성단', 'globular'], ['성운·은하', 'extended']] as const) {
      const p = PROFILE_P[kind];
      for (const n of [N_MIN[kind], 48, 64]) {
        const profile = profileFor(kind, 2 * n);
        it(`${name}, N = ${n}: ${n}겹, 반지름 (N−i)/N, 쌓인 진하기 ((i+1)/N)^${p}`, () => {
          expect(profile.radius.length).toBe(n);
          expect(profile.cumulative.length).toBe(n);
          profile.radius.forEach((r, i) => expect(r).toBeCloseTo(radiusFraction(n, i), 12));
          profile.cumulative.forEach((c, i) => expect(c).toBeCloseTo(cumulativeShare(n, p, i), 12));
          expect(profile.cumulative[n - 1]).toBe(1);
        });
        it(`${name}, N = ${n}: opacity 0.6 에서 식으로 구한 가장 큰 차이와 그린 차이(바깥 가장자리 포함)가 0.035 이하, 단조 증가`, () => {
          // 식: 가운데의 차이가 가장 크다(p > 1 이라 볼록)
          const byFormula = 0.6 * Math.max(...Array.from({ length: n }, (_, i) => cumulativeShare(n, p, i) - (i === 0 ? 0 : cumulativeShare(n, p, i - 1))));
          expect(byFormula).toBeLessThanOrEqual(0.035);
          let keep = 1;
          let before = 0;
          let worst = 0;
          for (const x of layerAlphas(profile, 0.6)) {
            keep *= 1 - x;
            const acc = 1 - keep;
            expect(acc).toBeGreaterThan(before);
            worst = Math.max(worst, acc - before);
            before = acc;
          }
          expect(worst).toBeCloseTo(byFormula, 9);
          expect(worst).toBeLessThanOrEqual(0.035);
        });
        it(`${name}, N = ${n}: 가운데의 진하기가 opacity ${OPACITIES.join(', ')} 에서 ±0.002 안, 쌓인 진하기는 식 그대로`, () => {
          for (const op of OPACITIES) {
            let keep = 1;
            layerAlphas(profile, op).forEach((x, i) => {
              keep *= 1 - x;
              expect(1 - keep, `${op} 겹 ${i}`).toBeCloseTo(cumulativeShare(n, p, i) * op, 9);
            });
            expect(Math.abs(1 - keep - op)).toBeLessThanOrEqual(0.002);
          }
        });
      }
    }
    it('겹 수는 화면 크기를 따른다: 구상성단 40 이상, 성운·은하 24 이상, 긴 반지름 ÷ 2 (64 까지)', () => {
      expect(profileFor('globular', 10).radius.length).toBe(40);
      expect(profileFor('globular', 100).radius.length).toBe(50);
      expect(profileFor('globular', 5000).radius.length).toBe(64);
      expect(profileFor('extended', 20).radius.length).toBe(24);
      expect(profileFor('extended', 60).radius.length).toBe(30);
      expect(profileFor('extended', 500).radius.length).toBe(64);
    });
    it('구상성단이 은하보다 뚜렷이 가운데로 모인다: 쌓인 진하기가 절반이 되는 반지름이 구상성단 0.30 이하, 은하 0.40 이상', () => {
      const half = (kind: 'globular' | 'extended') => {
        const pr = profileFor(kind, 128); // N = 64
        const n = pr.radius.length;
        // 점 (반지름 r_(i+1), 쌓인 진하기 cum_i) 사이를 직선으로 이어 0.5 가 되는 반지름
        for (let i = 0; i < n - 1; i++) {
          const x0 = radiusFraction(n, i + 1);
          const x1 = radiusFraction(n, i + 2);
          const y0 = cumulativeShare(n, PROFILE_P[kind], i);
          const y1 = cumulativeShare(n, PROFILE_P[kind], i + 1);
          if (y0 <= 0.5 && y1 >= 0.5) return x0 + ((x1 - x0) * (0.5 - y0)) / (y1 - y0);
        }
        return NaN;
      };
      expect(half('globular')).toBeLessThanOrEqual(0.3);
      expect(half('extended')).toBeGreaterThanOrEqual(0.4);
    });
  });

  it('겹이 관측창을 통째로 덮을 때(대마젤란은하, 125mm·X-Cel, 확대 16, 572px)는 큰 타원을 캔버스에 보내지 않고 같은 진하기를 한 번의 원으로 그린다', () => {
    const e: Equipment = { kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'xcel-lx-9mm' };
    const f = frameOf(e, 16, 37, BIG);
    const lmc = need('lmc');
    expect((lmc.sizeArcmin!.major / 60 / f.shownFieldDeg) * 2 * f.radiusPx).toBeGreaterThan(100000); // 접지 않으면 반지름 10만 px 넘는 타원
    const r = run(lmc, f);
    const l = layersOf(r.calls);
    for (const x of l) expect(Math.max(x.rx, x.ry)).toBeLessThanOrEqual(8 * f.radiusPx);
    expect(l.length).toBeLessThan(64);
    let keep = 1;
    for (const x of l) keep *= 1 - x.alpha;
    expect(Math.abs(1 - keep - opacityOf('clear', f))).toBeLessThanOrEqual(0.002);
    expect(r.log.drawnOutside(f.cx, f.cy, f.radiusPx)).toEqual([]);
  });

  it('비용: 시야보다 큰 얼룩(572px 관측창)에서 캔버스 호출 수가 적다 — 안드로메다 8"·25mm 확대 1, 대마젤란은하 맨눈 확대 1', () => {
    const counts: Record<string, number> = {};
    for (const [id, e] of [['andromeda', T8_25], ['lmc', EYE]] as const) {
      const f = frameOf(e, 1, 37, BIG);
      const { ctx, log } = createFakeContext();
      ctx.save();
      drawFrameBackground(ctx, f);
      const before = log.calls.length;
      drawFuzzy(ctx, f, { ...input(need(id)), skyStars: [] }); // 별을 빼고 얼룩만 센다
      const calls = log.calls.slice(before);
      counts[id] = calls.length;
      expect(calls.length, id).toBeLessThanOrEqual(3 * 64 + 8); // 겹마다 beginPath, ellipse, fill
      expect(layersOf(calls).length, id).toBeLessThanOrEqual(64);
    }
    console.info('캔버스 호출 수(별 빼고)', JSON.stringify(counts));
  });

  it('큰 망원경의 낱별 안내(R19)가 나오는 조합은 203mm·X-Cel 과 125mm·X-Cel 뿐이다', () => {
    const withR19 = COMBOS.filter(({ e }) => run(need('m13'), frameOf(e, 1)).texts.includes(T.r19)).map((c) => c.label);
    expect(withR19.sort()).toEqual(['125mm 복합 망원경 · X-Cel LX 9mm', '203mm 반사 망원경 · X-Cel LX 9mm']);
    for (const id of ['omega-centauri', '47-tucanae']) {
      const got = COMBOS.filter(({ e }) => run(need(id), frameOf(e, 1)).texts.includes(T.r19)).map((c) => c.label);
      expect(got.sort(), id).toEqual(withR19);
    }
    for (const t of FUZZY.filter((x) => x.kind !== 'globular')) for (const { e } of COMBOS) expect(run(t, frameOf(e, 1)).texts.includes(T.r19), t.id).toBe(false);
  });

  it('실제 자료의 점: 고리성운(쌍안경, 확대 1), 오메가 센타우리와 47 큰부리새(맨눈, 확대 1, 200px)는 2px 점이고 안내는 둘 이하이며 "시야에 다 들어와."가 없다', () => {
    for (const [id, e] of [['ring-nebula', BINO], ['omega-centauri', EYE], ['47-tucanae', EYE]] as const) {
      const f = frameOf(e, 1, 37, SMALL);
      const r = run(need(id), f);
      const l = layersOf(r.calls);
      expect(l.length, id).toBe(1);
      expect(2 * l[0].rx, id).toBeCloseTo(2, 9);
      expect(r.texts.filter((x) => !R16_RE.test(x)).length, id).toBeLessThanOrEqual(2);
      expect(r.texts, id).toContain(ZOOM_HINT);
      expect(r.texts, id).not.toContain(T.fits);
    }
  });

  it('꾸밈 없음: shadowBlur 없음, Math.random 부르지 않음, 같은 입력에 같은 기록', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    for (const [t, e, zoom] of [[need('m13'), T8_X, 4], [need('andromeda'), BINO, 1], [need('orion-nebula'), T8_25, 16]] as const) {
      const f = frameOf(e, zoom);
      const a = run(t, f);
      const b = run(t, f);
      expect(layersOf(a.calls).length).toBeGreaterThan(0);
      for (const c of a.calls) expect(c.style.shadowBlur).toBe(0);
      expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls));
      expect(a.result).toEqual(b.result);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('둘레의 별은 산개성단 그리기와 같은 점이다(같은 위치, 크기, 색)', () => {
    const t = need('m13');
    const f = frameOf(BINO, 1, 25);
    const a = run(t, f);
    const { ctx, log } = createFakeContext();
    ctx.save();
    drawFrameBackground(ctx, f);
    const before = log.calls.length;
    drawCluster(ctx, f, input(t));
    const b = log.calls.slice(before).filter((c) => c.op === 'fill');
    const mine = a.calls.filter((c) => c.op === 'fill' && c.shapes.some((s) => s.type === 'arc'));
    expect(mine.length).toBeGreaterThan(0);
    expect(JSON.stringify(mine.map((c) => [c.shapes, c.style.fillStyle]))).toBe(JSON.stringify(b.filter((c) => c.shapes.some((s) => s.type === 'arc')).map((c) => [c.shapes, c.style.fillStyle])));
  });

  const SWEEPS: [string, SkyState, typeof SMALL[]][] = [
    ['밤', NIGHT, [SMALL, BIG]],
    ['달 밝음', MOONLIT, [SMALL]],
    ['박명', TWILIGHT, [SMALL]],
    ['낮', DAY, [SMALL]],
  ];
  it('전수: 열한 대상 × 12가지 장비 × 확대 1·4·16 × 관측창 200·572px × 하늘 4가지', () => {
    hits.clear();
    let cases = 0;
    const started = performance.now();
    for (const [skyName, state, sizes] of SWEEPS) {
      for (const size of sizes) {
        for (const t of FUZZY) {
          COMBOS.forEach(({ e, label }, ci) => {
            ZOOMS.forEach((zoom, zi) => {
              const zenith = [-150, -37, 0, 37, 120][(ci + zi) % 5];
              expectScene(t, frameOf(e, zoom, zenith, size, state), `${t.id} | ${label} | ${zoom} | ${size.width} | ${skyName}`);
              cases++;
            });
          });
        }
      }
    }
    console.info(`얼룩 전수: ${cases}가지, ${(performance.now() - started).toFixed(0)}ms`, JSON.stringify([...hits.entries()].sort()));
    expect(cases).toBe(11 * 12 * 3 * (2 + 1 + 1 + 1));
    // 닿는 길이 모두 실제로 지나갔다
    for (const k of ['tier:none', 'tier:faint', 'tier:clear', 'shape:none', 'shape:patch', 'patch:globular', 'patch:extended', 'ellipse:horizontal', 'ellipse:pa', 'circle', 'muchLarger', 'larger', 'largerScreen', 'fits', 'none-with-stars', 'shape:dot', 'folded']) {
      expect(hits.get(k) ?? 0, `${k} 에 닿는 조합이 있다`).toBeGreaterThan(0);
    }
  }, 120000);

  it('전수(가짜 대상): 점, 2px 이 안 되는 작은 얼룩, 점에서 얼룩으로 넘어감, 밝기 없음, B 등급, 크기 없음도 같은 기대와 맞는다', () => {
    const synth: Target[] = [
      { ...need('ring-nebula'), id: 's-point', mag: 3 },
      { ...need('ring-nebula'), id: 's-tiny', mag: 3, sizeArcmin: { major: 1 / 60, minor: null, paDeg: null, basis: 'cited' } },
      { ...need('ring-nebula'), id: 's-quarter', mag: 3, sizeArcmin: { major: 0.25, minor: 0.1, paDeg: 20, basis: 'cited' } },
      { ...need('orion-nebula'), id: 's-null', mag: null, magBand: null },
      { ...need('m13'), id: 's-null-globular', mag: null, magBand: null },
      { ...need('lagoon-nebula'), id: 's-b', magBand: 'B' },
    ];
    for (const t of synth) {
      for (const { e, label } of COMBOS) {
        for (const zoom of ZOOMS) expectScene(t, frameOf(e, zoom, 37), `${t.id} | ${label} | ${zoom}`);
      }
    }
    expect(hits.get('shape:dot') ?? 0).toBeGreaterThan(0);
    expect(hits.get('tier:unknown') ?? 0).toBeGreaterThan(0);
  }, 60000);

  it('진하기가 같은 장비의 접안렌즈를 바꾸면 준다: 8" 25mm 0.4456, X-Cel 0.2948 (가운데에서 쌓인 진하기)', () => {
    const centre = (e: Equipment) => {
      const l = layersOf(run(need('orion-nebula'), frameOf(e, 1, 0)).calls);
      let keep = 1;
      for (const x of l) keep *= 1 - x.alpha;
      return 1 - keep;
    };
    expect(centre(T8_25)).toBeCloseTo(0.4456, 3);
    expect(centre(T8_X)).toBeCloseTo(0.2948, 3);
  });
});

describe('전체 검토 고침 5·6: 얼룩의 크기 문장', () => {
  it('석호 성운(45′) 70AZ·20mm: 확대 1 은 진짜 시야와 견주고, 확대 4 에서 화면만 넘으면 "확대한 화면보다 커서 일부만 보여."', () => {
    const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
    const t = need('lagoon-nebula');
    const f1 = frameOf(S70_20, 1);
    const f4 = frameOf(S70_20, 4);
    const major = t.sizeArcmin!.major / 60;
    expect(major).toBeLessThanOrEqual(f1.optics.trueFovDeg);
    expect(major).toBeGreaterThan(f4.shownFieldDeg);
    expect(run(t, f1).texts).toContain('시야에 다 들어와.');
    expect(run(t, f4).texts).toContain('확대한 화면보다 커서 일부만 보여.');
    expect(run(t, f4).texts.some((x) => x.startsWith('시야보다'))).toBe(false);
  });
  it('안드로메다 70AZ·20mm(긴 축 > 시야 × 1.5): 확대 1·4 모두 "시야보다 훨씬 커서 가운데만 보여."', () => {
    const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
    const t = need('andromeda');
    for (const z of [1, 4] as Zoom[]) expect(run(t, frameOf(S70_20, z)).texts).toContain('시야보다 훨씬 커서 가운데만 보여.');
  });
});
