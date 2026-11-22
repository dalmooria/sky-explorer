// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { makeComparison } from '../compare/compare';
import type { Constellation } from '../data/load';
import { encodeJournal, exportFileName, IMPORT_MAX_BYTES } from '../journal/codec';
import { createJournalStore, JOURNAL_KEY, type JournalStore } from '../journal/journal-store';
import { DATA_VERSION, parseRecord, type JournalRecord, type ObservationRecord, type SavedState } from '../journal/record';
import { equipmentLabel } from '../optics/equipment';
import { TARGETS } from '../targets/targets';
import { createJournalScreen, type JournalScreen } from './journal-screen';
import { createOverlays, type Overlays } from './overlays';

const SEOUL = { id: 'seoul', nameKo: '서울', latDeg: 37.5, lonDeg: 127, elevationM: 38, timeZone: 'Asia/Seoul' };
const BUSAN = { id: 'busan', nameKo: '부산', latDeg: 35.1, lonDeg: 129, elevationM: 10, timeZone: 'Asia/Seoul' };
const MINE = { id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127, elevationM: 0, timeZone: 'Asia/Seoul' };
const T0 = '2026-11-21T12:00:00.000Z'; // 서울 21:00
const state = (over: Record<string, unknown> = {}): SavedState => ({
  place: SEOUL, instantIso: T0, equipment: { kind: 'eye' }, targetId: 'saturn',
  view: { azDeg: 180, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false }, data: { ...DATA_VERSION }, ...over,
} as SavedState);
const must = (raw: unknown): JournalRecord => {
  const r = parseRecord(raw);
  if (!r) throw new Error('invalid test record');
  return r;
};
let n = 0;
const rid = () => `r${++n}`;
let clock = 0;
const at = () => new Date(Date.UTC(2026, 10, 1) + ++clock * 60_000).toISOString();
const obs = (targetId: string, over: Record<string, unknown> = {}, savedAt = at()) =>
  must({ kind: 'observation', id: rid(), savedAt, targetId, state: state({ targetId, ...over }) }) as ObservationRecord;
const found = (iau: string, savedAt = at()) => must({ kind: 'found', id: rid(), savedAt, iau, state: state({ targetId: null }) });
const cmp = (varies: 'place' | 'instant' | 'equipment', subject: unknown, savedAt = at()): JournalRecord => {
  const a = state({ targetId: subject && (subject as { type: string }).type === 'target' ? (subject as { id: string }).id : null });
  const bOver = varies === 'equipment' ? { equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } } : varies === 'place' ? { place: BUSAN } : { instantIso: '2026-11-22T12:00:00.000Z' };
  const b = { ...a, ...bOver } as SavedState;
  const r = makeComparison(rid(), savedAt, varies === 'equipment' ? 'eyepiece' : 'sky', subject as never, varies === 'equipment' ? null : subject && (subject as { type: string }).type === 'sky' ? 'sameDirection' : 'sameSubject', a, b);
  if (!r) throw new Error('invalid comparison');
  return r;
};

// 별자리 88개(이름은 가나다 순서가 코드 순서와 다르게)
const CODES: string[] = ['Ori', 'UMi'];
for (let i = 0; CODES.length < 88; i++) CODES.push('Z' + String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26)));
const CONSTS: Constellation[] = CODES.map((iau, i) => ({ iau, nameKo: iau === 'Ori' ? '오리온자리' : iau === 'UMi' ? '작은곰자리' : `별자리${String(88 - i).padStart(2, '0')}`, lines: [] }));

