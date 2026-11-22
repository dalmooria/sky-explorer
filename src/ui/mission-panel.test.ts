// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { observability } from '../astro/observability';
import { starVisibility } from '../astro/sky-light';
import type { Place } from '../astro/types';
import { makeComparison } from '../compare/compare';
import { describeDifference } from '../compare/difference';
import * as subjectModule from '../compare/subject';
import { subjectSky } from '../compare/subject';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { createJournalStore, type JournalStore } from '../journal/journal-store';
import { DATA_VERSION, type ComparisonRecord, type SavedPlace, type SavedState, type Subject } from '../journal/record';
import { judge, MISSIONS, missionsDone, nextMission, orderForMission, type Mission, type MissionId } from '../missions/missions';
import { eyepiecesFor, SCOPES } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import type { Equipment } from '../optics/equipment';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { targetById } from '../targets/targets';
import { createMissionPanel, MISSION_TEXT, type MissionPanel } from './mission-panel';
import { createOverlays, type Overlays } from './overlays';
import type { SkyCompareSnapshot } from './sky-compare';

vi.mock('../compare/subject', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../compare/subject')>();
  return { ...actual, suggestForSubject: vi.fn(actual.suggestForSubject) };
});
const suggestSpy = vi.mocked(subjectModule.suggestForSubject);

const sky: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);
const known = { constellations: new Set(sky.constellations.map((c) => c.iau)) as ReadonlySet<string> };

const place = (id: string): Place => placeById(id)!;
const saved = (id: string): SavedPlace => {
  const p = place(id);
  return { id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone };
};
const SEOUL = place('seoul');
const SYDNEY = place('sydney');
const JAN = new Date('2026-01-15T12:00:00Z'); // 서울 21:00
const H = 3_600_000;
const D = 24 * H;
const EYE: Equipment = { kind: 'eye' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const S70_20: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const S70_10: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' };
const S130_25: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };
const ORI: Subject = { type: 'constellation', iau: 'Ori' };
const UMI: Subject = { type: 'constellation', iau: 'UMi' };
const UMA: Subject = { type: 'constellation', iau: 'UMa' };

const mission = (id: MissionId): Mission => MISSIONS.find((m) => m.id === id)!;

function state(over: Partial<SavedState> = {}): SavedState {
  return {
    place: saved('seoul'), instantIso: JAN.toISOString(), equipment: EYE, targetId: null,
    view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false },
    data: { ...DATA_VERSION }, ...over,
  };
}
let seq = 0;
const rid = () => `r${++seq}`;
const need = (r: ComparisonRecord | null): ComparisonRecord => {
  expect(r).not.toBeNull();
  return r!;
};
const placePair = (subject: Subject, a: SavedPlace, b: SavedPlace, iso = JAN.toISOString()) =>
  need(makeComparison(rid(), iso, 'sky', subject, 'sameSubject', state({ place: a, instantIso: iso }), state({ place: b, instantIso: iso })));
const instantPair = (subject: Subject, isoA: string, isoB: string, p = saved('seoul')) =>
  need(makeComparison(rid(), isoA, 'sky', subject, 'sameSubject', state({ place: p, instantIso: isoA }), state({ place: p, instantIso: isoB })));
const equipPair = (targetId: string, ea: Equipment, eb: Equipment, iso = '2026-01-15T10:00:00.000Z') =>
  need(makeComparison(rid(), iso, 'eyepiece', { type: 'target', id: targetId }, null,
    state({ instantIso: iso, equipment: ea, targetId }), state({ instantIso: iso, equipment: eb, targetId })));
const plusIso = (d: Date, ms: number) => new Date(d.getTime() + ms).toISOString();

/** 미션마다 그 미션을 끝내는 기록. */
const DONE: Record<MissionId, () => ComparisonRecord> = {
  placeOrion: () => placePair(ORI, saved('seoul'), saved('sydney')),
  placeLittleBear: () => placePair(UMI, saved('seoul'), { ...saved('seoul'), id: 'lat0', latDeg: 0 }),
  halfYearOrion: () => instantPair(ORI, JAN.toISOString(), plusIso(JAN, 181 * D)),
  nightGreatBear: () => instantPair(UMA, JAN.toISOString(), plusIso(JAN, 6 * H)),
  saturnTwoScopes: () => equipPair('saturn', S70_20, S70_10),
  pleiadesTwoViews: () => equipPair('pleiades', BINO, S130_25),
};

// ---------- 가짜: 하늘 비교, 관측 화면 ----------
function fakeSkyCompare() {
  const listeners = new Set<() => void>();
  const f = {
    on: false,
    snap: null as SkyCompareSnapshot | null,
    hint: null as string | null,
    start: vi.fn((_aim: unknown, _subject: unknown) => {}),
    active: () => f.on,
    snapshot: () => (f.on ? structuredClone(f.snap) : null),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    setHint: vi.fn((t: string | null) => void (f.hint = t === '' ? null : t)),
    notify: () => {
      for (const l of [...listeners]) l();
    },
    /** a 는 처음, b 는 지금(조건 저장소의 지금 값). */
    begin(subject: Subject, a: SavedState, b: SavedState, extra: Partial<SkyCompareSnapshot> = {}) {
      const varies = a.place.latDeg !== b.place.latDeg || a.place.lonDeg !== b.place.lonDeg
        ? (a.instantIso !== b.instantIso ? null : 'place')
        : a.instantIso !== b.instantIso ? 'instant' : null;
      f.on = true;
      f.snap = { aim: 'sameSubject', subject, a, b, varies, saved: false, replay: false, ...extra };
      f.notify();
    },
    end() {
      f.on = false;
      f.snap = null;
      f.notify();
    },
  };
  return f;
}

let container: HTMLElement;
let slot: HTMLElement;
let store: ConditionStore;
let journal: JournalStore;
let overlays: Overlays;
let sc: ReturnType<typeof fakeSkyCompare>;
let observeHandle: ReturnType<Overlays['register']>;
let otherScreen: ReturnType<Overlays['register']>;
let observeOpen: boolean;
let observeHint: string | null;
let panel!: MissionPanel;
let barActive: boolean;
let toasts: string[];
const observe = vi.fn((_id: string) => {});
const onGoTo = vi.fn((_d: Date) => {});
const onOpenMap = vi.fn(() => {});
const returnFocus = vi.fn(() => {});
const onOpen = vi.fn(() => {});

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

