// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import shippedStars from '../../public/data/stars.v1.json';
import { PLACES } from '../data/places';
import type { Star } from '../data/load';
import { NAKED_EYE, XCEL_ID, type Equipment } from '../optics/equipment';
import { createConditionStore } from '../state/conditions';
import { createObserveScreen } from '../ui/observe-screen';
import { createOverlays } from '../ui/overlays';
import { targetById } from '../targets/targets';
import FIXTURE from './__fixtures__/render-eyepiece.v1.json';
import { createFakeContext, type Call } from './fake-context';
import { DRAWERS, type DrawTarget, type Zoom } from './frame';
import { renderEyepiece, type EyepieceInput } from './render-eyepiece';

/**
 * 관측창 한 장을 그리는 일을 관측 화면에서 떼어 낸 작업(4단계 작업 9)의 기준 기록.
 * `__fixtures__/render-eyepiece.v1.json` 은 떼어 내기 전의 관측 화면이 아래 장면들에 낸 캔버스 호출이다
 * (호출 이름, 3자리로 반올림한 수, 그때의 스타일과 자르기). 화면이 맨 앞에 부르는 setTransform(dpr) 은 기록에서 뺀다
 * (캔버스 크기와 화소 비율은 화면의 몫이다). 이 기록은 고치지 않는다: 다르면 동작이 바뀐 것이다.
 */

const SEOUL = PLACES.find((p) => p.id === 'seoul')!;
const SCOPE_70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const SCOPE_203_XCEL: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: XCEL_ID };
const SCOPE_203_25: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
/** 앱이 싣는 별 목록(시야의 별이 실제로 그려지게). */
function shippedSky(): Star[] {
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
const STARS: Star[] = shippedSky();
const SIZE = { width: 300, height: 300 };

interface Scene { name: string; targetId: string; iso: string; equipment: Equipment; zoom: Zoom }
/** 대상이 지평선 위(좋음)인 서울의 밤. 가장 아래 둘은 빈 원(지평선 아래, 해 가까이). */
const SCENES: Scene[] = [
  { name: 'saturn-70-20-z16', targetId: 'saturn', iso: '2026-11-20T12:00:00Z', equipment: SCOPE_70_20, zoom: 16 },
  { name: 'moon-bino-z1', targetId: 'moon', iso: '2026-11-20T12:00:00Z', equipment: BINO, zoom: 1 },
  { name: 'albireo-203-xcel-z4', targetId: 'albireo', iso: '2026-11-20T12:00:00Z', equipment: SCOPE_203_XCEL, zoom: 4 },
  { name: 'pleiades-eye-z1', targetId: 'pleiades', iso: '2026-11-20T12:00:00Z', equipment: NAKED_EYE, zoom: 1 },
  { name: 'm13-203-25-z1', targetId: 'm13', iso: '2026-11-20T10:00:00Z', equipment: SCOPE_203_25, zoom: 1 },
  { name: 'saturn-below-70-20-z1', targetId: 'saturn', iso: '2026-11-20T19:00:00Z', equipment: SCOPE_70_20, zoom: 1 },
  { name: 'mercury-sun-203-xcel-z1', targetId: 'mercury', iso: '2026-12-20T03:00:00Z', equipment: SCOPE_203_XCEL, zoom: 1 },
];

const r3 = (v: unknown): unknown => {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return String(v);
    const x = Math.round(v * 1000) / 1000;
    return Object.is(x, -0) ? 0 : x;
  }
  if (Array.isArray(v)) return v.map(r3);
  return v;
};
/** 호출 하나를 한 줄로: "op a,b,c". 스타일이나 자르기가 바뀐 호출 앞에는 "~ fill|stroke|lw|alpha|dash|blur|shadow|clip" 줄. */
function normalizeCalls(calls: readonly Call[]): string[] {
  const out: string[] = [];
  let lastStyle = '';
  for (const c of calls) {
    const s = c.style;
    const style = ['~', String(s.fillStyle), String(s.strokeStyle), r3(s.lineWidth), r3(s.globalAlpha), JSON.stringify(r3(s.lineDash)), r3(s.shadowBlur), s.shadowColor, c.clipActive ? 'clip' : '-'].join(' ');
    if (style !== lastStyle) {
      out.push(style);
      lastStyle = style;
    }
    out.push(`${c.op} ${JSON.stringify(r3(c.args))}`);
  }
  return JSON.parse(JSON.stringify(out)) as string[];
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const f of cleanups.splice(0)) f();
  document.body.replaceChildren();
});

