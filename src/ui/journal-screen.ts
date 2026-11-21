// 도감 화면: 아이가 남긴 기록을 대상별, 별자리별, 하늘 비교로 보여 주고, 스탬프를 보여 주고, 지우고, 파일로 내보내고 가져온다.
// 기록을 남기는 일, 다시 보기, 비교는 뒤 작업이 한다: 이 화면은 보여 주고 지우고 내보내고 가져오기만 한다.
// 가져온 파일과 기록의 글은 믿을 수 없는 입력이다: 모든 글은 textContent 로만 넣는다.
import type { Constellation } from '../data/load';
import { encodeJournal, exportFileName, decodeJournal, hasMyLocation, IMPORT_MAX_BYTES } from '../journal/codec';
import { JOURNAL_KEY, type JournalStore } from '../journal/journal-store';
import { checkReferences, type ComparisonRecord, type JournalRecord, type ObservationRecord, type SavedState } from '../journal/record';
import { stampsOf } from '../journal/stamps';
import { missionsDone } from '../missions/missions';
import { equipmentLabel, isValidEquipment } from '../optics/equipment';
import { targetById, TARGETS } from '../targets/targets';
import { instantToLocal } from '../time/zoned';
import { button, div, pad2 } from './dom';
import type { CloseReason, Overlays } from './overlays';
import type { Toast } from './toast';

export type JournalSection = 'targets' | 'constellations' | 'sky';
export interface JournalScreen { open(section?: JournalSection): void; close(): void; isOpen(): boolean; destroy(): void }

export interface JournalScreenDeps {
  container: HTMLElement;
  journal: JournalStore;
  overlays: Pick<Overlays, 'register'>;
  constellations: readonly Constellation[];
  /** 없으면 "다시 보기"를 만들지 않는다. */
  onReplay?(record: JournalRecord): void;
  /** 없으면 "이전 기록과 나란히"를 만들지 않는다. (바로 앞의 관측, 이 관측) */
  onCompareRecords?(older: ObservationRecord, newer: ObservationRecord): void;
  /**
   * "별자리"의 "하늘에서 찾기"(키보드로 별자리에 닿는 길): 기록이 없는 칸은 이 단추가 되고, 기록이 있는 칸은 펼친 목록의 머리에 이 단추가 있다.
   * 없으면 기록이 없는 칸은 지금처럼 눌리지 않는다.
   */
  onFindConstellation?(iau: string): void;
  /** 눌린 그 호출 안에서 한 번 부른다(브라우저가 내려받기를 허락하도록). 기본: downloadTextFile. */
  download?(fileName: string, text: string): void;
  /** 기본: file.text(). */
  readFile?(file: File): Promise<string>;
  now?: () => Date;
  toast: Toast;
  win?: Window;
  /** 사용자가 닫았을 때(닫기, Escape) 초점을 돌려줄 곳을 알려 주는 쪽이 직접 옮긴다: "메뉴" 단추. */
  returnFocus?: () => void;
}

export const KEPT_NOTICE = '이 기록은 이 기기의 브라우저에만 저장돼. 브라우저 데이터를 지우면 사라질 수 있어.';
export const NOT_WRITABLE_NOTICE = '지금은 저장할 수 없어. 기록이 남지 않아.';
/** 늘리는 쓰기만 실패했다(가득 참): 지우기는 된다. 새 문구, 사용자 확인 필요. */
export const FULL_NOTICE = '저장 공간이 가득 찼어. 기록을 지우거나 내보낸 뒤 지워 줘.';
/** 저장소에 보관만 하는 항목(status().unreadable). 내보내기는 all() 만 담는다. 새 문구, 사용자 확인 필요. */
export const unreadableNotice = (n: number): string => `읽을 수 없는 기록 ${n}개가 저장돼 있어. 내보내기 파일에는 들어 있지 않아.`;
export const BROKEN_NOTICE = '저장된 도감을 읽지 못했어. 새로 시작할게.';
export const MY_LOCATION_NOTICE = '내 위치로 남긴 기록에는 대략의 위치와 시간대가 들어 있어.';
/** 별자리 칸의 둘째 줄과 펼친 목록의 단추. */
export const FIND_IN_SKY_TEXT = '하늘에서 찾기';
const PAGE = 50;