const observeSetHint = vi.fn((t: string | null) => void (observeHint = t === '' ? null : t));
function make(at: { place?: Place; instant?: Date } = {}, extra: { onFound?: () => void } = {}): void {
  panel?.destroy();
  overlays?.destroy();
  overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  observeOpen = false;
  observeHint = null;
  observeHandle = overlays.register('observe-screen', 'screen', () => void (observeOpen = false));
  otherScreen = overlays.register('compare-screen', 'screen', () => {});
  sc = fakeSkyCompare();
  barActive = false;
  store.setPlace(at.place ?? SEOUL);
  store.setInstant(at.instant ?? JAN);
  panel = createMissionPanel({
    container,
    slot,
    setActive: (on) => void (barActive = on),
    overlays,
    journal,
    store,
    sky,
    skyCompare: sc,
    observeScreen: { isOpen: () => observeOpen, setHint: observeSetHint },
    overlaysChanged: (l) => overlays.subscribe(l),
    observe,
    onGoTo,
    onOpenMap,
    known,
    toast: { show: (t: string) => void toasts.push(t), append: (t: string) => void toasts.push(t), showing: () => false, text: () => '', destroy: () => {} },
    returnFocus,
    onOpen,
    ...extra,
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  slot = document.createElement('div');
  container.append(slot);
  store = createConditionStore({ place: SEOUL, instant: JAN });
  journal = createJournalStore({ storage: memory() });
  toasts = [];
  for (const f of [observe, onGoTo, onOpenMap, returnFocus, onOpen]) f.mockClear();
  observeSetHint.mockClear();
  suggestSpy.mockClear();
  make();
});
afterEach(() => {
  panel.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => container.querySelector<HTMLElement>('.mission-panel')!;
const buttons = (within: ParentNode = root()) => [...within.querySelectorAll('button')].filter((b) => !b.closest('[hidden]'));
const btn = (text: string, within: ParentNode = root()) => {
  const b = buttons(within).find((x) => x.textContent === text);
  if (!b) throw new Error(`no visible button "${text}" in: ${buttons(within).map((x) => x.textContent).join(', ')}`);
  return b;
};
const hasBtn = (text: string, within: ParentNode = root()) => buttons(within).some((x) => x.textContent === text);
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const panelText = () => root().textContent ?? '';
const barLine = () => slot.querySelector<HTMLElement>('.mb-line')?.textContent ?? null;
const flush = () => new Promise((r) => setTimeout(r, 0));
/** 아이가 스스로 저장한다: 앱처럼 도감에 넣고(도감이 먼저 알린다) 성공하면 패널에 알린다. */
function ownSave(r: ComparisonRecord): void {
  const res = journal.add(r);
  expect(res.ok).toBe(true);
  panel.noteSaved(r);
}

function openOffer(id: MissionId): void {
  panel.open();
  for (let i = 0; i < 6 && root().querySelector('.mp-name')!.textContent !== mission(id).title; i++) click(btn(MISSION_TEXT.other));
  expect(root().querySelector('.mp-name')!.textContent).toBe(mission(id).title);
}
/** 그 미션을 시작하고 보기 i 를 고른다. */
function begin(id: MissionId, choice = 0): void {
  openOffer(id);
  click(btn(MISSION_TEXT.start));
  click(btn(mission(id).choices[choice].text));
}
/** 지금 "다음에 할 일"이 보이는 곳과 글. */
function hints() {
  return { bar: barActive ? barLine() : null, compare: sc.hint, observe: observeHint };
}
function openObserve(): void {
  observeOpen = true;
  observeHandle.opened();
}
function closeObserve(): void {
  observeOpen = false;
  observeHandle.closed();
}
const seoulState = (over: Partial<SavedState> = {}) => state({ place: saved('seoul'), instantIso: JAN.toISOString(), ...over });

describe('offer, other mission, all done', () => {
  test('menu open shows nextMission’s mission with its one line and 시작 / 다른 미션 / 닫기; it is a sheet that does not pause walking', () => {
    const want = nextMission(journal.all(), { place: SEOUL, instant: JAN }, sky, known)!;
    expect(want.id).toBe('placeOrion');
    expect(panel.isOpen()).toBe(false);
    panel.open();
    expect(panel.isOpen()).toBe(true);
    expect(overlays.isOpen('mission-panel')).toBe(true);
    expect(overlays.inputPaused()).toBe(false);
    expect(root().hidden).toBe(false);
    expect(root().querySelector('h2')!.textContent).toBe('미션');
    expect(root().querySelector('.mp-name')!.textContent).toBe('지구 반대편의 오리온자리');
    expect(root().querySelector('.mp-line')!.textContent).toBe('두 곳에서 오리온자리를 견줘 보자.');
    expect(panelText()).not.toContain(want.question); // 묻지 않는다
    expect(buttons().map((b) => b.textContent)).toEqual(['시작', '다른 미션', '닫기']);
    for (const b of buttons()) expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test('the offer line follows the kind and the subject name with the right particle', () => {
    const lines = new Map<string, string>();
    panel.open();
    for (let i = 0; i < 6; i++) {
      lines.set(root().querySelector('.mp-name')!.textContent!, root().querySelector('.mp-line')!.textContent!);
      click(btn('다른 미션'));
    }
    expect(Object.fromEntries(lines)).toEqual({
      '지구 반대편의 오리온자리': '두 곳에서 오리온자리를 견줘 보자.',
      '북쪽과 남쪽의 작은곰자리': '두 곳에서 작은곰자리를 견줘 보자.',
      '여섯 달 뒤의 오리온자리': '두 때의 오리온자리를 견줘 보자.',
      '밤사이의 큰곰자리': '두 때의 큰곰자리를 견줘 보자.',
      '배율이 다른 두 장비로 본 토성': '두 장비로 토성을 견줘 보자.',
      '쌍안경과 망원경의 플레이아데스': '두 장비로 플레이아데스를 견줘 보자.',
    });
  });

  test('"다른 미션" goes to the next undone mission in TABLE order and wraps around (ignoring visibility)', () => {
    panel.open();
    const first = root().querySelector('.mp-name')!.textContent!;
    const start = MISSIONS.findIndex((m) => m.title === first);
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      seen.push(root().querySelector('.mp-name')!.textContent!);
      click(btn('다른 미션'));
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((k) => MISSIONS[(start + k) % 6].title));
  });

  test('"다른 미션" from Sydney at night reaches every undone mission, also ones not visible there; done ones are skipped', () => {
    journal.add(DONE.halfYearOrion());
    make({ place: SYDNEY, instant: new Date('2026-01-15T12:00:00Z') }); // 시드니 23:00
    panel.open();
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      seen.add(root().querySelector('.mp-name')!.textContent!);
      click(btn('다른 미션'));
    }
    expect([...seen].sort()).toEqual(MISSIONS.filter((m) => m.id !== 'halfYearOrion').map((m) => m.title).sort());
  });

  test('"다른 미션" stays while two undone missions remain, even if only one is visible now', () => {
    for (const id of ['placeOrion', 'halfYearOrion', 'saturnTwoScopes', 'pleiadesTwoViews'] as const) journal.add(DONE[id]());
    make({ place: SYDNEY });
    panel.open();
    expect(hasBtn('다른 미션')).toBe(true);
    const a = root().querySelector('.mp-name')!.textContent;
    click(btn('다른 미션'));
    const b = root().querySelector('.mp-name')!.textContent;
    expect(new Set([a, b])).toEqual(new Set(['북쪽과 남쪽의 작은곰자리', '밤사이의 큰곰자리']));
  });

  test('"다른 미션" is hidden when only one mission is left', () => {
    for (const id of MISSIONS.map((x) => x.id).filter((x) => x !== 'nightGreatBear')) journal.add(DONE[id]());
    expect(missionsDone(journal.all(), known)).toHaveLength(5);
    panel.open();
    expect(root().querySelector('.mp-name')!.textContent).toBe('밤사이의 큰곰자리');
    expect(hasBtn('다른 미션')).toBe(false);
    expect(buttons().map((b) => b.textContent)).toEqual(['시작', '닫기']);
  });

  test('with all six done: "미션을 모두 마쳤어!" and 닫기', () => {
    for (const id of MISSIONS.map((x) => x.id)) journal.add(DONE[id]());
    expect(missionsDone(journal.all(), known)).toHaveLength(6);
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('미션을 모두 마쳤어!');
    expect(buttons().map((b) => b.textContent)).toEqual(['닫기']);
    click(btn('닫기'));
    expect(panel.isOpen()).toBe(false);
    expect(returnFocus).toHaveBeenCalled();
  });

  test('a mission already finished by an old record is not offered', () => {
    journal.add(DONE.placeOrion());
    panel.open();
    const titles: string[] = [];
    for (let i = 0; i < 6; i++) {
      titles.push(root().querySelector('.mp-name')!.textContent!);
      click(btn('다른 미션'));
    }
    expect(titles).not.toContain('지구 반대편의 오리온자리');
  });

  test('Escape and 닫기 close the offer and return focus; it never opens by itself', () => {
    panel.open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(panel.isOpen()).toBe(false);
    expect(returnFocus).toHaveBeenCalledTimes(1);
    panel.open();
    click(btn('닫기'));
    expect(panel.isOpen()).toBe(false);
    expect(returnFocus).toHaveBeenCalledTimes(2);
  });
});

describe('the panel does not open by itself (D14)', () => {
  test('creating, condition changes, journal changes and screens opening/closing never open it (idle and doing)', async () => {
    expect(panel.isOpen()).toBe(false);
    store.setPlace(SYDNEY);
    store.setInstant(new Date(JAN.getTime() + 5 * H));
    store.setTarget('saturn');
    journal.add(DONE.nightGreatBear());
    openObserve();
    closeObserve();
    sc.begin(ORI, seoulState(), seoulState());
    sc.end();
    await flush();
    expect(panel.isOpen()).toBe(false);
    make();
    begin('placeOrion');
    expect(panel.isOpen()).toBe(false);
    store.setPlace(SYDNEY);
    store.setPlace(SEOUL);
    journal.add(DONE.nightGreatBear()); // 다른 미션의 기록
    openObserve();
    closeObserve();
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(toasts).toEqual([]);
  });
});

describe('predict', () => {
  test('the question and one button per choice, no right/wrong marks, and 미션 그만두기', () => {
    openOffer('saturnTwoScopes');
    click(btn('시작'));
    expect(root().querySelector('.mp-line')!.textContent).toBe('배율(몇 배로 크게 보이는지)이 높은 쪽에서는 토성이 어떻게 보일까?');
    expect(buttons().map((b) => b.textContent)).toEqual(['더 크게', '똑같이', '더 작게', '미션 그만두기']);
    for (const b of buttons()) {
      expect(b.getAttribute('aria-pressed')).toBeNull();
      expect(b.className).not.toMatch(/correct|right|wrong|answer/);
    }
    expect(panelText()).not.toMatch(/맞|틀/);
  });

  test('choosing closes the panel and shows the bar with the mission title and the next step', () => {
    begin('placeOrion', 1);
    expect(panel.isOpen()).toBe(false);
    expect(barActive).toBe(true);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
    expect(buttons(slot).map((b) => b.textContent)).toEqual(['하늘 비교 시작', '미션 열기']);
    for (const b of buttons(slot)) expect(b.classList.contains('ctl-btn')).toBe(true);
  });

  test('그만두기 in predict clears progress', () => {
    openOffer('placeOrion');
    click(btn('시작'));
    click(btn('미션 그만두기'));
    expect(panel.isOpen()).toBe(false);
    expect(barActive).toBe(false);
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('두 곳에서 오리온자리를 견줘 보자.'); // 다시 제안부터
  });

  test('closing predict with Escape keeps it: the menu reopens the question', () => {
    openOffer('placeOrion');
    click(btn('시작'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(panel.isOpen()).toBe(false);
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe(mission('placeOrion').question);
  });
});

describe('"다음에 할 일": every row of the table, verbatim', () => {
  const T = (id: MissionId) => mission(id).title;

  test('place: before a comparison, visible → "먼저 이 하늘을 기억하자." + "하늘 비교 시작" (→ start sameSubject on the subject)', () => {
    begin('placeOrion');
    expect(hints()).toEqual({ bar: `${T('placeOrion')}: 먼저 이 하늘을 기억하자.`, compare: null, observe: null });
    click(btn('하늘 비교 시작', slot));
    expect(sc.start).toHaveBeenCalledWith('sameSubject', ORI);
    expect(suggestSpy).not.toHaveBeenCalled(); // 보이는 때는 제안을 구하지 않는다
  });

  test('instant: before a comparison, visible → the same row', () => {
    begin('nightGreatBear');
    expect(hints().bar).toBe(`${T('nightGreatBear')}: 먼저 이 하늘을 기억하자.`);
    click(btn('하늘 비교 시작', slot));
    expect(sc.start).toHaveBeenCalledWith('sameSubject', UMA);
  });

  test('all: subject below or the sky bright → goTo: "지금은 오리온자리가 안 보여." + "보이는 때로 이동" (→ onGoTo at a time it is visible)', () => {
    const july = new Date('2026-07-15T03:00:00Z'); // 서울 정오
    make({ instant: july });
    begin('placeOrion');
    expect(hints()).toEqual({ bar: `${T('placeOrion')}: 지금은 오리온자리가 안 보여.`, compare: null, observe: null });
    expect(buttons(slot).map((b) => b.textContent)).toEqual(['보이는 때로 이동', '미션 열기']);
    click(btn('보이는 때로 이동', slot));
    const when = onGoTo.mock.calls[0][0];
    const s = subjectSky(ORI as never, SEOUL, when, sky);
    expect(s.visibility).not.toBe('below');
    expect(starVisibility(s.sunAltDeg)).toBeGreaterThanOrEqual(0.3);
    store.setInstant(when);
    expect(hints().bar).toBe(`${T('placeOrion')}: 먼저 이 하늘을 기억하자.`);
  });

  test('all: neverRises → "여기서는 볼 수 없어. 다른 도시로 가 볼까?" + "지도 열기"', () => {
    // "다른 미션"은 지금 보이는 미션을 먼저 내민다(nextMission): 서울에서 시작하고 시드니로 간다
    begin('placeLittleBear');
    store.setPlace(SYDNEY);
    expect(hints().bar).toBe(`${T('placeLittleBear')}: 여기서는 볼 수 없어. 다른 도시로 가 볼까?`);
    click(btn('지도 열기', slot));
    expect(onOpenMap).toHaveBeenCalledTimes(1);
  });

  test.each(['none', 'noNight'] as const)('all: %s → "가까운 날에는 보기 어려워. 다른 도시로 가 볼까?" + "지도 열기"', (kind) => {
    make({ instant: new Date('2026-07-15T03:00:00Z') });
    suggestSpy.mockReturnValueOnce({ kind });
    begin('placeOrion');
    expect(hints().bar).toBe(`${T('placeOrion')}: 가까운 날에는 보기 어려워. 다른 도시로 가 볼까?`);
    click(btn('지도 열기', slot));
    expect(onOpenMap).toHaveBeenCalledTimes(1);
  });

  test('a bright sky with the subject up also counts as not visible (Seoul at dusk)', () => {
    // 해가 지평선 바로 아래(starVisibility < 0.3)인 때를 찾는다
    let t = new Date('2026-01-15T08:00:00Z');
    while (starVisibility(subjectSky(UMA as never, SEOUL, t, sky).sunAltDeg) >= 0.3 || starVisibility(subjectSky(UMA as never, SEOUL, t, sky).sunAltDeg) <= 0) t = new Date(t.getTime() + 5 * 60_000);
    expect(subjectSky(UMA as never, SEOUL, t, sky).visibility).not.toBe('below');
    make({ instant: t });
    begin('nightGreatBear');
    expect(hints().bar).toBe(`${T('nightGreatBear')}: 지금은 큰곰자리가 안 보여.`);
  });

  test('place: comparing, place unchanged → in the comparison bar (text only) "위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐."; the reopened panel keeps "지도에서 먼 도시를 골라 봐." + "지도 열기"', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), seoulState());
    expect(hints()).toEqual({ bar: null, compare: `${T('placeOrion')}: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.`, observe: null });
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('지도에서 먼 도시를 골라 봐.');
    expect(hasBtn('지도 열기')).toBe(true);
    panel.close();
    expect(barActive).toBe(false);
  });

  test('instant: comparing, instant unchanged → the two instant sentences', () => {
    begin('halfYearOrion');
    sc.begin(ORI, seoulState(), seoulState());
    expect(sc.hint).toBe(`${T('halfYearOrion')}: 날짜를 여섯 달 뒤로, 시각은 그대로 두고 바꿔 봐.`);
    sc.end();
    panel.open();
    click(btn('미션 그만두기'));
    begin('nightGreatBear');
    sc.begin(UMA, seoulState(), seoulState());
    expect(sc.hint).toBe(`${T('nightGreatBear')}: 시간을 네 시간에서 열 시간쯤 뒤로 바꿔 봐. 날짜를 넘겨도 돼.`);
  });

  test('place/instant: comparing, one condition changed → "이제 \'도감에 기록\'을 눌러 봐."', () => {
    begin('placeOrion');
    store.setPlace(SYDNEY);
    sc.begin(ORI, seoulState(), state({ place: saved('sydney') }));
    expect(sc.hint).toBe(`${T('placeOrion')}: 이제 '도감에 기록'을 눌러 봐.`);
  });

  test('comparing, changed, the subject not visible now → "지금은 여기서 안 보여. 그것도 발견이야. \'도감에 기록\'을 눌러 봐." (no "보이는 때로 이동")', () => {
    begin('placeOrion');
    const london = place('london');
    expect(starVisibility(subjectSky(ORI as never, london, JAN, sky).sunAltDeg)).toBeLessThan(0.3); // 런던 정오: 낮
    sc.begin(ORI, seoulState(), state({ place: saved('london') }));
    store.setPlace(london);
    expect(sc.hint).toBe(`${T('placeOrion')}: 지금은 여기서 안 보여. 그것도 발견이야. '도감에 기록'을 눌러 봐.`);
    expect(suggestSpy).not.toHaveBeenCalled();
  });

  test('a comparison of another subject or a replay is not this mission’s: the comparison bar says to stop it and start again; the reopened panel keeps "먼저 이 하늘을 기억하자." + "하늘 비교 시작"', () => {
    begin('placeOrion');
    sc.begin({ type: 'sky' }, seoulState(), seoulState(), { aim: 'sameDirection' });
    expect(sc.hint).toBe(`${T('placeOrion')}: 이 미션은 새 하늘 비교가 필요해. '그만두기'를 누르고 다시 시작해 봐.`);
    sc.begin(ORI, seoulState(), seoulState(), { replay: true });
    expect(sc.hint).toBe(`${T('placeOrion')}: 이 미션은 새 하늘 비교가 필요해. '그만두기'를 누르고 다시 시작해 봐.`);
    sc.begin(UMA, seoulState(), seoulState());
    expect(sc.hint).toBe(`${T('placeOrion')}: 이 미션은 새 하늘 비교가 필요해. '그만두기'를 누르고 다시 시작해 봐.`);
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('먼저 이 하늘을 기억하자.');
    click(btn('하늘 비교 시작'));
    expect(sc.start).toHaveBeenCalledWith('sameSubject', ORI);
  });

  test('comparing with BOTH place and time changed → "한 가지만 바꿔야 해. \'장소 되돌리기\'나 \'시간 되돌리기\'를 눌러 봐." (never empty)', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), state({ place: saved('sydney'), instantIso: plusIso(JAN, 2 * H) }));
    expect(sc.snapshot()!.varies).toBeNull();
    expect(sc.hint).toBe(`${T('placeOrion')}: 한 가지만 바꿔야 해. '장소 되돌리기'나 '시간 되돌리기'를 눌러 봐.`);
    panel.close();
    sc.end();
    panel.open();
    click(btn('미션 그만두기'));
    begin('nightGreatBear');
    sc.begin(UMA, seoulState(), state({ place: saved('sydney'), instantIso: plusIso(JAN, 6 * H) }));
    expect(sc.hint).toBe(`${T('nightGreatBear')}: 한 가지만 바꿔야 해. '장소 되돌리기'나 '시간 되돌리기'를 눌러 봐.`);
  });

  test('equipment: eyepiece closed → "먼저 토성을 관측하자." + "관측하러 가기" (→ observe(saturn)); open (naked eye) → the equipment-button line inside the eyepiece screen', () => {
    const info = observability(targetById('saturn')!, SEOUL, new Date('2026-01-15T10:00:00Z'));
    expect(['ok', 'good']).toContain(info.state);
    make({ instant: new Date('2026-01-15T10:00:00Z') });
    begin('saturnTwoScopes');
    expect(hints()).toEqual({ bar: `${T('saturnTwoScopes')}: 먼저 토성을 관측하자.`, compare: null, observe: null });
    click(btn('관측하러 가기', slot));
    expect(observe).toHaveBeenCalledWith('saturn');
    store.setTarget('saturn');
    openObserve();
    expect(hints()).toEqual({ bar: null, compare: null, observe: `${T('saturnTwoScopes')}: 위쪽의 '맨눈' 버튼을 눌러 망원경을 골라 봐.` });
    closeObserve();
    expect(hints()).toEqual({ bar: `${T('saturnTwoScopes')}: 먼저 토성을 관측하자.`, compare: null, observe: null });
  });

  test('equipment: the eyepiece is open on another target → "먼저 플레이아데스를 관측하자." (text only)', () => {
    make({ instant: new Date('2026-01-15T10:00:00Z') });
    begin('pleiadesTwoViews');
    expect(hints().bar).toBe(`${T('pleiadesTwoViews')}: 먼저 플레이아데스를 관측하자.`);
    store.setTarget('moon');
    openObserve();
    expect(hints()).toEqual({ bar: null, compare: null, observe: `${T('pleiadesTwoViews')}: 먼저 플레이아데스를 관측하자.` });
  });

  test('equipment: target not observable and the eyepiece closed → "지금은 토성이 안 보여." + "보이는 때로 이동"', () => {
    const noon = new Date('2026-01-15T03:00:00Z');
    expect(['ok', 'good']).not.toContain(observability(targetById('saturn')!, SEOUL, noon).state);
    make({ instant: noon });
    begin('saturnTwoScopes');
    expect(hints().bar).toBe(`${T('saturnTwoScopes')}: 지금은 토성이 안 보여.`);
    click(btn('보이는 때로 이동', slot));
    expect(['ok', 'good']).toContain(observability(targetById('saturn')!, SEOUL, onGoTo.mock.calls[0][0]).state);
  });

  test('the suggestion is computed once per (mission, place, hour) and not on every change', () => {
    make({ instant: new Date('2026-07-15T03:00:00Z') });
    begin('placeOrion');
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    store.setInstant(new Date('2026-07-15T03:10:00Z'));
    store.setInstant(new Date('2026-07-15T03:20:00Z'));
    sc.notify();
    expect(suggestSpy).toHaveBeenCalledTimes(1);
  });
});