/** 관측 화면으로 장면을 그리고, 마지막 한 번 그리기의 캔버스 호출을 돌려준다(맨 앞 setTransform 은 따로). */
function recordThroughScreen(s: Scene): { head: Call | undefined; calls: Call[] } {
  const container = document.createElement('div');
  document.body.append(container);
  const overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  const store = createConditionStore({ place: SEOUL, instant: new Date(s.iso), equipment: s.equipment, targetId: s.targetId });
  const fake = createFakeContext();
  const raf: Array<FrameRequestCallback | null> = [];
  const screen = createObserveScreen({
    container, store, overlays, skyStars: STARS,
    onGoTo: () => {}, onOpenMap: () => {}, onOpenList: () => {},
    canvasSize: () => SIZE,
    createContext: () => fake.ctx,
    requestFrame: (cb) => raf.push(cb),
    cancelFrame: (id) => void (raf[id - 1] = null),
    now: () => 0,
    schedule: () => () => {},
  });
  cleanups.push(() => {
    screen.destroy();
    overlays.destroy();
  });
  const runFrame = () => {
    for (const cb of raf.splice(0)) cb?.(0);
  };
  screen.open();
  const zoomBtn = container.querySelector<HTMLButtonElement>('.os-zoom-btn')!;
  for (let z: number = 1; z !== s.zoom; z *= 4) {
    zoomBtn.click();
    fake.log.reset();
    runFrame();
  }
  if (s.zoom === 1) {
    // 한 번 그리기만: 순간을 1ms 옮기지 않고 같은 조건으로 다시 그리게 한다(창 크기 바뀜과 같은 길).
    fake.log.reset();
    window.dispatchEvent(new Event('resize'));
    runFrame();
  }
  const [head, ...calls] = fake.log.calls;
  return { head, calls };
}

// 기준 기록(떼어 내기 전의 관측 화면이 낸 것). 키는 장면 이름.
const expected = FIXTURE as Record<string, string[]>;

