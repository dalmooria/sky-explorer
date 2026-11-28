import { bodyState } from './astro/bodies';
import { SKY_TAP_MIN_VISIBILITY, starVisibility } from './astro/sky-light';
import { DARK_SKY_NOTICE_TEXT } from './attribution/sources';
import { starHorizontal } from './astro/stars';
import { targetHorizontal } from './astro/target-position';
import type { Place } from './astro/types';
import type { SkyData, Star } from './data/load';
import { PLACES } from './data/places';
import { createExplorer, type Explorer } from './explore/explorer';
import { createFaceNorth, type FaceNorth } from './explore/face-north';
import { createKeyboardInput } from './input/keyboard';
import { normalizePair } from './compare/compare';
import { aimAtSubject, subjectSky } from './compare/subject';
import { captureState, createRecordFactory, type RecordFactory } from './journal/capture';
import { createJournalStore, type JournalStore, type SaveResult } from './journal/journal-store';
import { checkReferences, toSkyOptions, type JournalRecord, type ObservationRecord, type SavedState } from './journal/record';
import { differingConditions, isStale, placeOf, planReplay, recordsNote, REPLAY_FAIL_TEXT, STALE_TEXT } from './journal/replay';
import { createPointerZones } from './input/pointer-zones';
import { MY_LOCATION_ID, requestMyLocation } from './location/my-location';
import { samePlace } from './location/same-place';
import { allConstellationSkies, constellationOfHip } from './sky/constellation-geometry';
import { pickSky } from './sky/pick-sky';
import { pickTargets, type Pickable } from './sky/pick-target';
import { DEFAULT_SKY_OPTIONS } from './sky/sky-options';
import type { SkyScene, View } from './sky/sky-scene';
import { createConditionStore, initialConditions, type ConditionStore, type Conditions } from './state/conditions';
import { loadEquipment, saveEquipment } from './state/equipment-store';
import { loadLastPlace, saveLastPlace } from './state/last-place';
import { readSettings, saveSettings, type Settings } from './state/settings';
import { TARGETS, targetById } from './targets/targets';
import { objectParticle, topicParticle } from './text/particles';
import { createActivityBar, type ActivityBar } from './ui/activity-bar';
import { createCompareScreen, type CompareScreen, type CompareScreenDeps } from './ui/compare-screen';
import { createControls, type Controls } from './ui/controls';
import type { ArtData } from './sky/art-data';
import { sameEquipment, type Equipment } from './optics/equipment';
import { createEquipmentBag, type EquipmentBag } from './ui/equipment-bag';
import { createExploreHud } from './ui/explore-hud';
import { createFirstGuide, type FirstGuide } from './ui/first-guide';
import { createInfoSheet } from './ui/info-sheet';
import { createMenuSheet, type MenuSheet } from './ui/menu-sheet';
import { createMissionPanel, type MissionPanel } from './ui/mission-panel';
import { startIdleFade } from './ui/idle-fade';
import { watchLayoutVars } from './ui/layout-vars';
import { createJournalScreen, type JournalScreen } from './ui/journal-screen';
import { createSourcesScreen, type SourcesScreen } from './ui/sources-screen';
import { createMapScreen, type MapScreen, type MapScreenDeps } from './ui/map-screen';
import { createMyLocationSession } from './ui/my-location-session';
import { createObserveScreen, RECORD_FAIL, type ObserveScreen, type ObserveScreenDeps, type ObserveSnapshot } from './ui/observe-screen';
import { createOverlays, type Overlays } from './ui/overlays';
import { createTargetList } from './ui/target-list';
import { createPhotoViewer, type PhotoViewer } from './ui/photo-viewer';
import { createTargetSheet } from './ui/target-sheet';
import { createTelescopePrompt } from './ui/telescope-prompt';
import { createToast, type Toast } from './ui/toast';
import { visiblePanelRects, watchPanelRects } from './ui/panel-rects';
import { createSkyCompare, SKY_COMPARE_TEXT, type SkyCompare } from './ui/sky-compare';
import { createSkyCompareView } from './ui/sky-compare-view';
import { travelTo } from './ui/travel';

/** 앱이 장면에 쓰는 것만. 시험에서는 가짜 장면을 넣는다. */
export type AppScene = Pick<
  SkyScene,
  | 'update'
  | 'setOptions'
  | 'setAdaptation'
  | 'setLabelOccluders'
  | 'resize'
  | 'setRendering'
  | 'setCameraPose'
  | 'setCharacter'
  | 'onBeforeRender'
  | 'projectHorizontal'
  | 'projectUnclipped'
  | 'captureStill'
  | 'setSteadyView'
  | 'onRestored'
  | 'onArtLoaded'
  | 'stillArtPinned'
  | 'releaseStillArt'
>;

export interface AppDeps {
  scene: AppScene;
  canvas: HTMLCanvasElement;
  /** 관측 화면이 별 자리를 그릴 때 쓰는 하늘의 별(main.ts 가 불러온 data.stars). */
  skyStars: readonly Star[];
  /** 하늘에서 누른 별과 별자리를 알아보는 데 쓰는 자료(main.ts 가 불러온 것). 없으면 별과 별자리는 눌리지 않는다. */
  sky?: SkyData;
  /** 판과 지도를 붙일 곳. 기본은 document.body. */
  container?: HTMLElement;
  win?: Window;
  /** 마지막 장소·설정을 읽고 쓰는 곳. 생략하면 localStorage, null 이면 저장소 없음. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** "위치 알려 주기"를 눌렀을 때만 불린다. */
  requestLocation?: () => ReturnType<typeof requestMyLocation>;
  matchMedia?: ((query: string) => MediaQueryList) | null;
  now?: () => Date;
  maxPixelRatio?: number;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  /** 도감(발견 일지)의 저장. 생략하면 localStorage 로 앱이 한 번 만든다(storage 가 null 이면 저장소 없이). */
  journal?: JournalStore;
  /** 지도 캔버스를 시험에서 바꿔 끼우는 곳(jsdom 에는 2D 그리기가 없다). */
  map?: Pick<MapScreenDeps, 'createContext' | 'mapArea' | 'pixelRatio'>;
  /** 관측 화면의 캔버스를 시험에서 바꿔 끼우는 곳(jsdom 에는 배치도 2D 그리기도 없다). */
  observe?: Pick<ObserveScreenDeps, 'createContext' | 'canvasSize' | 'drawers'>;
  /** 비교 화면의 캔버스를 시험에서 바꿔 끼우는 곳. 없으면 `observe` 의 것을 쓴다. */
  compare?: Pick<CompareScreenDeps, 'createContext' | 'canvasSize' | 'drawers' | 'render' | 'measure'>;
  /**
   * 별자리 그림의 정렬 자료(main.ts 가 별 자료와 따로 불러와 장면에도 넣는다). 'loading' 은 아직 오는 중, null 은 불러오지 못한 것:
   * 두 경우 모두 그림은 꺼 두고, 메뉴의 "별자리 그림"을 켜려 하면 알린다. 도착하면 App.setArtData 로 알린다. 생략하면(시험) 막지 않는다.
   */
  art?: ArtData | null | 'loading';
}

export interface App {
  store: ConditionStore;
  explorer: Explorer;
  controls: Controls;
  mapScreen: MapScreen;
  /** 화면 조율자. 앱의 화면(지도, 목록, 접안경, 비교, 도감, 출처), 시트(대상, 정보, 메뉴, 장비 가방, 미션)와 대화 상자가 여기에 등록한다. */
  overlays: Overlays;
  observeScreen: ObserveScreen;
  /** 메뉴 시트. 위 오른쪽 판의 "메뉴" 단추가 연다. */
  menu: MenuSheet;
  /** 받침 위의 활동 막대: 비교, 미션, 첫 안내가 차례로 자기 자리를 채운다. */
  activityBar: ActivityBar;
  /** 짧은 알림. */
  toast: Toast;
  /** 첫 안내(작업 19): 걷기, 올려다보기, 첫 관측. 이미 끝냈으면 null. */
  firstGuide: FirstGuide | null;
  /** 도감의 저장(앱이 한 번 만든다). 기록하기, 다시 보기, 비교가 같은 것을 쓴다. */
  journal: JournalStore;
  /** 기록 공장. 관측 기록, 별자리 기록, 비교 기록의 id 와 savedAt 은 여기서만 만든다(접안경 화면, 정보 시트, 장비 비교, 하늘 비교가 같은 것을 쓴다). */
  records: RecordFactory;
  /** 도감 화면(메뉴의 "도감"). */
  journalScreen: JournalScreen;
  /** 비교 화면(두 관측창을 나란히). */
  compareScreen: CompareScreen;
  /** 하늘 비교(작업 16): 처음의 하늘과 지금의 하늘. 하늘 자료가 없으면 null. 다시 보기와 미션이 같은 것을 쓴다. */
  skyCompare: SkyCompare | null;
  /** 미션 패널(작업 18): 메뉴의 "미션"이 연다. 하늘 자료가 없으면 null. */
  missionPanel: MissionPanel | null;
  /** 자료 출처 화면(메뉴의 "자료 출처"). */
  sourcesScreen: SourcesScreen;
  /** 실제 사진 화면(대상 시트와 관측 화면의 "실제 사진 보기"). */
  photoViewer: PhotoViewer;
  /** 정렬 자료가 뺀 그림의 수(출처 화면이 쓴다). 자료가 아직 없거나 불러오지 못했거나 주지 않았으면 null. */
  readonly artExcludedCount: number | null;
  /**
   * 늦게 온 정렬 자료(또는 실패의 null). 그 뒤로 메뉴의 "별자리 그림"을 쓸 수 있고(자료가 있으면) 출처 화면의 수가 바뀐다. 장면에는 main.ts 가 넣는다.
   * 오는 동안 켜 달라고 한 그림이 있으면 그때 켜거나(공통 표시 설정 길로), 실패를 한 번 알린다.
   */
  setArtData(data: ArtData | null): void;
  /** 다시 보기(작업 17): 기록의 조건과 시선을 넣고 알맞은 화면을 연다. 지금 자료에 없는 것이 있으면 아무것도 바꾸지 않고 알린다. 도감 화면의 "다시 보기"가 부른다. */
  replay(record: JournalRecord): void;
  /** 이전 기록과 나란히(작업 17): 같은 대상의 두 관측 기록을 비교 화면에 나란히. 조건은 바꾸지 않는다. */
  compareRecords(older: ObservationRecord, newer: ObservationRecord): void;
  destroy(): void;
}