describe('where the line shows: exactly one place, nulled at the end', () => {
  test('bar → comparison bar → eyepiece screen → bar; never two at once', () => {
    begin('placeOrion');
    const count = () => Object.values(hints()).filter((x) => x !== null).length;
    expect(count()).toBe(1);
    sc.begin(ORI, seoulState(), seoulState());
    expect(count()).toBe(1);
    expect(hints().compare).not.toBeNull();
    openObserve();
    expect(count()).toBe(1);
    expect(hints().observe).not.toBeNull();
    closeObserve();
    expect(hints().compare).not.toBeNull();
    sc.end(); // 저장하지 않고 그만둠: 미션은 남는다
    expect(count()).toBe(1);
    expect(hints().bar).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
  });

  test('그만두기 in doing (from the reopened panel) clears progress and all three places', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), seoulState());
    panel.open();
    expect(root().querySelector('.mp-name')!.textContent).toBe('지구 반대편의 오리온자리');
    expect(root().querySelector('.mp-line')!.textContent).toBe('지도에서 먼 도시를 골라 봐.');
    expect(hasBtn('미션 그만두기')).toBe(true);
    expect(hasBtn('그만두기')).toBe(false);
    expect(hasBtn('닫기')).toBe(true);
    click(btn('미션 그만두기'));
    expect(hints()).toEqual({ bar: null, compare: null, observe: null });
    expect(sc.setHint).toHaveBeenLastCalledWith(null);
    expect(sc.on).toBe(true); // 하늘 비교는 멈추지 않는다
    expect(barActive).toBe(false);
  });

  test('the reopened doing panel shows the action button; 닫기 keeps the mission', () => {
    begin('placeOrion');
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('먼저 이 하늘을 기억하자.');
    expect(barActive).toBe(false); // 펼친 패널과 막대가 같은 글을 두 번 보이지 않는다
    click(btn('닫기'));
    expect(barActive).toBe(true);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
    click(btn('미션 열기', slot));
    expect(panel.isOpen()).toBe(true);
    click(btn('하늘 비교 시작'));
    expect(panel.isOpen()).toBe(false);
    expect(sc.start).toHaveBeenCalledWith('sameSubject', ORI);
  });

  test('screens opening and closing keep the mission; the bar comes back', () => {
    begin('placeOrion');
    otherScreen.opened();
    otherScreen.closed();
    expect(hints().bar).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
  });

  test('progress is not saved: a new panel on the same journal starts from the offer', () => {
    begin('placeOrion');
    make();
    expect(barActive).toBe(false);
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('두 곳에서 오리온자리를 견줘 보자.');
  });
});

