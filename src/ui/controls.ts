import { bodyState } from '../astro/bodies';
import { darkestInstant, nextDarkInstant, starVisibility } from '../astro/sky-light';
import type { Place } from '../astro/types';
import type { ConditionStore } from '../state/conditions';
import type { SkyScene, View } from '../sky/sky-scene';
import { DEFAULT_SKY_OPTIONS, type SkyOptions } from '../sky/sky-options';
import { instantToLocal, localToInstant, MAX_LOCAL, shiftDate, type WallTime } from '../time/zoned';
import { createDatePicker } from './controls-date';
import { BINOCULARS, defaultEquipmentFor, equipmentLabel, equipmentShortLabel, NAKED_EYE, SCOPES, type Equipment } from '../optics/equipment';
import { button, div, pad2 } from './dom';
import { compassIcon, toolIcon, type ToolKind } from './icons';
import { createPlayback, type Playback, type PlaybackMode } from './playback';

export const DAY_GUIDANCE = '밤이 되면 별이 보여. 시간을 돌려 볼까?';
export const POLAR_DAY_GUIDANCE = '이 계절에는 여기에 밤이 오지 않아. 다른 도시나 다른 계절로 가 볼까?';

const CARDINALS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'] as const;
/** 방위(북 0°, 동 90°)를 여덟 방향 낱말로. */
export function cardinal(azDeg: number): string {
  const a = ((azDeg % 360) + 360) % 360;
  return CARDINALS[Math.round(a / 45) % 8];
}

/** 한 프레임이 이보다 길면(탭이 가려졌다 돌아온 경우 등) 이만큼만 흐른 것으로 친다. */
const MAX_FRAME_MS = 250;
/** 낮 안내가 "밤이 없는 곳인지" 다시 알아보는 간격. 버튼을 누를 때는 항상 새로 계산한다. */
const POLAR_CHECK_BUCKET_MS = 3_600_000;

export interface ControlsDeps {
  container: HTMLElement;
  store: ConditionStore;
  scene: Pick<SkyScene, 'setOptions' | 'setAdaptation'>;
  initialView: View;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  now?: () => Date;
  /** 도시 버튼: 세계 지도를 열고 닫는다. */
  onToggleMap: () => void;
  /** 지도가 열려 있는가. 도시 버튼의 aria-expanded 에 쓴다. */
  mapOpen?: () => boolean;
  /** 장비 버튼: 장비 가방을 열고 닫는다. */
  onOpenEquipment?: () => void;
  /** 장비 가방이 열려 있는가. 장비 버튼의 aria-expanded 에 쓴다. */
  equipmentOpen?: () => boolean;
  /** 화면이나 대화 상자가 열려 있어 낮 안내를 숨겨야 하는가. 날짜 고르기와 흘려보내기 때문에 숨기는 것은 여기서 따로 본다. */
  suppressGuidance?: () => boolean;
  /**
   * 날짜 고르기를 열기 바로 전에 부른다: 앱이 그 자리를 덮는 시트(메뉴, 장비 가방)를 닫는다(한 번에 하나).
   * 닫힌 시트가 초점을 옮겨도 초점은 날짜 버튼으로 돌아온다.
   */
  onOpenDatePicker?: () => void;
  /** 별자리 그림을 켤 수 있는가(정렬 자료가 있는가). false 면 setOptions 가 art 를 끔으로 둔다. 없으면 늘 켤 수 있다. */
  artAvailable?: () => boolean;
  /** 나침반 단추: 북쪽으로 돌려 달라고 한다(도는 일은 앱이 맡는다). */
  faceNorth?: () => void;
}

