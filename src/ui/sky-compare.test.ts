// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import type { Place } from '../astro/types';
import { isValidComparison, normalizePair } from '../compare/compare';
import { describeDifference } from '../compare/difference';
import { aimAtSubject } from '../compare/subject';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { captureState, createRecordFactory, type RecordFactory } from '../journal/capture';
import type { SaveResult } from '../journal/journal-store';
import { parseRecord, type ComparisonRecord, type JournalRecord, type SavedState, type Subject } from '../journal/record';
import type { StillRequest } from '../sky/sky-scene';
import type { View } from '../sky/orientation';
import type { SkyOptions } from '../sky/sky-options';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import type { ViewMode } from '../world/camera-rig';
import { COMPARE_SAVE_FAIL } from './compare-screen';
import { BASIS_TEXT } from './observe-screen';
import {
  CAPTURE_INTERVAL_MS, createSkyCompare, type SkyCompare,
} from './sky-compare';

const sky: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const place = (id: string): Place => {
  const p = placeById(id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const SEOUL = place('seoul');
const SYDNEY = place('sydney');
const USHUAIA = place('ushuaia');
const T0 = new Date('2026-01-15T12:00:00Z');
const ORION: Subject = { type: 'constellation', iau: 'Ori' };
const UMI: Subject = { type: 'constellation', iau: 'UMi' };
const SKY: Subject = { type: 'sky' };

type Log = string[];

function fakeExplorer(log: Log, initial: { view: View; mode: ViewMode }) {
  let view: View = { ...initial.view };
  let mode: ViewMode = initial.mode;
  let lookLocked = false;
  const listeners = new Set<(v: View) => void>();
  const wrap = (d: number) => ((d % 360) + 360) % 360;
  const clamp = (m: ViewMode, alt: number) => (m === 'sky' ? Math.min(90, Math.max(-10, alt)) : Math.min(40, Math.max(-20, alt)));
  const emit = () => {
    for (const l of [...listeners]) l({ ...view });
  };
  return {
    listeners,
    state: () => ({ view: { ...view }, mode, walker: { x: 0, z: 0 }, blend: mode === 'sky' ? 1 : 0, nearTelescope: false }),
    setView(v: View, m: ViewMode) {
      log.push(`setView:${m}`);
      view = { ...v, azDeg: wrap(v.azDeg), altDeg: clamp(m, v.altDeg) };
      mode = m;
      emit(); // 실제 탐험기처럼 바로 알린다
    },
    lockLook(on: boolean) {
      log.push(`lockLook:${on}`);
      lookLocked = on;
    },
    setModeLocked(on: boolean) {
      log.push(`setModeLocked:${on}`);
    },
    onView(l: (v: View) => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    /** 사용자가 끌어서 시선을 바꾼다(잠겨 있으면 바뀌지 않는다). */
    drag(dAz: number, dAlt = 0) {
      if (lookLocked) return;
      view = { ...view, azDeg: wrap(view.azDeg + dAz), altDeg: clamp(mode, view.altDeg + dAlt) };
      emit();
    },
  };
}

function setup(opts: {
  place?: Place; view?: View; mode?: ViewMode; screenOpen?: boolean; viewport?: { width: number; height: number };
  factory?: Pick<RecordFactory, 'comparison'>;
  returnFocus?: () => void;
  onSaved?: (record: JournalRecord) => void;
} = {}) {
  const log: Log = [];
  const store: ConditionStore = createConditionStore({ place: opts.place ?? SEOUL, instant: T0 });
  const counts = { store: 0 };
  const realSubscribe = store.subscribe;
  store.subscribe = (l) => {
    counts.store++;
    const off = realSubscribe(l);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      counts.store--;
      off();
    };
  };
  const explorer = fakeExplorer(log, { view: opts.view ?? { azDeg: 180, altDeg: 30, fovDeg: 70 }, mode: opts.mode ?? 'sky' });
  const captures: StillRequest[] = [];
  const restored = new Set<() => void>();
  const sceneState = { result: true };
  /** 장면이 붙들어 둔 파일(마지막 정지 화면이 고른 것)과 그림 받기를 듣는 쪽 */
  const pinned = new Set<string>();
  const artLoaded = new Set<(file: string) => void>();
  /** releaseStillArt 을 부른 횟수(잠금의 순서를 보는 log 와 따로 센다) */
  const artReleases = { n: 0 };
  const scene = {
    captureStill(req: StillRequest, into: HTMLCanvasElement) {
      log.push('captureStill');
      expect(into).toBeInstanceOf(HTMLCanvasElement);
      captures.push({ place: { ...req.place }, when: new Date(req.when.getTime()), view: { ...req.view }, options: { ...req.options } });
      return sceneState.result;
    },
    setSteadyView(on: boolean) {
      log.push(`setSteadyView:${on}`);
    },
    onRestored(l: () => void) {
      restored.add(l);
      return () => void restored.delete(l);
    },
    onArtLoaded(l: (file: string) => void) {
      artLoaded.add(l);
      return () => void artLoaded.delete(l);
    },
    stillArtPinned: (file: string) => pinned.has(file),
    releaseStillArt() {
      artReleases.n++;
      pinned.clear();
    },
  };
  /** 장면이 그림 한 장을 다 받았다 */
  const loadArt = (file: string) => {
    for (const l of [...artLoaded]) l(file);
  };
  let options: SkyOptions = { lines: true, names: false, art: false };
  const controls = {
    options: () => ({ ...options }),
    setPlaybackLocked(on: boolean) {
      log.push(`setPlaybackLocked:${on}`);
    },
  };
  const ov = { open: opts.screenOpen ?? false, listeners: new Set<() => void>() };
  const overlays = {
    anyScreenOpen: () => ov.open,
    subscribe(l: () => void) {
      ov.listeners.add(l);
      return () => void ov.listeners.delete(l);
    },
  };
  const setScreen = (open: boolean) => {
    ov.open = open;
    for (const l of [...ov.listeners]) l();
  };
  const added: JournalRecord[] = [];
  const journalState: { next: SaveResult } = { next: { ok: true } };
  /** 도감에 남아 있는 기록(저장에 성공한 것 가운데 지우지 않은 것) */
  const stored: JournalRecord[] = [];
  const journalListeners = new Set<() => void>();
  const journal = {
    add(r: JournalRecord): SaveResult {
      added.push(r);
      if (journalState.next.ok) stored.push(r);
      return journalState.next;
    },
    all: () => [...stored] as readonly JournalRecord[],
    subscribe(l: () => void) {
      journalListeners.add(l);
      return () => void journalListeners.delete(l);
    },
    /** 도감 화면에서 지운 것처럼 */
    remove(id: string) {
      const i = stored.findIndex((r) => r.id === id);
      if (i >= 0) stored.splice(i, 1);
      for (const l of [...journalListeners]) l();
    },
  };
  let seq = 0;
  const factory = opts.factory ?? createRecordFactory({
    now: () => new Date('2026-11-22T00:00:00Z'),
    random: () => ((seq++ * 7) % 36) / 36,
    current: () => {
      throw new Error('not used');
    },
  });
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  const clock = { t: 1000 };
  const container = document.createElement('div');
  const slot = document.createElement('div');
  document.body.append(container, slot);
  const sc = createSkyCompare({
    container, slot,
    setActive: (on) => log.push(`setActive:${on}`),
    store, explorer, scene,
    setViewButtonEnabled: (on) => log.push(`setViewButtonEnabled:${on}`),
    controls, sky, factory, journal, overlays,
    viewport: () => opts.viewport ?? { width: 1280, height: 720 },
    toast: { show: () => {}, append: () => {}, showing: () => false, text: () => '', destroy: () => {} },
    requestFrame: (cb) => {
      frames.set(++frameId, cb);
      return frameId;
    },
    cancelFrame: (id) => void frames.delete(id),
    now: () => clock.t,
    ...(opts.returnFocus ? { returnFocus: opts.returnFocus } : {}),
    ...(opts.onSaved ? { onSaved: opts.onSaved } : {}),
  });
  /** 시간을 흘리고 걸려 있는 프레임을 한 번 돌린다. */
  const advance = (ms: number) => {
    clock.t += ms;
    const due = [...frames.entries()];
    frames.clear();
    for (const [, cb] of due) cb(clock.t);
  };
  /** 프레임을 다 돌릴 만큼 충분히 흘린다. */
  const settle = () => {
    for (let i = 0; i < 20 && frames.size > 0; i++) advance(CAPTURE_INTERVAL_MS);
  };
  const buttons = () => [...slot.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.hidden);
  const button = (text: string) => buttons().find((b) => b.textContent === text);
  const lines = () => [...slot.querySelectorAll<HTMLElement>('.sc-line')].map((li) => li.textContent);
  const statusLine = () => slot.querySelector<HTMLElement>('.sc-state')!.textContent;
  const result = () => slot.querySelector<HTMLElement>('[role="status"]')!.textContent;
  return {
    sc, log, store, explorer, scene, sceneState, captures, restored, controls, pinned, artLoaded, loadArt, artReleases,
    setOptions: (o: SkyOptions) => (options = o), ov, setScreen, added, journalState, frames, clock, container, slot, journal, stored, journalListeners,
    counts, advance, settle, buttons, button, lines, statusLine, result,
  };
}

let current: SkyCompare | null = null;
afterEach(() => {
  current?.destroy();
  current = null;
  document.body.replaceChildren();
});
function make(opts: Parameters<typeof setup>[0] = {}) {
  const s = setup(opts);
  current = s.sc;
  return s;
}

const liveState = (s: ReturnType<typeof setup>): SavedState =>
  captureState({ conditions: s.store.get(), view: s.explorer.state().view, mode: 'sky', zoom: 1, options: s.controls.options() });

describe('sky compare: start', () => {
  test('locks playback, steadies the view, freezes the start, captures once and shows the bar', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    expect(s.log).toEqual([
      'setPlaybackLocked:true', 'setSteadyView:true', 'setModeLocked:true', 'setViewButtonEnabled:false',
      'captureStill', 'setActive:true',
    ]);
    expect(s.sc.active()).toBe(true);
    expect(s.captures).toHaveLength(1);
    expect(s.statusLine()).toBe('처음 하늘을 기억했어. 장소나 시간을 한 가지만 바꿔 봐.');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['그만두기']);
    for (const b of s.buttons()) expect(b.classList.contains('ctl-btn')).toBe(true);
    const snap = s.sc.snapshot()!;
    expect(snap.aim).toBe('sameDirection');
    expect(snap.subject).toEqual(SKY);
    expect(snap.varies).toBeNull();
    expect(snap.saved).toBe(false);
    expect(snap.replay).toBe(false);
    expect(snap.a).toEqual(normalizePair('sky', 'sameDirection', liveState(s), liveState(s)).a);
    expect(snap.b).toEqual(snap.a);
    // 정지 화면 한 장: 숨긴 채 container 에
    const still = s.sc.still();
    expect(still.tagName).toBe('CANVAS');
    expect(still.classList.contains('sky-compare-still')).toBe(true);
    expect(still.parentElement).toBe(s.container);
    expect(still.hidden).toBe(true);
    expect(s.container.querySelectorAll('canvas')).toHaveLength(1);
  });

  test('the still request uses the start place, instant and the live view', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    const req = s.captures[0];
    expect(req.place).toEqual(SEOUL);
    expect(req.when.toISOString()).toBe(T0.toISOString());
    expect(req.view).toEqual({ azDeg: 180, altDeg: 30, fovDeg: 70 });
    expect(req.options).toEqual({ lines: true, names: false, art: false });
  });

  test('from walking: switches to the sky viewpoint before freezing, then locks the mode (order)', () => {
    const s = make({ mode: 'walk', view: { azDeg: 90, altDeg: 5, fovDeg: 70 } });
    s.sc.start('sameSubject', ORION);
    expect(s.log).toEqual([
      'setPlaybackLocked:true', 'setSteadyView:true', 'setView:sky', 'setModeLocked:true', 'setViewButtonEnabled:false',
      'lockLook:true', 'setView:sky', 'captureStill', 'setActive:true',
    ]);
    expect(s.explorer.state().mode).toBe('sky');
    expect(s.sc.snapshot()!.a.view.mode).toBe('sky');
  });

  test('from walking in the same direction: the start view is the sky viewpoint of the same direction', () => {
    const s = make({ mode: 'walk', view: { azDeg: 90, altDeg: 5, fovDeg: 70 } });
    s.sc.start('sameDirection', SKY);
    const a = s.sc.snapshot()!.a;
    expect(a.view).toEqual({ azDeg: 90, altDeg: 5, fovDeg: 70, mode: 'sky' });
    expect(s.captures[0].view).toEqual({ azDeg: 90, altDeg: 5, fovDeg: 70 });
  });

  test('invalid aim and subject combinations or unknown subjects do nothing', () => {
    const s = make();
    s.sc.start('sameDirection', ORION);
    s.sc.start('sameSubject', SKY);
    s.sc.start('sameSubject', { type: 'constellation', iau: 'Xyz' });
    s.sc.start('sameSubject', { type: 'target', id: 'nope' });
    s.sc.start('sameSubject', { type: 'target', id: 'sun' });
    expect(s.log).toEqual([]);
    expect(s.sc.active()).toBe(false);
    expect(s.sc.snapshot()).toBeNull();
    expect(s.slot.childElementCount).toBe(0);
  });

  test('an invalid start while active leaves the running comparison alone', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.log.length = 0;
    s.sc.start('sameDirection', ORION);
    expect(s.log).toEqual([]);
    expect(s.sc.snapshot()!.subject).toEqual(SKY);
  });

  test('start while active stops the first one, then starts again', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.log.length = 0;
    s.sc.start('sameSubject', ORION);
    expect(s.log).toEqual([
      'setPlaybackLocked:false', 'setSteadyView:false', 'lockLook:false', 'setModeLocked:false', 'setViewButtonEnabled:true', 'setActive:false',
      'setPlaybackLocked:true', 'setSteadyView:true', 'setModeLocked:true', 'setViewButtonEnabled:false',
      'lockLook:true', 'setView:sky', 'captureStill', 'setActive:true',
    ]);
    expect(s.sc.snapshot()!.subject).toEqual(ORION);
    expect(s.counts.store).toBe(1);
    expect(s.explorer.listeners.size).toBe(1);
  });

  test('subscribers hear start and stop', () => {
    const s = make();
    let n = 0;
    const off = s.sc.subscribe(() => n++);
    s.sc.start('sameDirection', SKY);
    expect(n).toBe(1);
    const before = n;
    s.sc.stop();
    expect(n).toBe(before + 1);
    off();
    s.sc.start('sameDirection', SKY);
    expect(n).toBe(before + 1);
  });
});