describe('completion, result and explanation', () => {
  test('a satisfying comparison → found: the panel opens with the computed lines (basis words), "예상이 맞았어!" and "네 예상: …"', () => {
    const rec = DONE.placeOrion();
    const d = describeDifference(orderForMission(mission('placeOrion'), rec), sky);
    const f = d.findings.tilt!;
    expect(f).toBeDefined();
    const choice = mission('placeOrion').choices.findIndex((c) => c.findings.includes(f));
    begin('placeOrion', choice);
    sc.begin(ORI, seoulState(), state({ place: saved('sydney') }));
    ownSave(rec);
    expect(panel.isOpen()).toBe(true);
    expect(onOpen).toHaveBeenCalled();
    expect(root().querySelector('.mp-name')!.textContent).toBe('지구 반대편의 오리온자리');
    const lines = [...root().querySelectorAll('.mp-result li')].map((li) => li.textContent);
    expect(lines).toEqual(d.lines.map((l) => `${l.text} ${{ calculated: '계산', cited: '출처 있음', derived: '근사', assumed: '가정' }[l.basis]}`));
    expect(root().querySelector('.mp-verdict')!.textContent).toBe('예상이 맞았어!');
    expect(root().querySelector('.mp-guess')!.textContent).toBe(`네 예상: ${mission('placeOrion').choices[choice].text}`);
    expect(buttons().map((b) => b.textContent)).toEqual(['설명 보기', '미션 그만두기']);
    expect(hints()).toEqual({ bar: null, compare: null, observe: null });
  });

  test('a different choice → "예상과 달랐네!"', () => {
    const rec = DONE.saturnTwoScopes();
    const f = describeDifference(orderForMission(mission('saturnTwoScopes'), rec), sky).findings.size!;
    expect(f).toBe('biggerInB');
    begin('saturnTwoScopes', 2); // 더 작게
    ownSave(rec);
    expect(root().querySelector('.mp-verdict')!.textContent).toBe('예상과 달랐네!');
    expect(root().querySelector('.mp-guess')!.textContent).toBe('네 예상: 더 작게');
  });

  test('the asked dimension not computed (one side in daylight) → "이번에는 답을 확인할 수 없었어. …" and the computed lines only', () => {
    const iso = '2026-01-15T03:00:00.000Z'; // 서울 정오
    const rec = placePair(ORI, saved('seoul'), saved('sydney'), iso);
    const d = describeDifference(orderForMission(mission('placeOrion'), rec), sky);
    expect(d.findings.tilt).toBeUndefined();
    begin('placeOrion', 0);
    ownSave(rec);
    expect(panel.isOpen()).toBe(true);
    expect(root().querySelector('.mp-verdict')!.textContent).toBe('이번에는 답을 확인할 수 없었어. 두 쪽 모두에서 잘 보일 때 다시 해 보면 알 수 있어.');
    expect(panelText()).not.toContain('예상이 맞았어!');
    expect(panelText()).not.toContain('예상과 달랐네!');
    expect([...root().querySelectorAll('.mp-result li')]).toHaveLength(d.lines.length);
  });

  test('설명 보기 → the "설명" tag and the fixed explanation (no basis word); 끝 → idle, panel closed, hints null; missionsDone includes it', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), state({ place: saved('sydney') }));
    ownSave(DONE.placeOrion());
    click(btn('설명 보기'));
    const box = root().querySelector('.mp-explain')!;
    expect(box.querySelector('.mp-tag')!.textContent).toBe('설명');
    expect(box.querySelector('.mp-explain-text')!.textContent).toBe(mission('placeOrion').explain);
    expect(box.textContent).not.toMatch(/계산|출처 있음|근사|가정/);
    expect(buttons().map((b) => b.textContent)).toEqual(['끝']);
    click(btn('끝'));
    expect(panel.isOpen()).toBe(false);
    expect(returnFocus).toHaveBeenCalled();
    expect(hints()).toEqual({ bar: null, compare: null, observe: null });
    expect(sc.hint).toBeNull();
    expect(missionsDone(journal.all(), known)).toContain('placeOrion');
    panel.open();
    expect(root().querySelector('.mp-name')!.textContent).not.toBe('지구 반대편의 오리온자리');
  });

  test('a comparison of the same kind that falls short → the shortfall toast, still doing', () => {
    begin('placeOrion');
    ownSave(placePair(ORI, saved('seoul'), { ...saved('seoul'), id: 'south10', latDeg: -10 }));
    expect(toasts).toEqual(['위도가 50도 넘게 다른 두 곳을 비교해 봐.']);
    expect(panel.isOpen()).toBe(false);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
    ownSave(placePair(UMI, saved('seoul'), saved('sydney')));
    expect(toasts.at(-1)).toBe('이 미션의 대상으로 비교해 봐.');
    // 다른 종류의 비교와 다른 기록은 알리지 않는다
    ownSave(instantPair(ORI, JAN.toISOString(), plusIso(JAN, 3 * H)));
    expect(toasts).toHaveLength(2);
    ownSave(DONE.placeOrion());
    expect(panel.isOpen()).toBe(true);
  });

  test('after a short save the line goes back to "change it" (the saved pair is not a new comparison)', () => {
    begin('placeOrion');
    const south = { ...saved('seoul'), id: 'south10', latDeg: -10 };
    sc.begin(ORI, seoulState(), state({ place: south }));
    expect(sc.hint).toBe("지구 반대편의 오리온자리: 이제 '도감에 기록'을 눌러 봐.");
    sc.snap = { ...sc.snap!, saved: true };
    ownSave(placePair(ORI, saved('seoul'), south));
    expect(sc.hint).toBe('지구 반대편의 오리온자리: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.');
  });

  test('found while a screen is open waits for it to close (then opens by itself once)', async () => {
    make({ instant: new Date('2026-01-15T10:00:00Z') });
    begin('saturnTwoScopes', 0);
    store.setTarget('saturn');
    openObserve();
    otherScreen.opened(); // 장비 비교 화면이 관측 화면을 갈아 끼운다
    observeOpen = false;
    ownSave(DONE.saturnTwoScopes());
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(observeHint).toBeNull();
    otherScreen.closed();
    openObserve(); // 사용자가 닫으면 관측 화면으로 돌아간다
    await flush();
    expect(panel.isOpen()).toBe(false);
    closeObserve();
    await flush();
    expect(panel.isOpen()).toBe(true);
    expect(root().querySelector('.mp-verdict')!.textContent).toBe('예상이 맞았어!');
    click(btn('미션 그만두기'));
    expect(panel.isOpen()).toBe(false);
    panel.open();
    expect(root().querySelector('.mp-name')!.textContent).not.toBe('배율이 다른 두 장비로 본 토성');
  });

  test('closing found with Escape keeps it; the menu reopens the result; it does not reopen itself', async () => {
    begin('placeOrion');
    ownSave(DONE.placeOrion());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(panel.isOpen()).toBe(false);
    otherScreen.opened();
    otherScreen.closed();
    await flush();
    expect(panel.isOpen()).toBe(false);
    panel.open();
    expect(root().querySelector('.mp-verdict')).not.toBeNull();
  });

  test('records already in the journal before the mission started are not taken as its finish', () => {
    journal.add(placePair(ORI, saved('seoul'), { ...saved('seoul'), id: 'south10', latDeg: -10 }));
    begin('placeOrion');
    ownSave(DONE.nightGreatBear());
    expect(toasts).toEqual([]);
    expect(panel.isOpen()).toBe(false);
  });

  test('everything is text: a title with markup is shown as text, not parsed', () => {
    const m = mission('placeOrion') as { title: string };
    const old = m.title;
    m.title = '<b id="x">굵게</b>';
    try {
      panel.open();
      expect(root().querySelector('.mp-name')!.textContent).toBe('<b id="x">굵게</b>');
      expect(root().querySelector('#x')).toBeNull();
      click(btn('시작'));
      click(btn('똑같이'));
      expect(barLine()).toBe('<b id="x">굵게</b>: 먼저 이 하늘을 기억하자.');
      expect(slot.querySelector('#x')).toBeNull();
    } finally {
      m.title = old;
    }
  });

  test('a result arriving while the panel is open (doing) re-renders in place', () => {
    begin('placeOrion');
    panel.open();
    expect(root().querySelector('.mp-line')!.textContent).toBe('먼저 이 하늘을 기억하자.');
    const opens = onOpen.mock.calls.length;
    ownSave(DONE.placeOrion());
    expect(panel.isOpen()).toBe(true);
    expect(root().querySelector('.mp-verdict')).not.toBeNull();
    expect(onOpen.mock.calls.length).toBe(opens); // 열려 있던 패널을 그 자리에서 다시 그린다(다시 열지 않는다)
    expect(document.activeElement).toBe(root().querySelector('.mp-title'));
  });

  test('a qualifying record imported during the mission, even one dated in the future, does not open the result: the mission ends quietly with a toast', async () => {
    begin('placeOrion');
    const imported = DONE.placeOrion();
    imported.savedAt = '2027-01-01T00:00:00.000Z'; // 가져온 파일의 savedAt 은 믿을 수 없다
    expect(journal.addMany([imported]).added).toBe(1);
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(root().querySelector('.mp-verdict')).toBeNull();
    expect(toasts).toEqual(['이 미션은 가져온 기록으로 이미 끝났어.']);
    expect(hints()).toEqual({ bar: null, compare: null, observe: null });
    expect(missionsDone(journal.all(), known)).toContain('placeOrion');
    panel.open(); // 진행이 없다: 새 제안
    expect(root().querySelector('.mp-name')!.textContent).not.toBe('지구 반대편의 오리온자리');
  });

  test('a qualifying record from another tab (journal.add without noteSaved) also finishes quietly, without a result', async () => {
    begin('placeOrion');
    journal.add(DONE.placeOrion());
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(root().querySelector('.mp-verdict')).toBeNull();
    expect(toasts).toEqual(['이 미션은 가져온 기록으로 이미 끝났어.']);
    expect(barActive).toBe(false);
  });

  test('the child\'s own qualifying save opens the result even though the journal told the panel first; no quiet-finish toast follows', async () => {
    begin('placeOrion');
    ownSave(DONE.placeOrion());
    expect(panel.isOpen()).toBe(true);
    await flush();
    expect(panel.isOpen()).toBe(true);
    expect(root().querySelector('.mp-verdict')).not.toBeNull();
    expect(toasts).toEqual([]);
  });

  test('an imported or other-tab short record fires no shortfall toast and keeps the mission; the child\'s own short save does', async () => {
    begin('placeOrion');
    expect(journal.addMany([placePair(ORI, saved('seoul'), { ...saved('seoul'), id: 'south10', latDeg: -10 })]).added).toBe(1);
    journal.add(placePair(ORI, saved('seoul'), { ...saved('seoul'), id: 'south10c', latDeg: -10 }));
    await flush();
    expect(toasts).toEqual([]);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
    ownSave(placePair(ORI, saved('seoul'), { ...saved('seoul'), id: 'south10b', latDeg: -10 }));
    await flush();
    expect(toasts).toEqual(['위도가 50도 넘게 다른 두 곳을 비교해 봐.']);
  });

  test('noteSaved outside a mission, or of a record that is not a comparison, does nothing', async () => {
    const rec = DONE.halfYearOrion();
    journal.add(rec);
    panel.noteSaved(rec); // 미션이 없다
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(toasts).toEqual([]);
    begin('placeOrion');
    const found = { kind: 'found' as const, id: 'f1', savedAt: JAN.toISOString(), iau: 'Ori', state: seoulState() };
    journal.add(found);
    panel.noteSaved(found);
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(toasts).toEqual([]);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
  });

  test('comparison + eyepiece screen: the eyepiece shows the text-only variant', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), seoulState());
    openObserve();
    expect(hints()).toEqual({ bar: null, compare: null, observe: '지구 반대편의 오리온자리: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.' });
    closeObserve();
    sc.begin({ type: 'sky' }, seoulState(), seoulState(), { aim: 'sameDirection' });
    openObserve();
    expect(observeHint).toBe("지구 반대편의 오리온자리: 이 미션은 새 하늘 비교가 필요해. '그만두기'를 누르고 다시 시작해 봐.");
  });

  test('hints are written only on change: 60 view-change notifications in a sameDirection comparison → no further setHint', () => {
    begin('placeOrion');
    sc.begin({ type: 'sky' }, seoulState(), seoulState(), { aim: 'sameDirection' });
    const scCalls = sc.setHint.mock.calls.length;
    const osCalls = observeSetHint.mock.calls.length;
    for (let i = 0; i < 60; i++) {
      sc.snap = { ...sc.snap!, a: { ...sc.snap!.a, view: { ...sc.snap!.a.view, azDeg: i } }, b: { ...sc.snap!.b, view: { ...sc.snap!.b.view, azDeg: i } } };
      sc.notify();
    }
    expect(sc.setHint.mock.calls.length).toBe(scCalls);
    expect(observeSetHint.mock.calls.length).toBe(osCalls);
  });

  test('never writes null to a place when no mission is in progress (another feature may use it)', () => {
    sc.hint = 'other';
    observeHint = 'other';
    panel.open();
    click(btn('닫기'));
    store.setPlace(SYDNEY);
    openObserve();
    closeObserve();
    sc.notify();
    expect(sc.setHint).not.toHaveBeenCalled();
    expect(observeSetHint).not.toHaveBeenCalled();
  });
});