/** 장비 비교에서 지금과 같은 장비를 골랐을 때 가방 안에 보이는 글. */
export const SAME_EQUIPMENT_TEXT = '다른 장비를 골라야 비교할 수 있어.';
/**
 * 하늘 자료(deps.sky)가 없어 하늘 비교와 미션을 만들지 않았을 때 그 항목이 보이는 알림.
 * main.ts 는 늘 하늘 자료를 넘긴다: 이 알림의 갈래는 하늘 자료 없이 앱을 만드는 시험 하네스를 위해 남겨 둔다.
 */
export const NOT_READY_TEXT = '아직 준비 중이야.';
export const COMPARE_CLOSED_TEXT = '조건이 바뀌어서 비교를 닫았어.';
export const SKY_COMPARE_BUSY_TEXT = '이미 비교하고 있어.';
/** 도감의 "하늘에서 찾기"(별자리)가 하늘로 가지 않는 까닭. 새 문구, 사용자 확인 필요(세 문장 모두). */
export const FIND_BELOW_TEXT = (name: string): string => `${name}${topicParticle(name)} 지금 여기서 땅 아래에 있어.`;
export const FIND_BRIGHT_TEXT = '지금은 하늘이 밝아서 별자리를 찾기 어려워.';
export const FIND_LOCKED_TEXT = '하늘 비교를 그만둔 뒤에 찾아볼 수 있어.';
/** 하늘 비교가 시작하다가 던졌다(잠금은 비교가 이미 풀었다). 새 문구, 사용자 확인 필요. */
export const SKY_COMPARE_START_FAIL_TEXT = '하늘 비교를 시작하지 못했어.';
/** 별자리 그림의 정렬 자료를 불러오지 못했을 때 "별자리 그림"을 누르면. 새 문구, 사용자 확인 필요. */
export const ART_LOAD_FAIL_TEXT = '별자리 그림을 불러오지 못했어.';
/** 정렬 자료가 아직 오는 중에 "별자리 그림"을 누르면. 새 문구, 사용자 확인 필요. */
export const ART_LOADING_TEXT = '별자리 그림을 불러오는 중이야.';
/** "이전 기록과 나란히"는 같은 대상의 두 관측 기록만(도감은 그 짝만 내민다). */
export const NOT_SAME_TARGET_TEXT = '같은 대상의 기록끼리만 나란히 볼 수 있어.';

/** 어두운 하늘 알림(8-18)이 보이는 시간: 두 문장이라 첫 안내의 끝 알림과 같이 오래 둔다. */
export const DARK_SKY_TOAST_MS = 8000;

const JUST_RECORDED_TEXT = '방금 기록했어.';

/** id 의 꼬리에 쓰는 무작위: 가능하면 crypto.getRandomValues, 없으면 Math.random. */
function secureRandom(): number {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.getRandomValues === 'function') return c.getRandomValues(new Uint32Array(1))[0] / 4294967296;
  } catch {
    // 아래의 Math.random 으로
  }
  return Math.random();
}

/** 장소가 바뀌었는지는 id·좌표·시간대로 본다: 내 위치는 id 와 좌표가 같아도 시간대가 다를 수 있고, 저장되는 값에 시간대가 든다. */
const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;