export interface Controls {
  setView(view: View): void;
  stopPlayback(): void;
  /** 지금 켜고 끄는 표시 설정. */
  options(): SkyOptions;
  /** 표시 설정을 바꿔 장면에 알린다. 메뉴의 눌림 단추는 열릴 때 options() 를 읽어 맞춘다. */
  setOptions(options: SkyOptions): void;
  /** 켜면 흘려보내기를 멈추고 두 재생 버튼을 끈다(aria-disabled). 끄면 다시 쓸 수 있지만 재생을 되살리지는 않는다. */
  setPlaybackLocked(on: boolean): void;
  /** 날짜 고르기가 열려 있는가(하늘 위의 판으로 센다: 어두운 하늘 알림이 기다린다). */
  datePickerOpen(): boolean;
  /** 날짜 고르기를 닫는다. 초점은 옮기지 않는다: 그 자리를 덮는 시트(메뉴)가 열리면서 부르고, 초점은 그 시트가 가져간다. */
  closeDatePicker(): void;
  /** 화면이 열리거나 닫힌 뒤에 부른다: 도시 버튼의 열림 표시와 낮 안내를 다시 맞춘다. */
  syncMap(): void;
  /** 아래 판의 "◀ 하루 … 계절 ▶" 줄을 접거나 편다. 시각 막대, "지금", 흘려보내기 단추는 그대로다. */
  setCompact(on: boolean): void;
  /**
   * 받침(dock) 안, 낮 안내("밤으로 가기")와 아래 판 사이의 줄. "망원경 보기" 단추가 여기 들어간다:
   * 받침은 세로로 쌓으므로 배치가 두 단추를 떼어 놓는다(좌표로 맞추지 않는다).
   */
  dockRow: HTMLElement;
  /** 받침의 위 칸(낮 안내와 `dockRow` 를 담는다). 활동 막대가 여기 첫 줄로 들어간다. */
  dockUpper: HTMLElement;
  destroy(): void;
}