describe('sky compare: same direction (recapture cadence)', () => {
  test('view changes recapture at most once per interval and once more after they stop', () => {
    const s = make();
    expect(CAPTURE_INTERVAL_MS).toBe(100);
    s.sc.start('sameDirection', SKY);
    expect(s.captures).toHaveLength(1); // at t=1000
    s.advance(10);
    s.explorer.drag(5);
    s.advance(10); // t=1020
    s.explorer.drag(5);
    s.advance(30); // t=1050
    s.explorer.drag(5);
    s.advance(20); // t=1070
    expect(s.captures).toHaveLength(1);
    s.advance(30); // t=1100: 100ms 가 지났다
    expect(s.captures).toHaveLength(2);
    expect(s.captures[1].view.azDeg).toBe(195);
    s.explorer.drag(5);
    s.advance(10);
    s.explorer.drag(5);
    s.advance(40);
    expect(s.captures).toHaveLength(2);
    s.advance(50); // t=1200
    expect(s.captures).toHaveLength(3);
    // 마지막 그림은 마지막 시선으로(멈춘 뒤 한 번)
    expect(s.captures[2].view).toEqual({ azDeg: 205, altDeg: 30, fovDeg: 70 });
    s.advance(500);
    s.advance(500);
    expect(s.captures).toHaveLength(3);
    expect(s.frames.size).toBe(0);
  });

  test('the first change after a quiet spell is captured on the next frame', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.explorer.drag(-20, 10);
    s.advance(16);
    expect(s.captures).toHaveLength(2);
    expect(s.captures[1].view).toEqual({ azDeg: 160, altDeg: 40, fovDeg: 70 });
    expect(s.captures[1].place).toEqual(SEOUL); // 처음의 장소·순간
    expect(s.captures[1].when.toISOString()).toBe(T0.toISOString());
  });

  test('no capture happens inside the view listener itself', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.explorer.drag(10);
    expect(s.captures).toHaveLength(1);
  });

  test('saving in the same direction uses the current shared view for both sides', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.explorer.drag(40, -10);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    const r = s.added[0] as ComparisonRecord;
    expect(r.a.view).toEqual({ azDeg: 220, altDeg: 20, fovDeg: 70, mode: 'sky' });
    expect(r.b.view).toEqual({ azDeg: 220, altDeg: 20, fovDeg: 70, mode: 'sky' });
    expect(s.sc.snapshot()!.a.view).toEqual(r.a.view);
  });
});

