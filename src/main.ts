import { loadSkyData } from './data/load';
import { QUALITY_SETTINGS, qualityFromSearch } from './sky/quality';
import { DEFAULT_SKY_OPTIONS } from './sky/sky-options';
import { SkyScene, type View } from './sky/sky-scene';
import { createConditionStore, type ConditionStore, initialConditions } from './state/conditions';
import { loadLastPlace, saveLastPlace } from './state/last-place';
import { createControls } from './ui/controls';
import './ui/controls.css';
import { createDebugOverlay } from './ui/debug-overlay';
import { startIdleFade } from './ui/idle-fade';
import { watchPanelRects } from './ui/panel-rects';
import { loadWithRetry, runStartup, showMessage } from './ui/load-error';

declare global {
  interface Window {
    /** `?debug=1` 에서만: 자동 브라우저 시험용. */
    __sky?: { scene: SkyScene; stats: () => ReturnType<SkyScene['stats']>; store: ConditionStore };
  }
}

const MIN_ALT_DEG = -10;
const MAX_ALT_DEG = 90;

const canvas = document.querySelector<HTMLCanvasElement>('#sky')!;
const debug = new URLSearchParams(window.location.search).get('debug') === '1';
// `?quality=low`: 빛무리 반지름 절반, 픽셀 비율 상한 1.5. 별의 개수는 같다.
const quality = qualityFromSearch(window.location.search);
const maxPixelRatio = QUALITY_SETTINGS[quality].maxPixelRatio;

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
  store.subscribe((c) => {
    scene.update(c.place, c.instant);
    if (c.place.id !== lastPlaceId) {
      lastPlaceId = c.place.id;
      saveLastPlace(c.place);
    }
  });
  scene.update(store.get().place, store.get().instant);
  scene.setOptions({ ...DEFAULT_SKY_OPTIONS });

  let view: View = { azDeg: 180, altDeg: 35, fovDeg: 70 };
  scene.setView(view);
  const controls = createControls({ container: document.body, store, scene, initialView: view });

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

  // 끌어서 둘러보기: 마우스와 터치 모두 포인터 이벤트로. 손가락 하나만 따른다.
  let dragId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (dragId !== null) return;
    dragId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    const degPerPx = view.fovDeg / Math.max(1, canvas.clientHeight);
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    // 하늘을 손으로 잡아 끄는 느낌: 오른쪽으로 끌면 왼쪽(방위가 작은 쪽)을 보게 된다.
    view = {
      ...view,
      azDeg: (((view.azDeg - dx * degPerPx) % 360) + 360) % 360,
      altDeg: Math.min(MAX_ALT_DEG, Math.max(MIN_ALT_DEG, view.altDeg + dy * degPerPx)),
    };
    scene.setView(view);
    controls.setView(view);
  });
  const endDrag = (e: PointerEvent) => {
    if (e.pointerId === dragId) dragId = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  // 한동안 입력이 없으면 조작 도구를 흐리게(작업 9의 도구가 `.idle-fade` 를 단다).
  startIdleFade(document.body);

  if (debug) {
    createDebugOverlay(document.body, canvas, scene);
    window.__sky = { scene, stats: () => scene.stats(), store };
  }
}

void runStartup(document.body, start);