export function createControls(deps: ControlsDeps): Controls {
  const { container, store, scene } = deps;
  const requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const now = deps.now ?? (() => new Date());
  const tz = () => store.get().place.timeZone;

  // ---- 사용자가 뜻한 현지 시·분. 날짜를 옮길 때 이 시각을 새 날짜에서 다시 푼다.
  // 서머타임으로 없는 02:30 이 03:30 이 되어도 다음 날에는 02:30 으로 돌아온다.
  // 이 기억은 마지막으로 맞춘 순간·도시에만 붙는다. 그 밖의 방법(지금, 밤으로 가기, 흘려보내기,
  // 처음 열기, 도시 바꾸기)으로 순간이 바뀌면 새 순간의 현지 시·분이 곧 뜻한 시각이다.
  let wall: WallTime | null = null;
  let wallInstantMs = NaN;
  let wallPlaceId = '';
  function intendedWall(): WallTime {
    const c = store.get();
    if (!wall || c.instant.getTime() !== wallInstantMs || c.place.id !== wallPlaceId) {
      const l = instantToLocal(c.place.timeZone, c.instant);
      return { hour: l.hour, minute: l.minute };
    }
    return wall;
  }
  /** 순간을 바꾸고, 그 순간에 붙은 뜻한 시각을 기억한다. */
  function setInstantWithWall(when: Date, w: WallTime): void {
    store.setInstant(when);
    const c = store.get();
    wall = w;
    wallInstantMs = c.instant.getTime();
    wallPlaceId = c.place.id;
  }

  // ---- 위 왼쪽: 도시와 날짜
  const topLeft = div('ctl-panel ctl-top-left idle-fade');
  const placeBtn = button('ctl-btn ctl-place', '');
  placeBtn.setAttribute('aria-expanded', 'false');
  const equipBtn = button('ctl-btn ctl-equipment', '');
  equipBtn.setAttribute('aria-haspopup', 'dialog');
  equipBtn.setAttribute('aria-expanded', 'false');
  const dateBtn = button('ctl-btn ctl-date', '');
  dateBtn.setAttribute('aria-expanded', 'false');
  const header = div('ctl-row');
  // 도시와 장비는 한 줄 묶음: 긴 도시 이름은 줄여서(…) 좁은 화면에서도 두 줄(도시+장비, 날짜)로 끝낸다.
  const placeRow = div('ctl-placerow');
  placeRow.append(placeBtn, equipBtn);
  // 도구 그림 단추(맨눈, 쌍안경, 망원경). 줄이 모자라면 판 안에서 접힌다(.ctl-row 는 flex-wrap).
  const tools = div('ctl-tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', '도구');
  const TOOL_NAMES: Record<ToolKind, string> = { eye: '맨눈', binocular: '쌍안경', scope: '망원경' };
  const toolBtns = new Map<ToolKind, HTMLButtonElement>();
  for (const kind of ['eye', 'binocular', 'scope'] as const) {
    const b = button(`ctl-btn ctl-tool ctl-tool-${kind}`, '', TOOL_NAMES[kind]);
    b.append(toolIcon(kind));
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => pickTool(kind));
    toolBtns.set(kind, b);
    tools.appendChild(b);
  }
  // 도구는 도시+장비 바로 뒤, 날짜 앞: 낮은 화면(568×320)에서 도시+장비+도구가 한 줄, 날짜가 둘째 줄이 되어 판이 두 줄로 끝난다.
  header.append(placeRow, tools, dateBtn);
  /** 이 기기에서 마지막으로 쓴 망원경+접안렌즈(앱이 떠 있는 동안만 기억한다. 저장된 장비가 망원경이면 그것으로 시작한다). */
  let lastScope: Equipment | null = store.get().equipment.kind === 'scope' ? store.get().equipment : null;

  const picker = createDatePicker(
    tz,
    () => store.get().instant,
    (when) => {
      stopPlayback();
      setInstantWithWall(when, intendedWall());
    },
    intendedWall,
  );
  const pickerPanel = div('ctl-popover');
  pickerPanel.hidden = true;
  const pickerClose = button('ctl-btn ctl-item', '닫기');
  pickerClose.addEventListener('click', () => setOpen(null));
  pickerPanel.append(picker.element, pickerClose);
  topLeft.append(header, pickerPanel);

  const mapIsOpen = () => deps.mapOpen?.() ?? false;
  let open: 'date' | null = null;
  function setOpen(which: 'date' | null): void {
    open = which;
    pickerPanel.hidden = which !== 'date';
    dateBtn.setAttribute('aria-expanded', String(which === 'date'));
    topLeft.classList.toggle('is-open', which !== null);
    // 낮 안내가 열린 날짜 고르기를 가리지 않게 열린 동안에는 숨긴다.
    renderGuidance();
  }
  function syncMap(): void {
    placeBtn.setAttribute('aria-expanded', String(mapIsOpen()));
    equipBtn.setAttribute('aria-expanded', String(deps.equipmentOpen?.() ?? false));
    renderGuidance();
  }
  /** 장비 버튼과 같은 길: 날짜 고르기를 닫고 가방을 열고 닫는다. */
  function toggleEquipment(): void {
    setOpen(null);
    deps.onOpenEquipment?.();
    syncMap();
  }
  equipBtn.addEventListener('click', toggleEquipment);
  /** 도구 그림을 눌렀다: 다른 도구면 그 도구로 바꾸고, 이미 고른 도구면 장비 가방(망원경 종류와 접안렌즈는 거기서 고른다). */
  function pickTool(kind: ToolKind): void {
    if (store.get().equipment.kind === kind) {
      toggleEquipment();
      return;
    }
    if (kind === 'eye') store.setEquipment(NAKED_EYE);
    else if (kind === 'binocular') store.setEquipment({ kind: 'binocular', binocularId: BINOCULARS[0].id });
    else store.setEquipment(lastScope ?? defaultEquipmentFor(SCOPES[0].id));
  }
  placeBtn.addEventListener('click', () => {
    setOpen(null);
    deps.onToggleMap();
    syncMap();
  });
  dateBtn.addEventListener('click', () => {
    if (open === 'date') {
      setOpen(null);
      return;
    }
    deps.onOpenDatePicker?.();
    setOpen('date');
    dateBtn.focus(); // 닫힌 시트가 초점을 제 단추로 옮겼을 수 있다
  });
  const onKey = (e: KeyboardEvent) => {
    // 이미 처리된 Escape 는 받지 않는다. 대화 상자(내 위치)가 위 왼쪽 판을 막고(inert) 있으면 그 Escape 는 대화 상자의 것이다:
    // 화면 조율자가 modal → sheet → screen 순으로 닫도록 둔다.
    if (e.key === 'Escape' && open && !e.defaultPrevented && !topLeft.closest('[inert]')) {
      setOpen(null);
      dateBtn.focus();
      // 화면 조율자가 같은 Escape 로 화면을 닫지 않게 처리했음을 알린다.
      e.preventDefault();
    }
  };
  document.addEventListener('keydown', onKey);

  // ---- 위 오른쪽: 나침반과 켜고 끄기
  const topRight = div('ctl-panel ctl-top-right idle-fade');
  // 나침반: 바늘 그림(보는 방위만큼 거꾸로 돈다)과 "남 180°" 글. 누르면 북쪽을 본다.
  const compass = button('ctl-btn ctl-compass', '');
  const dial = document.createElement('span');
  dial.className = 'ctl-compass-dial';
  dial.setAttribute('aria-hidden', 'true');
  // "북" 글자는 CSS 로 그린다(::before): 단추의 글(textContent)과 읽어 주는 글을 바꾸지 않는다. 바늘과 함께 돌되 글자는 바로 선다.
  const northMark = document.createElement('span');
  northMark.className = 'ctl-compass-north';
  dial.append(compassIcon(), northMark);
  const compassText = document.createElement('span');
  compassText.className = 'ctl-compass-text';
  compass.append(dial, compassText);
  compass.addEventListener('click', () => deps.faceNorth?.());
  const options: SkyOptions = { ...DEFAULT_SKY_OPTIONS };
  // "별자리 선"·"별자리 이름"·"별자리 그림" 켜고 끄기는 메뉴(menu-sheet)로 옮겼다. 설정값은 여기서 계속 쥐고 있다(options/setOptions).
  topRight.append(compass);

  // ---- 아래: 날짜 넘기기, 시각, 흘려보내기
  const bottom = div('ctl-panel ctl-bottom idle-fade');
  const steps = div('ctl-steps');
  const stepDefs: Array<[string, string, { days?: number; months?: number }]> = [
    ['◀ 하루', '하루 전으로', { days: -1 }],
    ['하루 ▶', '하루 뒤로', { days: 1 }],
    ['◀ 한 달', '한 달 전으로', { months: -1 }],
    ['한 달 ▶', '한 달 뒤로', { months: 1 }],
    ['◀ 계절', '계절(석 달) 전으로', { months: -3 }],
    ['계절 ▶', '계절(석 달) 뒤로', { months: 3 }],
  ];
  for (const [text, label, by] of stepDefs) {
    const b = button('ctl-btn ctl-step', text, label);
    b.addEventListener('click', () => {
      stopPlayback();
      const w = intendedWall();
      setInstantWithWall(shiftDate(tz(), store.get().instant, by, w), w);
    });
    steps.appendChild(b);
  }

  const timeRow = div('ctl-timerow');
  const timeLabel = document.createElement('span');
  timeLabel.className = 'ctl-timelabel';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'ctl-slider';
  slider.min = '0';
  slider.max = String(24 * 60 - 1);
  slider.step = '1'; // 눈금이 분 단위라 막대와 글자가 늘 같은 시각을 가리킨다. 23:59 까지 닿는다.
  slider.setAttribute('aria-label', '하루 안의 시각');
  slider.addEventListener('input', () => {
    stopPlayback();
    const v = Number(slider.value);
    const cur = instantToLocal(tz(), store.get().instant);
    const w = { hour: Math.floor(v / 60), minute: v % 60 };
    setInstantWithWall(localToInstant(tz(), { ...cur, ...w }), w);
    // 건너뛴 시각이면 store 가 바뀌지 않아 알림이 없다. 슬라이더는 실제 시각으로 돌려 놓는다.
    renderTime();
  });
  timeRow.append(slider, timeLabel);

  const actions = div('ctl-actions');
  const nowBtn = button('ctl-btn ctl-action', '지금');
  nowBtn.addEventListener('click', () => {
    stopPlayback();
    store.setInstant(now());
  });
  let playbackLocked = false;
  const playBtns = new Map<Exclude<PlaybackMode, 'off'>, HTMLButtonElement>();
  const playLabels: Array<[Exclude<PlaybackMode, 'off'>, string]> = [
    ['night', '하룻밤 흘려보내기'],
    ['year', '한 해 넘겨 보기'],
  ];
  for (const [mode, text] of playLabels) {
    const b = button('ctl-btn ctl-action', '');
    const mark = document.createElement('span');
    mark.className = 'ctl-stopmark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '■ ';
    mark.hidden = true;
    b.append(mark, document.createTextNode(text));
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      if (playbackLocked) return;
      if (mode === playMode) stopPlayback();
      else startPlayback(mode);
    });
    playBtns.set(mode, b);
    actions.appendChild(b);
  }
  actions.prepend(nowBtn);
  bottom.append(steps, timeRow, actions);

  // ---- 낮 안내
  const guidance = div('ctl-panel ctl-guidance');
  guidance.setAttribute('role', 'status');
  const guidanceText = document.createElement('p');
  guidanceText.className = 'ctl-guidance-text';
  const toNight = button('ctl-btn ctl-action', '밤으로 가기');
  guidance.append(guidanceText, toNight);
  guidance.hidden = true;
  const polarCache = new Map<string, boolean>();
  /**
   * "밤으로 가기"가 갈 곳: 24시간 안에 별이 다 보이는 첫 순간, 없으면 해가 가장 낮은 순간(별이 조금이라도 보일 때).
   * 둘 다 없으면(해가 −2° 아래로 한 번도 내려가지 않으면) null: 밤이 오지 않는 계절.
   */
  const nightTarget = (p: Place, t: Date): Date | null => {
    const dark = nextDarkInstant(p, t);
    if (dark) return dark;
    const darkest = darkestInstant(p, t);
    return starVisibility(darkest.sunAltDeg) > 0 ? darkest.instant : null;
  };
  const showDayGuidance = (polar: boolean) => {
    const text = polar ? POLAR_DAY_GUIDANCE : DAY_GUIDANCE;
    if (guidanceText.textContent !== text) guidanceText.textContent = text; // 같은 글을 다시 쓰면 읽어 주는 장치가 또 읽는다.
    toNight.hidden = polar;
  };
  toNight.addEventListener('click', () => {
    const c = store.get();
    const dark = nightTarget(c.place, c.instant);
    if (!dark) {
      polarCache.set(polarKey(c.place, c.instant), true);
      showDayGuidance(true);
      return;
    }
    stopPlayback();
    store.setInstant(dark);
    scene.setAdaptation(0);
  });
  const polarKey = (p: Place, t: Date) => `${p.id}:${Math.floor(t.getTime() / POLAR_CHECK_BUCKET_MS)}`;

  // 안내는 흐려지는 아래 판 밖에 둔다: 밝은 낮하늘에서 흐려지면 안 보인다.
  // 아래 판과 함께 흐려지지 않는 받침(dock)에 넣어 아래 판 바로 위에 쌓는다. 아래 판의 높이를 짐작하지 않는다.
  // 받침의 위 칸: 낮 안내("밤으로 가기")와 "망원경 보기" 줄. 높은 화면에서는 세로로, 낮은 화면에서는 한 줄로 놓아
  // 받침이 위 판 쪽으로 자라 올라가지 않게 한다(controls.css).
  const dock = div('ctl-dock');
  const dockUpper = div('ctl-dock-upper');
  const dockRow = div('ctl-dock-row');
  dockUpper.append(guidance, dockRow);
  dock.append(dockUpper, bottom);
  container.append(topLeft, topRight, dock);

  // ---- 그리기
  function renderTime(): void {
    const l = instantToLocal(tz(), store.get().instant);
    slider.value = String(l.hour * 60 + l.minute);
    slider.setAttribute('aria-valuetext', `${l.hour}시 ${l.minute}분`);
    timeLabel.textContent = `${pad2(l.hour)}:${pad2(l.minute)}`;
  }
  function render(): void {
    const c = store.get();
    const l = instantToLocal(c.place.timeZone, c.instant);
    placeBtn.textContent = c.place.nameKo;
    placeBtn.setAttribute('aria-label', `도시: ${c.place.nameKo}. 눌러서 바꾸기`);
    placeBtn.title = c.place.nameKo;
    equipBtn.textContent = equipmentShortLabel(c.equipment);
    equipBtn.setAttribute('aria-label', `장비: ${equipmentLabel(c.equipment)}`);
    renderTools(c.equipment);
    dateBtn.textContent = `${l.year}년 ${l.month}월 ${l.day}일 ${pad2(l.hour)}:${pad2(l.minute)}`;
    dateBtn.setAttribute('aria-label', `${dateBtn.textContent}. 눌러서 날짜 고르기`);
    picker.sync(l);
    renderTime();
    renderGuidance();
  }
  function renderTools(equipment: Equipment): void {
    if (equipment.kind === 'scope') lastScope = equipment;
    for (const [kind, b] of toolBtns) b.setAttribute('aria-pressed', String(equipment.kind === kind));
    toolBtns.get('scope')!.setAttribute('aria-label', lastScope ? `망원경: ${equipmentLabel(lastScope)}` : '망원경');
  }
  function renderGuidance(): void {
    if (playMode !== 'off' || open !== null || (deps.suppressGuidance?.() ?? false)) {
      guidance.hidden = true;
      return;
    }
    const c = store.get();
    const alt = bodyState('sun', c.place, c.instant).horizontal.altDeg;
    if (starVisibility(alt) === 0) {
      guidance.hidden = false;
      const key = polarKey(c.place, c.instant);
      let polar = polarCache.get(key);
      if (polar === undefined) {
        polar = nightTarget(c.place, c.instant) === null;
        polarCache.set(key, polar);
        if (polarCache.size > 200) polarCache.clear();
      }
      showDayGuidance(polar);
    } else {
      guidance.hidden = true;
    }
  }
  function renderCompass(view: View): void {
    const az = ((view.azDeg % 360) + 360) % 360;
    const shown = Math.round(az) % 360;
    compassText.textContent = `${cardinal(az)} ${shown}°`;
    compass.setAttribute('aria-label', `보는 방향: ${cardinal(az)}쪽. 누르면 북쪽을 봐.`);
    // 북을 보면 바늘이 위, 동을 보면 왼쪽(−방위만큼 돈다). 글과 같은 반올림한 방위로 돌린다.
    dial.style.transform = `rotate(${shown === 0 ? 0 : -shown}deg)`;
    northMark.style.transform = `rotate(${shown}deg)`;
  }

  // ---- 흘려보내기: requestAnimationFrame 고리 하나
  let playMode: PlaybackMode = 'off';
  let playback: Playback = createPlayback('off');
  let playWall: WallTime | null = null;
  let frameId: number | null = null;
  let lastT: number | null = null;

  function atRangeEnd(): boolean {
    const l = instantToLocal(tz(), store.get().instant);
    return l.year === MAX_LOCAL.year && l.month === MAX_LOCAL.month && l.day === MAX_LOCAL.day && l.hour === MAX_LOCAL.hour && l.minute === MAX_LOCAL.minute;
  }
  const tick = (t: number) => {
    frameId = null;
    if (playMode === 'off') return;
    const elapsed = lastT === null ? 0 : Math.min(MAX_FRAME_MS, Math.max(0, t - lastT));
    lastT = t;
    const c = store.get();
    const next = playback.advance(c, elapsed);
    // 한 해 넘겨 보기는 뜻한 시각을 지킨다: 멈춘 뒤 날짜를 옮겨도 서머타임으로 밀린 시각이 남지 않는다.
    if (playWall) setInstantWithWall(next, playWall);
    else store.setInstant(next);
    if (atRangeEnd()) {
      stopPlayback();
      return;
    }
    frameId = requestFrame(tick);
  };
  function startPlayback(mode: Exclude<PlaybackMode, 'off'>): void {
    playMode = mode;
    playWall = mode === 'year' ? intendedWall() : null;
    playback = createPlayback(mode, playWall ?? undefined);
    lastT = null;
    syncPlayUi();
    if (frameId === null) frameId = requestFrame(tick);
    renderGuidance();
  }
  function stopPlayback(): void {
    if (playMode === 'off') return;
    playMode = 'off';
    playback.reset();
    if (frameId !== null) cancelFrame(frameId);
    frameId = null;
    syncPlayUi();
    renderGuidance();
  }
  function setCompact(on: boolean): void {
    bottom.classList.toggle('is-compact', on);
    steps.hidden = on; // 보이는 것과 읽어 주는 것이 함께 따른다.
  }
  function syncPlayUi(): void {
    for (const [mode, b] of playBtns) {
      const on = mode === playMode;
      b.setAttribute('aria-pressed', String(on));
      b.querySelector<HTMLElement>('.ctl-stopmark')!.hidden = !on;
    }
    bottom.classList.toggle('is-playing', playMode !== 'off');
  }

  const unsubscribe = store.subscribe(render);
  render();
  renderCompass(deps.initialView);

  return {
    setView: renderCompass,
    stopPlayback,
    options: () => ({ ...options }),
    setOptions(next) {
      options.lines = next.lines;
      options.names = next.names;
      // 표시 설정이 들어오는 단 하나의 곳: 정렬 자료가 없으면 그림은 끔(메뉴, 장면, 다음 기록이 모두 끔을 본다).
      options.art = next.art && (deps.artAvailable?.() ?? true);
      scene.setOptions({ ...options });
    },
    setPlaybackLocked(on) {
      playbackLocked = on;
      if (on) stopPlayback();
      for (const b of playBtns.values()) {
        if (on) b.setAttribute('aria-disabled', 'true');
        else b.removeAttribute('aria-disabled');
      }
    },
    datePickerOpen: () => open === 'date',
    closeDatePicker() {
      if (open === 'date') setOpen(null);
    },
    syncMap,
    setCompact,
    dockRow,
    dockUpper,
    destroy() {
      stopPlayback();
      unsubscribe();
      document.removeEventListener('keydown', onKey);
      for (const el of [topLeft, topRight, dock]) el.remove();
    },
  };
}