describe('sky compare: same subject', () => {
  test('Orion from Seoul to Sydney: the live view follows Orion, the still keeps Seoul\'s aim', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    expect(s.log).toContain('lockLook:true');
    const seoulAim = aimAtSubject(ORION, SEOUL, T0, sky, 70).view;
    expect(s.explorer.state().view.azDeg).toBeCloseTo(seoulAim.azDeg, 6);
    expect(s.explorer.state().view.altDeg).toBeCloseTo(seoulAim.altDeg, 6);
    expect(s.captures[0].view.azDeg).toBeCloseTo(seoulAim.azDeg, 6);

    s.store.setPlace(SYDNEY);
    const sydneyAim = aimAtSubject(ORION, SYDNEY, T0, sky, 70).view;
    expect(s.explorer.state().view.azDeg).toBeCloseTo(sydneyAim.azDeg, 6);
    expect(s.explorer.state().view.altDeg).toBeCloseTo(sydneyAim.altDeg, 6);
    expect(s.explorer.state().mode).toBe('sky');
    s.settle();
    expect(s.captures).toHaveLength(2);
    const req = s.captures[1];
    expect(req.place).toEqual(SEOUL);
    expect(req.when.toISOString()).toBe(T0.toISOString());
    expect(req.view.azDeg).toBeCloseTo(seoulAim.azDeg, 6);
    expect(req.view.altDeg).toBeCloseTo(seoulAim.altDeg, 6);

    expect(s.slot.textContent).toContain('가운데에 오리온자리를 두고 보고 있어.');
    expect(s.statusLine()).toBe('서울 → 시드니 · 같은 순간');
    const snap = s.sc.snapshot()!;
    expect(snap.varies).toBe('place');
    expect(snap.b.view.azDeg).toBeCloseTo(sydneyAim.azDeg, 6);
  });

  test('dragging does not move the live view while the look is locked', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    const before = s.explorer.state().view;
    s.explorer.drag(30);
    expect(s.explorer.state().view).toEqual(before);
  });

  test('instant change re-aims the live view at the subject for the new instant', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    const later = new Date(T0.getTime() + 3 * 3600_000);
    s.store.setInstant(later);
    const aim = aimAtSubject(ORION, SEOUL, later, sky, 70).view;
    expect(s.explorer.state().view.azDeg).toBeCloseTo(aim.azDeg, 6);
    expect(s.sc.snapshot()!.varies).toBe('instant');
  });

  test('captions: place and local time on each side; the side where the subject is below gets the below line', () => {
    const s = make();
    s.sc.start('sameSubject', UMI);
    expect(s.sc.captions()).toEqual({ a: ['서울 · 2026-01-15 21:00'], b: ['서울 · 2026-01-15 21:00'] });
    s.store.setPlace(USHUAIA);
    expect(aimAtSubject(UMI, USHUAIA, T0, sky, 70).below).toBe(true);
    expect(s.sc.captions()).toEqual({
      a: ['서울 · 2026-01-15 21:00'],
      b: ['우수아이아 · 2026-01-15 09:00', '이때는 땅 아래에 있어.'],
    });
  });

  test('a target subject takes the right particle', () => {
    const s = make();
    s.sc.start('sameSubject', { type: 'target', id: 'moon' });
    expect(s.slot.textContent).toContain('가운데에 달을 두고 보고 있어.');
    s.sc.start('sameSubject', { type: 'target', id: 'saturn' });
    expect(s.slot.textContent).toContain('가운데에 토성을 두고 보고 있어.');
  });

  test('same direction has no subject line and no below line', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(USHUAIA);
    expect(s.slot.textContent).not.toContain('가운데에');
    expect(s.sc.captions().b).toEqual(['우수아이아 · 2026-01-15 09:00']);
  });
});

describe('sky compare: exactly one condition', () => {
  test('place only: "서울 → 시드니" and the save button', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    expect(s.statusLine()).toBe('서울 → 시드니 · 같은 순간');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['도감에 기록', '그만두기']);
    expect(s.button('도감에 기록')!.getAttribute('aria-disabled')).toBeNull();
    expect(s.sc.snapshot()!.varies).toBe('place');
  });

  test('instant only: the two local date-times', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setInstant(new Date(T0.getTime() + 2 * 3600_000));
    expect(s.statusLine()).toBe('2026-01-15 21:00 → 2026-01-15 23:00');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['도감에 기록', '그만두기']);
    expect(s.sc.snapshot()!.varies).toBe('instant');
  });

  test('both: asks to change only one thing, offers the two undos and no save', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    const later = new Date(T0.getTime() + 2 * 3600_000);
    s.store.setPlace(SYDNEY);
    s.store.setInstant(later);
    expect(s.statusLine()).toBe('한 가지만 바꿔야 비교할 수 있어.');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['장소 되돌리기', '시간 되돌리기', '그만두기']);
    expect(s.sc.snapshot()!.varies).toBeNull();

    s.button('장소 되돌리기')!.click();
    expect(s.store.get().place).toBe(SEOUL);
    expect(s.store.get().instant.getTime()).toBe(later.getTime());
    expect(s.sc.snapshot()!.varies).toBe('instant');

    s.store.setPlace(SYDNEY);
    s.button('시간 되돌리기')!.click();
    expect(s.store.get().instant.getTime()).toBe(T0.getTime());
    expect(s.store.get().place).toBe(SYDNEY);
    expect(s.sc.snapshot()!.varies).toBe('place');
    expect(s.statusLine()).toBe('서울 → 시드니 · 같은 순간');
  });

  test('back to the start: the first sentence again', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.store.setPlace(SEOUL);
    expect(s.statusLine()).toBe('처음 하늘을 기억했어. 장소나 시간을 한 가지만 바꿔 봐.');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['그만두기']);
  });

  test('a save click when nothing (or both) differs adds nothing', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    const save = s.slot.querySelector<HTMLButtonElement>('.sc-save')!;
    save.click();
    s.store.setPlace(SYDNEY);
    s.store.setInstant(new Date(T0.getTime() + 3600_000));
    save.click();
    expect(s.added).toHaveLength(0);
  });
});

