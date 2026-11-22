import type { Explorer, ExplorerState } from '../explore/explorer';
import type { SkyScene } from '../sky/sky-scene';
import type { ConditionStore } from '../state/conditions';
import { SYSTEM_FONT } from '../sky/labels';
import type { ActivityBar } from './activity-bar';
import type { SkyCompare } from './sky-compare';
import type { Toast } from './toast';
import './debug-overlay.css';

/** 시점(walk/sky)과 캐릭터 좌표(미터, 소수 첫째 자리). */
export function formatExplorerLine(s: ExplorerState): string {
  return `시점 ${s.mode} · x ${s.walker.x.toFixed(1)} z ${s.walker.z.toFixed(1)}`;
}

/** `?debug=1` 에서만 자동 브라우저 시험용 `window.__sky` 를 단다. 아니면 아무것도 하지 않는다. */
export interface DebugHookParts {
  scene: SkyScene;
  store: ConditionStore;
  explorer: Explorer;
  /** 있으면 시험이 활동 막대와 알림을 직접 만져 볼 수 있다. */
  activityBar?: ActivityBar;
  toast?: Toast;
  /** 이름이 같은 별의 지금 화면 자리(앱이 쓰는 별 계산과 투영 그대로). */
  starScreen?: (name: string) => { x: number; y: number } | null;
  /** 하늘 비교(작업 16)의 상태. */
  skyCompare?: SkyCompare;
  /** HIP 번호로 찾은 별의 지금 화면 자리(starScreen 과 같은 계산). */
  starScreenByHip?: (hip: number) => { x: number; y: number } | null;
  /** 별자리 그림 층의 상태. */
  art?: () => ArtDebugState;
  /** 그 그림의 세 정렬 별을 그림의 행렬로 계산한 화면 자리(CSS px). */
  artScreen?: (iau: string) => { anchors: { hip: number; x: number; y: number }[] } | null;
}

export interface ArtDebugState {
  on: boolean;
  wanted: string[];
  drawn: string[];
  bytes: number;
  pinned: string[];
}

export function installDebugHook(win: { __sky?: DebugHooks }, debug: boolean, parts: DebugHookParts): void {
  if (!debug) return;
  win.__sky = { scene: parts.scene, stats: () => parts.scene.stats(), store: parts.store, explorer: parts.explorer, activityBar: parts.activityBar, toast: parts.toast, ...(parts.starScreen ? { starScreen: parts.starScreen } : {}), ...(parts.skyCompare ? { skyCompare: parts.skyCompare } : {}), ...(parts.starScreenByHip ? { starScreenByHip: parts.starScreenByHip } : {}), ...(parts.art ? { art: parts.art } : {}), ...(parts.artScreen ? { artScreen: parts.artScreen } : {}) };
}

export interface DebugHooks {
  scene: SkyScene;
  stats: () => ReturnType<SkyScene['stats']>;
  store: ConditionStore;
  explorer: Explorer;
  activityBar?: ActivityBar;
  toast?: Toast;
  starScreen?: (name: string) => { x: number; y: number } | null;
  /** 하늘 비교(작업 16)의 상태. */
  skyCompare?: SkyCompare;
  starScreenByHip?: (hip: number) => { x: number; y: number } | null;
  art?: () => ArtDebugState;
  artScreen?: (iau: string) => { anchors: { hip: number; x: number; y: number }[] } | null;
}

/**
 * `?debug=1` 전용 화면 구석 표시: 프레임 수, 그리기 호출 수, 삼각형 수, 점 크기 상한,
 * 그리고 WEBGL_lose_context 로 컨텍스트를 잃게 했다가 되살리는 버튼.
 */
export function createDebugOverlay(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  scene: SkyScene,
  explorer?: Explorer,
): () => void {
  // three 가 만든 것과 같은 컨텍스트가 돌아온다. 확장은 잃기 전에 한 번만 얻어 둔다.
  const gl = canvas.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_lose_context') ?? null;

  const box = document.createElement('div');
  box.className = 'debug-overlay';
  // 자리는 debug-overlay.css 에서 정한다. 조절 판(z-index 5)과 열린 목록(6)보다 아래에 그려 아무것도 가리지 않는다.
  Object.assign(box.style, {
    position: 'absolute',
    padding: '8px',
    background: 'rgba(0, 0, 0, 0.6)',
    color: '#9fe8a8',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '12px',
    lineHeight: '1.5',
    borderRadius: '6px',
    zIndex: '4',
  });
  const text = document.createElement('pre');
  text.style.margin = '0 0 6px';
  text.style.whiteSpace = 'pre-wrap';
  text.style.font = 'inherit';

  const makeButton = (label: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    Object.assign(b.style, { minWidth: '44px', minHeight: '44px', fontFamily: SYSTEM_FONT, fontSize: '14px' });
    return b;
  };
  const lose = makeButton('컨텍스트 잃기');
  const restore = makeButton('컨텍스트 되살리기');
  let lost = false;
  const sync = () => {
    lose.disabled = !ext || lost;
    restore.disabled = !ext || !lost;
  };
  lose.addEventListener('click', () => ext && !lost && ext.loseContext());
  restore.addEventListener('click', () => ext && lost && ext.restoreContext());
  const onLost = () => {
    lost = true;
    sync();
  };
  const onRestored = () => {
    lost = false;
    sync();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  sync();

  const buttons = document.createElement('div');
  buttons.className = 'debug-overlay-buttons';
  buttons.append(lose, restore);
  box.append(text, buttons);
  container.appendChild(box);

  // 도시·날짜 목록이 열려 있는 동안에는 겹치는 자리에서 눌림을 가로채지 않게 감춘다.
  const syncVisibility = () => {
    box.style.display = container.querySelector('.ctl-top-left.is-open') ? 'none' : '';
  };
  const observer = new MutationObserver(syncVisibility);
  observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  syncVisibility();

  const refresh = () => {
    const s = scene.stats();
    // 화면(관측, 도감, 지도…)이 3D 를 덮어 그리기를 멈췄으면 그렇다고 쓰고, 남은 수는 마지막으로 그린 프레임의 것이라고 밝힌다.
    const frameLines = s.paused
      ? ['3D 그리기 멈춤', `마지막으로 그린 프레임: 호출 ${s.lastRendered.drawCalls} · 삼각형 ${s.lastRendered.triangles.toLocaleString('en-US')}`]
      : [`fps ${s.fps.toFixed(1)} · 호출 ${s.drawCalls}`, `삼각형 ${s.triangles.toLocaleString('en-US')}`];
    text.textContent = [
      ...frameLines,
      `점 크기 상한 ${scene.maxPointSize()}px${lost ? ' · 컨텍스트 잃음' : ''}`,
      ...(explorer ? [formatExplorerLine(explorer.state())] : []),
    ].join('\n');
  };
  refresh();
  const timer = window.setInterval(refresh, 500);

  return () => {
    window.clearInterval(timer);
    observer.disconnect();
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    box.remove();
  };
}