/** 장면 위에 조작 도구, 걷기, 지도, 저장을 엮는다. 데이터를 읽고 장면을 만드는 일은 main.ts 가 한다. */
export function createApp(deps: AppDeps): App {
  const { scene, canvas } = deps;
  if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '-1'); // 대상 시트가 닫힐 때 초점을 받는다(탭 순서에는 들지 않는다)
  const container = deps.container ?? document.body;
  const win = deps.win ?? window;
  const now = deps.now ?? (() => new Date());
  const maxPixelRatio = deps.maxPixelRatio ?? 2;
  const matchMedia = deps.matchMedia === undefined ? win.matchMedia?.bind(win) : (deps.matchMedia ?? undefined);
  const disposers: Array<() => void> = [];
  /** 정렬 자료의 지금 상태. undefined 는 주지 않은 것(시험): 막지 않는다. */
  let artData: ArtData | null | 'loading' | undefined = deps.art;
  /** 정렬 자료의 세 상태: 쓸 수 있다(시험처럼 주지 않은 것도), 오는 중, 불러오지 못했다. */
  const artStatus = (): 'available' | 'loading' | 'failed' =>
    artData === undefined || (artData !== null && artData !== 'loading') ? 'available' : artData === 'loading' ? 'loading' : 'failed';
  const artAvailable = () => artStatus() === 'available';
  /**
   * 자료가 오는 동안 켜 달라고 한 그림(메뉴, 다시 보기). 오면 공통 표시 설정 길로 켜고, 실패하면 지우고 한 번 알린다.
   * 그림 단추는 지우지 않는다(오는 동안의 누름은 늘 "켜 줘"). 뒤의 표시 설정(그림 없는 다시 보기, 다시 보기 비교의 끝,
   * 지금의 표시 설정을 얼리는 새 비교의 시작)이 그림 끔을 말할 때만 지운다.
   * 'replayCompare' 는 다시 보기의 하늘 비교에서 왔다: 그 비교가 끝나면 지운다. 기다리는 동안 표시 설정은 끔(저장되는 것 = 보이는 것).
   */
  let artIntent: null | 'menu' | 'replay' | 'replayCompare' = null;
  const artExcludedCount = () => (artData && artData !== 'loading' ? artData.excludedCount : null);

  // 마지막으로 본 도시(없으면 서울)의 오늘 현지 21:00
  const store = createConditionStore({
    ...initialConditions(now(), loadLastPlace(deps.storage)),
    equipment: loadEquipment(deps.storage),
  });
  let lastPlaceKey = placeKey(store.get().place);
  let explorer: Explorer | null = null;
  /**
   * 다시 보기가 조건을 넣는 동안 true: 그 장소와 장비는 저장하지 않는다(사용자가 스스로 고른 설정만 남긴다).
   * 저장은 바뀐 필드만 하므로, 다시 보기 뒤에 사용자가 장비만 바꾸면 장비만 저장되고 장소는 다시 보기 전의 것이 남는다.
   */
  let replaying = false;
  disposers.push(
    store.subscribe((c, changed) => {
      if (changed.equipment && !replaying) saveEquipment(c.equipment, deps.storage);
      // 장비나 대상만 바뀔 때는 하늘을 다시 계산하지 않는다.
      if (!changed.place && !changed.instant) return;
      scene.update(c.place, c.instant);
      if (placeKey(c.place) !== lastPlaceKey) {
        lastPlaceKey = placeKey(c.place);
        if (!replaying) saveLastPlace(c.place, deps.storage);
        explorer?.resetWalker();
      }
    }),
  );
  scene.update(store.get().place, store.get().instant);
  scene.setOptions({ ...DEFAULT_SKY_OPTIONS });

  // 시작: 걷기 시점, 관측 터 가운데에서 남쪽을 본다(P6).
  const initialView: View = { azDeg: 180, altDeg: 0, fovDeg: 70 };
  let mapScreen: MapScreen | null = null;
  // 주의: Escape 는 controls 의 처리기(날짜 고르기를 먼저 닫음)가 조율자의 처리기보다 먼저 받아야 하므로
  // createControls 가 createOverlays 보다 먼저 와야 한다.
  let overlays: Overlays | null = null;
  let bag: EquipmentBag | null = null;
  let promptSync: () => void = () => {};
  /** 대상 시트, 대상 목록, 망원경 보기 단추가 함께 쓰는 "관측" 자리: 대상을 정하고 관측 화면을 연다. */
  let observe: (targetId: string) => void = () => {};
  let compareEquipment: (snapshot: ObserveSnapshot) => void = () => {};
  let firstGuide: FirstGuide | null = null;
  const goTo = (instant: Date) => {
    controls.stopPlayback();
    store.setInstant(instant);
  };
  let onSkyTap: (xPx: number, yPx: number) => void = () => {};
  let skyCompare: SkyCompare | null = null;
  let faceNorth: FaceNorth | null = null;
  const controls = createControls({
    container,
    store,
    // 표시 설정이 바뀌는 길은 모두 이곳을 지난다(메뉴, setOptions): 하늘 비교의 정지 화면도 다시 찍는다.
    scene: {
      setOptions: (o) => {
        scene.setOptions(o);
        skyCompare?.optionsChanged();
      },
      setAdaptation: (v) => scene.setAdaptation(v),
    },
    initialView,
    now: deps.now,
    requestFrame: deps.requestFrame,
    cancelFrame: deps.cancelFrame,
    onToggleMap: () => (mapScreen?.isOpen() ? mapScreen.close() : mapScreen?.open()),
    // 장비 가방과 메뉴는 한 번에 하나: 좁은 화면에서 둘은 같은 높이(z 12)로 겹친다(toggleMenu 가 반대쪽을 맡는다).
    onOpenEquipment: () => {
      if (bag?.isOpen()) {
        bag.close();
        return;
      }
      menu?.close(); // 초점은 곧 가방이 가져간다
      bag?.open();
    },
    equipmentOpen: () => bag?.isOpen() ?? false,
    mapOpen: () => mapScreen?.isOpen() ?? false,
    suppressGuidance: () => (overlays?.anyScreenOpen() || overlays?.anyModalOpen()) ?? false,
    // 열린 날짜 고르기(위 왼쪽, z 11)와 메뉴(위 오른쪽, z 12)는 좁은 화면에서 겹친다: 한 번에 하나(toggleMenu 가 반대쪽을 맡는다).
    // 장비 가방(z 12)도 한 번에 하나(장비 버튼과 compareEquipment 가 반대쪽): 낮은 화면의 고르기 가방은 날짜 단추를 덮고, 그 밑에 열린
    // 고르기가 첫 Escape 를 받았다. 고르기 가방을 닫는 것은 "닫기"와 같다(취소, 다시 "장비 비교"로 고를 수 있다). 초점은 날짜 버튼이 가져간다.
    // 미션 패널은 닫지 않는다: 둘은 겹치지 않고(브라우저 측정, 2026-11-22) 미션이 날짜를 바꾸라고 할 때 패널이 그대로 있어야 한다.
    onOpenDatePicker: () => {
      menu?.close();
      bag?.close();
    },
    artAvailable,
    faceNorth: () => faceNorth?.start(),
  });
  disposers.push(() => controls.destroy());
  // 재생 잠금은 여기 한 곳: 잡은 쪽(하늘 비교, 장비 비교)이 하나라도 있으면 잠근다. 한쪽이 놓아도 다른 쪽이 잡고 있으면 그대로다.
  const playbackHolders = new Set<'sky' | 'equipment'>();
  const playbackLock = (holder: 'sky' | 'equipment', on: boolean) => {
    if (on) playbackHolders.add(holder);
    else playbackHolders.delete(holder);
    controls.setPlaybackLocked(playbackHolders.size > 0);
  };

  // 조절 판에 비쳐 보이지 않게, 판 안에 든 방위 글자·별자리 이름은 숨긴다. 판의 자리가 바뀔 때만 다시 잰다.
  disposers.push(watchPanelRects(container, (rects) => scene.setLabelOccluders(rects)));

  // 그리기 크기와 이름표 자리는 캔버스가 화면에서 실제로 차지하는 크기(CSS) 하나만 따른다.
  // innerHeight 는 iOS Safari 에서 캔버스의 CSS 높이와 다를 수 있다.
  const resize = () => {
    scene.resize(canvas.clientWidth, canvas.clientHeight, Math.min(win.devicePixelRatio || 1, maxPixelRatio));
  };
  resize();
  win.addEventListener('resize', resize);
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
  }
  let rotateTimer: number | null = null;
  const onOrientation = () => {
    resize();
    // 일부 기기는 회전 직후 크기를 늦게 알려 준다.
    if (rotateTimer !== null) win.clearTimeout(rotateTimer);
    rotateTimer = win.setTimeout(resize, 300);
  };
  win.addEventListener('orientationchange', onOrientation);
  disposers.push(() => {
    win.removeEventListener('resize', resize);
    win.removeEventListener('orientationchange', onOrientation);
    resizeObserver?.disconnect();
    if (rotateTimer !== null) win.clearTimeout(rotateTimer);
  });

  // 걷기와 시점: 키보드·스틱은 이동, 끌기는 둘러보기. 시선과 카메라는 explorer 가 정한다.
  const settingsRead = readSettings(deps.storage);
  let settings: Settings = settingsRead.settings;
  /** 저장된 설정이 더 새 형식이다: 저절로 쓰는 일(어두운 하늘 알림)은 덮어쓰지 않는다. 사용자가 설정을 바꾸면 이 앱의 v:1 로 덮어쓴다. */
  let settingsNewer = settingsRead.newer;
  const keyboard = createKeyboardInput(win, win.document);
  const zones = createPointerZones({
    canvas,
    // 대상 시트 같은 sheet 가 열려 있는 동안에는 스틱을 내지 않는다(걷기는 멈춘다). 시선 끌기와 눌러 보기는 이어진다.
    stickEnabled: () => explorer?.state().mode === 'walk' && !(overlays?.inputPaused() ?? false),
    onLook: (dx, dy) => explorer?.look(dx, dy),
    onTap: (x, y) => onSkyTap(x, y),
  });
  disposers.push(() => keyboard.destroy(), () => zones.destroy());
  const reducedQuery = matchMedia?.('(prefers-reduced-motion: reduce)');
  const touchQuery = matchMedia?.('(pointer: coarse)');
  const exp = createExplorer({
    scene,
    inputs: [keyboard, zones],
    onEnterSky: () => zones.releaseStick(),
    viewportHeight: () => canvas.clientHeight,
    reducedMotion: () => reducedQuery?.matches ?? false,
    initial: { view: initialView, mode: 'walk', autoSkyView: settings.autoSkyView },
  });
  explorer = exp;
  disposers.push(() => exp.destroy());
  disposers.push(exp.onView((v) => controls.setView(v)));
  // 나침반을 누르면 북쪽으로(방위만, 0.6초). 같은 대상 하늘 비교는 시선이 그 대상에 잠겨 있어 돌지 않는다.
  // 같은 방향 하늘 비교 중에 돌면 다른 시선 바꾸기와 같이 비교가 정지 화면을 다시 찍는다(exp.onView).
  const fn = createFaceNorth({
    explorer: exp,
    onFrame: (l) => scene.onBeforeRender(l),
    reducedMotion: () => reducedQuery?.matches ?? false,
    blocked: () => (skyCompare?.active() ?? false) && skyCompare?.snapshot()?.aim === 'sameSubject',
  });
  faceNorth = fn;
  disposers.push(() => fn.destroy());
  const hud = createExploreHud({
    container,
    explorer: exp,
    zones,
    onMenu: () => toggleMenu(),
  });
  disposers.push(() => hud.destroy());
  // 메뉴 항목 "올려다보면 하늘 보기": 저장된 설정과 시점 전환의 한 자리.
  const autoSkyView = {
    get: () => settings.autoSkyView,
    set: (on: boolean) => {
      settings = { ...settings, autoSkyView: on };
      exp.setAutoSkyView(on);
      settingsNewer = false; // 사용자가 바꿨다: 이제 이 앱의 형식으로 쓴다
      saveSettings(settings, deps.storage);
    },
  };
  let menu: MenuSheet | null = null;
  let sheet: ReturnType<typeof createTargetSheet> | null = null;
  let info: ReturnType<typeof createInfoSheet> | null = null;
  let missionPanel: MissionPanel | null = null;
  /** 메뉴와 다른 시트(대상, 정보, 미션, 장비 가방)는 한 번에 하나만: 조율자는 sheet 끼리 서로 닫지 않으므로 여기서 맞춘다. */
  const toggleMenu = () => {
    if (!menu) return;
    if (menu.isOpen()) {
      menu.close();
      return;
    }
    sheet?.hide();
    info?.hide();
    missionPanel?.close();
    bag?.close(); // 초점을 장비 버튼으로 돌리지만, 곧 메뉴가 가져간다
    menu.open();
    if (menu.isOpen()) controls.closeDatePicker(); // 날짜 고르기와 메뉴는 한 번에 하나(onOpenDatePicker 가 반대쪽)
  };

  // 화면 조율자: 어느 화면이 열려 있는지, 3D 그리기와 걷기·시점 입력을 멈추는 때, inert, Escape 를 한 곳에서 맡는다.
  const ov = createOverlays({
    container,
    setSceneActive: (active) => scene.setRendering(active), // 그리기만. 키보드 걷기는 setInputActive, 포인터는 아래 구독이 정한다.
    // 키보드 걷기만 여기서 끈다. 포인터는 아래 구독이 맡는다: sheet 가 열려 있어도 하늘을 눌러 다른 대상을 고르거나 시트를 닫을 수 있어야 한다.
    setInputActive: (active) => keyboard.setEnabled(active),
    coveredByScreen: () => [...container.querySelectorAll<HTMLElement>('.ctl-top-right')],
    coveredByModal: () => [...container.querySelectorAll<HTMLElement>('.ctl-top-left, .ctl-dock')],
  });
  overlays = ov;
  disposers.push(() => ov.destroy());
  disposers.push(
    ov.subscribe(() => {
      // 화면과 modal 은 포인터 입력도 모두 막는다. sheet 는 걷기(스틱)만 멈춘다.
      zones.setEnabled(!(ov.anyScreenOpen() || ov.anyModalOpen()));
      if (ov.inputPaused()) zones.releaseStick();
      controls.setCompact(ov.needsCompactBottom());
      controls.syncMap();
      promptSync();
      hud.setMenuOpen(menu?.isOpen() ?? false);
    }),
  );

  // 세계 지도(P12). 위치는 대화 상자의 "위치 알려 주기"를 눌렀을 때만 묻는다.
  const requestLocation = deps.requestLocation ?? (() => requestMyLocation());
  const locationSession = createMyLocationSession({
    host: () => container.querySelector<HTMLElement>('.map-screen'),
    returnFocus: () => container.querySelector<HTMLElement>('.map-mine-btn'),
    request: requestLocation,
    overlays: ov,
    onPlace: (place) => {
      mapScreen?.setMyPlace(place);
      travelTo(place, { controls, store }); // P18
      mapScreen?.close();
    },
    onChooseCity: () => {}, // 대화 상자만 닫히고 지도는 열린 채다.
  });
  disposers.push(() => locationSession.close());
  const map = createMapScreen({
    container,
    store,
    places: PLACES,
    ...deps.map,
    overlays: ov,
    onMyLocation: () => locationSession.open(),
    onTravel: (place) => travelTo(place, { controls, store }),
    onOpenChange: (open, reason) => {
      // 다른 화면에 밀려 닫힌 것이면 초점을 도시 버튼(이제 새 화면 뒤)으로 돌리지 않는다.
      if (!open && reason === 'user' && !ov.anyScreenOpen()) container.querySelector<HTMLElement>('.ctl-place')?.focus();
    },
  });
  mapScreen = map;
  disposers.push(() => map.destroy());
  // 마지막 장소가 내 위치였으면 위치를 다시 묻지 않고 저장된 반올림 좌표로 시작한다(P9).
  if (store.get().place.id === MY_LOCATION_ID) map.setMyPlace(store.get().place);
  // 실제 사진 화면: 대상 시트와 관측 화면의 "실제 사진 보기"가 연다. 조율자에는 'modal'(내 위치 대화 상자와 같다): 뒤를 막고,
  // 하늘 비교·장비 비교·흘려보내기는 건드리지 않는다. 사진은 열 때 처음 받는다.
  const photoViewer = createPhotoViewer({ container, overlays: ov });
  disposers.push(() => photoViewer.destroy());
  // 대상 시트(작업 7): 하늘에서 누른 것이 무엇인지 알려 준다.
  const targetSheet = createTargetSheet({
    container,
    store,
    overlays: ov,
    onObserve: (targetId) => observe(targetId),
    onGoTo: (instant) => goTo(instant),
    onOpenMap: () => map.open(),
    ...(deps.sky ? { onSkyCompare: (subject: { type: 'target'; id: string }) => startSkyCompare('sameSubject', subject) } : {}),
    // 사진 화면이 열리면 조율자가 시트를 닫는다. 사용자가 사진을 닫으면 그 대상의 시트를 다시 열고 초점을 단추로(다른 것이 열려 있지 않을 때만).
    // 하늘 비교의 "처음" 정지 화면이 하늘을 덮고 있으면 하늘을 누를 때처럼 시트를 열지 않는다.
    onRealPhoto: (id, back) =>
      photoViewer.open(id, {
        returnFocus: () => (ov.isOpen() || (skyCompare?.active() && skyCompare.layout() === 'alternate' && skyCompare.showing() === 'frozen') ? canvas.focus() : back()),
      }),
    returnFocus: () => canvas, // 닫으면 초점이 <body> 로 떨어지지 않게 캔버스로
  });
  sheet = targetSheet;
  disposers.push(() => targetSheet.destroy());
  // 대상 목록(작업 9): 망원경 앞에서 모든 대상을 지금 보기 좋은 순서로 보여 준다.
  // 사용자가 닫으면(닫기, Escape) 연 곳으로 돌아간다: "망원경 보기" 단추면 그 단추로 초점, 관측 화면의 "다른 대상"이면
  // 아직 고른 대상의 관측 화면을 다시 연다(초점은 그 이름). 그 밖에는 하늘 캔버스로(숨은 요소에 초점이 남지 않게).
  // 연 곳을 기억한다: activeElement 는 Safari·Firefox 에서 <body> 라 믿지 않는다.
  let listOpenedBy: 'prompt' | 'observe' | null = null;
  const targetList = createTargetList({
    container,
    store,
    overlays: ov,
    onPick: (targetId) => observe(targetId),
    onGoTo: (instant) => goTo(instant),
    onOpenChange: (open, reason) => {
      if (open) return;
      const by = listOpenedBy;
      listOpenedBy = null;
      if (reason !== 'user' || ov.anyScreenOpen()) return; // 다른 화면에 밀려 닫혔다: 그 화면이 초점을 가져간다
      if (by === 'prompt') {
        // Escape 로 닫을 때는 조율자가 닫는 일을 끝내기 전에 불리므로, 단추를 먼저 다시 보이게 한다.
        prompt.sync();
        prompt.focus();
      } else if (by === 'observe' && store.get().targetId !== null) {
        observeScreen.open();
      } else {
        canvas.focus();
      }
    },
  });
  disposers.push(() => targetList.destroy());
  const openTargetList = () => {
    if (targetList.isOpen()) return;
    listOpenedBy = 'prompt';
    targetList.open();
  };
  // 관측 화면: 열리면 조율자가 목록과 대상 시트를 닫는다. 초점은 관측 화면이 가져간다.
  const observeScreen = createObserveScreen({
    container,
    store,
    overlays: ov,
    skyStars: deps.skyStars,
    requestFrame: deps.requestFrame,
    cancelFrame: deps.cancelFrame,
    ...deps.observe,
    onGoTo: (instant) => goTo(instant),
    onOpenMap: () => map.open(),
    onOpenList: () => {
      if (targetList.isOpen()) return;
      // "다른 대상"(관측 화면이 열려 있다)이면 닫을 때 이 화면으로 돌아온다. 대상이 없어 열지 못한 때는 아니다.
      listOpenedBy = observeScreen.isOpen() ? 'observe' : null;
      targetList.open();
    },
    returnFocus: () => canvas,
    // 대상을 그렸으면(처음 그리는 두 번째 호출까지) 첫 안내가 끝난다. 끝난 뒤에는 안내가 아무것도 하지 않는다.
    onRendered: (snapshot) => {
      if (snapshot.drew) firstGuide?.noteDrew();
    },
    // 도감과 기록 공장은 아래에서 만든다(단추를 누를 때에야 쓴다).
    onRecord: (snapshot) => {
      const rec = records.observation(snapshot);
      return { ...saveOwn(rec), id: rec.id };
    },
    // 기록한 것이 도감에서 지워지면 같은 장면도 다시 기록한다(도감은 아래에서 만든다: 알림을 받을 때에야 쓴다)
    journal: { all: () => journal.all(), subscribe: (l) => journal.subscribe(l) },
    // 가방과 알림은 아래에서 만든다(단추를 누를 때에야 쓴다).
    onCompareEquipment: (snapshot) => compareEquipment(snapshot),
    // 사진 화면은 관측 화면 위의 modal: 관측 화면은 열린 채이고, 닫으면 초점이 "실제 사진 보기"로 돌아간다.
    onRealPhoto: (id, back) => void photoViewer.open(id, { returnFocus: back }),
  });
  disposers.push(() => observeScreen.destroy());
  observe = (targetId) => {
    store.setTarget(targetId);
    observeScreen.open();
  };
  // 망원경 보기 단추(작업 9): 망원경 2.5 m 안, 걷기 시점에서만 나타난다.
  const prompt = createTelescopePrompt({
    container: controls.dockRow, // 낮 안내와 아래 판 사이의 줄: "밤으로 가기"와 겹치지 않는다
    explorer: exp,
    store,
    suppressed: () => ov.isOpen(), // 화면, 대상 시트, 장비 가방, 대화 상자 어느 것이든 열려 있으면 숨긴다
    onUse: (targetId) => (targetId ? observe(targetId) : openTargetList()),
  });
  promptSync = () => prompt.sync();
  disposers.push(() => prompt.destroy());
  // 장비 가방(작업 8): 3D 위에서도, 접안경 화면 위에서도(장비 비교의 고르기) 열린다.
  const equipmentBag = createEquipmentBag({ container, store, overlays: ov, anchor: () => container.querySelector<HTMLElement>('.ctl-equipment') });
  bag = equipmentBag;
  disposers.push(() => equipmentBag.destroy());
  // 알림, 활동 막대, 메뉴(작업 11). 메뉴의 도감, 하늘 비교, 미션은 아래의 openJournal, openSkyCompare, openMission 이 연다.
  const toast = createToast({ container });
  disposers.push(() => toast.destroy());
  const activityBar = createActivityBar({ host: controls.dockUpper, overlays: ov });
  disposers.push(() => activityBar.destroy());
  // 첫 안내(작업 19): 처음 연 앱에서만. 미션과 비교보다 낮은 우선순위로 같은 막대를 쓴다.
  /** 첫 안내가 막대에 떠 있는 동안 true(어두운 하늘 알림은 그동안 기다린다). */
  let guideActive = false;
  firstGuide = createFirstGuide({
    slot: activityBar.slot('guide'),
    setActive: (on) => {
      guideActive = on;
      activityBar.setActive('guide', on);
    },
    explorer: exp,
    store,
    onObserve: (targetId) => observe(targetId),
    onGoTo: (instant) => goTo(instant),
    onOpenMap: () => map.open(),
    touch: touchQuery?.matches ?? false,
    storage: deps.storage,
    toast,
    requestFrame: deps.requestFrame,
    cancelFrame: deps.cancelFrame,
    returnFocus: () => hud.menuButton.focus(), // "건너뛰기"처럼 막대 안의 단추로 끝나면 초점을 메뉴 단추로
  });
  disposers.push(() => firstGuide?.destroy());
  const journal = deps.journal ?? createJournalStore({ storage: deps.storage === null ? null : undefined });
  /**
   * 아이가 이 앱에서 스스로 남기는 기록은 모두 여기로 저장한다(관측 화면, 별자리, 장비 비교. 하늘 비교는 onSaved 로 같은 알림).
   * 저장에 성공하면 미션 패널에 알린다: 미션의 결과는 이 기록만으로 판단한다(가져오기·다른 탭의 기록은 아니다).
   */
  const saveOwn = (rec: JournalRecord): SaveResult => {
    const result = journal.add(rec);
    if (result.ok) missionPanel?.noteSaved(rec);
    return result;
  };
  // 도감 화면(작업 13): 보고, 지우고, 내보내고, 가져온다. 다시 보기와 나란히 보기는 아래의 replay, compareRecords 가 한다.
  const journalScreen = createJournalScreen({
    container,
    journal,
    overlays: ov,
    constellations: deps.sky?.constellations ?? [],
    toast,
    now: deps.now,
    win,
    returnFocus: () => hud.menuButton.focus(),
    onReplay: (record) => replay(record),
    onCompareRecords: (older, newer) => compareRecords(older, newer),
    // 별자리를 키보드로 찾는 길(정보 시트는 아래에서 만든다: 누를 때에야 쓴다). 하늘 자료가 없으면 칸은 눌리지 않는다.
    ...(deps.sky ? { onFindConstellation: (iau: string) => findConstellation(iau) } : {}),
  });
  disposers.push(() => journalScreen.destroy());
  const openJournal = () => journalScreen.open();
  // 자료 출처 화면: 도감과 같은 규칙(메뉴가 화면이나 대화 상자가 열려 있으면 열리지 않는다)
  const sourcesScreen = createSourcesScreen({
    container,
    overlays: ov,
    artCounts: () => (artData && artData !== 'loading' ? { shipped: artData.items.length, excluded: artData.excludedCount } : { shipped: 0, excluded: 0 }),
    returnFocus: () => hud.menuButton.focus(),
  });
  disposers.push(() => sourcesScreen.destroy());
  // 기록 공장은 앱이 하나만 만든다. 관측 화면의 "도감에 기록"도, 별자리 시트의 "도감에 기록"도 이것으로 기록을 만든다.
  const records = createRecordFactory({
    now,
    random: secureRandom,
    taken: (id) => journal.all().some((r) => r.id === id),
    current: () => ({ conditions: store.get(), view: exp.state().view, mode: exp.state().mode, options: controls.options() }),
  });
  /** 같은 별자리를 같은 곳(여섯 필드의 값), 같은 순간에 바로 이어서 또 기록하지 않는다(가장 새 기록이 그것이면 "방금 기록했어."). */
  const recordFound = (iau: string) => {
    const rec = records.found(iau);
    const all = journal.all();
    const newest = all.reduce<(typeof all)[number] | null>((n, r) => (n === null || r.savedAt >= n.savedAt ? r : n), null);
    // 장소는 값으로 견준다(samePlace): 내 위치는 id 가 같아도 좌표가 다를 수 있다. 순간은 밀리초로.
    if (newest && newest.kind === 'found' && newest.iau === iau && samePlace(newest.state.place, rec.state.place)
      && new Date(newest.state.instantIso).getTime() === new Date(rec.state.instantIso).getTime()) {
      toast.show(JUST_RECORDED_TEXT);
      return;
    }
    const result = saveOwn(rec);
    if (!result.ok) {
      toast.show(RECORD_FAIL[result.reason]);
      return;
    }
    const name = deps.sky?.constellations.find((c) => c.iau === iau)?.nameKo ?? '';
    toast.show(name === '' ? '도감에 기록했어!' : `${name}${objectParticle(name)} 도감에 기록했어!`);
  };
  // 장비 비교(작업 15): 접안경 화면의 "장비 비교" → 가방을 고르기 방식으로 연다. 조건과 저장된 장비는 바꾸지 않는다.
  const compareButton = () => container.querySelector<HTMLElement>('.os-compare-btn');
  /** 열려 있는 비교 화면의 방식(닫혀 있으면 null). equipment 방식에서만 조건이 바뀌면 닫는다. */
  let compareMode: 'equipment' | 'records' | null = null;
  /** 사용자가 비교 화면을 닫으면 돌아갈 곳: 장비 비교는 접안경 화면, 다시 본 장비 비교는 하늘, 나란히 본 두 기록은 도감. */
  let compareReturn: 'observe' | 'sky' | 'journal' = 'observe';
  const compareScreen = createCompareScreen({
    container,
    overlays: ov,
    sky: deps.sky,
    skyStars: deps.skyStars,
    requestFrame: deps.requestFrame,
    cancelFrame: deps.cancelFrame,
    ...(deps.observe ? { createContext: deps.observe.createContext, canvasSize: deps.observe.canvasSize, drawers: deps.observe.drawers } : {}),
    ...deps.compare,
    journal, // 저장한 비교가 도감에서 지워지면 "기록했어"를 푼다
    onSave: (pair, zoom) => {
      // 비교 기록은 지금 확대로(두 쪽 같은 값). 공장이 만들지 못하면(규칙에 맞지 않는 쌍) 저장하지 않는다.
      const rec = records.comparison('eyepiece', { type: 'target', id: pair.target.id }, null, { ...pair.a, zoom }, { ...pair.b, zoom });
      if (!rec) return { ok: false, reason: 'invalid' };
      return { ...saveOwn(rec), id: rec.id };
    },
    onClosed: (reason, zoom) => {
      const mode = compareMode;
      const back = compareReturn;
      compareMode = null;
      compareReturn = 'observe';
      playbackLock('equipment', false); // 하늘 비교가 잡고 있으면 잠금은 그대로다
      // 사용자가 닫았으면 그 대상의 접안경 화면으로 돌아간다(초점은 대상 이름). 다른 화면에 밀렸거나 앱이 닫았으면 그대로.
      // 다시 본 장비 비교는 하늘로(초점은 하늘 캔버스), 나란히 본 두 기록은 도감의 관측 대상으로(초점은 도감 제목).
      if (reason !== 'user') return;
      if (back === 'journal') journalScreen.open('targets');
      else if (back === 'sky') canvas.focus();
      else if (mode === 'equipment') observeScreen.open({ zoom });
    },
  });
  disposers.push(() => {
    if (compareMode !== null) playbackLock('equipment', false);
    compareMode = null;
    compareScreen.destroy();
  });
  // 비교 화면이 열린 동안에도 위 왼쪽 판과 아래 판은 쓸 수 있다: 장비 비교의 조건이 바뀌면 비교를 닫는다(접안경 화면으로 돌아가지 않는다).
  disposers.push(
    store.subscribe((_c, changed) => {
      if (compareMode !== 'equipment' || !compareScreen.isOpen()) return;
      if (!(changed.place || changed.instant || changed.equipment || changed.target)) return;
      // 초점이 비교 화면 안에 있었을 때만 하늘 캔버스로 옮긴다(숨은 화면에 남지 않게). 시각 막대 같은 곳에 있었으면 그대로 둔다.
      const focusInside = container.querySelector('.compare-screen')?.contains(document.activeElement) ?? false;
      compareScreen.close('parent');
      toast.show(COMPARE_CLOSED_TEXT);
      if (focusInside) canvas.focus();
    }),
  );
  /** 같은 대상·장소·순간·확대로 두 장비를 나란히 그리는 비교 화면을 연다. 조건은 바꾸지 않는다. */
  function startEquipmentComparison(conditions: Conditions, zoom: ObserveSnapshot['zoom'], chosen: Equipment): void {
    const target = conditions.targetId === null ? undefined : targetById(conditions.targetId);
    if (!target) return;
    const cur = { view: exp.state().view, mode: exp.state().mode, options: controls.options(), zoom };
    const a = captureState({ conditions, ...cur });
    const b = captureState({ conditions: { ...conditions, equipment: chosen }, ...cur });
    const pair = normalizePair('eyepiece', null, a, b);
    playbackLock('equipment', true);
    compareMode = 'equipment';
    compareReturn = 'observe';
    // 비교 화면이 열리면 조율자가 접안경 화면을 'replaced' 로 닫는다(그 화면의 돌아가기는 일어나지 않는다).
    compareScreen.open({ mode: 'equipment', target, a: pair.a, b: pair.b, saveable: true });
  }
  compareEquipment = (snapshot) => {
    // 낮은 화면의 고르기 가방은 위 왼쪽 판을 덮는다(equipment-bag.css): 열린 날짜 고르기가 그 아래에서 Escape 를 먼저 받지 않게 닫는다.
    controls.closeDatePicker();
    equipmentBag.pick({
      initial: snapshot.conditions.equipment,
      title: '비교할 장비를 골라 봐.',
      confirmText: '이 장비와 비교',
      // 같은 장비면 돌려주는 글이 가방 안의 알림(role=status)에 보이고 가방은 열려 있다(알림 토스트는 가방 아래에 가려질 수 있다).
      // 가방은 sheet 라 고르는 동안에도 접안경 화면과 아래 판(재생, 시각 막대, "지금")은 살아 있다: 비교는 "장비 비교"를 누른 때가
      // 아니라 확인하는 지금의 조건과 확대로 연다(그 순간 재생은 잠긴다). 접안경 화면도 지금의 조건으로 그리고 있다.
      onPick: (chosen) => {
        const conditions = store.get();
        if (sameEquipment(chosen, conditions.equipment)) return SAME_EQUIPMENT_TEXT;
        startEquipmentComparison(conditions, observeScreen.zoom(), chosen);
      },
      onCancel: () => {},
      returnFocus: compareButton,
    });
  };
  const compareConstellation = (subject: { type: 'constellation'; iau: string }) => {
    if (skyCompare) startSkyCompare('sameSubject', subject);
    else toast.show(NOT_READY_TEXT);
  };
  // 메뉴의 "하늘 비교": 같은 방향. 이미 비교 중이면 다시 시작하지 않는다(처음을 잃지 않게).
  const openSkyCompare = () => {
    if (!skyCompare) toast.show(NOT_READY_TEXT);
    else if (skyCompare.active()) toast.show(SKY_COMPARE_BUSY_TEXT);
    else startSkyCompare('sameDirection', { type: 'sky' });
  };
  // 메뉴의 "미션": 미션 패널(하늘 자료가 없으면 만들지 않아 알림만).
  const openMission = () => (missionPanel ? missionPanel.open() : toast.show(NOT_READY_TEXT));
  // 정렬 자료를 불러오지 못했으면 메뉴의 "별자리 그림"은 켜지지 않고 알린다(다른 단추는 그대로).
  const menuControls: Pick<Controls, 'options' | 'setOptions'> = {
    options: () => controls.options(),
    setOptions: (o) => {
      const pressedArt = o.art !== controls.options().art;
      const status = artStatus();
      if (status === 'failed' && o.art && !controls.options().art) {
        toast.show(ART_LOAD_FAIL_TEXT);
        return;
      }
      if (status === 'loading' && pressedArt) {
        // 자료가 오는 중: 단추는 눌리지 않은 채로 보이므로 누름은 늘 "켜 줘"다. 뜻을 적고(이미 있으면 그대로, 이제 사용자의 뜻이라
        // 다시 보기가 끝나도 남는다) 누를 때마다 알린다. 자료가 오면 켜지고 단추도 눌린 모양이 된다.
        artIntent = 'menu';
        toast.show(ART_LOADING_TEXT);
        return;
      }
      controls.setOptions(o);
    },
  };
  const menuSheet = createMenuSheet({
    container,
    overlays: ov,
    controls: menuControls,
    autoSkyView,
    onJournal: () => openJournal(),
    onSkyCompare: () => openSkyCompare(),
    onMission: () => openMission(),
    onSources: () => sourcesScreen.open(),
    returnFocus: () => hud.menuButton.focus(),
    canOpen: () => !(ov.anyScreenOpen() || ov.anyModalOpen()),
  });
  menu = menuSheet;
  disposers.push(() => menuSheet.destroy());
  // 정보 시트(작업 12): 이름 있는 별과 별자리를 눌렀을 때. 자료가 없으면 만들지 않는다.
  const skyData = deps.sky;
  const infoSheet = skyData
    ? createInfoSheet({
        container,
        store,
        overlays: ov,
        sky: skyData,
        onRecordFound: (iau) => recordFound(iau),
        onSkyCompare: (subject) => compareConstellation(subject),
        returnFocus: () => canvas,
      })
    : null;
  info = infoSheet;
  if (infoSheet) disposers.push(() => infoSheet.destroy());

  // 하늘 비교(작업 16): 상태(sky-compare.ts)와 보이기(sky-compare-view.ts). 살아 있는 하늘은 하나(SkyScene 하나)다.
  const compareSlot = activityBar.slot('compare');
  if (skyData) {
    const sc = createSkyCompare({
      container,
      slot: compareSlot,
      setActive: (on) => activityBar.setActive('compare', on),
      store,
      explorer: exp,
      scene,
      setViewButtonEnabled: (on) => hud.setModeEnabled(on),
      controls: { options: () => controls.options(), setPlaybackLocked: (on) => playbackLock('sky', on) },
      sky: skyData,
      factory: records,
      journal,
      overlays: ov,
      viewport: () => ({ width: win.innerWidth, height: win.innerHeight }),
      toast,
      requestFrame: deps.requestFrame,
      cancelFrame: deps.cancelFrame,
      // "그만두기"처럼 막대 안의 단추로 멈추면 초점을 메뉴 단추로(단추가 사라져 <body> 로 떨어지지 않게)
      returnFocus: () => hud.menuButton.focus(),
      onSaved: (record) => missionPanel?.noteSaved(record), // 아이가 스스로 저장했다
    });
    skyCompare = sc;
    // 다시 보기의 하늘 비교에서 온 "그림 켜기" 뜻은 그 비교가 끝나면 지운다
    disposers.push(sc.subscribe(() => {
      if (!sc.active() && artIntent === 'replayCompare') artIntent = null;
    }));
    const view = createSkyCompareView({
      root: container,
      compare: sc,
      slot: compareSlot,
      linesHost: controls.dockUpper,
      linesBefore: compareSlot.parentElement,
      overlays: ov,
      resizeScene: () => resize(),
      resendOccluders: () => scene.setLabelOccluders(visiblePanelRects(container)),
      returnFocus: () => hud.menuButton.focus(),
      win,
      requestFrame: deps.requestFrame,
      cancelFrame: deps.cancelFrame,
    });
    // 보이기를 먼저 걷고 상태를 멈춘다(disposers 는 거꾸로 돈다)
    disposers.push(() => sc.destroy(), () => view.destroy());
    // 번갈아 보기에서 "처음"(정지 화면)만 보이게 되면 살아 있는 하늘의 시트(대상, 정보)를 닫는다: 그 시트의 글과 "도감에 기록"은
    // 보이지 않는 살아 있는 하늘을 말한다(저장되는 것 = 보이는 것). 누름을 막는 것과 같은 조건(onSkyTap). "처음" 단추로 바뀌었으면
    // 초점은 그 단추에 둔다(누름이 단추에 초점을 주지 않는 브라우저도 있어 직접 준다). 창 크기로 나란히 → 번갈아가 되어도 같은 일이
    // 생기므로 크기가 바뀔 때도 본다: 시트는 바로 닫는다. 시트 밖에 있던 초점은 그대로 두고, 시트 안에 있던 초점은 "처음"으로 옮긴다.
    // 시트가 닫히면 조율자가 알리고 보이기가 곧바로(크기 바뀜이 자리를 잡기 전에) 지금의 배치로 다시 그리므로 단추는 닫은 바로 뒤에 보인다:
    // 시트가 열려 있으면 화면도 대화 상자도 열려 있지 않고(그 둘은 시트를 닫는다), 배치는 번갈아다.
    const firstToggle = () => {
      const first = container.querySelector<HTMLElement>('.sky-compare-toggle .sct-frozen');
      return first && !first.closest('[hidden]') ? first : null;
    };
    const closeLiveSheetsUnderStill = (byToggle: boolean) => {
      if (!(sc.active() && sc.layout() === 'alternate' && sc.showing() === 'frozen')) return;
      if (!targetSheet.isOpen() && !infoSheet?.isOpen()) return;
      const active = document.activeElement;
      const outside = active instanceof HTMLElement && active !== document.body
        && !active.closest('.target-sheet, .info-sheet') ? active : null;
      const first = byToggle ? firstToggle() : null;
      const keep = first ?? outside;
      targetSheet.hide();
      infoSheet?.hide();
      if (keep) keep.focus();
      else if (!byToggle) firstToggle()?.focus();
    };
    disposers.push(sc.subscribe(() => closeLiveSheetsUnderStill(true)));
    const onResizeUnderStill = () => closeLiveSheetsUnderStill(false);
    win.addEventListener('resize', onResizeUnderStill);
    disposers.push(() => win.removeEventListener('resize', onResizeUnderStill));
  }
  /** 하늘 비교를 시작한다: 열린 시트(메뉴, 정보, 대상)를 닫고, 돌고 있던 비교는 상태가 먼저 멈춘다. */
  function startSkyCompare(aim: 'sameDirection', subject: { type: 'sky' }): void;
  function startSkyCompare(aim: 'sameSubject', subject: { type: 'constellation'; iau: string } | { type: 'target'; id: string }): void;
  function startSkyCompare(aim: 'sameDirection' | 'sameSubject', subject: Parameters<SkyCompare['start']>[1]): void {
    if (!skyCompare) return;
    menu?.close();
    sheet?.hide();
    info?.hide();
    artIntent = null; // 새 비교는 지금의 표시 설정(그림 끔)을 처음으로 얼린다
    if (!tryStartCompare(aim, subject)) toast.show(SKY_COMPARE_START_FAIL_TEXT);
  }
  /**
   * 하늘 비교를 시작한다. start() 는 던지기 전에 자기가 잡은 잠금을 모두 푼다: 여기서는 받아서 한 번 적고 false 를 돌려준다
   * (알림은 부른 쪽이 띄운다. 다시 보기는 자기 알림과 잇는다).
   */
  function tryStartCompare(aim: Parameters<SkyCompare['start']>[0], subject: Parameters<SkyCompare['start']>[1], frozen?: SavedState): boolean {
    if (!skyCompare) return false;
    try {
      skyCompare.start(aim, subject, frozen);
      return true;
    } catch (err) {
      console.error('하늘 비교를 시작하지 못했어요.', err);
      return false;
    }
  }
  /**
   * 도감의 "하늘에서 찾기": 지금 장소·순간에 그 별자리가 보이면 도감을 닫고 하늘 보기로 그 별자리를 가운데에 두고(시야각은 그대로)
   * 그 별자리의 정보 시트를 연다(초점은 시트 안). 땅 아래, 밝은 하늘, 시선이 잠긴 하늘 비교면 알리고 도감에 머문다.
   */
  function findConstellation(iau: string): void {
    if (!skyData || !infoSheet) return;
    const c = skyData.constellations.find((x) => x.iau === iau);
    if (!c) return;
    const { place, instant } = store.get();
    const subject = { type: 'constellation' as const, iau };
    const s = subjectSky(subject, place, instant, skyData);
    if (s.visibility === 'below') {
      toast.show(FIND_BELOW_TEXT(c.nameKo));
      return;
    }
    if (starVisibility(s.sunAltDeg) < SKY_TAP_MIN_VISIBILITY) {
      toast.show(FIND_BRIGHT_TEXT);
      return;
    }
    // 하늘 비교 중에는 옮기지 않는다: 같은 주제면 시선이 잠겨 있고, 같은 방향이면 "처음"의 정지 화면이 하늘을 덮고 있을 수 있다
    if (skyCompare?.active()) {
      toast.show(FIND_LOCKED_TEXT);
      return;
    }
    journalScreen.close();
    const { view } = aimAtSubject(subject, place, instant, skyData, exp.state().view.fovDeg);
    exp.setView(view, 'sky');
    // 화면이 바뀌면 조율자가 시트를 닫으므로 시트는 마지막에 연다(메뉴·대상 시트·미션 패널과는 한 번에 하나)
    menu?.close();
    targetSheet.hide();
    missionPanel?.close();
    infoSheet.show([{ type: 'constellation', iau }]);
  }
  // ---- 다시 보기와 두 기록 나란히(작업 17)
  const knownConstellations = { constellations: new Set((deps.sky?.constellations ?? []).map((c) => c.iau)) as ReadonlySet<string> };

  // 미션(작업 18): 펼친 패널은 sheet, "다음에 할 일"은 활동 막대의 미션 자리 / 비교 막대 / 접안경 화면 가운데 한 곳.
  if (skyData && skyCompare) {
    const sc = skyCompare;
    const mp = createMissionPanel({
      container,
      slot: activityBar.slot('mission'),
      setActive: (on) => activityBar.setActive('mission', on),
      overlays: ov,
      journal,
      store,
      sky: skyData,
      skyCompare: {
        // "하늘 비교 시작": 다른 비교의 시작과 같은 길(열린 시트를 닫는다)
        start: (aim, subject, frozen) => {
          menu?.close();
          sheet?.hide();
          info?.hide();
          // 비교의 시작은 지금 보이는 표시 설정(그림 끔)을 두 쪽에 얼린다: 기다리던 뜻은 지운다(메뉴의 시작과 같은 규칙).
          // 기다리던 뜻을 남기는 시작은 다시 보기뿐이고, 그 뜻은 나중에 optionsChanged 로 두 쪽에 함께 간다.
          artIntent = null;
          if (!tryStartCompare(aim, subject, frozen)) toast.show(SKY_COMPARE_START_FAIL_TEXT); // 미션은 그대로 진행 중이다
        },
        active: () => sc.active(),
        snapshot: () => sc.snapshot(),
        subscribe: (l) => sc.subscribe(l),
        setHint: (t) => sc.setHint(t),
      },
      observeScreen,
      overlaysChanged: (l) => ov.subscribe(l),
      observe: (targetId) => observe(targetId), // 대상 시트의 "관측"과 같은 길
      onGoTo: (instant) => goTo(instant),
      onOpenMap: () => map.open(),
      known: knownConstellations,
      toast,
      returnFocus: () => hud.menuButton.focus(),
      // 패널이 열리면(결과가 스스로 열릴 때도) 다른 시트를 닫는다. 장비 가방(z 12)도: 패널은 늦게 열려도 그 밑에 그려져 첫 Escape 를
      // 받았다(막대의 "미션 열기"는 메뉴를 거치지 않는다). 패널 → 가방은 그대로 둔다(가방이 위에서 Escape 를 먼저 받는다).
      // 날짜 고르기는 닫지 않는다: 둘은 겹치지 않고(브라우저 측정, 2026-11-22), Escape 는 controls 가 먼저 받아 고르기를 닫는다.
      onOpen: () => {
        menu?.close();
        sheet?.hide();
        info?.hide();
        bag?.close();
      },
      // 미션을 끝내는 비교를 장비 비교·관측 화면에서 기록했다: 두 화면을 'parent' 로 닫는다(접안경 화면으로 돌아가지 않는다). 결과가 바로 열린다.
      onFound: () => {
        if (compareMode === 'equipment' && compareScreen.isOpen()) compareScreen.close('parent');
        if (observeScreen.isOpen()) observeScreen.close('parent');
      },
    });
    missionPanel = mp;
    disposers.push(() => mp.destroy());
  }
  /**
   * 다시 보기와 나란히 보기 앞에: 남은 알림을 감추고, 도감과 열린 시트를 닫고, 다른 화면(접안경, 비교, 지도, 대상 목록)을 'parent' 로 닫고
   * (돌아가기·초점 옮기기·"조건이 바뀌어 닫았어" 없이), 돌고 있던 하늘 비교를 멈춘다.
   */
  function leaveForReplay(): void {
    toast.show('');
    journalScreen.close();
    menu?.close();
    sheet?.hide();
    info?.hide();
    observeScreen.close('parent');
    compareScreen.close('parent');
    map.close('parent');
    targetList.close('parent');
    if (skyCompare?.active()) skyCompare.stop();
  }
  /** 마지막 applyState 가 정렬 자료가 없어(실패) 기록의 그림을 켜지 못했다: 다시 보기가 알림에 한 번 붙인다. */
  let replayArtFailed = false;
  /** 기록의 네 조건을 한 번에(구독자는 한 번만 불린다), 표시 설정과 시선을 맞춘다. 위치는 묻지 않는다(기록의 좌표로 장소를 만든다). */
  function applyState(s: SavedState, fromCompare = false): void {
    // 기록의 그림: 자료가 오는 중이면 켜 달라는 뜻으로 적고, 실패했으면 끈 채로 알리고, 끔이면 기다리던 뜻을 지운다.
    const wantArt = s.options.art === true;
    const status = artStatus();
    if (!wantArt) artIntent = null;
    else if (status === 'loading') artIntent = fromCompare ? 'replayCompare' : 'replay';
    else if (status === 'failed') replayArtFailed = true;
    controls.stopPlayback();
    replaying = true;
    try {
      store.setAll({ place: placeOf(s.place), instant: new Date(s.instantIso), equipment: s.equipment, targetId: s.targetId });
    } finally {
      replaying = false;
    }
    controls.setOptions(toSkyOptions(s.options));
    // 시야각은 지금의 것을 둔다: 앱에 시야각 조절이 없어 기록의 시야각(10°–120°)을 넣으면 되돌릴 길이 없다(기록의 방위·고도·시점만)
    exp.setView({ azDeg: s.view.azDeg, altDeg: s.view.altDeg, fovDeg: exp.state().view.fovDeg }, s.view.mode);
  }
  function replay(record: JournalRecord): void {
    const plan = planReplay(record, knownConstellations);
    if (!plan.ok) {
      toast.show(REPLAY_FAIL_TEXT[plan.reason]);
      return;
    }
    leaveForReplay();
    replayArtFailed = false;
    let said: string | null = null;
    if (plan.open === 'observe') {
      applyState(plan.apply);
      // 해 가까이·지평선 아래는 관측 화면이 지금의 규칙으로 다시 판단한다
      observeScreen.open({ zoom: plan.apply.zoom });
    } else if (plan.open === 'sky') {
      applyState(plan.apply);
      if (record.kind === 'found') {
        const name = deps.sky?.constellations.find((c) => c.iau === record.iau)?.nameKo ?? record.iau;
        said = `${name}${objectParticle(name)} 찾았던 하늘이야.`;
      }
    } else if (plan.open === 'eyepieceCompare') {
      const target = targetById(plan.targetId);
      applyState(plan.a); // 조건을 먼저 넣는다: 넣는 동안 비교 화면은 아직 닫혀 있어 "조건이 바뀌어 닫기"가 일어나지 않는다
      if (target) {
        playbackLock('equipment', true);
        compareMode = 'equipment';
        compareReturn = 'sky';
        compareScreen.open({ mode: 'equipment', target, a: plan.a, b: plan.b, saveable: false, note: SKY_COMPARE_TEXT.replay });
      }
    } else {
      applyState(plan.apply, true);
      // 시작하지 못해도 이미 넣은 조건과 시선(기록의 b 쪽)은 그대로 둔다: 되돌리면 아이가 고른 기록과 다른 하늘이 된다
      if (skyCompare && !tryStartCompare(plan.aim, plan.subject, plan.frozen)) said = SKY_COMPARE_START_FAIL_TEXT;
    }
    if (plan.stale) said = said === null ? STALE_TEXT : `${said} ${STALE_TEXT}`;
    if (replayArtFailed) said = said === null ? ART_LOAD_FAIL_TEXT : `${said} ${ART_LOAD_FAIL_TEXT}`;
    if (said !== null) toast.show(said);
  }
  function compareRecords(older: ObservationRecord, newer: ObservationRecord): void {
    const problem = checkReferences(older, knownConstellations) ?? checkReferences(newer, knownConstellations);
    if (problem !== null) {
      toast.show(REPLAY_FAIL_TEXT[problem]);
      return;
    }
    // 도감은 같은 대상의 짝만 내민다: 이것은 막이다
    const target = targetById(newer.targetId);
    if (!target || older.targetId !== newer.targetId) {
      toast.show(NOT_SAME_TARGET_TEXT);
      return;
    }
    leaveForReplay();
    compareMode = 'records';
    compareReturn = 'journal';
    // 두 기록은 맞추지 않는다: 칸마다 자기 장소·순간·장비로 그린다(해 가까이·지평선 아래도 비교 화면이 지금의 규칙으로)
    compareScreen.open({
      mode: 'records', target, a: structuredClone(older.state), b: structuredClone(newer.state), saveable: false,
      note: recordsNote(differingConditions(older.state, newer.state)),
    });
    if (isStale(older.state) || isStale(newer.state)) toast.show(STALE_TEXT);
  }

  const namedStars = skyData ? skyData.stars.filter((st) => skyData.names.has(st.id)) : [];
  /** 하늘을 눌렀다: 누른 자리 가까이의 대상(없으면 시트를 닫는다). 지평선 위의 모든 대상과 해가 누를 수 있는 점이다. */
  onSkyTap = (xPx, yPx) => {
    if (ov.anyScreenOpen() || ov.anyModalOpen()) return;
    // 번갈아 보는 하늘 비교에서 "처음"(정지 화면)이 덮고 있으면 살아 있는 하늘은 보이지 않는다: 보이지 않는 것을 고르지 않는다.
    if (skyCompare?.active() && skyCompare.layout() === 'alternate' && skyCompare.showing() === 'frozen') return;
    const { place, instant } = store.get();
    const points: Pickable[] = [];
    const add = (id: string, h: { azDeg: number; altDeg: number }) => {
      if (h.altDeg < 0) return;
      const p = scene.projectHorizontal(h);
      if (p) points.push({ id, x: p.x, y: p.y });
    };
    const sun = bodyState('sun', place, instant);
    for (const t of TARGETS) add(t.id, targetHorizontal(t, place, instant));
    add('sun', sun.horizontal);
    const ids = pickTargets(points, xPx, yPx);
    if (ids.length > 0) {
      menu?.close(); // 메뉴와 대상 시트와 정보 시트와 미션 패널은 한 번에 하나
      infoSheet?.hide();
      missionPanel?.close();
      // 장비 가방(z 12)도 닫는다: 하늘을 눌러 연 시트(z 7)가 가방 밑에서 초점과 첫 Escape 를 받지 않게. 고르기 가방은 접안경 화면
      // 위에만 있고 화면 위에서는 누름이 여기 오지 않는다. 반대 순서(시트 다음에 장비 버튼)는 그대로: 가방이 위에서 Escape 를 먼저 받는다.
      bag?.close();
      // 쌍안경이나 망원경을 들고 대상 하나를 누르면 시트를 거치지 않고 바로 관측한다(시트의 "관측"과 같은 길).
      // 해는 어느 도구로도 바로 가지 않는다(안전 안내는 시트에 있다). 겹쳐서 여럿이면 시트에서 고른다.
      // 시트가 열린 적이 없으므로 관측 화면을 닫으면 초점은 하늘 캔버스로 간다(관측 화면의 returnFocus).
      if (store.get().equipment.kind !== 'eye' && ids.length === 1 && ids[0] !== 'sun') {
        targetSheet.hide();
        observe(ids[0]);
        return;
      }
      targetSheet.show(ids);
      return;
    }
    // 대상도 해도 아니다: 밤이면 이름 있는 별과 별자리를 찾는다(하늘이 밝아 별이 거의 안 보이면 누를 수 없다).
    if (infoSheet && skyData && starVisibility(sun.horizontal.altDeg) >= SKY_TAP_MIN_VISIBILITY) {
      const hits = pickSky(
        { x: xPx, y: yPx },
        (h) => scene.projectUnclipped(h),
        {
          namedStars: namedStars.map((st) => ({ id: st.id, h: starHorizontal(st, place, instant), lineOf: (st.hip === null ? null : constellationOfHip(st.hip, skyData.constellations)) ?? undefined })),
          constellations: allConstellationSkies(skyData, place, instant),
        },
        // 장면이 그리는 크기(resize 와 같은 값). 아직 크기가 없으면 화면 안을 가리지 않는다.
        canvas.clientWidth > 0 && canvas.clientHeight > 0 ? { width: canvas.clientWidth, height: canvas.clientHeight } : undefined,
      );
      if (hits.length > 0) {
        menu?.close();
        targetSheet.hide();
        missionPanel?.close();
        bag?.close(); // 대상 시트와 같은 까닭
        infoSheet.show(hits);
        return;
      }
    }
    menu?.close();
    targetSheet.hide();
    infoSheet?.hide();
  };

  // 어두운 하늘 알림(설계 8절, 8-18): 하늘 보기에서 별이 다 보이는 어두운 밤하늘을 처음 볼 때 이 기기에서 한 번만 알린다.
  // 첫 안내, 진행 중인 미션, 화면·시트·대화 상자, 하늘 비교가 있는 동안, 다른 알림이 보이는 동안(첫 안내의 "내 위치" 알림,
  // 다시 보기의 문장 등)은 기다린다: 다른 알림을 지우지도 그 뒤에 붙지도 않는다. 아무것도 스스로 열지 않는다.
  // 다시 보기를 따로 세지는 않는다: 다시 보기가 연 것이 알림을 붙든다(별자리 기록은 "…찾았던 하늘이야." 알림, 관측 기록은 접안경 화면,
  // 비교 기록은 비교 화면이나 하늘 비교). 그것이 걷힌 뒤에는 다시 본 하늘에서도 알림이 나올 수 있다(받아들인 동작).
  // 저장하지 못하면 이번 세션에서만 한 것으로 본다(다음에 다시 보일 수 있다).
  let darkSkyTold = settings.darkSkyNoticeShown;
  /** 해의 고도로 정한 별의 보임 정도는 장소·순간이 바뀔 때만 다시 계산한다. */
  let starsKey = '';
  let starsShowing = false;
  /**
   * 하늘 위에 무언가 있는가(첫 안내, 화면·시트·대화 상자(대상 시트와 정보 시트도 ov 에 등록돼 있다), 조율자 밖의 날짜 고르기,
   * 하늘 비교, 진행 중인 미션). 날짜 고르기는 열려도 알리는 것이 없어, 그리는 훅이 매 프레임 본다.
   */
  const layerOverSky = () =>
    guideActive || ov.isOpen() || controls.datePickerOpen() || (skyCompare?.active() ?? false) || (missionPanel?.inProgress() ?? false);
  const tellDarkSky = () => {
    if (darkSkyTold || exp.state().mode !== 'sky') return;
    if (layerOverSky() || toast.showing()) return;
    const { place, instant } = store.get();
    const key = `${placeKey(place)}|${instant.getTime()}`;
    if (key !== starsKey) {
      starsKey = key;
      // 별이 다 보이는 어둠: 해의 고도로 정한 별의 보임 정도가 1(해 ≤ STAR_FULL_SUN_ALT_DEG, −14°). 달빛과 어둠 적응은 보지 않는다
      // (달이 밝은 밤에는 별 밝기 배율이 1보다 작아도, 해로는 별이 다 보일 만큼 어둡다).
      starsShowing = starVisibility(bodyState('sun', place, instant).horizontal.altDeg) >= 1;
    }
    if (!starsShowing) return;
    darkSkyTold = true;
    settings = { ...settings, darkSkyNoticeShown: true };
    if (!settingsNewer) saveSettings(settings, deps.storage);
    toast.append(DARK_SKY_NOTICE_TEXT, { ms: DARK_SKY_TOAST_MS });
  };
  // 알림이 떠 있는 동안 무언가 열리면(대상 시트가 문장과 단추를 가리지 않게) 바로 걷는다. 알림 글이 그대로일 때만: 다른 알림이 바꿔 놓았거나
  // 뒤에 붙었으면 건드리지 않는다. 다시 알리지 않는다(darkSkyNoticeShown 은 그대로).
  // 화면이 열리면 그리기가 멈추므로 ov 구독으로, 걷기로 돌아감·첫 안내·하늘 비교·미션은 그리는 훅에서 본다(글 비교 한 번뿐인 가벼운 검사).
  const hideDarkSkyIfCovered = () => {
    if (toast.text() === DARK_SKY_NOTICE_TEXT && (exp.state().mode !== 'sky' || layerOverSky())) toast.show('');
  };
  disposers.push(ov.subscribe(hideDarkSkyIfCovered));
  disposers.push(
    scene.onBeforeRender(() => {
      hideDarkSkyIfCovered();
      tellDarkSky();
    }),
  );

  // 위 왼쪽 판과 아래 판의 높이를 알려, 지도 화면이 그 자리를 비운다.
  disposers.push(watchLayoutVars(container));

  // 한동안 입력이 없으면 조작 도구를 흐리게(작업 9의 도구가 `.idle-fade` 를 단다).
  disposers.push(startIdleFade(container));

  return {
    store,
    explorer: exp,
    controls,
    mapScreen: map,
    overlays: ov,
    observeScreen,
    menu: menuSheet,
    activityBar,
    toast,
    firstGuide,
    journal,
    records,
    journalScreen,
    sourcesScreen,
    photoViewer,
    compareScreen,
    get skyCompare() {
      return skyCompare;
    },
    missionPanel,
    get artExcludedCount() {
      return artExcludedCount();
    },
    setArtData(data) {
      artData = data;
      if (artIntent !== null) {
        artIntent = null;
        // 공통 표시 설정 길: 메뉴·장면·하늘 비교(두 쪽을 다시 찍는다)가 함께 본다
        if (data) controls.setOptions({ ...controls.options(), art: true });
        else toast.show(ART_LOAD_FAIL_TEXT);
      }
      menuSheet.refresh();
    },
    replay: (record) => replay(record),
    compareRecords: (older, newer) => compareRecords(older, newer),
    destroy() {
      for (const d of disposers.splice(0).reverse()) d();
    },
  };
}