describe('focus when the mission bar goes away (fix wave C, 16)', () => {
  const barButton = (text: string) => [...slot.querySelectorAll('button')].find((b) => b.textContent === text && !b.hidden)!;

  test('focus on the bar\'s "하늘 비교 시작" when the comparison starts and the bar goes: returnFocus', () => {
    begin('placeOrion');
    returnFocus.mockClear();
    barButton(MISSION_TEXT.startCompare).focus();
    expect(slot.contains(document.activeElement)).toBe(true);
    sc.begin(ORI, seoulState(), seoulState()); // 앱에서는 이 단추가 비교를 시작한다
    expect(barActive).toBe(false);
    expect(returnFocus).toHaveBeenCalledTimes(1);
  });

  test('focus on a bar button when the mission ends by an import: returnFocus; focus elsewhere: left alone', async () => {
    begin('placeOrion');
    returnFocus.mockClear();
    barButton(MISSION_TEXT.openPanel).focus();
    journal.addMany([DONE.placeOrion()]);
    await flush();
    expect(barActive).toBe(false);
    expect(returnFocus).toHaveBeenCalledTimes(1);

    make();
    begin('halfYearOrion'); // placeOrion 은 끝났다
    returnFocus.mockClear();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    sc.begin(ORI, seoulState(), seoulState());
    expect(barActive).toBe(false);
    expect(returnFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
  });

  test('"미션 열기" from the bar: the panel takes focus (its title), returnFocus is not called', () => {
    begin('placeOrion');
    returnFocus.mockClear();
    const b = barButton(MISSION_TEXT.openPanel);
    b.focus();
    click(b);
    expect(panel.isOpen()).toBe(true);
    expect(returnFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(root().querySelector('.mp-title'));
  });

  test('an open doing panel closed by an import with focus inside: returnFocus', async () => {
    begin('placeOrion');
    panel.open();
    returnFocus.mockClear();
    btn(MISSION_TEXT.close).focus();
    journal.addMany([DONE.placeOrion()]);
    await flush();
    expect(panel.isOpen()).toBe(false);
    expect(returnFocus).toHaveBeenCalledTimes(1);
  });
});

describe('equipment missions follow the current equipment (rulings)', () => {
  const T = (id: MissionId) => mission(id).title;
  const at = new Date('2026-01-15T10:00:00Z');
  test.each([
    ['saturnTwoScopes', 'saturn', EYE, "위쪽의 '맨눈' 버튼을 눌러 망원경을 골라 봐."],
    ['saturnTwoScopes', 'saturn', BINO, "위쪽의 '쌍안경' 버튼을 눌러 망원경을 골라 봐."],
    ['saturnTwoScopes', 'saturn', S70_20, "'장비 비교'를 눌러 같은 망원경에 X-Cel LX 9mm를 골라 봐."],
    ['saturnTwoScopes', 'saturn', S70_10, "'장비 비교'를 눌러 같은 망원경에 20mm를 골라 봐."],
    ['saturnTwoScopes', 'saturn', S130_25, "'장비 비교'를 눌러 같은 망원경에 X-Cel LX 9mm를 골라 봐."],
    ['pleiadesTwoViews', 'pleiades', EYE, "위쪽의 '맨눈' 버튼을 눌러 쌍안경을 골라 봐."],
    ['pleiadesTwoViews', 'pleiades', BINO, "'장비 비교'를 눌러 망원경을 골라 봐."],
    ['pleiadesTwoViews', 'pleiades', S130_25, "'장비 비교'를 눌러 쌍안경을 골라 봐."],
  ] as const)('%s with %s, equipment %j → "%s" inside the eyepiece screen', (id, target, eq, text) => {
    make({ instant: at });
    store.setEquipment(eq);
    begin(id);
    store.setTarget(target);
    openObserve();
    expect(hints()).toEqual({ bar: null, compare: null, observe: `${T(id)}: ${text}` });
  });

  test('changing the equipment while the eyepiece screen is open updates the line', () => {
    make({ instant: at });
    begin('pleiadesTwoViews');
    store.setTarget('pleiades');
    openObserve();
    expect(observeHint).toBe(`${T('pleiadesTwoViews')}: 위쪽의 '맨눈' 버튼을 눌러 쌍안경을 골라 봐.`);
    store.setEquipment(BINO);
    expect(observeHint).toBe(`${T('pleiadesTwoViews')}: '장비 비교'를 눌러 망원경을 골라 봐.`);
  });
});

describe('onFound: the result shows right after saving (rulings)', () => {
  test('found with a screen open calls onFound once; when it closes the screens the panel opens at once', async () => {
    const onFound = vi.fn(() => {
      otherScreen.closed();
      if (observeOpen) closeObserve();
    });
    make({ instant: new Date('2026-01-15T10:00:00Z') }, { onFound });
    begin('saturnTwoScopes', 0);
    otherScreen.opened();
    ownSave(DONE.saturnTwoScopes());
    await flush();
    expect(onFound).toHaveBeenCalledTimes(1);
    expect(overlays.anyScreenOpen()).toBe(false);
    expect(panel.isOpen()).toBe(true);
    expect(root().querySelector('.mp-verdict')!.textContent).toBe('예상이 맞았어!');
  });

  test('found with no screen open (sky comparison) opens at once and does not need onFound to close anything', () => {
    begin('placeOrion');
    sc.begin(ORI, seoulState(), state({ place: saved('sydney') }));
    ownSave(DONE.placeOrion());
    expect(panel.isOpen()).toBe(true);
    expect(sc.on).toBe(true);
  });
});

describe('Saturn: the line names the eyepiece to pick on the same telescope (ruling)', () => {
  const combos = SCOPES.flatMap((sc0) => eyepiecesFor(sc0.id).map((ep) => ({ kind: 'scope' as const, scopeId: sc0.id, eyepieceId: ep.id })));
  test.each(combos)('from %j following the line gives a qualifying pair', (eq) => {
    make({ instant: new Date('2026-01-15T10:00:00Z') });
    store.setEquipment(eq);
    begin('saturnTwoScopes');
    store.setTarget('saturn');
    openObserve();
    const m = /^배율이 다른 두 장비로 본 토성: '장비 비교'를 눌러 같은 망원경에 (.+)(을|를) 골라 봐\.$/.exec(observeHint ?? '');
    expect(m, observeHint ?? '').not.toBeNull();
    const name = m![1];
    expect(m![2]).toBe(/mm$/.test(name) ? '를' : m![2]);
    const pick = eyepiecesFor(eq.scopeId).find((e) => e.nameKo === name)!;
    expect(pick).toBeDefined();
    const other = { kind: 'scope' as const, scopeId: eq.scopeId, eyepieceId: pick.id };
    const ratio = opticsOf(other).magnification / opticsOf(eq).magnification;
    expect(Math.max(ratio, 1 / ratio)).toBeGreaterThanOrEqual(2);
    expect(judge(mission('saturnTwoScopes'), equipPair('saturn', eq, other), known).done).toBe(true);
  });
  test('combos cover every telescope', () => expect(new Set(combos.map((c) => c.scopeId)).size).toBe(SCOPES.length));
});