describe('sky compare: normalising (equipment, target, options changed during a comparison)', () => {
  test('the saved record is the normalised pair and is a valid comparison', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    const a0 = s.sc.snapshot()!.a;
    s.store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    s.store.setTarget('moon');
    s.setOptions({ lines: false, names: true, art: false });
    s.store.setPlace(SYDNEY);
    expect(s.sc.snapshot()!.varies).toBe('place');
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(1);
    const r = s.added[0] as ComparisonRecord;
    expect(r.kind).toBe('comparison');
    expect(r.varies).toBe('place');
    expect(r.aim).toBe('sameSubject');
    expect(r.subject).toEqual(ORION);
    expect(r.b.equipment).toEqual(r.a.equipment);
    expect(r.b.targetId).toBe(r.a.targetId);
    expect(r.b.zoom).toBe(r.a.zoom);
    expect(r.b.options).toEqual(r.a.options);
    expect(r.a.equipment).toEqual(a0.equipment);
    expect(isValidComparison(r)).toBe(true);
    const back = parseRecord(JSON.parse(JSON.stringify(r)));
    expect(back).not.toBeNull();
    expect(isValidComparison(back as ComparisonRecord)).toBe(true);
  });

  test('an instant comparison saves a valid record', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setInstant(new Date(T0.getTime() + 5 * 3600_000));
    s.button('도감에 기록')!.click();
    const r = s.added[0] as ComparisonRecord;
    expect(r.varies).toBe('instant');
    expect(isValidComparison(r)).toBe(true);
  });

  test('equipment and target changes alone do not count as a change', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    s.store.setTarget('moon');
    expect(s.sc.snapshot()!.varies).toBeNull();
    expect(s.statusLine()).toBe('처음 하늘을 기억했어. 장소나 시간을 한 가지만 바꿔 봐.');
  });
});

describe('sky compare: computed sentences', () => {
  test('appear only when exactly one condition differs, with basis words, from the unsaved pair', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    expect(s.lines()).toEqual([]);
    s.store.setPlace(SYDNEY);
    const snap = s.sc.snapshot()!;
    const d = describeDifference({ subject: snap.subject, varies: snap.varies!, aim: snap.aim, a: snap.a, b: snap.b }, sky);
    expect(d.lines.length).toBeGreaterThan(0);
    expect(s.lines()).toEqual(d.lines.slice(0, 3).map((l) => `${l.text} ${BASIS_TEXT[l.basis]}`));
    const basis = s.slot.querySelector('.sc-line .os-row-basis');
    expect(basis?.textContent).toBe(BASIS_TEXT[d.lines[0].basis]);
    s.store.setInstant(new Date(T0.getTime() + 3600_000));
    expect(s.lines()).toEqual([]);
  });

  test('at most three lines', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    const a = s.sc.snapshot()!.a;
    // 네 줄 이상이 나오는 실제 순간 하나를 찾는다(순간 비교의 별자리는 다섯 줄까지 나온다)
    let found: Date | null = null;
    for (let h = 1; h <= 23 && !found; h++) {
      const when = new Date(T0.getTime() + h * 3600_000);
      const b = { ...a, instantIso: when.toISOString() };
      const n = normalizePair('sky', 'sameSubject', a, b);
      if (describeDifference({ subject: ORION, varies: 'instant', aim: 'sameSubject', ...n }, sky).lines.length >= 4) found = when;
    }
    expect(found).not.toBeNull();
    s.store.setInstant(found!);
    const snap = s.sc.snapshot()!;
    const d = describeDifference({ subject: snap.subject, varies: 'instant', aim: snap.aim, a: snap.a, b: snap.b }, sky);
    expect(d.lines.length).toBeGreaterThanOrEqual(4);
    expect(s.lines()).toEqual(d.lines.slice(0, 3).map((l) => `${l.text} ${BASIS_TEXT[l.basis]}`));
  });
});

describe('sky compare: saving', () => {
  test('success, then the same pair again, then savable after a view change', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(1);
    expect(s.result()).toBe('비교를 도감에 기록했어!');
    expect(s.sc.snapshot()!.saved).toBe(true);
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(1);
    expect(s.result()).toBe('방금 기록했어.');
    s.explorer.drag(10);
    expect(s.sc.snapshot()!.saved).toBe(false);
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(2);
    expect(s.result()).toBe('비교를 도감에 기록했어!');
  });

  test('savable again after a further condition change', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    s.store.setPlace(USHUAIA);
    expect(s.sc.snapshot()!.saved).toBe(false);
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(2);
  });

  test.each(['full', 'storage', 'newer'] as const)('failure "%s" shows the eyepiece screen sentence', (reason) => {
    const s = make();
    s.journalState.next = { ok: false, reason };
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    expect(s.result()).toBe(COMPARE_SAVE_FAIL[reason]);
    expect(s.sc.snapshot()!.saved).toBe(false);
    // 다시 누르면 다시 시도한다
    s.journalState.next = { ok: true };
    s.button('도감에 기록')!.click();
    expect(s.result()).toBe('비교를 도감에 기록했어!');
  });

  test('onSaved is called once with the saved record, after the snapshot says saved; not for "방금 기록했어.", a failure or a refused pair (fix wave C, 11)', () => {
    const seen: { id: string; saved: boolean | undefined }[] = [];
    let s!: ReturnType<typeof make>;
    s = make({ onSaved: (r) => void seen.push({ id: r.id, saved: s.sc.snapshot()?.saved }) });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    expect(seen).toEqual([{ id: s.added[0].id, saved: true }]);
    s.button('도감에 기록')!.click(); // 같은 쌍: 방금 기록했어
    expect(seen).toHaveLength(1);
    s.explorer.drag(10);
    s.journalState.next = { ok: false, reason: 'storage' };
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(2);
    expect(seen).toHaveLength(1);
  });

  test('the factory refusing the pair shows "이 비교는 기록할 수 없어."', () => {
    const s = make({ factory: { comparison: () => null } });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    expect(s.result()).toBe('이 비교는 기록할 수 없어.');
    expect(s.added).toHaveLength(0);
  });

  test('the result line is a status region and clears when the pair changes', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    const region = s.slot.querySelector('[role="status"]')!;
    s.store.setPlace(USHUAIA);
    expect(s.slot.querySelector('[role="status"]')).toBe(region);
    expect(s.result()).toBe('');
  });
});

describe('sky compare: stop and destroy', () => {
  test('releases every lock exactly once, clears the bar, hides the still and keeps the conditions', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    s.store.setPlace(SYDNEY);
    const view = s.explorer.state().view;
    s.log.length = 0;
    s.sc.stop();
    s.sc.stop();
    expect(s.log).toEqual([
      'setPlaybackLocked:false', 'setSteadyView:false', 'lockLook:false', 'setModeLocked:false', 'setViewButtonEnabled:true', 'setActive:false',
    ]);
    expect(s.slot.childElementCount).toBe(0);
    expect(s.sc.still().hidden).toBe(true);
    expect(s.store.get().place).toBe(SYDNEY);
    expect(s.explorer.state().view).toEqual(view);
    expect(s.sc.active()).toBe(false);
    expect(s.sc.snapshot()).toBeNull();
    expect(s.counts.store).toBe(0);
    expect(s.explorer.listeners.size).toBe(0);
    expect(s.restored.size).toBe(0);
    expect(s.ov.listeners.size).toBe(0);
  });

  test('"그만두기" stops', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.button('그만두기')!.click();
    expect(s.sc.active()).toBe(false);
    expect(s.log).toContain('setActive:false');
  });

  test('same direction never locks the look and releases it once on stop', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    expect(s.log.filter((l) => l.startsWith('lockLook'))).toEqual([]);
    s.sc.stop();
    s.sc.stop();
    expect(s.log.filter((l) => l.startsWith('lockLook'))).toEqual(['lockLook:false']);
  });

  test('pending frames are cancelled on stop', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.explorer.drag(5);
    expect(s.frames.size).toBe(1);
    s.sc.stop();
    expect(s.frames.size).toBe(0);
  });

  test('destroy stops and removes the still canvas; idempotent', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    s.log.length = 0;
    s.sc.destroy();
    s.sc.destroy();
    expect(s.log).toEqual([
      'setPlaybackLocked:false', 'setSteadyView:false', 'lockLook:false', 'setModeLocked:false', 'setViewButtonEnabled:true', 'setActive:false',
    ]);
    expect(s.counts.store).toBe(0);
    expect(s.explorer.listeners.size).toBe(0);
    expect(s.restored.size).toBe(0);
    expect(s.ov.listeners.size).toBe(0);
    expect(s.frames.size).toBe(0);
    expect(s.container.querySelector('canvas')).toBeNull();
    s.sc.start('sameDirection', SKY);
    expect(s.sc.active()).toBe(false);
  });

  test('no leaks after 50 start/stop cycles', () => {
    const s = make();
    for (let i = 0; i < 50; i++) {
      s.sc.start(i % 2 ? 'sameSubject' : 'sameDirection', i % 2 ? ORION : SKY);
      s.explorer.drag(1);
      s.sc.stop();
    }
    expect(s.counts.store).toBe(0);
    expect(s.explorer.listeners.size).toBe(0);
    expect(s.restored.size).toBe(0);
    expect(s.ov.listeners.size).toBe(0);
    expect(s.frames.size).toBe(0);
    expect(s.container.querySelectorAll('canvas')).toHaveLength(1);
    expect(s.log.filter((l) => l === 'setActive:true')).toHaveLength(50);
    expect(s.log.filter((l) => l === 'setActive:false')).toHaveLength(50);
  });
});