describe('관측 화면의 그림이 떼어 내기 전과 같다', () => {
  for (const s of SCENES) {
    test(s.name, () => {
      const { head, calls } = recordThroughScreen(s);
      expect(head?.op).toBe('setTransform');
      expect(r3(head?.args)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(calls.length).toBeGreaterThan(0);
      expect(normalizeCalls(calls)).toEqual(expected[s.name]);
    });
  }
});


const inputOf = (s: Scene, extra: Partial<EyepieceInput> = {}): EyepieceInput => ({
  target: targetById(s.targetId)!, place: SEOUL, when: new Date(s.iso), equipment: s.equipment, zoom: s.zoom, skyStars: STARS, ...extra,
});
const sceneNamed = (name: string) => SCENES.find((s) => s.name === name)!;

describe('renderEyepiece', () => {
  for (const s of SCENES) {
    test(`${s.name}: 새 컨텍스트에 그린 호출이 떼어 내기 전의 관측 화면과 같다`, () => {
      const fake = createFakeContext();
      renderEyepiece(fake.ctx, SIZE, inputOf(s));
      expect(normalizeCalls(fake.log.calls)).toEqual(expected[s.name]);
    });
  }
  test('다섯 장면은 그리는 함수가 대상을 그렸다(drew)', () => {
    for (const s of SCENES.slice(0, 5)) {
      const r = renderEyepiece(createFakeContext().ctx, SIZE, inputOf(s));
      expect(r.blocked, s.name).toBeNull();
      expect(r.failed, s.name).toBe(false);
      expect(r.drew, s.name).toBe(true);
      expect(r.frame.zoom, s.name).toBe(s.zoom);
      expect(r.frame.radiusPx, s.name).toBe(146);
    }
  });
  test('안내는 그리는 함수가 돌려준 것(역할 포함) 그대로다', () => {
    const s = sceneNamed('m13-203-25-z1');
    const real = DRAWERS.globular!;
    let returned: ReturnType<DrawTarget> | null = null;
    const spy: DrawTarget = (ctx, frame, input) => (returned = real(ctx, frame, input));
    const r = renderEyepiece(createFakeContext().ctx, SIZE, inputOf(s, { drawers: { globular: spy } }));
    expect(returned).not.toBeNull();
    expect(r.notes).toEqual(returned!.notes);
    expect(r.notes.length).toBeGreaterThan(0);
    expect(r.notes.every((n) => n.role !== undefined)).toBe(true);
  });
  test('below: 그리는 함수가 불리지 않고, 떼어 내기 전과 같은 빈 원(테두리만)만 그린다', () => {
    const s = sceneNamed('saturn-below-70-20-z1');
    const spy = vi.fn<DrawTarget>(() => ({ notes: [{ text: 'x' }], drew: true }));
    const fake = createFakeContext();
    const r = renderEyepiece(fake.ctx, SIZE, inputOf(s, { drawers: { planet: spy } }));
    expect(spy).not.toHaveBeenCalled();
    expect(r).toMatchObject({ blocked: 'below', failed: false, drew: false, notes: [] });
    expect(r.info.state).toBe('below');
    expect(normalizeCalls(fake.log.calls)).toEqual(expected[s.name]);
    expect(fake.log.calls.some((c) => c.op === 'fill')).toBe(false); // 바탕을 채우지 않는다
    expect(fake.log.strokes()).toHaveLength(1);
  });
  describe('해 가까이의 수성(서울 2026-12-20T03:00:00Z)', () => {
    const MERCURY = { targetId: 'mercury', iso: '2026-12-20T03:00:00Z' };
    const EQUIPMENT: Array<[string, Equipment]> = [['맨눈', NAKED_EYE], ['쌍안경', BINO], ['203mm·X-Cel', SCOPE_203_XCEL]];
    for (const [label, equipment] of EQUIPMENT) {
      for (const zoom of [1, 4, 16] as const) {
        test(`${label}, 확대 ${zoom}: blocked 'sun' 이고 그리는 함수가 불리지 않는다`, () => {
          const spy = vi.fn<DrawTarget>(() => ({ notes: [], drew: true }));
          const fake = createFakeContext();
          const r = renderEyepiece(fake.ctx, SIZE, inputOf({ name: '', ...MERCURY, equipment, zoom }, { drawers: { planet: spy } }));
          expect(spy).not.toHaveBeenCalled();
          expect(r.blocked).toBe('sun');
          expect(r.drew).toBe(false);
          expect(r.info.state).not.toBe('below'); // 지평선 위인데 해 때문에 막혔다
          expect(fake.log.calls.some((c) => c.op === 'fill')).toBe(false);
          expect(fake.log.strokes()).toHaveLength(1);
        });
      }
    }
    test('203mm·X-Cel 확대 1 의 빈 원은 떼어 내기 전과 같다', () => {
      const s = sceneNamed('mercury-sun-203-xcel-z1');
      const fake = createFakeContext();
      expect(renderEyepiece(fake.ctx, SIZE, inputOf(s)).blocked).toBe('sun');
      expect(normalizeCalls(fake.log.calls)).toEqual(expected[s.name]);
    });
  });
  test('그리는 함수가 던지면 failed 이고 save/restore 가 맞으며, 다음 부름은 잘 그린다', () => {
    const s = sceneNamed('saturn-70-20-z16');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const thrower: DrawTarget = (ctx) => {
        ctx.save();
        ctx.translate(3, 3);
        throw new Error('boom'); // 자기 save 를 풀지 않고 던졌다
      };
      const fake = createFakeContext();
      const r = renderEyepiece(fake.ctx, SIZE, inputOf(s, { drawers: { planet: thrower } }));
      expect(r).toMatchObject({ failed: true, drew: false, notes: [], blocked: null });
      expect(err).toHaveBeenCalledTimes(1);
      const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
      // 그리는 함수가 풀지 못한 save 도 renderEyepiece 가 푼다(고침 1).
      expect(count('save')).toBe(count('restore'));
      const last = fake.log.calls.at(-1)!;
      expect(last.op).toBe('restore');
      expect(fake.log.strokes().at(-1)!.style.strokeStyle).toBe('#3a4358');

      const fake2 = createFakeContext();
      const ok = renderEyepiece(fake2.ctx, SIZE, inputOf(s));
      expect(ok.failed).toBe(false);
      expect(ok.drew).toBe(true);
      expect(normalizeCalls(fake2.log.calls)).toEqual(expected[s.name]);
      expect(err).toHaveBeenCalledTimes(1);
    } finally {
      err.mockRestore();
    }
  });
  test('던지는 함수가 save/restore 를 맞춰도(바깥만 남는다) 두 수가 같고, 오류는 onDrawerError 로 간다', () => {
    const s = sceneNamed('albireo-203-xcel-z4');
    const seen: unknown[] = [];
    const fake = createFakeContext();
    const r = renderEyepiece(fake.ctx, SIZE, inputOf(s, { drawers: { double: () => { throw new Error('x'); } }, onDrawerError: (e) => seen.push(e) }));
    expect(r.failed).toBe(true);
    expect(seen).toHaveLength(1);
    const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
    expect(count('save')).toBe(count('restore'));
    expect(fake.log.clipActive()).toBe(false);
  });
  test('그 종류의 그리는 함수가 없으면 빈 원(failed 아님, drew 거짓)', () => {
    const fake = createFakeContext();
    const r = renderEyepiece(fake.ctx, SIZE, inputOf(sceneNamed('saturn-70-20-z16'), { drawers: {} }));
    expect(r).toMatchObject({ blocked: null, failed: false, drew: false, notes: [] });
    expect(fake.log.strokes()).toHaveLength(1);
  });
  describe('고침 1', () => {
    test('그리는 함수가 자기 save 뒤에 던져도 save 와 restore 의 수가 같고, 변환·자르기·스타일이 남지 않는다', () => {
      const s = sceneNamed('saturn-70-20-z16');
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const thrower: DrawTarget = (ctx) => {
          ctx.save();
          ctx.translate(3, 3);
          ctx.globalAlpha = 0.2;
          ctx.beginPath();
          ctx.rect(0, 0, 1, 1);
          ctx.clip();
          ctx.save();
          throw new Error('boom');
        };
        const fake = createFakeContext();
        for (let i = 0; i < 3; i++) expect(renderEyepiece(fake.ctx, SIZE, inputOf(s, { drawers: { planet: thrower } })).failed).toBe(true);
        const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
        expect(count('save')).toBe(count('restore'));
        expect(fake.log.clipActive()).toBe(false);
        // 같은 컨텍스트에 이어 그린 것이 새 컨텍스트에 그린 것과 같다(남은 것이 없다).
        fake.log.reset();
        renderEyepiece(fake.ctx, SIZE, inputOf(s));
        expect(normalizeCalls(fake.log.calls)).toEqual(expected[s.name]);
      } finally {
        err.mockRestore();
      }
    });
    test('부르는 쪽의 save 는 건드리지 않는다', () => {
      const fake = createFakeContext();
      fake.ctx.save();
      fake.ctx.translate(10, 0);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        renderEyepiece(fake.ctx, SIZE, inputOf(sceneNamed('saturn-70-20-z16'), { drawers: { planet: (ctx) => { ctx.save(); ctx.save(); throw new Error('x'); } } }));
      } finally {
        err.mockRestore();
      }
      const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
      expect(count('save') - count('restore')).toBe(1); // 부르는 쪽의 것 하나만 남는다
      expect(fake.log.calls.at(-1)!.transform[4]).toBe(10);
    });
    test('판정은 늘 안에서 구한다: 바깥에서 준 판정(info)은 쓰지 않는다', () => {
      const s = sceneNamed('mercury-sun-203-xcel-z1');
      const spy = vi.fn<DrawTarget>(() => ({ notes: [], drew: true }));
      const fakeInfo = { state: 'good', moonlit: false, altDeg: 40, azDeg: 180, sunAltDeg: -40, sunSeparationDeg: 120 };
      const r = renderEyepiece(createFakeContext().ctx, SIZE, { ...inputOf(s, { drawers: { planet: spy } }), info: fakeInfo } as EyepieceInput);
      expect(r.blocked).toBe('sun');
      expect(spy).not.toHaveBeenCalled();
    });
  });
});