/** Blob 과 임시 a[download] 로 내려받는다. 주소는 30초 뒤에 해제한다. 네트워크는 쓰지 않는다. */
export function downloadTextFile(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const SECTIONS: { id: JournalSection; label: string }[] = [
  { id: 'targets', label: '관측 대상' },
  { id: 'constellations', label: '별자리' },
  { id: 'sky', label: '하늘 비교' },
];
const VARIES_LABEL = { place: '장소 비교', instant: '시간 비교', equipment: '장비 비교' } as const;

const stamp = (s: SavedState): string => {
  const l = instantToLocal(s.place.timeZone, new Date(s.instantIso));
  return `${l.year}-${pad2(l.month)}-${pad2(l.day)} ${pad2(l.hour)}:${pad2(l.minute)}`;
};

function comparisonText(r: ComparisonRecord): string {
  const { a, b } = r;
  if (r.varies === 'place') {
    const [ta, tb] = [stamp(a), stamp(b)];
    // 두 곳의 시간대가 달라 현지 시각이 다르면 각자의 시각을 붙인다.
    return ta === tb ? `${ta} · ${a.place.nameKo} ↔ ${b.place.nameKo}` : `${a.place.nameKo} ${ta} ↔ ${b.place.nameKo} ${tb}`;
  }
  if (r.varies === 'instant') return `${a.place.nameKo} · ${stamp(a)} ↔ ${stamp(b)}`;
  return `${a.place.nameKo} · ${stamp(a)} · ${equipmentLabel(a.equipment)} ↔ ${equipmentLabel(b.equipment)}`;
}

function recordText(r: JournalRecord): string {
  if (r.kind === 'comparison') return comparisonText(r);
  const base = `${r.state.place.nameKo} · ${stamp(r.state)}`;
  return r.kind === 'observation' ? `${base} · ${equipmentLabel(r.state.equipment)}` : base;
}

/** 지금 자료에 없는 것의 이름(id)들. */
function unknownIds(r: JournalRecord, known: { constellations: ReadonlySet<string> }): string[] {
  const states = r.kind === 'comparison' ? [r.a, r.b] : [r.state];
  const out = new Set<string>();
  const target = (id: string) => void (targetById(id) === undefined && out.add(id));
  const iau = (c: string) => void (!known.constellations.has(c) && out.add(c));
  if (r.kind === 'observation') target(r.targetId);
  if (r.kind === 'found') iau(r.iau);
  if (r.kind === 'comparison') {
    if (r.subject.type === 'target') target(r.subject.id);
    if (r.subject.type === 'constellation') iau(r.subject.iau);
  }
  for (const s of states) {
    if (s.targetId !== null) target(s.targetId);
    const e = s.equipment;
    if (!isValidEquipment(e as unknown)) {
      out.add(e.kind === 'binocular' ? e.binocularId : e.kind === 'scope' ? `${e.scopeId}/${e.eyepieceId}` : e.kind);
    }
  }
  return [...out];
}

/** 최근 것이 앞. 저장 시각이 같으면 나중에 들어온 것이 앞. */
function newestFirst<T extends JournalRecord>(records: readonly T[]): T[] {
  return records.map((r, i) => ({ r, i })).sort((x, y) => (x.r.savedAt < y.r.savedAt ? 1 : x.r.savedAt > y.r.savedAt ? -1 : y.i - x.i)).map((x) => x.r);
}

let instanceCount = 0;

export function createJournalScreen(deps: JournalScreenDeps): JournalScreen {
  const { journal, toast } = deps;
  const win = deps.win ?? window;
  const now = deps.now ?? (() => new Date());
  const download = deps.download ?? downloadTextFile;
  const readFile = deps.readFile ?? ((file: File) => file.text());
  const known = { constellations: new Set(deps.constellations.map((c) => c.iau)) as ReadonlySet<string> };
  const constellationsByName = [...deps.constellations].sort((a, b) => a.nameKo.localeCompare(b.nameKo, 'ko'));

  // ---- 뼈대(한 번 만든다)
  const root = div('journal-screen');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '도감');
  const box = div('js-box');
  const head = div('js-head');
  const title = document.createElement('h2');
  title.className = 'js-title';
  title.textContent = '도감';
  title.tabIndex = -1;
  const closeBtn = button('ctl-btn js-close', '닫기');
  head.append(title, closeBtn);
  const uid = `js${++instanceCount}`;
  const tabs = div('js-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '도감의 부분');
  const tabBtns = SECTIONS.map((s) => {
    const b = button('ctl-btn js-tab', s.label);
    b.setAttribute('role', 'tab');
    b.dataset.section = s.id;
    b.id = `${uid}-tab-${s.id}`;
    b.setAttribute('aria-controls', `${uid}-panel`);
    return b;
  });
  tabs.append(...tabBtns);
  const notice = document.createElement('p');
  notice.className = 'js-notice';
  // 아주 낮은 화면에서는 안내가 스크롤 안의 첫 줄이 된다(CSS 가 둘 중 하나만 보인다).
  const inlineNotice = document.createElement('p');
  inlineNotice.className = 'js-notice-inline';
  const scroll = div('js-scroll');
  scroll.setAttribute('role', 'tabpanel');
  scroll.id = `${uid}-panel`; // 각 탭의 aria-controls 가 가리킨다
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.className = 'js-file';
  fileInput.tabIndex = -1;
  fileInput.setAttribute('aria-hidden', 'true');
  box.append(head, tabs, notice, scroll, fileInput);
  root.append(box);
  deps.container.append(root);

  // ---- 상태
  let isOpen = false;
  let destroyed = false;
  let section: JournalSection = 'targets';
  let expanded: string | null = null; // 'targets:saturn' 같은 칸의 열쇠
  const shown = new Map<string, number>();
  let confirming: string | null = null;
  let exportWarn = false;
  let announcedBroken = false;
  let generation = 0; // 열고 닫을 때마다 올린다: 닫힌 뒤에 끝난 읽기를 알아본다
  let unsubscribe: (() => void) | null = null;
  /** 다시 그린 뒤 초점을 받을 후보(앞에서부터). 하나도 없으면 도감 제목이 받는다. */
  let pendingFocus: string[] | null = null;
  let importing = false;
  let importSeq = 0; // 읽기가 끝났을 때 아직 그 읽기의 차례인지 알아본다

  // ---- 계산
  function split(): { valid: JournalRecord[]; unknown: JournalRecord[] } {
    const valid: JournalRecord[] = [];
    const unknown: JournalRecord[] = [];
    for (const r of journal.all()) (checkReferences(r, known) === null ? valid : unknown).push(r);
    return { valid, unknown };
  }

  // ---- 그리기
  const text = (tag: 'p' | 'h3' | 'span', cls: string, s: string): HTMLElement => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = s;
    return el;
  };
  const fk = (b: HTMLButtonElement, key: string): HTMLButtonElement => {
    b.dataset.fk = key;
    return b;
  };

  function rowEl(r: JournalRecord, olderOf: ObservationRecord | null, isUnknown: boolean): HTMLElement {
    const deletable = journal.status().deletable; // 가득 차서 기록은 못 해도 지우기는 된다
    const li = document.createElement('li');
    li.className = 'js-row';
    li.dataset.id = r.id;
    const body = div('js-row-body');
    if (r.kind === 'found') body.append(text('span', 'js-tag', '찾음'));
    if (r.kind === 'comparison') body.append(text('span', 'js-tag', VARIES_LABEL[r.varies]));
    const t = isUnknown ? `${recordText(r)} · 자료에 없는 것: ${unknownIds(r, known).join(', ')}` : recordText(r);
    body.append(text('span', 'js-row-text', t));
    const actions = div('js-row-actions');
    if (!isUnknown && deps.onReplay) {
      const replay = deps.onReplay;
      const b = button('ctl-btn', '다시 보기');
      b.addEventListener('click', () => replay(r));
      actions.append(b);
    }
    if (!isUnknown && r.kind === 'observation' && olderOf && deps.onCompareRecords) {
      const compare = deps.onCompareRecords;
      const b = button('ctl-btn', '이전 기록과 나란히');
      b.addEventListener('click', () => compare(olderOf, r));
      actions.append(b);
    }
    if (confirming === r.id) {
      actions.append(text('span', 'js-confirm', '정말 지울까?'));
      const yes = fk(button('ctl-btn js-danger', '지우기'), `del:${r.id}`);
      yes.disabled = !deletable;
      yes.addEventListener('click', () => removeRecord(r.id));
      const no = fk(button('ctl-btn', '취소'), `cancel:${r.id}`);
      no.addEventListener('click', () => {
        confirming = null;
        pendingFocus = [`del:${r.id}`];
        render();
      });
      actions.append(yes, no);
    } else {
      const del = fk(button('ctl-btn', '지우기'), `del:${r.id}`);
      del.disabled = !deletable;
      del.addEventListener('click', () => {
        confirming = r.id;
        pendingFocus = [`del:${r.id}`];
        render();
      });
      actions.append(del);
    }
    const firstBtn = actions.querySelector('button');
    if (firstBtn && !firstBtn.dataset.fk) firstBtn.dataset.fk = `first:${r.id}`;
    li.append(body, actions);
    return li;
  }

  /** 지운 뒤 초점: 다음 줄의 "지우기", 없으면 앞 줄의 것, 없으면 칸 단추, 없으면 제목. */
  function focusAfterRemoving(id: string): string[] {
    const row = [...scroll.querySelectorAll<HTMLElement>('.js-row')].find((el) => el.dataset.id === id);
    if (!row) return [];
    const out: string[] = [];
    const next = row.nextElementSibling as HTMLElement | null;
    const prev = row.previousElementSibling as HTMLElement | null;
    if (next?.dataset.id) out.push(`del:${next.dataset.id}`);
    if (prev?.dataset.id) out.push(`del:${prev.dataset.id}`);
    if (expanded !== null && row.closest('.js-records')) out.push(`cell:${expanded}`);
    return out;
  }

  function removeRecord(id: string): void {
    const after = focusAfterRemoving(id);
    const res = journal.remove(id);
    confirming = null;
    if (!res.ok) {
      toast.show('지우지 못했어.');
      pendingFocus = [`del:${id}`];
    } else {
      pendingFocus = after;
    }
    render();
  }

  /** 기록 줄 목록(최근 순). 한 번에 PAGE 개만 만들고 "더 보기"로 더한다. */
  function listEl(listKey: string, records: readonly JournalRecord[], isUnknown = false): HTMLElement {
    const sorted = newestFirst(records);
    const limit = shown.get(listKey) ?? PAGE;
    const wrap = div('js-list');
    const ul = document.createElement('ul');
    ul.className = 'js-rows';
    // "이전 기록과 나란히": 같은 대상의 바로 앞 관측
    const olderOf = new Map<string, ObservationRecord>();
    const lastByTarget = new Map<string, ObservationRecord>();
    for (const r of [...sorted].reverse()) {
      if (r.kind !== 'observation') continue;
      const prev = lastByTarget.get(r.targetId);
      if (prev) olderOf.set(r.id, prev);
      lastByTarget.set(r.targetId, r);
    }
    for (const r of sorted.slice(0, limit)) ul.append(rowEl(r, olderOf.get(r.id) ?? null, isUnknown));
    wrap.append(ul);
    if (sorted.length > limit) {
      const more = fk(button('ctl-btn js-more', '더 보기'), `more:${listKey}`);
      more.addEventListener('click', () => {
        shown.set(listKey, limit + PAGE);
        const firstNew = sorted[limit]?.id;
        pendingFocus = firstNew ? [`first:${firstNew}`, `del:${firstNew}`, `more:${listKey}`] : [`more:${listKey}`];
        render();
      });
      wrap.append(more);
    }
    return wrap;
  }

  /** "하늘에서 찾기" 단추(별자리 칸에서만, 앱이 길을 줄 때만). */
  function findButton(id: string): HTMLButtonElement | null {
    const find = deps.onFindConstellation;
    if (!find) return null;
    const b = fk(button('ctl-btn js-find-btn', FIND_IN_SKY_TEXT), `find:${id}`);
    b.addEventListener('click', () => find(id));
    return b;
  }

  function gridEl(prefix: string, cells: { id: string; nameKo: string; records: JournalRecord[] }[]): HTMLElement {
    const wrap = div('js-section');
    const grid = div('js-grid');
    const findable = prefix === 'constellations' ? deps.onFindConstellation : undefined;
    let open: { id: string; nameKo: string; key: string; records: JournalRecord[] } | null = null;
    for (const c of cells) {
      const key = `${prefix}:${c.id}`;
      const name = text('span', 'js-cell-name', c.nameKo);
      if (c.records.length === 0) {
        if (findable) {
          // 기록이 없는 별자리: 이름과 작은 둘째 줄 "하늘에서 찾기"의 단추
          const id = c.id;
          const b = fk(button('ctl-btn js-cell js-find', ''), `cell:${key}`);
          b.append(name, document.createTextNode(' '), text('span', 'js-cell-find', FIND_IN_SKY_TEXT));
          b.addEventListener('click', () => findable(id));
          grid.append(b);
          continue;
        }
        const el = div('js-cell js-empty');
        el.append(name);
        grid.append(el);
        continue;
      }
      const b = fk(button('ctl-btn js-cell', ''), `cell:${key}`);
      b.append(name, document.createTextNode(' '), text('span', 'js-cell-count', `기록 ${c.records.length}개`));
      const isExpanded = expanded === key;
      b.setAttribute('aria-expanded', String(isExpanded));
      if (isExpanded) open = { id: c.id, nameKo: c.nameKo, key, records: c.records };
      b.addEventListener('click', () => {
        expanded = expanded === key ? null : key;
        shown.delete(key);
        confirming = null;
        pendingFocus = [`cell:${key}`];
        render();
      });
      grid.append(b);
    }
    wrap.append(grid);
    if (open) {
      const panel = div('js-records');
      const findBtn = prefix === 'constellations' ? findButton(open.id) : null;
      const head = div('js-records-head');
      head.append(text('h3', 'js-records-title', open.nameKo));
      if (findBtn) head.append(findBtn);
      panel.append(head, listEl(open.key, open.records));
      wrap.append(panel);
    }
    return wrap;
  }

  function sectionEl(valid: JournalRecord[], unknown: JournalRecord[]): HTMLElement {
    if (section === 'targets') {
      const by = new Map<string, JournalRecord[]>();
      for (const r of valid) {
        const id = r.kind === 'observation' ? r.targetId : r.kind === 'comparison' && r.subject.type === 'target' ? r.subject.id : null;
        if (id !== null) by.set(id, [...(by.get(id) ?? []), r]);
      }
      const el = gridEl('targets', TARGETS.map((t) => ({ id: t.id, nameKo: t.nameKo, records: by.get(t.id) ?? [] })));
      if (unknown.length > 0) {
        const box2 = div('js-unknown');
        box2.append(text('h3', 'js-records-title', '지금 자료에 없는 기록'), listEl('unknown', unknown, true));
        el.append(box2);
      }
      return el;
    }
    if (section === 'constellations') {
      const by = new Map<string, JournalRecord[]>();
      for (const r of valid) {
        const id = r.kind === 'found' ? r.iau : r.kind === 'comparison' && r.subject.type === 'constellation' ? r.subject.iau : null;
        if (id !== null) by.set(id, [...(by.get(id) ?? []), r]);
      }
      return gridEl('constellations', constellationsByName.map((c) => ({ id: c.iau, nameKo: c.nameKo, records: by.get(c.iau) ?? [] })));
    }
    const sky = valid.filter((r) => r.kind === 'comparison' && r.subject.type === 'sky');
    const wrap = div('js-section');
    wrap.append(sky.length === 0 ? text('p', 'js-empty-note', '아직 기록이 없어.') : listEl('sky', sky));
    return wrap;
  }

  function stampsEl(valid: JournalRecord[]): HTMLElement {
    const wrap = div('js-stamps');
    wrap.append(text('h3', 'js-block-title', '스탬프'));
    const ul = document.createElement('ul');
    ul.className = 'js-stamp-list';
    for (const s of stampsOf(valid, missionsDone(valid, known).length, known)) {
      const li = document.createElement('li');
      li.className = s.earned ? 'js-stamp js-stamp-earned' : 'js-stamp';
      li.append(text('span', 'js-stamp-name', s.nameKo), text('span', 'js-stamp-state', s.earned ? '얻음' : `${s.have}/${s.need}`));
      ul.append(li);
    }
    wrap.append(ul);
    return wrap;
  }

  function fileEl(): HTMLElement {
    const wrap = div('js-files');
    wrap.append(text('h3', 'js-block-title', '내보내기'));
    const row = div('js-file-row');
    const records = journal.all();
    const exportBtn = fk(button('ctl-btn', exportWarn ? '그래도 내보내기' : '내보내기'), 'export');
    exportBtn.disabled = records.length === 0;
    exportBtn.addEventListener('click', onExport);
    const importBtn = fk(button('ctl-btn', '가져오기'), 'import');
    importBtn.disabled = !journal.status().deletable; // 아무것도 쓸 수 없을 때만 막는다
    if (importing) importBtn.setAttribute('aria-disabled', 'true');
    importBtn.addEventListener('click', () => {
      if (importing) return;
      fileInput.click();
    });
    row.append(exportBtn, importBtn);
    wrap.append(row);
    if (exportWarn) wrap.append(text('p', 'js-warn', MY_LOCATION_NOTICE));
    const unreadable = journal.status().unreadable;
    if (unreadable > 0) wrap.append(text('p', 'js-warn js-unreadable', unreadableNotice(unreadable)));
    return wrap;
  }

  function render(): void {
    if (!isOpen) return;
    const top = scroll.scrollTop;
    const active = document.activeElement;
    const kept = active instanceof HTMLElement && root.contains(active) && active.dataset.fk ? [active.dataset.fk] : null;
    const pendingWasSet = pendingFocus !== null;
    const want = pendingFocus ?? kept;
    pendingFocus = null;
    const { valid, unknown } = split();
    if (exportWarn && !hasMyLocation(journal.all())) exportWarn = false;
    SECTIONS.forEach((s, i) => {
      const on = s.id === section;
      tabBtns[i].setAttribute('aria-selected', String(on));
      tabBtns[i].tabIndex = on ? 0 : -1;
    });
    const st = journal.status();
    const noticeText = !st.deletable ? NOT_WRITABLE_NOTICE : st.writable ? KEPT_NOTICE : FULL_NOTICE;
    notice.textContent = noticeText;
    inlineNotice.textContent = noticeText;
    panelLabel();
    scroll.replaceChildren(inlineNotice, sectionEl(valid, unknown), stampsEl(valid), fileEl());
    scroll.scrollTop = top;
    if (want !== null) {
      const els = [...scroll.querySelectorAll<HTMLElement>('[data-fk]')];
      const hit = want.map((k) => els.find((el) => el.dataset.fk === k)).find((el) => el !== undefined);
      if (hit) hit.focus({ preventScroll: true });
      else if (pendingWasSet) title.focus();
    }
  }

  function panelLabel(): void {
    scroll.setAttribute('aria-labelledby', `${uid}-tab-${section}`);
  }

  function select(next: JournalSection): void {
    if (next !== section) {
      section = next;
      expanded = null;
      confirming = null;
      shown.clear();
      scroll.scrollTop = 0;
    }
    render();
  }

  // ---- 내보내기와 가져오기
  function onExport(): void {
    const records = journal.all();
    if (records.length === 0) return;
    if (!exportWarn && hasMyLocation(records)) {
      exportWarn = true;
      pendingFocus = ['export'];
      render();
      return;
    }
    const at = now();
    try {
      download(exportFileName(at), encodeJournal(records, at));
    } catch {
      toast.show('내보내지 못했어.');
    }
    exportWarn = false;
    pendingFocus = ['export'];
    render();
  }

  function importMessage(file: { added: number; dup: number; full: number; dropped: number }): string {
    const parts: string[] = [];
    if (file.added > 0) parts.push(`기록 ${file.added}개를 가져왔어.`);
    if (file.dup > 0) parts.push(`${file.dup}개는 이미 있었어.`);
    if (file.dropped > 0) parts.push(`${file.dropped}개는 읽을 수 없었어.`);
    if (file.full > 0) parts.push(`도감이 가득 차서 ${file.full}개는 넣지 못했어.`);
    return parts.length > 0 ? parts.join(' ') : '가져올 기록이 없었어.';
  }

  async function onFileChosen(): Promise<void> {
    const file = fileInput.files?.[0];
    const reset = () => {
      try {
        fileInput.value = '';
      } catch {
        // 비울 수 없는 환경이면 그대로 둔다.
      }
    };
    // 읽는 중에 고른 둘째 파일은 무시한다.
    if (importing || !file) {
      reset();
      return;
    }
    if (file.size > IMPORT_MAX_BYTES) {
      reset();
      toast.show('파일이 너무 커.');
      return;
    }
    const seq = ++importSeq;
    const mine = generation;
    const live = () => isOpen && !destroyed && seq === importSeq && mine === generation;
    importing = true;
    render();
    let content = '';
    let failed = false;
    try {
      content = await readFile(file);
    } catch {
      failed = true;
    }
    reset();
    if (seq === importSeq) importing = false;
    if (!live()) return;
    if (failed) {
      toast.show('파일을 읽지 못했어.');
      render();
      return;
    }
    const outcome = decodeJournal(content, known);
    if (!outcome.ok) {
      toast.show(outcome.reason === 'newerVersion' ? '더 새로운 앱에서 만든 파일이야.' : outcome.reason === 'tooBig' ? '파일이 너무 커.' : '도감 파일이 아니야.');
      render();
      return;
    }
    let added = 0;
    let dup = 0;
    let full = 0;
    if (outcome.records.length > 0) {
      const res = journal.addMany(outcome.records);
      if (!res.result.ok && res.result.reason !== 'full') {
        const st = journal.status();
        toast.show(st.deletable && !st.writable ? FULL_NOTICE : NOT_WRITABLE_NOTICE);
        render();
        return;
      }
      ({ added, skippedDuplicate: dup, skippedFull: full } = res);
    }
    toast.show(importMessage({ added, dup, full, dropped: outcome.dropped }));
    render();
  }
  fileInput.addEventListener('change', () => void onFileChosen());

  // ---- 다른 탭이 바꾼 저장소
  const onStorage = (e: StorageEvent) => {
    if (e.key === JOURNAL_KEY || e.key === null) journal.reload();
  };
  win.addEventListener('storage', onStorage);

  // ---- 열고 닫기
  const overlay = deps.overlays.register('journal-screen', 'screen', (reason) => close(reason), { compactBottom: true });

  closeBtn.addEventListener('click', () => close('user'));
  tabBtns.forEach((b, i) => {
    b.addEventListener('click', () => select(SECTIONS[i].id));
    b.addEventListener('keydown', (ev) => {
      const step = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
      if (step === 0 && ev.key !== 'Home' && ev.key !== 'End') return;
      ev.preventDefault();
      const j = ev.key === 'Home' ? 0 : ev.key === 'End' ? SECTIONS.length - 1 : (i + step + SECTIONS.length) % SECTIONS.length;
      select(SECTIONS[j].id);
      tabBtns[j].focus();
    });
  });

  function open(sec: JournalSection = 'targets'): void {
    if (isOpen || destroyed) return;
    isOpen = true;
    generation++;
    section = sec;
    expanded = null;
    confirming = null;
    exportWarn = false;
    shown.clear();
    root.hidden = false;
    render();
    scroll.scrollTop = 0;
    unsubscribe = journal.subscribe(() => render());
    overlay.opened();
    title.focus();
    if (!announcedBroken && journal.status().recoveredBroken) {
      announcedBroken = true;
      toast.show(BROKEN_NOTICE);
    }
  }

  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    generation++;
    importSeq++;
    importing = false;
    unsubscribe?.();
    unsubscribe = null;
    root.hidden = true;
    overlay.closed();
    if (reason === 'user') deps.returnFocus?.();
  }

  return {
    open,
    close: () => close('user'),
    isOpen: () => isOpen,
    destroy() {
      if (destroyed) return;
      if (isOpen) {
        isOpen = false;
        generation++;
        unsubscribe?.();
        unsubscribe = null;
        root.hidden = true;
        overlay.closed();
      }
      destroyed = true;
      win.removeEventListener('storage', onStorage);
      root.remove();
    },
  };
}