describe('sky compare: screens', () => {
  test('no capture while a screen is open, one after it closes; the comparison stays active', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.setScreen(true);
    s.explorer.drag(10);
    s.store.setPlace(SYDNEY);
    s.settle();
    s.advance(1000);
    expect(s.captures).toHaveLength(1);
    expect(s.sc.active()).toBe(true);
    s.setScreen(false);
    s.settle();
    expect(s.captures).toHaveLength(2);
    s.settle();
    expect(s.captures).toHaveLength(2);
  });

  test('a sheet or modal notification (no screen change) does not capture', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.setScreen(false);
    s.settle();
    expect(s.captures).toHaveLength(1);
  });

  test('started while a screen is open: the first capture waits for the screen to close', () => {
    const s = make({ screenOpen: true });
    s.sc.start('sameDirection', SKY);
    expect(s.captures).toHaveLength(0);
    expect(s.sc.active()).toBe(true);
    s.setScreen(false);
    s.settle();
    expect(s.captures).toHaveLength(1);
  });
});

describe('sky compare: capture failure and restore', () => {
  test('a failed capture sets stillFailed; saving still works; the next view change retries', () => {
    const s = make();
    s.sceneState.result = false;
    s.sc.start('sameDirection', SKY);
    expect(s.sc.stillFailed()).toBe(true);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(1);
    s.sceneState.result = true;
    s.explorer.drag(3);
    s.settle();
    expect(s.sc.stillFailed()).toBe(false);
  });

  test('a failed capture is retried on the next condition change in the same direction', () => {
    const s = make();
    s.sceneState.result = false;
    s.sc.start('sameDirection', SKY);
    s.sceneState.result = true;
    s.store.setInstant(new Date(T0.getTime() + 3600_000));
    s.settle();
    expect(s.captures).toHaveLength(2);
    expect(s.sc.stillFailed()).toBe(false);
  });

  test('retake() captures right away and subscribers hear the change', () => {
    const s = make();
    s.sceneState.result = false;
    s.sc.start('sameDirection', SKY);
    let n = 0;
    s.sc.subscribe(() => n++);
    s.sceneState.result = true;
    s.sc.retake();
    expect(s.captures).toHaveLength(2);
    expect(s.sc.stillFailed()).toBe(false);
    expect(n).toBe(1);
  });

  test('scene.onRestored recaptures once', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    for (const l of [...s.restored]) l();
    s.settle();
    expect(s.captures).toHaveLength(2);
  });
});

describe('sky compare: replay', () => {
  test('with a frozen start: no save button, the replay sentence, replay in the snapshot', () => {
    const s = make();
    const frozen: SavedState = {
      ...liveState(s),
      place: { id: 'sydney', nameKo: '시드니', latDeg: SYDNEY.latDeg, lonDeg: SYDNEY.lonDeg, elevationM: SYDNEY.elevationM, timeZone: SYDNEY.timeZone },
    };
    s.sc.start('sameSubject', ORION, frozen);
    expect(s.statusLine()).toBe('기록한 비교를 다시 보고 있어.');
    expect(s.slot.querySelector('.sc-save')).toBeNull();
    expect(s.buttons().map((b) => b.textContent)).toEqual(['그만두기']);
    const snap = s.sc.snapshot()!;
    expect(snap.replay).toBe(true);
    expect(snap.a.place.id).toBe('sydney');
    expect(snap.varies).toBe('place');
    // 정지 화면은 기록의 장소(도시 목록의 장소)로
    expect(s.captures[0].place).toEqual(SYDNEY);
    // 둘 다 달라도 되돌리기가 없다
    s.store.setInstant(new Date(T0.getTime() + 3600_000));
    expect(s.statusLine()).toBe('기록한 비교를 다시 보고 있어.');
    expect(s.buttons().map((b) => b.textContent)).toEqual(['그만두기']);
  });
});

describe('sky compare: replay field of view', () => {
  // 고칠 차례 B: 다시 보기는 지금의 시야각을 그대로 둔다(앱에 시야각을 되돌리는 조절이 없다). 살아 있는 하늘과 정지 화면이 같은 넓이다.
  test('a frozen start with another fov: the live aim and the still keep the current fov', () => {
    const s = make();
    const base = liveState(s);
    const before = s.explorer.state().view.fovDeg;
    const frozen: SavedState = { ...base, view: { ...base.view, fovDeg: 40 } };
    s.sc.start('sameSubject', ORION, frozen);
    expect(s.explorer.state().view.fovDeg).toBe(before);
    expect(s.captures[0].view.fovDeg).toBe(before);
    const snap = s.sc.snapshot()!;
    expect(snap.b.view.azDeg).toBeCloseTo(s.explorer.state().view.azDeg, 9);
    expect(snap.b.view.altDeg).toBeCloseTo(s.explorer.state().view.altDeg, 9);
    s.store.setPlace(SYDNEY);
    expect(s.explorer.state().view.fovDeg).toBe(before);
    expect(s.captures.every((c) => c.view.fovDeg === before)).toBe(true);
  });

  test('a frozen same-direction start with fov 20: the recorded direction, the current fov', () => {
    const s = make();
    const base = liveState(s);
    const before = s.explorer.state().view.fovDeg;
    const frozen: SavedState = { ...base, view: { ...base.view, azDeg: 45, altDeg: 20, fovDeg: 20 } };
    s.sc.start('sameDirection', SKY, frozen);
    expect(s.explorer.state().view).toMatchObject({ azDeg: 45, altDeg: 20, fovDeg: before });
    expect(s.captures[0].view.fovDeg).toBe(before);
  });
});

describe('sky compare: hint, layout and showing', () => {
  test('setHint puts its text on the first line of the bar and notifies', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    let n = 0;
    s.sc.subscribe(() => n++);
    s.sc.setHint('시드니로 가 봐.');
    const first = s.slot.querySelector('.sky-compare-bar')!.firstElementChild as HTMLElement;
    expect(first.textContent).toBe('시드니로 가 봐.');
    expect(first.hidden).toBe(false);
    expect(n).toBe(1);
    s.sc.setHint(null);
    expect(first.hidden).toBe(true);
    expect(n).toBe(2);
  });

  test('a hint set before start shows when it starts', () => {
    const s = make();
    s.sc.setHint('먼저 해 봐.');
    s.sc.start('sameDirection', SKY);
    expect((s.slot.querySelector('.sky-compare-bar')!.firstElementChild as HTMLElement).textContent).toBe('먼저 해 봐.');
  });

  test.each([
    [{ width: 1280, height: 720 }, 'side'],
    [{ width: 900, height: 600 }, 'side'],
    [{ width: 899, height: 700 }, 'alternate'],
    [{ width: 1000, height: 599 }, 'alternate'],
    [{ width: 1000, height: 1000 }, 'alternate'],
    [{ width: 360, height: 640 }, 'alternate'],
  ] as const)('layout for %o is %s', (viewport, expected) => {
    const s = make({ viewport });
    expect(s.sc.layout()).toBe(expected);
  });

  test('showing starts live and setShowing switches and notifies', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    expect(s.sc.showing()).toBe('live');
    let n = 0;
    s.sc.subscribe(() => n++);
    s.sc.setShowing('frozen');
    expect(s.sc.showing()).toBe('frozen');
    s.sc.setShowing('frozen');
    expect(n).toBe(1);
  });
});

