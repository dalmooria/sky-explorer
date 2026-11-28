import { createApp } from './app';
import { starHorizontal } from './astro/stars';
import { loadArtData, loadSkyData } from './data/load';
import { QUALITY_SETTINGS, qualityFromSearch } from './sky/quality';
import { SkyScene } from './sky/sky-scene';
import './ui/explore-hud.css';
import './ui/controls.css';
import './ui/map-screen.css';
import './ui/target-sheet.css';
import './ui/info-sheet.css';
import './ui/target-list.css';
import './ui/equipment-bag.css';
import './ui/observe-screen.css';
import './ui/menu-sheet.css';
import './ui/activity-bar.css';
import './ui/toast.css';
import './ui/journal-screen.css';
import './ui/sources-screen.css';
import './ui/compare-screen.css';
import './ui/sky-compare.css';
import './ui/mission-panel.css';
import './ui/first-guide.css';
import './ui/photo-viewer.css';
import { createDebugOverlay, installDebugHook, type DebugHooks } from './ui/debug-overlay';
import { retakeStillWhenFontLoads } from './ui/font';
import { loadWithRetry, runStartup, showMessage } from './ui/load-error';

declare global {
  interface Window {
    /** `?debug=1` 에서만: 자동 브라우저 시험용. */
    __sky?: DebugHooks;
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#sky')!;
const debug = new URLSearchParams(window.location.search).get('debug') === '1';
// `?quality=low`: 빛무리 반지름 절반, 픽셀 비율 상한 1.5. 별의 개수는 같다.
const quality = qualityFromSearch(window.location.search);
const maxPixelRatio = QUALITY_SETTINGS[quality].maxPixelRatio;

async function start(): Promise<void> {
  // 별자리 그림의 정렬 자료는 별 자료와 따로, 함께 출발한다. 실패하면 null(콘솔에 한 번)이고 앱은 그대로 뜬다.
  const artPending = loadArtData();
  const data = await loadWithRetry(document.body, () => loadSkyData());

  let scene: SkyScene;
  try {
    scene = new SkyScene(canvas, data, { quality });
  } catch (err) {
    console.error(err);
    showMessage(document.body, '이 기기에서는 밤하늘을 그릴 수 없어. 다른 브라우저로 열어 볼까?');
    return;
  }

  // 정렬 자료를 기다리지 않고 앱을 띄운다. 오는 동안에는 "별자리 그림"을 켤 수 없다고 알리고, 오면(또는 실패하면) 장면과 앱에 알린다.
  const app = createApp({ scene, canvas, maxPixelRatio, skyStars: data.stars, sky: data, art: 'loading' });
  void artPending.then((art) => {
    scene.setArtData(art);
    app.setArtData(art);
  });

  // 글꼴이 오면 정지 화면의 이름표를 한 번 다시 찍는다(비교 중일 때만, 100ms 규칙 안에서).
  if (app.skyCompare) retakeStillWhenFontLoads(document.fonts, app.skyCompare);

  if (debug) createDebugOverlay(document.body, canvas, scene, app.explorer);
  installDebugHook(window, debug, { scene, store: app.store, explorer: app.explorer, activityBar: app.activityBar, toast: app.toast, ...(app.skyCompare ? { skyCompare: app.skyCompare } : {}),
    starScreen: (name) => {
      const id = [...data.names].find(([, n]) => n === name)?.[0];
      const star = data.stars.find((s) => s.id === id);
      if (!star) return null;
      const { place, instant } = app.store.get();
      return scene.projectUnclipped(starHorizontal(star, place, instant));
    },
    starScreenByHip: (hip) => {
      const star = data.byHip.get(hip);
      if (!star) return null;
      const { place, instant } = app.store.get();
      return scene.projectUnclipped(starHorizontal(star, place, instant));
    },
    art: () => scene.artState(),
    artScreen: (iau) => scene.artAnchorsScreen(iau),
  });
}

void runStartup(document.body, start);
