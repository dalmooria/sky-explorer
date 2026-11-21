import { loadSkyData } from './data/load';
import { QUALITY_SETTINGS, qualityFromSearch } from './sky/quality';
import { DEFAULT_SKY_OPTIONS } from './sky/sky-options';
import { SkyScene, type View } from './sky/sky-scene';
import { createExplorer, type Explorer } from './explore/explorer';
import { createKeyboardInput } from './input/keyboard';
import { createPointerZones } from './input/pointer-zones';
import { loadSettings, saveSettings } from './state/settings';
import { createExploreHud } from './ui/explore-hud';
import './ui/explore-hud.css';
import { createConditionStore, type ConditionStore, initialConditions } from './state/conditions';
import { loadLastPlace, saveLastPlace } from './state/last-place';
import { createControls } from './ui/controls';
import './ui/controls.css';
import { watchLayoutVars } from './ui/layout-vars';
import { createMapScreen } from './ui/map-screen';
import './ui/map-screen.css';
import { PLACES } from './data/places';
import { createDebugOverlay } from './ui/debug-overlay';
import { startIdleFade } from './ui/idle-fade';
import { watchPanelRects } from './ui/panel-rects';
import { loadWithRetry, runStartup, showMessage } from './ui/load-error';

declare global {
  interface Window {
    /** `?debug=1` 에서만: 자동 브라우저 시험용. */
    __sky?: {
      scene: SkyScene;
      stats: () => ReturnType<SkyScene['stats']>;
      store: ConditionStore;
      explorer: Explorer;
    };
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#sky')!;
const debug = new URLSearchParams(window.location.search).get('debug') === '1';
// `?quality=low`: 빛무리 반지름 절반, 픽셀 비율 상한 1.5. 별의 개수는 같다.
const quality = qualityFromSearch(window.location.search);
const maxPixelRatio = QUALITY_SETTINGS[quality].maxPixelRatio;

/** "내 위치" 버튼. 작업 11이 위치 묻기 대화상자를 여기에 채운다. */
function requestMyLocation(): void {
  // TODO(작업 11): 대화상자와 위치 받기를 여기서 시작한다.
}

async function start(): Promise<void> {
  const data = await loadWithRetry(document.body, () => loadSkyData());

  let scene: SkyScene;
  try {
    scene = new SkyScene(canvas, data, { quality });
  } catch (err) {
    console.error(err);
    showMessage(document.body, '이 기기에서는 밤하늘을 그릴 수 없어. 다른 브라우저로 열어 볼까?');
    return;
  }

  // 마지막으로 본 도시(없으면 서울)의 오늘 현지 21:00
  const store = createConditionStore(initialConditions(new Date(), loadLastPlace()));
  let lastPlaceId = store.get().place.id;
  let explorer: Explorer | null = null;
  store.subscribe((c) => {
    scene.update(c.place, c.instant);
    if (c.place.id !== lastPlaceId) {
      lastPlaceId = c.place.id;
      saveLastPlace(c.place);
      explorer?.resetWalker();
    }
  });
  scene.update(store.get().place, store.get().instant);
  scene.setOptions({ ...DEFAULT_SKY_OPTIONS });

  // 시작: 걷기 시점, 관측 터 가운데에서 남쪽을 본다(P6).
  const initialView: View = { azDeg: 180, altDeg: 0, fovDeg: 70 };
  let mapScreen: ReturnType<typeof createMapScreen> | null = null;
  const controls = createControls({
    container: document.body,
    store,
    scene,
    initialView,
    onToggleMap: () => (mapScreen?.isOpen() ? mapScreen.close() : mapScreen?.open()),
    mapOpen: () => mapScreen?.isOpen() ?? false,
  });

  // 조절 판에 비쳐 보이지 않게, 판 안에 든 방위 글자·별자리 이름은 숨긴다. 판의 자리가 바뀔 때만 다시 잰다.
  watchPanelRects(document.body, (rects) => scene.setLabelOccluders(rects));

  // 그리기 크기와 이름표 자리는 캔버스가 화면에서 실제로 차지하는 크기(CSS) 하나만 따른다.
  // innerHeight 는 iOS Safari 에서 캔버스의 CSS 높이와 다를 수 있다.
  const resize = () => {
    scene.resize(canvas.clientWidth, canvas.clientHeight, Math.min(window.devicePixelRatio || 1, maxPixelRatio));
  };
  resize();
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(canvas);
  window.addEventListener('orientationchange', () => {
    resize();
    // 일부 기기는 회전 직후 크기를 늦게 알려 준다.
    window.setTimeout(resize, 300);
  });

  // 걷기와 시점: 키보드·스틱은 이동, 끌기는 둘러보기. 시선과 카메라는 explorer 가 정한다.
  const settings = loadSettings();
  const keyboard = createKeyboardInput(window);
  const zones = createPointerZones({
    canvas,
    stickEnabled: () => explorer?.state().mode === 'walk',
    onLook: (dx, dy) => explorer?.look(dx, dy),
  });
  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const touchQuery = window.matchMedia?.('(pointer: coarse)');
  const exp = createExplorer({
    scene,
    inputs: [keyboard, zones],
    onEnterSky: () => zones.releaseStick(),
    viewportHeight: () => canvas.clientHeight,
    reducedMotion: () => reducedQuery?.matches ?? false,
    initial: { view: initialView, mode: 'walk', autoSkyView: settings.autoSkyView },
  });
  explorer = exp;
  exp.onView((v) => controls.setView(v));
  createExploreHud({
    container: document.body,
    explorer: exp,
    zones,
    settings,
    onSettings: (s) => saveSettings(s),
    touch: touchQuery?.matches ?? false,
  });

  // 세계 지도(P12): 열려 있는 동안 3D 그리기와 걷기·시점 입력을 멈춘다.
  mapScreen = createMapScreen({
    container: document.body,
    store,
    places: PLACES,
    onMyLocation: requestMyLocation,
    onTravel: (place) => {
      controls.stopPlayback(); // P18
      store.setPlace(place);
    },
    onOpenChange: (open) => {
      scene.setRendering(!open);
      keyboard.setEnabled(!open);
      zones.setEnabled(!open);
      controls.syncMap();
      if (!open) document.querySelector<HTMLElement>('.ctl-place')?.focus();
    },
  });
  // 위 왼쪽 판과 아래 판의 높이를 알려, 지도 화면이 그 자리를 비운다.
  watchLayoutVars(document.body);

  // 한동안 입력이 없으면 조작 도구를 흐리게(작업 9의 도구가 `.idle-fade` 를 단다).
  startIdleFade(document.body);

  if (debug) {
    createDebugOverlay(document.body, canvas, scene);
    window.__sky = { scene, stats: () => scene.stats(), store, explorer: exp };
  }
}

void runStartup(document.body, start);