describe('sky compare: subscription', () => {
  test('condition changes and same-direction view changes notify; nothing else spuriously', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    let n = 0;
    s.sc.subscribe(() => n++);
    s.store.setPlace(SYDNEY);
    expect(n).toBe(1);
    s.explorer.drag(5);
    expect(n).toBe(2);
    s.advance(500); // 다시 찍기는 그림만 바꾼다(성공이 그대로면 알리지 않는다)
    expect(n).toBe(2);
  });

  test('the save notifies', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    let n = 0;
    s.sc.subscribe(() => n++);
    s.button('도감에 기록')!.click();
    expect(n).toBe(1);
  });
});

// ---------- Fix round 1 ----------

const MINE_SEOUL: Place = { id: 'my-location', nameKo: '내 위치', latDeg: 37.5665, lonDeg: 126.978, elevationM: 38, timeZone: 'Asia/Seoul' };
const MINE_BUSAN: Place = { id: 'my-location', nameKo: '내 위치', latDeg: 35.18, lonDeg: 129.08, elevationM: 0, timeZone: 'Asia/Seoul' };
const MINE_SOUTH: Place = { id: 'my-location', nameKo: '내 위치', latDeg: -33.87, lonDeg: -70.04, elevationM: 0, timeZone: 'America/Santiago' };

describe('sky compare: live display options on both sides', () => {
  test('options toggled during a comparison: optionsChanged recaptures with them and notifies; the save stores them on both sides', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    let n = 0;
    s.sc.subscribe(() => n++);
    const live = { lines: false, names: true, art: false };
    s.setOptions(live);
    s.sc.optionsChanged();
    expect(n).toBe(1);
    s.settle();
    expect(s.captures).toHaveLength(2);
    expect(s.captures[1].options).toEqual(live);
    expect(s.sc.snapshot()!.a.options).toEqual({ lines: false, names: true });
    s.store.setPlace(SYDNEY);
    s.settle();
    s.button('도감에 기록')!.click();
    const r = s.added[0] as ComparisonRecord;
    expect(r.a.options).toEqual({ lines: false, names: true });
    expect(r.b.options).toEqual({ lines: false, names: true });
    expect(isValidComparison(r)).toBe(true);
    expect(s.captures[s.captures.length - 1].options).toEqual(live);
  });

  test('optionsChanged follows the screen rule', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    s.advance(1000);
    s.setScreen(true);
    s.setOptions({ lines: false, names: false, art: false });
    s.sc.optionsChanged();
    s.settle();
    expect(s.captures).toHaveLength(1);
    s.setScreen(false);
    s.settle();
    expect(s.captures).toHaveLength(2);
    expect(s.captures[1].options).toEqual({ lines: false, names: false, art: false });
  });

  test('a replay shows the live options on both sides', () => {
    const s = make();
    const frozen: SavedState = { ...liveState(s), options: { lines: false, names: true } };
    s.sc.start('sameSubject', ORION, frozen);
    expect(s.captures[0].options).toEqual({ lines: true, names: false, art: false });
    expect(s.sc.snapshot()!.a.options).toEqual({ lines: true, names: false });
  });

  test('optionsChanged while inactive does nothing', () => {
    const s = make();
    s.sc.optionsChanged();
    expect(s.captures).toHaveLength(0);
    expect(s.frames.size).toBe(0);
  });
});

describe('sky compare: save while a capture is pending', () => {
  test('captures right away with the current view before saving and cancels the pending frame', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.settle();
    s.advance(1000);
    s.explorer.drag(10);
    s.advance(16); // 찍었다
    const before = s.captures.length;
    s.explorer.drag(10);
    s.advance(10); // 100ms 안: 아직 찍지 않았다
    expect(s.captures).toHaveLength(before);
    expect(s.frames.size).toBe(1);
    s.button('도감에 기록')!.click();
    expect(s.captures).toHaveLength(before + 1);
    expect(s.frames.size).toBe(0);
    const r = s.added[0] as ComparisonRecord;
    const last = s.captures[s.captures.length - 1];
    expect({ ...last.view }).toEqual({ azDeg: r.a.view.azDeg, altDeg: r.a.view.altDeg, fovDeg: r.a.view.fovDeg });
    s.settle();
    expect(s.captures).toHaveLength(before + 1);
  });

  test('with nothing pending the save does not capture', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.settle();
    const before = s.captures.length;
    s.button('도감에 기록')!.click();
    expect(s.captures).toHaveLength(before);
  });
});

describe('sky compare: starting from my location', () => {
  test('aims and captures from the rounded coordinates that are saved', () => {
    const s = make({ place: MINE_SEOUL });
    s.sc.start('sameSubject', ORION);
    const rounded: Place = { ...MINE_SEOUL, latDeg: 37.6, lonDeg: 127, elevationM: 0 };
    expect(s.captures[0].place).toEqual(rounded);
    const aim = aimAtSubject(ORION, rounded, T0, sky, 70).view;
    expect(s.explorer.state().view.azDeg).toBeCloseTo(aim.azDeg, 9);
    expect(s.explorer.state().view.altDeg).toBeCloseTo(aim.altDeg, 9);
    const a = s.sc.snapshot()!.a;
    expect(a.place).toEqual({ id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127, elevationM: 0, timeZone: 'Asia/Seoul' });
    expect(a.view.azDeg).toBeCloseTo(aim.azDeg, 9);
    // 다시 보기도 같은 자리에서 겨눈다
    const s2 = make({ place: SEOUL });
    s2.sc.start('sameSubject', ORION, a);
    expect(s2.captures[0].view.azDeg).toBeCloseTo(aim.azDeg, 9);
    expect(s2.captures[0].view.altDeg).toBeCloseTo(aim.altDeg, 9);
  });

  test('the live aim from my location uses the rounded coordinates too', () => {
    const s = make();
    s.sc.start('sameSubject', ORION);
    s.store.setPlace(MINE_SEOUL);
    const aim = aimAtSubject(ORION, { ...MINE_SEOUL, latDeg: 37.6, lonDeg: 127, elevationM: 0 }, T0, sky, 70).view;
    expect(s.explorer.state().view.azDeg).toBeCloseTo(aim.azDeg, 9);
    expect(s.sc.snapshot()!.b.view.azDeg).toBeCloseTo(aim.azDeg, 9);
  });
});

describe('sky compare: two places with the same name', () => {
  test('the bar and the captions add the rounded coordinates', () => {
    const s = make({ place: MINE_SEOUL });
    s.sc.start('sameDirection', SKY);
    expect(s.sc.captions().a).toEqual(['내 위치 · 2026-01-15 21:00']);
    s.store.setPlace(MINE_BUSAN);
    expect(s.statusLine()).toBe('내 위치 (37.6°, 127.0°) → 내 위치 (35.2°, 129.1°) · 같은 순간');
    expect(s.sc.captions()).toEqual({
      a: ['내 위치 (37.6°, 127.0°) · 2026-01-15 21:00'],
      b: ['내 위치 (35.2°, 129.1°) · 2026-01-15 21:00'],
    });
  });

  test('negative coordinates keep their minus sign', () => {
    const s = make({ place: MINE_SEOUL });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(MINE_SOUTH);
    expect(s.statusLine()).toBe('내 위치 (37.6°, 127.0°) → 내 위치 (-33.9°, -70.0°) · 같은 순간');
  });

  test('different names stay names alone', () => {
    const s = make({ place: MINE_SEOUL });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    expect(s.statusLine()).toBe('내 위치 → 시드니 · 같은 순간');
  });
});