describe('고칠 차례 B: 정상으로 돌아온 그리는 함수가 남긴 save', () => {
  test('그리는 함수가 save 를 하나 더 하고 정상으로 돌아와도 save 와 restore 의 수가 같고, 다음 그림에 남지 않는다', () => {
    const s = sceneNamed('saturn-70-20-z16');
    const leaky: DrawTarget = (ctx, frame, input) => {
      const r = DRAWERS.planet!(ctx, frame, input);
      ctx.save(); // 풀지 않고 돌아온다
      ctx.translate(5, 5);
      ctx.beginPath();
      ctx.rect(0, 0, 1, 1);
      ctx.clip();
      return r;
    };
    const fake = createFakeContext();
    for (let i = 0; i < 3; i++) {
      const r = renderEyepiece(fake.ctx, SIZE, inputOf(s, { drawers: { planet: leaky } }));
      expect(r.failed).toBe(false);
      expect(r.drew).toBe(true);
    }
    const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
    expect(count('save')).toBe(count('restore'));
    expect(fake.log.clipActive()).toBe(false);
    fake.log.reset();
    renderEyepiece(fake.ctx, SIZE, inputOf(s));
    expect(normalizeCalls(fake.log.calls)).toEqual(expected[s.name]);
  });

  test('부르는 쪽의 save 는 정상 경로에서도 건드리지 않는다', () => {
    const fake = createFakeContext();
    fake.ctx.save();
    fake.ctx.translate(10, 0);
    renderEyepiece(fake.ctx, SIZE, inputOf(sceneNamed('saturn-70-20-z16'), { drawers: { planet: (ctx) => { ctx.save(); ctx.save(); return { notes: [], drew: true }; } } }));
    const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
    expect(count('save') - count('restore')).toBe(1);
    expect(fake.log.calls.at(-1)!.transform[4]).toBe(10);
  });
});