function memoryStorage(opts: { failWrites?: boolean } = {}) {
  const data = new Map<string, string>();
  const used = () => [...data.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const s = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (opts.failWrites) throw new Error('quota');
      // cap 이 있으면 모든 값의 길이 합이 넘을 때 브라우저처럼 QuotaExceededError 를 던진다
      if (s.cap !== null && used() - (data.has(k) ? k.length + data.get(k)!.length : 0) + k.length + v.length > s.cap) throw new DOMException('full', 'QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
    data,
    cap: null as number | null,
    used,
  };
  return s;
}

let overlays: Overlays;
let journal: JournalStore;
let screen: JournalScreen;
let storage: ReturnType<typeof memoryStorage>;
let trigger: HTMLButtonElement;
let toast: { show: ReturnType<typeof vi.fn<(text: string, opts?: { ms?: number }) => void>>; append: ReturnType<typeof vi.fn<(text: string, opts?: { ms?: number }) => void>>; showing: ReturnType<typeof vi.fn<() => boolean>>; text: ReturnType<typeof vi.fn<() => string>>; destroy: ReturnType<typeof vi.fn<() => void>> };
let download: ReturnType<typeof vi.fn<(fileName: string, text: string) => void>>;
let readFile: ReturnType<typeof vi.fn<(file: File) => Promise<string>>>;
let win: Window;
let sceneActive: boolean[];
const onReplay = vi.fn();
const onCompareRecords = vi.fn();
const onFindConstellation = vi.fn((_iau: string) => {});
const NOW = new Date('2026-11-22T03:00:00.000Z');

function build(opts: { records?: JournalRecord[]; failWrites?: boolean; storageInit?: Record<string, string>; replay?: boolean; compare?: boolean; find?: boolean } = {}): void {
  storage = memoryStorage({ failWrites: opts.failWrites });
  for (const [k, v] of Object.entries(opts.storageInit ?? {})) storage.data.set(k, v);
  if (opts.records) storage.data.set(JOURNAL_KEY, JSON.stringify({ v: 1, records: opts.records }));
  journal = createJournalStore({ storage });
  sceneActive = [];
  overlays = createOverlays({ container: document.body, setSceneActive: (a) => void sceneActive.push(a), setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  toast = { show: vi.fn(), append: vi.fn(), showing: vi.fn(() => false), text: vi.fn(() => ''), destroy: vi.fn() };
  download = vi.fn();
  readFile = vi.fn(async () => '');
  win = window;
  screen = createJournalScreen({
    container: document.body, journal, overlays, constellations: CONSTS, toast, download, readFile, now: () => NOW, win,
    onReplay: opts.replay === false ? undefined : onReplay, onCompareRecords: opts.compare === false ? undefined : onCompareRecords,
    ...(opts.find ? { onFindConstellation } : {}),
    returnFocus: () => trigger.focus(),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  trigger = document.createElement('button');
  trigger.textContent = '메뉴';
  document.body.append(trigger);
});
afterEach(() => {
  screen.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.journal-screen')!;
const btns = (within: ParentNode = root()) => [...within.querySelectorAll('button')];
const btn = (text: string, within: ParentNode = root()) => btns(within).find((b) => b.textContent === text);
const click = (el: Element | undefined) => {
  if (!el) throw new Error('missing element');
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const cells = () => [...root().querySelectorAll<HTMLElement>('.js-cell')];
const cell = (name: string) => cells().find((c) => c.querySelector('.js-cell-name')?.textContent === name)!;
const rows = () => [...root().querySelectorAll<HTMLElement>('.js-row')];
const rowText = (r: HTMLElement) => r.querySelector('.js-row-text')!.textContent;
const scrollText = () => root().querySelector('.js-scroll')!.textContent!;

describe('empty journal', () => {
  test('29 target cells and 88 constellation cells, names only, nothing expands; sky comparison says no records', () => {
    build();
    screen.open();
    expect(cells().length).toBe(29);
    expect(cells().map((c) => c.querySelector('.js-cell-name')!.textContent)).toEqual(TARGETS.map((t) => t.nameKo));
    for (const c of cells()) {
      expect(c.tagName).not.toBe('BUTTON');
      expect(c.textContent).not.toContain('기록');
      click(c);
    }
    expect(rows().length).toBe(0);
    click(btn('별자리'));
    expect(cells().length).toBe(88);
    expect(cells().map((c) => c.querySelector('.js-cell-name')!.textContent)).toEqual([...CONSTS.map((c) => c.nameKo)].sort((a, b) => a.localeCompare(b, 'ko')));
    click(btn('하늘 비교'));
    expect(cells().length).toBe(0);
    expect(scrollText()).toContain('아직 기록이 없어.');
  });

  test('header and the three section buttons are outside the scroll area; tabs have tab semantics', () => {
    build();
    screen.open();
    const scroll = root().querySelector('.js-scroll')!;
    expect(root().querySelector('h2')!.textContent).toBe('도감');
    expect(scroll.contains(btn('닫기')!)).toBe(false);
    const tabs = [btn('관측 대상')!, btn('별자리')!, btn('하늘 비교')!];
    for (const t of tabs) {
      expect(t.getAttribute('role')).toBe('tab');
      expect(scroll.contains(t)).toBe(false);
      expect(t.classList.contains('ctl-btn')).toBe(true);
    }
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs[0].parentElement!.getAttribute('role')).toBe('tablist');
    expect(root().querySelector('.js-notice')!.closest('.js-scroll')).toBeNull();
    click(tabs[2]);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
  });

  test('open(section) selects it; default is 관측 대상', () => {
    build();
    screen.open('sky');
    expect(btn('하늘 비교')!.getAttribute('aria-selected')).toBe('true');
    screen.close();
    screen.open('constellations');
    expect(btn('별자리')!.getAttribute('aria-selected')).toBe('true');
    screen.close();
    screen.open();
    expect(btn('관측 대상')!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('cells and rows', () => {
  test('two Saturn observations: "기록 2개", pressing lists newest first with place, local time to the minute, equipment; pressing again collapses', () => {
    const older = obs('saturn', {}, '2026-11-01T00:00:00.000Z');
    const newer = obs('saturn', { place: BUSAN, instantIso: '2026-11-21T13:05:00.000Z', equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }, '2026-11-02T00:00:00.000Z');
    build({ records: [older, newer] });
    screen.open();
    const c = cell('토성');
    expect(c.tagName).toBe('BUTTON');
    expect(c.textContent).toContain('기록 2개');
    expect(c.getAttribute('aria-expanded')).toBe('false');
    click(c);
    expect(cell('토성').getAttribute('aria-expanded')).toBe('true');
    expect(rows().length).toBe(2);
    expect(rowText(rows()[0])).toBe(`부산 · 2026-11-21 22:05 · ${equipmentLabel({ kind: 'binocular', binocularId: 'cometron-7x50' })}`);
    expect(rowText(rows()[0]).startsWith('부산 · 2026-11-21 22:05 · ')).toBe(true);
    expect(rowText(rows()[1]).startsWith('서울 · 2026-11-21 21:00 · 맨눈')).toBe(true);
    click(cell('토성'));
    expect(rows().length).toBe(0);
  });

  test('only one cell is open at a time', () => {
    build({ records: [obs('saturn'), obs('moon')] });
    screen.open();
    click(cell('토성'));
    click(cell('달'));
    expect(cell('토성').getAttribute('aria-expanded')).toBe('false');
    expect(rows().length).toBe(1);
  });

  test('a comparison whose subject is a target sits in that cell with its label; place/instant/equipment rows', () => {
    build({ records: [cmp('place', { type: 'target', id: 'saturn' }), cmp('instant', { type: 'target', id: 'saturn' }), cmp('equipment', { type: 'target', id: 'saturn' })] });
    screen.open();
    expect(cell('토성').textContent).toContain('기록 3개');
    click(cell('토성'));
    const byTag = Object.fromEntries(rows().map((r) => [r.querySelector('.js-tag')!.textContent, rowText(r)]));
    expect(Object.keys(byTag).sort()).toEqual(['시간 비교', '장비 비교', '장소 비교']);
    expect(byTag['장소 비교']).toBe('2026-11-21 21:00 · 서울 ↔ 부산');
    expect(byTag['시간 비교']).toBe('서울 · 2026-11-21 21:00 ↔ 2026-11-22 21:00');
    expect(byTag['장비 비교']).toBe(`서울 · 2026-11-21 21:00 · 맨눈 ↔ ${equipmentLabel({ kind: 'binocular', binocularId: 'cometron-7x50' })}`);
  });

  test('found constellation: label "찾음", place and local time; constellation cells sorted by Korean name; comparisons with a constellation subject sit there', () => {
    build({ records: [found('Ori'), cmp('place', { type: 'constellation', iau: 'Ori' })] });
    screen.open('constellations');
    expect(cell('오리온자리').textContent).toContain('기록 2개');
    click(cell('오리온자리'));
    expect(rows().length).toBe(2);
    const tags = rows().map((r) => r.querySelector('.js-tag')!.textContent);
    expect(tags.sort()).toEqual(['장소 비교', '찾음']);
    const f = rows().find((r) => r.querySelector('.js-tag')!.textContent === '찾음')!;
    expect(rowText(f)).toBe('서울 · 2026-11-21 21:00');
  });

  test('sky comparisons live in the 하늘 비교 section only, newest first', () => {
    const a = cmp('place', { type: 'sky' }, '2026-11-01T00:00:00.000Z');
    const b = cmp('instant', { type: 'sky' }, '2026-11-03T00:00:00.000Z');
    build({ records: [a, b, obs('saturn')] });
    screen.open();
    expect(cell('토성').textContent).toContain('기록 1개');
    expect(cells().filter((c) => c.textContent!.includes('기록')).length).toBe(1);
    click(btn('하늘 비교'));
    expect(rows().map((r) => r.querySelector('.js-tag')!.textContent)).toEqual(['시간 비교', '장소 비교']);
    expect(scrollText()).not.toContain('아직 기록이 없어.');
  });

  test('pressing a cell with records keeps focus on that cell; a cell without records does nothing', () => {
    build({ records: [obs('saturn')] });
    screen.open();
    click(cell('달'));
    expect(rows().length).toBe(0);
    cell('토성').focus();
    click(cell('토성'));
    expect(rows().length).toBe(1);
    expect(document.activeElement).toBe(cell('토성'));
  });
});

describe('records the data does not know (D22)', () => {
  const ghostObs = () => must({ kind: 'observation', id: rid(), savedAt: at(), targetId: 'ghost', state: state({ targetId: 'ghost' }) });
  const ghostFound = () => found('Qqq');
  const ghostEquip = () => obs('saturn', { equipment: { kind: 'binocular', binocularId: 'no-such-bino' } });

  test('records with any of the three problems are listed at the end of 관측 대상 with their ids and can be deleted; they are excluded from cells', () => {
    const recs = [ghostObs(), ghostFound(), ghostEquip(), obs('saturn')];
    build({ records: recs });
    screen.open();
    const list = root().querySelector('.js-unknown')!;
    expect(list.querySelectorAll('.js-row').length).toBe(3);
    expect(list.textContent).toContain('지금 자료에 없는 기록');
    expect(list.textContent).toContain('ghost');
    expect(list.textContent).toContain('Qqq');
    expect(list.textContent).toContain('no-such-bino');
    expect(cell('토성').textContent).toContain('기록 1개');
    // 목록은 격자 뒤, 스탬프 앞
    const html = root().querySelector('.js-scroll')!.innerHTML;
    expect(html.indexOf('js-unknown')).toBeLessThan(html.indexOf('스탬프'));
    const firstId = root().querySelector<HTMLElement>('.js-unknown .js-row')!.dataset.id;
    click(btn('지우기', root().querySelector('.js-unknown')!));
    click(btn('지우기', root().querySelector('.js-unknown')!));
    expect(journal.all().length).toBe(3);
    expect(journal.all().some((r) => r.id === firstId)).toBe(false);
    expect(root().querySelectorAll('.js-unknown .js-row').length).toBe(2);
  });

  test('not shown in other sections; do not count in stamps; still exported; adding other records does not throw', () => {
    build({ records: [ghostObs(), ghostFound(), ghostEquip()] });
    screen.open();
    expect(scrollText()).toContain('첫 관측0/1');
    click(btn('별자리'));
    expect(root().querySelector('.js-unknown')).toBeNull();
    expect(() => journal.add(obs('moon'))).not.toThrow();
    expect(() => journal.add(found('Ori'))).not.toThrow();
    click(btn('내보내기'));
    expect(download).toHaveBeenCalledTimes(1);
    const exported = JSON.parse(download.mock.calls[0][1] as string).records as unknown[];
    expect(exported.length).toBe(5);
  });
});

describe('row buttons', () => {
  test('"다시 보기" only with onReplay and passes the record', () => {
    const r = obs('saturn');
    build({ records: [r] });
    screen.open();
    click(cell('토성'));
    click(btn('다시 보기'));
    expect(onReplay).toHaveBeenCalledWith(r);
    screen.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    document.body.append(trigger);
    build({ records: [r], replay: false });
    screen.open();
    click(cell('토성'));
    expect(btn('다시 보기')).toBeUndefined();
  });

  test('"이전 기록과 나란히" on observation rows that have an older observation of the same target, passing (older, this)', () => {
    const o1 = obs('saturn', {}, '2026-11-01T00:00:00.000Z');
    const o2 = obs('saturn', {}, '2026-11-02T00:00:00.000Z');
    const o3 = obs('saturn', {}, '2026-11-03T00:00:00.000Z');
    const m = obs('moon', {}, '2026-11-04T00:00:00.000Z');
    build({ records: [o1, o2, o3, m] });
    screen.open();
    click(cell('토성'));
    const withBtn = rows().map((r) => !!btn('이전 기록과 나란히', r));
    expect(withBtn).toEqual([true, true, false]); // 최근 순: o3, o2, o1
    click(btn('이전 기록과 나란히', rows()[0]));
    expect(onCompareRecords).toHaveBeenCalledWith(o2, o3);
    click(cell('토성'));
    click(cell('달'));
    expect(btn('이전 기록과 나란히')).toBeUndefined();
  });

  test('no "이전 기록과 나란히" without onCompareRecords or on comparison rows', () => {
    build({ records: [obs('saturn'), obs('saturn'), cmp('place', { type: 'target', id: 'saturn' })], compare: false });
    screen.open();
    click(cell('토성'));
    expect(btn('이전 기록과 나란히')).toBeUndefined();
  });

  test('delete is two-step: "지우기" asks, "취소" backs out, the confirm removes; a failure toasts', () => {
    const r = obs('saturn');
    build({ records: [r, obs('moon')] });
    screen.open();
    click(cell('토성'));
    const row = () => rows()[0];
    click(btn('지우기', row()));
    expect(row().textContent).toContain('정말 지울까?');
    expect(btn('취소', row())).toBeDefined();
    expect(journal.all().length).toBe(2);
    click(btn('취소', row()));
    expect(row().textContent).not.toContain('정말 지울까?');
    expect(journal.all().length).toBe(2);
    click(btn('지우기', row()));
    click(btn('지우기', row()));
    expect(journal.all().map((x) => x.id)).not.toContain(r.id);
    expect(toast.show).not.toHaveBeenCalled();
    expect(cells().filter((c) => c.textContent!.includes('기록')).length).toBe(1);
  });

  test('a failing delete shows "지우지 못했어."', () => {
    const r = obs('saturn');
    build({ records: [r] });
    screen.open();
    click(cell('토성'));
    vi.spyOn(journal, 'remove').mockReturnValue({ ok: false, reason: 'storage' });
    click(btn('지우기', rows()[0]));
    click(btn('지우기', rows()[0]));
    expect(toast.show).toHaveBeenCalledWith('지우지 못했어.');
  });
});

describe('stamps', () => {
  test('ten stamps in order, each with 얻음 or have/need as text', () => {
    build({ records: [obs('saturn'), obs('moon'), obs('jupiter')] });
    screen.open();
    const items = [...root().querySelectorAll('.js-stamp')];
    expect(items.length).toBe(10);
    expect(items.map((i) => i.querySelector('.js-stamp-name')!.textContent)).toEqual(['첫 관측', '관측 대상 5개', '관측 대상 15개', '일곱 종류 모두', '첫 별자리', '별자리 10개', '장소 비교', '시간 비교', '장비 비교', '미션 여섯 개']);
    expect(items.map((i) => i.querySelector('.js-stamp-state')!.textContent)).toEqual(['얻음', '3/5', '3/15', '2/7', '0/1', '0/10', '0/1', '0/1', '0/1', '0/6']);
    expect(root().querySelector('.js-scroll')!.textContent).toContain('스탬프');
  });

  test('stamps and the 내보내기 / 가져오기 buttons come after the section content in every section', () => {
    build();
    screen.open('sky');
    const text = scrollText();
    expect(text.indexOf('아직 기록이 없어.')).toBeLessThan(text.indexOf('스탬프'));
    expect(text.indexOf('스탬프')).toBeLessThan(text.indexOf('내보내기'));
    expect(text.indexOf('내보내기')).toBeLessThan(text.indexOf('가져오기'));
  });
});

describe('storage notice', () => {
  const KEPT = '이 기록은 이 기기의 브라우저에만 저장돼. 브라우저 데이터를 지우면 사라질 수 있어.';
  const NOT_WRITABLE = '지금은 저장할 수 없어. 기록이 남지 않아.';
  test('always shows the keep-in-browser notice when writable', () => {
    build();
    screen.open();
    expect(root().querySelector('.js-notice')!.textContent).toBe(KEPT);
    expect(btn('가져오기')!.disabled).toBe(false);
  });
  test('not writable: the other notice instead, 가져오기 and 지우기 disabled, 내보내기 stays enabled', () => {
    build({ records: [obs('saturn')], failWrites: true });
    expect(journal.status().writable).toBe(false);
    screen.open();
    expect(root().querySelector('.js-notice')!.textContent).toBe(NOT_WRITABLE);
    expect(btn('가져오기')!.disabled).toBe(true);
    click(cell('토성'));
    expect(btn('지우기', rows()[0])!.disabled).toBe(true);
    expect(btn('내보내기')!.disabled).toBe(false);
  });
  test('a store from a newer app is read-only: notice shown, import disabled', () => {
    build({ storageInit: { [JOURNAL_KEY]: JSON.stringify({ v: 2, records: [] }) } });
    expect(journal.status().newerFormat).toBe(true);
    screen.open();
    expect(root().querySelector('.js-notice')!.textContent).toBe(NOT_WRITABLE);
    expect(btn('가져오기')!.disabled).toBe(true);
  });
  test('recoveredBroken: told once on the first open only', () => {
    build({ storageInit: { [JOURNAL_KEY]: '{not json' } });
    expect(journal.status().recoveredBroken).toBe(true);
    screen.open();
    expect(toast.show).toHaveBeenCalledWith('저장된 도감을 읽지 못했어. 새로 시작할게.');
    screen.close();
    screen.open();
    expect(toast.show).toHaveBeenCalledTimes(1);
  });
  test('no recoveredBroken toast on a healthy store', () => {
    build();
    screen.open();
    expect(toast.show).not.toHaveBeenCalled();
  });
});

describe('a full storage', () => {
  const FULL = '저장 공간이 가득 찼어. 기록을 지우거나 내보낸 뒤 지워 줘.';
  test('after an add fails for space, 지우기 and 가져오기 stay enabled, the notice says so, and deleting frees room for the next record', () => {
    build({ records: [obs('saturn'), obs('saturn')] });
    storage.cap = storage.used();
    expect(journal.add(obs('saturn'))).toEqual({ ok: false, reason: 'storage' });
    screen.open();
    expect(root().querySelector('.js-notice')!.textContent).toBe(FULL);
    expect(btn('가져오기')!.disabled).toBe(false);
    click(cell('토성'));
    expect(rows()).toHaveLength(2);
    const del = btn('지우기', rows()[0])!;
    expect(del.disabled).toBe(false);
    click(del);
    click(btn('지우기', rows()[0]));
    expect(rows()).toHaveLength(1);
    expect(toast.show).not.toHaveBeenCalledWith('지우지 못했어.');
    expect(root().querySelector('.js-notice')!.textContent).toBe('이 기록은 이 기기의 브라우저에만 저장돼. 브라우저 데이터를 지우면 사라질 수 있어.');
    expect(journal.add(obs('saturn'))).toEqual({ ok: true });
  });
});

describe('import into a full storage', () => {
  test('the toast says the storage is full when the store could still delete', async () => {
    build({ records: [obs('saturn')] });
    storage.cap = storage.used();
    screen.open();
    readFile.mockResolvedValue(JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString(), records: [obs('moon')] }));
    const input = root().querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'journal.json', { type: 'application/json' })], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(toast.show.mock.calls.at(-1)?.[0]).toBe('저장 공간이 가득 찼어. 기록을 지우거나 내보낸 뒤 지워 줘.');
    expect(btn('가져오기')!.disabled).toBe(false);
  });
});

describe('records the screen cannot show', () => {
  const LINE = (n: number) => `읽을 수 없는 기록 ${n}개가 저장돼 있어. 내보내기 파일에는 들어 있지 않아.`;
  test('one line tells how many stored items cannot be read; none when there are none', () => {
    const o = obs('saturn');
    build({ storageInit: { [JOURNAL_KEY]: JSON.stringify({ v: 1, records: [o, { kind: 'telescope3', id: 'z' }, 5, { ...o, savedAt: '2026-11-30T00:00:00.000Z' }] }) } });
    expect(journal.status().unreadable).toBe(3);
    screen.open();
    expect(root().querySelector('.js-unreadable')!.textContent).toBe(LINE(3));
    // 내보내기 파일에는 정말 들어 있지 않다
    click(btn('내보내기'));
    expect(JSON.parse(download.mock.calls[0][1]).records).toHaveLength(1);
    screen.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    document.body.append(trigger);
    build({ records: [obs('saturn')] });
    screen.open();
    expect(root().querySelector('.js-unreadable')).toBeNull();
  });
});

describe('export', () => {
  test('one click calls download synchronously with the file name and the encoded journal; disabled with no records', () => {
    build();
    screen.open();
    expect(btn('내보내기')!.disabled).toBe(true);
    screen.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    document.body.append(trigger);
    const recs = [obs('saturn'), found('Ori')];
    build({ records: recs });
    screen.open();
    click(btn('내보내기'));
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(exportFileName(NOW), encodeJournal(journal.all(), NOW));
  });

  test('"내 위치" records: first click shows the notice and the button turns into "그래도 내보내기", the second downloads', () => {
    build({ records: [obs('saturn', { place: MINE })] });
    screen.open();
    click(btn('내보내기'));
    expect(download).not.toHaveBeenCalled();
    expect(scrollText()).toContain('내 위치로 남긴 기록에는 대략의 위치와 시간대가 들어 있어.');
    expect(btn('내보내기')).toBeUndefined();
    click(btn('그래도 내보내기'));
    expect(download).toHaveBeenCalledTimes(1);
    expect(btn('내보내기')).toBeDefined();
    expect(scrollText()).not.toContain('내 위치로 남긴');
  });
});

describe('import', () => {
  const file = (size?: number) => {
    const f = new File(['x'], 'journal.json', { type: 'application/json' });
    if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
    return f;
  };
  const input = () => root().querySelector<HTMLInputElement>('input[type="file"]')!;
  const choose = async (f: File) => {
    Object.defineProperty(input(), 'files', { value: [f], configurable: true });
    input().dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  };
  const text = (records: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString(), records, ...over });
  const last = () => toast.show.mock.calls.at(-1)?.[0];

  test('a visually hidden file input accepting json; the button triggers it', () => {
    build();
    screen.open();
    expect(input().accept).toBe('application/json,.json');
    const spy = vi.spyOn(input(), 'click');
    click(btn('가져오기'));
    expect(spy).toHaveBeenCalled();
  });

  test('too big: never read, "파일이 너무 커."', async () => {
    build();
    screen.open();
    await choose(file(IMPORT_MAX_BYTES + 1));
    expect(readFile).not.toHaveBeenCalled();
    expect(last()).toBe('파일이 너무 커.');
  });

  test('read failure: "파일을 읽지 못했어."', async () => {
    build();
    screen.open();
    readFile.mockRejectedValue(new Error('x'));
    await choose(file());
    expect(last()).toBe('파일을 읽지 못했어.');
  });

  test('whole-file failures', async () => {
    build();
    screen.open();
    readFile.mockResolvedValue('nope');
    await choose(file());
    expect(last()).toBe('도감 파일이 아니야.');
    readFile.mockResolvedValue(text([], { app: 'other' }));
    await choose(file());
    expect(last()).toBe('도감 파일이 아니야.');
    readFile.mockResolvedValue(text([], { v: 2 }));
    await choose(file());
    expect(last()).toBe('더 새로운 앱에서 만든 파일이야.');
  });

  test('imported records are added: "기록 3개를 가져왔어."', async () => {
    build();
    screen.open();
    const recs = [obs('saturn'), obs('moon'), found('Ori')];
    readFile.mockResolvedValue(text(recs));
    await choose(file());
    expect(journal.all().length).toBe(3);
    expect(last()).toBe('기록 3개를 가져왔어.');
    expect(cell('토성').textContent).toContain('기록 1개'); // 화면이 갱신됐다
  });

  test('combinations: added + duplicates + unreadable, each in order', async () => {
    const have = obs('saturn');
    build({ records: [have] });
    screen.open();
    const fresh = [obs('moon'), obs('jupiter')];
    readFile.mockResolvedValue(text([...fresh, have, { bogus: 1 }, { bogus: 2 }, { bogus: 3 }, { bogus: 4 }]));
    await choose(file());
    expect(last()).toBe('기록 2개를 가져왔어. 1개는 이미 있었어. 4개는 읽을 수 없었어.');
  });

  test('only duplicates: no "기록 0개", only unreadable: no added part; nothing at all: "가져올 기록이 없었어."', async () => {
    const have = obs('saturn');
    build({ records: [have] });
    screen.open();
    readFile.mockResolvedValue(text([have]));
    await choose(file());
    expect(last()).toBe('1개는 이미 있었어.');
    readFile.mockResolvedValue(text([{ bogus: 1 }]));
    await choose(file());
    expect(last()).toBe('1개는 읽을 수 없었어.');
    readFile.mockResolvedValue(text([]));
    await choose(file());
    expect(last()).toBe('가져올 기록이 없었어.');
  });

  test('full journal (a real store filled to the limit): "도감이 가득 차서 N개는 넣지 못했어."', async () => {
    const stored: JournalRecord[] = [];
    for (let k = 0; k < 395; k++) stored.push(obs('saturn', {}, new Date(Date.UTC(2026, 0, 1) + k * 1000).toISOString()));
    build({ records: stored });
    screen.open();
    readFile.mockResolvedValue(text([obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon'), obs('moon')]));
    await choose(file());
    expect(journal.all().length).toBe(400);
    expect(last()).toBe('기록 5개를 가져왔어. 도감이 가득 차서 5개는 넣지 못했어.');
  });

  test('a storage failure on import: "지금은 저장할 수 없어. 기록이 남지 않아."', async () => {
    build();
    screen.open();
    vi.spyOn(journal, 'addMany').mockReturnValue({ added: 0, skippedDuplicate: 0, skippedFull: 0, result: { ok: false, reason: 'storage' } });
    readFile.mockResolvedValue(text([obs('moon')]));
    await choose(file());
    expect(last()).toBe('지금은 저장할 수 없어. 기록이 남지 않아.');
  });

  test('the file input is reset after every path so the same file can be chosen again', async () => {
    build();
    screen.open();
    const setter = vi.fn();
    Object.defineProperty(input(), 'value', { configurable: true, get: () => 'C:\\fakepath\\a.json', set: setter });
    await choose(file(IMPORT_MAX_BYTES + 1));
    readFile.mockRejectedValue(new Error('x'));
    await choose(file());
    readFile.mockResolvedValue(text([obs('moon')]));
    await choose(file());
    expect(setter).toHaveBeenCalledTimes(3);
    expect(setter).toHaveBeenCalledWith('');
  });

  test('closed before the read finishes: nothing is imported and nothing is shown', async () => {
    build();
    screen.open();
    let finish: (s: string) => void = () => {};
    readFile.mockReturnValue(new Promise<string>((res) => (finish = res)));
    await choose(file());
    screen.close();
    finish(text([obs('moon')]));
    await new Promise((r) => setTimeout(r, 0));
    expect(journal.all().length).toBe(0);
    expect(toast.show).not.toHaveBeenCalled();
  });

  test('imported names are never parsed as HTML', async () => {
    build();
    screen.open();
    const evil = must({ kind: 'observation', id: rid(), savedAt: at(), targetId: 'saturn', state: state({ place: { ...SEOUL, id: 'evil', nameKo: '<img src=x onerror=alert(1)>' } }) });
    readFile.mockResolvedValue(text([evil]));
    await choose(file());
    click(cell('토성'));
    expect(rowText(rows()[0])).toContain('<img src=x onerror=alert(1)>');
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('re-render, other tabs, many records', () => {
  test('a store change while open re-renders and keeps the section and the expanded cell', () => {
    build({ records: [obs('saturn')] });
    screen.open();
    click(cell('토성'));
    journal.add(obs('saturn'));
    expect(cell('토성').textContent).toContain('기록 2개');
    expect(cell('토성').getAttribute('aria-expanded')).toBe('true');
    expect(rows().length).toBe(2);
    click(btn('별자리'));
    journal.add(found('Ori'));
    expect(btn('별자리')!.getAttribute('aria-selected')).toBe('true');
    expect(cell('오리온자리').textContent).toContain('기록 1개');
  });

  test('a store change while closed is not rendered until opened, and closing unsubscribes', () => {
    build();
    const unsubs: ReturnType<typeof vi.fn<() => void>>[] = [];
    const real = journal.subscribe.bind(journal);
    vi.spyOn(journal, 'subscribe').mockImplementation((l) => {
      const u = vi.fn(real(l));
      unsubs.push(u);
      return u;
    });
    screen.open();
    screen.close();
    expect(unsubs.length).toBe(1);
    expect(unsubs[0]).toHaveBeenCalledTimes(1);
    journal.add(obs('saturn'));
    screen.open();
    expect(cell('토성').textContent).toContain('기록 1개');
    expect(unsubs.length).toBe(2);
  });

  test('storage event for JOURNAL_KEY calls reload; other keys do not; destroy detaches it', () => {
    build();
    screen.open();
    const reload = vi.spyOn(journal, 'reload');
    win.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(reload).not.toHaveBeenCalled();
    storage.data.set(JOURNAL_KEY, JSON.stringify({ v: 1, records: [obs('moon')] }));
    win.dispatchEvent(new StorageEvent('storage', { key: JOURNAL_KEY }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(cell('달').textContent).toContain('기록 1개');
    screen.destroy();
    win.dispatchEvent(new StorageEvent('storage', { key: JOURNAL_KEY }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('400 records: a cell shows the newest 50 and "더 보기" adds 50 more', () => {
    const recs: JournalRecord[] = [];
    for (let i = 0; i < 400; i++) recs.push(obs('saturn', {}, new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()));
    build({ records: recs });
    screen.open();
    click(cell('토성'));
    expect(cell('토성').textContent).toContain('기록 400개');
    expect(rows().length).toBe(50);
    const newestFirst = rows().map((r) => r.dataset.id);
    expect(newestFirst[0]).toBe(recs[399].id);
    click(btn('더 보기'));
    expect(rows().length).toBe(100);
    for (let i = 0; i < 6; i++) click(btn('더 보기'));
    expect(rows().length).toBe(400);
    expect(btn('더 보기')).toBeUndefined();
  });
});

describe('overlay behaviour', () => {
  test('registers as a screen, pauses the 3D scene while open, Escape closes and focus returns to 메뉴', () => {
    build();
    expect(overlays.isOpen('journal-screen')).toBe(false);
    screen.open();
    expect(overlays.anyScreenOpen()).toBe(true);
    expect(sceneActive.at(-1)).toBe(false);
    expect(screen.isOpen()).toBe(true);
    expect(root().hidden).toBe(false);
    escape();
    expect(screen.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(sceneActive.at(-1)).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });
  test('닫기 closes and returns focus too; opening twice is harmless', () => {
    build();
    screen.open();
    screen.open();
    click(btn('닫기'));
    expect(screen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
  test('a screen opened over it replaces it without moving focus', () => {
    build();
    screen.open();
    const focus = vi.spyOn(trigger, 'focus');
    const other = overlays.register('other', 'screen', () => {});
    other.opened();
    expect(screen.isOpen()).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });
  test('destroy removes the screen', () => {
    build();
    screen.open();
    screen.destroy();
    expect(document.querySelector('.journal-screen')).toBeNull();
  });
});

// Vitest turns .css imports into empty strings, so read the text with fs (there is no @types/node: the module name is an expression and the type is declared by hand).
const nodeFs = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, enc: 'utf8'): string };
const cssSrc = readFileSync('src/ui/journal-screen.css', 'utf8'); // Vitest runs from the repo root
describe('layout rules (CSS)', () => {
  test('the css text was loaded', () => expect(cssSrc.length).toBeGreaterThan(500));
  const rule = (sel: string) => {
    const m = new RegExp(`(^|\\})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm').exec(cssSrc);
    return m ? m[2] : '';
  };
  test('the box sits between the top-left panel and the bottom panel and subtracts the safe areas', () => {
    const r = rule('.journal-screen');
    expect(r).toContain('--top-panel-height');
    expect(r).toContain('--bottom-panel-height');
    for (const s of ['top', 'right', 'bottom', 'left']) expect(r).toContain(`env(safe-area-inset-${s})`);
  });
  test('only .js-scroll scrolls; the header, the tabs and the notice are outside it', () => {
    expect(rule('.js-scroll')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.journal-screen')).not.toMatch(/overflow-y:\s*auto/);
    expect(rule('.js-box')).toMatch(/flex-direction:\s*column/);
    expect(rule('.js-box')).toMatch(/min-height:\s*0/);
  });
  test('the file input is visually hidden but not display:none', () => {
    const r = rule('.js-file');
    expect(r).toContain('position: absolute');
    expect(r).not.toMatch(/display:\s*none/);
  });
});

describe('focus after delete and "더 보기"', () => {
  const del = (r: HTMLElement) => btn('지우기', r)!;
  const confirmDelete = (r: HTMLElement) => {
    click(del(r));
    click(btn('지우기', rows().find((x) => x.dataset.id === r.dataset.id)!));
  };
  const three = () => [obs('saturn', {}, '2026-11-01T00:00:00.000Z'), obs('saturn', {}, '2026-11-02T00:00:00.000Z'), obs('saturn', {}, '2026-11-03T00:00:00.000Z')];

  test('after a confirmed delete focus goes to the next row\'s "지우기"', () => {
    const rs = three();
    build({ records: rs });
    screen.open();
    click(cell('토성'));
    const [first, second] = rows(); // newest first: rs[2], rs[1], rs[0]
    confirmDelete(first);
    expect(rows().length).toBe(2);
    expect(document.activeElement).toBe(del(rows()[0]));
    expect(rows()[0].dataset.id).toBe(second.dataset.id);
  });

  test('deleting the last row focuses the previous row\'s "지우기"', () => {
    build({ records: three() });
    screen.open();
    click(cell('토성'));
    confirmDelete(rows()[2]);
    expect(document.activeElement).toBe(del(rows()[1]));
  });

  test('deleting the only row focuses the screen title when the cell stops being a button', () => {
    build({ records: [obs('saturn')] });
    screen.open();
    click(cell('토성'));
    confirmDelete(rows()[0]);
    expect(document.activeElement).toBe(root().querySelector('h2'));
  });

  test('after "더 보기" focus is on the first newly added row\'s first button', () => {
    const recs: JournalRecord[] = [];
    for (let i = 0; i < 120; i++) recs.push(obs('saturn', {}, new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()));
    build({ records: recs });
    screen.open();
    click(cell('토성'));
    const idAt50 = [...recs].reverse()[50].id;
    btn('더 보기')!.focus();
    click(btn('더 보기'));
    expect(rows().length).toBe(100);
    const row = rows()[50];
    expect(row.dataset.id).toBe(idAt50);
    expect(document.activeElement).toBe(row.querySelector('button'));
  });
});

describe('import overlap', () => {
  const input = () => root().querySelector<HTMLInputElement>('input[type="file"]')!;
  const pick = (name: string) => {
    Object.defineProperty(input(), 'files', { value: [new File(['x'], name)], configurable: true });
    input().dispatchEvent(new Event('change', { bubbles: true }));
  };
  const text = (records: unknown[]) => JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString(), records });

  test('while a read is pending "가져오기" is aria-disabled and ignored; a second file is ignored; it is re-enabled afterwards', async () => {
    build();
    screen.open();
    let finish: (s: string) => void = () => {};
    readFile.mockReturnValueOnce(new Promise<string>((res) => (finish = res)));
    pick('one.json');
    expect(btn('가져오기')!.getAttribute('aria-disabled')).toBe('true');
    const click2 = vi.spyOn(input(), 'click');
    click(btn('가져오기'));
    expect(click2).not.toHaveBeenCalled();
    readFile.mockResolvedValue(text([obs('jupiter')]));
    pick('two.json');
    expect(readFile).toHaveBeenCalledTimes(1);
    finish(text([obs('moon')]));
    await new Promise((r) => setTimeout(r, 0));
    expect(journal.all().map((r) => (r.kind === 'observation' ? r.targetId : ''))).toEqual(['moon']);
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(btn('가져오기')!.getAttribute('aria-disabled')).not.toBe('true');
    click(btn('가져오기'));
    expect(click2).toHaveBeenCalled();
  });

  test('re-enabled after a read failure and after a too-big file', async () => {
    build();
    screen.open();
    readFile.mockRejectedValueOnce(new Error('x'));
    pick('a.json');
    await new Promise((r) => setTimeout(r, 0));
    expect(btn('가져오기')!.getAttribute('aria-disabled')).not.toBe('true');
    const big = new File(['x'], 'big.json');
    Object.defineProperty(big, 'size', { value: IMPORT_MAX_BYTES + 1 });
    Object.defineProperty(input(), 'files', { value: [big], configurable: true });
    input().dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(btn('가져오기')!.getAttribute('aria-disabled')).not.toBe('true');
  });

  test('a result that arrives after close and reopen is dropped', async () => {
    build();
    screen.open();
    let finish: (s: string) => void = () => {};
    readFile.mockReturnValueOnce(new Promise<string>((res) => (finish = res)));
    pick('one.json');
    screen.close();
    screen.open();
    expect(btn('가져오기')!.getAttribute('aria-disabled')).not.toBe('true');
    finish(text([obs('moon')]));
    await new Promise((r) => setTimeout(r, 0));
    expect(journal.all().length).toBe(0);
  });
});

describe('tabs accessibility', () => {
  test('each tab controls the panel, the panel is labelled by the selected tab, Home and End select the first and last', () => {
    build();
    screen.open();
    const tabs = [...root().querySelectorAll<HTMLElement>('[role="tab"]')];
    const panel = root().querySelector<HTMLElement>('[role="tabpanel"]')!;
    expect(panel.id).not.toBe('');
    for (const t of tabs) {
      expect(t.id).not.toBe('');
      expect(t.getAttribute('aria-controls')).toBe(panel.id);
    }
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0].id);
    const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key(tabs[0], 'End');
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[2].id);
    expect(document.activeElement).toBe(tabs[2]);
    key(tabs[2], 'Home');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[0]);
  });
});

describe('export reads the clock once', () => {
  test('the file name and exportedAt come from one now() call', () => {
    build({ records: [obs('saturn')] });
    const calls = vi.fn(() => NOW);
    screen.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    document.body.append(trigger);
    overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    screen = createJournalScreen({ container: document.body, journal, overlays, constellations: CONSTS, toast, download, readFile, now: calls, win });
    screen.open();
    calls.mockClear();
    click(btn('내보내기'));
    expect(calls).toHaveBeenCalledTimes(1);
  });
});

describe('short screens (CSS)', () => {
  const media = (cond: string) => {
    const i = cssSrc.indexOf(`@media (${cond})`);
    if (i < 0) return '';
    let depth = 0;
    for (let k = cssSrc.indexOf('{', i); k < cssSrc.length; k++) {
      if (cssSrc[k] === '{') depth++;
      if (cssSrc[k] === '}' && --depth === 0) return cssSrc.slice(i, k + 1);
    }
    return '';
  };
  test('at max-height 340px the outer notice is hidden, the inline copy inside the scroll area is shown, and the 8px padding stays', () => {
    const m = media('max-height: 340px');
    expect(m).toMatch(/\.js-notice\s*\{[^}]*display:\s*none/);
    expect(m).toMatch(/\.js-notice-inline\s*\{[^}]*display:\s*block/);
    expect(m).not.toMatch(/padding/); // the 8px padding keeps the box clear of the two panels (measured at 568x320)
    expect(cssSrc).toMatch(/\.js-notice-inline\s*\{[^}]*display:\s*none/); // taller screens keep the notice outside the scroll area
  });
  test('the inline notice is the first item inside the scroll area, with the same text', () => {
    build();
    screen.open();
    const first = root().querySelector('.js-scroll')!.firstElementChild!;
    expect(first.classList.contains('js-notice-inline')).toBe(true);
    expect(first.textContent).toBe(root().querySelector('.js-notice')!.textContent);
  });
});

describe('"하늘에서 찾기": a keyboard way to a constellation in the sky (fix wave C, 14)', () => {
  const findCell = (name: string) => cells().find((c) => c.querySelector('.js-cell-name')?.textContent === name)!;

  test('with the dep, every constellation cell without records is a button: the name and a small second line "하늘에서 찾기"; pressing it calls the dep with that iau', () => {
    build({ find: true, records: [found('Ori')] });
    screen.open('constellations');
    const empty = cells().filter((c) => !c.textContent!.includes('기록'));
    expect(empty).toHaveLength(87);
    for (const c of empty) {
      expect(c.tagName).toBe('BUTTON');
      expect(c.classList.contains('ctl-btn')).toBe(true);
      expect(c.getAttribute('aria-expanded')).toBeNull();
      expect(c.querySelector('.js-cell-find')!.textContent).toBe('하늘에서 찾기');
    }
    const umi = findCell('작은곰자리');
    expect(umi.textContent).toBe('작은곰자리 하늘에서 찾기');
    click(umi);
    expect(onFindConstellation).toHaveBeenCalledTimes(1);
    expect(onFindConstellation).toHaveBeenCalledWith('UMi');
    // 기록이 있는 칸은 그대로(펼치기)
    const ori = findCell('오리온자리');
    expect(ori.textContent).toBe('오리온자리 기록 1개');
    expect(ori.getAttribute('aria-expanded')).toBe('false');
  });

  test('a cell with records keeps expanding; its open list has a "하늘에서 찾기" button in the header that calls the dep', () => {
    build({ find: true, records: [found('Ori')] });
    screen.open('constellations');
    click(findCell('오리온자리'));
    expect(onFindConstellation).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
    const head = root().querySelector('.js-records-head')!;
    expect(head.querySelector('.js-records-title')!.textContent).toBe('오리온자리');
    const b = btn('하늘에서 찾기', head)!;
    expect(b.classList.contains('ctl-btn')).toBe(true);
    click(b);
    expect(onFindConstellation).toHaveBeenCalledWith('Ori');
  });

  test('keyboard: the empty cell is a real <button type="button"> in the tab order, so Enter and Space activate it', () => {
    build({ find: true });
    screen.open('constellations');
    const c = findCell('오리온자리') as HTMLButtonElement;
    expect(c.type).toBe('button');
    expect(c.disabled).toBe(false);
    expect(c.tabIndex).toBe(0);
    c.focus();
    expect(document.activeElement).toBe(c);
    // jsdom 은 Enter 로 click 을 만들지 않는다: 버튼의 기본 동작(click)을 부른다
    c.click();
    expect(onFindConstellation).toHaveBeenCalledWith('Ori');
  });

  test('without the dep the empty cells stay inert (not buttons) and the expanded list has no find button', () => {
    build({ records: [found('Ori')] });
    screen.open('constellations');
    const umi = findCell('작은곰자리');
    expect(umi.tagName).not.toBe('BUTTON');
    expect(umi.textContent).toBe('작은곰자리');
    click(findCell('오리온자리'));
    expect(btn('하늘에서 찾기')).toBeUndefined();
  });

  test('the targets section is unchanged: empty target cells are never find buttons', () => {
    build({ find: true });
    screen.open('targets');
    for (const c of cells()) expect(c.tagName).not.toBe('BUTTON');
    expect(btn('하늘에서 찾기')).toBeUndefined();
  });

  test('names are text: a constellation name with markup is not parsed', () => {
    const hostile: Constellation[] = [{ iau: 'Xxx', nameKo: '<b id="evil">나쁜자리</b>', lines: [] }];
    storage = memoryStorage();
    journal = createJournalStore({ storage });
    overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    screen = createJournalScreen({ container: document.body, journal, overlays, constellations: hostile, toast: { show: vi.fn(), append: vi.fn(), showing: vi.fn(() => false), text: vi.fn(() => ''), destroy: vi.fn() }, win: window, onFindConstellation });
    screen.open('constellations');
    expect(root().querySelector('#evil')).toBeNull();
    expect(cells()[0].querySelector('.js-cell-name')!.textContent).toBe('<b id="evil">나쁜자리</b>');
  });
});