describe('sky compare: replay in the same direction', () => {
  test('opens in the recorded direction before the first capture', () => {
    const s = make();
    const frozen: SavedState = { ...liveState(s), view: { azDeg: 45, altDeg: 20, fovDeg: 50, mode: 'sky' } };
    s.sc.start('sameDirection', SKY, frozen);
    // 방향은 기록의 것, 시야각은 지금의 것(70°, 고칠 차례 B: 다시 보기는 시야각을 바꾸지 않는다)
    expect(s.explorer.state().view).toEqual({ azDeg: 45, altDeg: 20, fovDeg: 70 });
    expect(s.captures[0].view).toEqual({ azDeg: 45, altDeg: 20, fovDeg: 70 });
    const i = s.log.indexOf('captureStill');
    expect(s.log.slice(0, i)).toContain('setView:sky');
    expect(s.sc.snapshot()!.a.view).toEqual({ azDeg: 45, altDeg: 20, fovDeg: 70, mode: 'sky' });
  });
});

describe('sky compare: a deleted record can be saved again (고칠 차례 B)', () => {
  test('save → delete it from the journal → 도감에 기록 saves a new record (not "방금 기록했어.")', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setInstant(new Date(T0.getTime() + 2 * 3600_000));
    s.button('도감에 기록')!.click();
    expect(s.stored).toHaveLength(1);
    expect(s.sc.snapshot()!.saved).toBe(true);
    let heard = 0;
    s.sc.subscribe(() => heard++);
    s.journal.remove(s.stored[0].id);
    expect(s.stored).toHaveLength(0);
    expect(s.sc.snapshot()!.saved).toBe(false);
    expect(heard).toBeGreaterThan(0); // 미션 패널이 saved 의 바뀜을 듣는다
    expect(s.result()).toBe(''); // "기록했어"는 더 맞지 않다
    s.button('도감에 기록')!.click();
    expect(s.stored).toHaveLength(1);
    expect(s.result()).toBe('비교를 도감에 기록했어!');
    // 남아 있으면 전처럼
    s.button('도감에 기록')!.click();
    expect(s.stored).toHaveLength(1);
    expect(s.result()).toBe('방금 기록했어.');
  });

  test('deleting another record changes nothing; stop unsubscribes from the journal', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.click();
    s.journal.remove('not-there');
    expect(s.sc.snapshot()!.saved).toBe(true);
    expect(s.result()).toBe('비교를 도감에 기록했어!');
    expect(s.journalListeners.size).toBe(1);
    s.sc.stop();
    expect(s.journalListeners.size).toBe(0);
  });
});

describe('sky compare: focus on stop (고칠 차례 B)', () => {
  test('"그만두기" by keyboard: focus goes to the fallback, not <body>', () => {
    const fallback = document.createElement('button');
    document.body.append(fallback);
    const s = make({ returnFocus: () => fallback.focus() });
    s.sc.start('sameDirection', SKY);
    const stop = s.button('그만두기')!;
    stop.focus();
    expect(document.activeElement).toBe(stop);
    stop.click();
    expect(s.sc.active()).toBe(false);
    expect(document.activeElement).toBe(fallback);
  });

  test('stopped while focus is inside the bar (another button): focus moves too', () => {
    const fallback = document.createElement('button');
    document.body.append(fallback);
    const s = make({ returnFocus: () => fallback.focus() });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.button('도감에 기록')!.focus();
    s.sc.stop();
    expect(document.activeElement).toBe(fallback);
  });

  test('stopped by something else (focus outside the comparison): focus is not moved', () => {
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    let called = 0;
    const s = make({ returnFocus: () => void called++ });
    s.sc.start('sameDirection', SKY);
    elsewhere.focus();
    s.sc.stop();
    expect(called).toBe(0);
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('sky compare: a throw during start releases every lock (고칠 차례 B)', () => {
  const taken = (log: string[]) => log.filter((l) => /^(setPlaybackLocked|setSteadyView|setModeLocked|setViewButtonEnabled|lockLook|setActive):/.test(l));
  /** 잡은 잠금마다 풀었는가: 마지막 값이 모두 "풀림" */
  function released(log: string[]) {
    const last = new Map<string, string>();
    for (const l of taken(log)) {
      const [k, v] = l.split(':');
      last.set(k, v);
    }
    const free: Record<string, string> = {
      setPlaybackLocked: 'false', setSteadyView: 'false', setModeLocked: 'false', setViewButtonEnabled: 'true', lockLook: 'false', setActive: 'false',
    };
    for (const [k, v] of last) expect(`${k}:${v}`).toBe(`${k}:${free[k]}`);
  }

  test('scene.captureStill throws: locks released, inactive, no listeners left, and a later start works', () => {
    const s = make();
    const real = s.scene.captureStill;
    s.scene.captureStill = () => {
      throw new Error('boom');
    };
    expect(() => s.sc.start('sameSubject', ORION)).toThrow('boom');
    expect(s.sc.active()).toBe(false);
    expect(s.sc.snapshot()).toBeNull();
    released(s.log);
    expect(s.log).toContain('setPlaybackLocked:false');
    expect(s.log).toContain('lockLook:false');
    expect(s.counts.store).toBe(0);
    expect(s.explorer.listeners.size).toBe(0);
    expect(s.restored.size).toBe(0);
    expect(s.ov.listeners.size).toBe(0);
    expect(s.journalListeners.size).toBe(0);
    expect(s.slot.childElementCount).toBe(0);
    s.scene.captureStill = real;
    s.sc.start('sameSubject', ORION);
    expect(s.sc.active()).toBe(true);
    expect(s.log.at(-1)).toBe('setActive:true');
  });

  test('aiming at the subject throws (before the session exists): locks released, inactive, a later start works', () => {
    const s = make();
    const real = s.explorer.setView.bind(s.explorer);
    s.explorer.setView = () => {
      throw new Error('aim');
    };
    expect(() => s.sc.start('sameSubject', ORION)).toThrow('aim');
    expect(s.sc.active()).toBe(false);
    released(s.log);
    expect(s.log).toContain('setPlaybackLocked:false');
    expect(s.log).toContain('setModeLocked:false');
    expect(s.log).toContain('lockLook:false');
    expect(s.log).toContain('setViewButtonEnabled:true');
    s.explorer.setView = real;
    s.sc.start('sameSubject', ORION);
    expect(s.sc.active()).toBe(true);
    s.sc.stop();
    released(s.log);
  });
});

describe('sky compare: 그림(art) 은 저장할 때 두 쪽에 같게', () => {
  test('그림을 켜고 저장하면 두 쪽 모두 art: true, 찍는 요청은 art: true', () => {
    const s = make();
    s.setOptions({ lines: true, names: true, art: true });
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.settle();
    expect(s.captures[s.captures.length - 1].options).toStrictEqual({ lines: true, names: true, art: true });
    s.button('도감에 기록')!.click();
    const r = s.added[0] as ComparisonRecord;
    expect(r.a.options).toStrictEqual({ lines: true, names: true, art: true });
    expect(r.b.options).toStrictEqual({ lines: true, names: true, art: true });
    expect(isValidComparison(r)).toBe(true);
    expect(parseRecord(JSON.parse(JSON.stringify(r)))).toStrictEqual(r);
  });
  test('그림을 끄고 저장하면 어느 쪽에도 art 키가 없다', () => {
    const s = make();
    s.setOptions({ lines: true, names: true, art: false });
    s.sc.start('sameSubject', ORION);
    s.store.setPlace(SYDNEY);
    s.settle();
    s.button('도감에 기록')!.click();
    const r = s.added[0] as ComparisonRecord;
    expect(r.a.options).toStrictEqual({ lines: true, names: true });
    expect(r.b.options).toStrictEqual({ lines: true, names: true });
    expect('art' in r.a.options || 'art' in r.b.options).toBe(false);
    expect(isValidComparison(r)).toBe(true);
  });
  test('art: true 로 얼린 기록을 다시 볼 때도 지금의 표시 설정을 쓴다', () => {
    const s = make();
    s.setOptions({ lines: true, names: true, art: false });
    const frozen: SavedState = { ...liveState(s), options: { lines: true, names: true, art: true } };
    s.sc.start('sameSubject', ORION, frozen);
    expect(s.captures[0].options).toStrictEqual({ lines: true, names: true, art: false });
    expect(s.sc.snapshot()!.a.options).toStrictEqual({ lines: true, names: true });
  });
});

describe('sky compare: pictures that finish loading (작업 7)', () => {
  const art = (s: ReturnType<typeof setup>) => s.setOptions({ lines: true, names: true, art: true });

  test('a pinned picture that finishes loading schedules one retake through the 100 ms rule, with the same still request', () => {
    const s = make();
    art(s);
    s.sc.start('sameSubject', ORION);
    s.store.setPlace(SYDNEY);
    s.settle();
    const n = s.captures.length;
    const last = s.captures.at(-1)!;
    s.pinned.add('orion.webp');
    s.advance(10); // 마지막 찍기에서 100ms 가 지나지 않았다
    s.loadArt('orion.webp');
    expect(s.captures).toHaveLength(n); // 듣는 함수 안에서 찍지 않는다
    s.advance(16);
    expect(s.captures).toHaveLength(n); // 100ms 규칙
    s.settle();
    expect(s.captures).toHaveLength(n + 1);
    expect(s.captures.at(-1)).toStrictEqual(last); // 같은 정지 화면(장소·순간·시선·표시 설정)
  });

  test('many loads within the window → one retake (coalesced)', () => {
    const s = make();
    art(s);
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    const n = s.captures.length;
    for (const f of ['a.webp', 'b.webp', 'c.webp', 'd.webp']) s.pinned.add(f);
    for (const f of ['a.webp', 'b.webp', 'c.webp', 'd.webp']) s.loadArt(f);
    s.settle();
    expect(s.captures).toHaveLength(n + 1);
    // 다시 찍기 뒤에 더 받을 것이 없으면 아무것도 걸리지 않는다
    s.settle();
    expect(s.frames.size).toBe(0);
    expect(s.captures).toHaveLength(n + 1);
  });

  test('a loaded file that is not pinned (only the live side wanted it) does not retake', () => {
    const s = make();
    art(s);
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    const n = s.captures.length;
    s.loadArt('live-only.webp');
    s.settle();
    expect(s.captures).toHaveLength(n);
  });

  test('stop releases the still art once and stops listening; a load after stop captures nothing and does not throw', () => {
    const s = make();
    art(s);
    s.sc.start('sameSubject', ORION);
    s.pinned.add('orion.webp');
    expect(s.artLoaded.size).toBe(1);
    s.sc.stop();
    expect(s.artReleases.n).toBe(1);
    expect(s.pinned.size).toBe(0);
    expect(s.artLoaded.size).toBe(0);
    const n = s.captures.length;
    expect(() => s.loadArt('orion.webp')).not.toThrow();
    s.settle();
    expect(s.captures).toHaveLength(n);
  });

  test('stop while a load-triggered retake is pending: nothing is captured afterwards', () => {
    const s = make();
    art(s);
    s.sc.start('sameSubject', ORION);
    s.pinned.add('orion.webp');
    s.loadArt('orion.webp');
    const n = s.captures.length;
    s.sc.stop();
    s.settle();
    expect(s.captures).toHaveLength(n);
  });

  test('a start that throws releases the still art too', () => {
    const s = make();
    s.scene.captureStill = () => {
      throw new Error('boom');
    };
    expect(() => s.sc.start('sameSubject', ORION)).toThrow('boom');
    expect(s.artReleases.n).toBe(1);
    expect(s.artLoaded.size).toBe(0);
  });

  test('regression guard (cannot fail on the load listener alone: closing a screen also retakes): a load while a screen is open waits for the screen to close (one capture then)', () => {
    const s = make();
    art(s);
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    const n = s.captures.length;
    s.setScreen(true);
    s.pinned.add('a.webp');
    s.loadArt('a.webp');
    s.settle();
    expect(s.captures).toHaveLength(n);
    s.setScreen(false);
    s.settle();
    expect(s.captures).toHaveLength(n + 1);
  });

  test('regression guard: options changed (art on → off) retakes; the capture carries art: false', () => {
    const s = make();
    art(s);
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.setOptions({ lines: true, names: true, art: false });
    s.sc.optionsChanged();
    s.settle();
    expect(s.captures.at(-1)!.options).toStrictEqual({ lines: true, names: true, art: false });
  });

  test('regression guard (nothing blocks saving today): saving while pinned pictures are still loading is allowed', () => {
    const s = make();
    art(s);
    s.sc.start('sameDirection', SKY);
    s.pinned.add('a.webp'); // 아직 받는 중
    s.store.setPlace(SYDNEY);
    s.settle();
    s.button('도감에 기록')!.click();
    expect(s.added).toHaveLength(1);
  });
});

describe('sky compare: option changes retake the still at once (fix wave B 2)', () => {
  test('a toggle 10 ms after a capture: the still is retaken synchronously with the new options (before the next frame)', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.settle();
    const n = s.captures.length;
    s.advance(10); // 마지막 찍기에서 10ms
    s.setOptions({ lines: true, names: true, art: true });
    s.sc.optionsChanged();
    expect(s.captures).toHaveLength(n + 1); // 100ms 를 기다리지 않는다
    expect(s.captures.at(-1)!.options).toStrictEqual({ lines: true, names: true, art: true });
    s.advance(16); // 다음 프레임: 이미 새 표시 설정의 그림이다
    expect(s.captures).toHaveLength(n + 1);
    s.settle();
    expect(s.captures).toHaveLength(n + 1); // 걸려 있던 찍기가 없다
  });

  test('many toggles in one tick: one capture per toggle at most, and the last options win', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    const n = s.captures.length;
    const seq: SkyOptions[] = [
      { lines: false, names: false, art: false },
      { lines: true, names: false, art: true },
      { lines: true, names: true, art: false },
    ];
    for (const o of seq) {
      s.setOptions(o);
      s.sc.optionsChanged();
    }
    expect(s.captures.length - n).toBeGreaterThan(0);
    expect(s.captures.length - n).toBeLessThanOrEqual(seq.length);
    expect(s.captures.at(-1)!.options).toStrictEqual(seq.at(-1));
    s.settle();
    expect(s.captures.at(-1)!.options).toStrictEqual(seq.at(-1));
  });

  test('an option change cancels a pending throttled retake (no second capture of the same still)', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.explorer.drag(3); // 찍기가 걸린다
    s.advance(16);
    const n = s.captures.length;
    s.advance(10);
    s.sc.optionsChanged();
    const m = s.captures.length;
    expect(m).toBeGreaterThan(n);
    s.settle();
    expect(s.captures.length).toBe(m);
  });

  test('an option change while the scene cannot capture (context lost) marks the still failed; the restore retakes', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.sceneState.result = false;
    s.sc.optionsChanged();
    expect(s.sc.stillFailed()).toBe(true);
    s.sceneState.result = true;
    for (const l of [...s.restored]) l();
    s.settle();
    expect(s.sc.stillFailed()).toBe(false);
  });

  test('requestRetake (font load and other notices) keeps the 100 ms rule and coalesces', () => {
    const s = make();
    s.sc.start('sameDirection', SKY);
    s.store.setPlace(SYDNEY);
    s.settle();
    const n = s.captures.length;
    s.advance(10);
    s.sc.requestRetake();
    s.sc.requestRetake();
    expect(s.captures).toHaveLength(n);
    s.advance(16);
    expect(s.captures).toHaveLength(n);
    s.settle();
    expect(s.captures).toHaveLength(n + 1);
  });

  test('picture loads are still coalesced into one throttled retake after an option change', () => {
    const s = make();
    s.setOptions({ lines: true, names: true, art: true });
    s.sc.start('sameDirection', SKY);
    s.advance(1000);
    s.sc.optionsChanged();
    const n = s.captures.length;
    for (const f of ['a.webp', 'b.webp', 'c.webp']) s.pinned.add(f);
    for (const f of ['a.webp', 'b.webp', 'c.webp']) s.loadArt(f);
    expect(s.captures).toHaveLength(n);
    s.settle();
    expect(s.captures).toHaveLength(n + 1);
  });
});
