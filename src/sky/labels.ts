import * as THREE from 'three';
import type { Horizontal } from '../astro/types';
import { UI_FONT_STACK } from '../ui/font';
import { horizontalToScene } from './orientation';

/**
 * 동·서·남·북 글자와 별자리 이름. 캔버스 위의 HTML 층에 두고 카메라 투영으로 자리를 잡는다.
 * 그리기 호출이 하나도 늘지 않는다. 글꼴은 앱과 함께 싣는 픽셀 글꼴(src/ui/font.ts)이고, 불러오지 못하면 기기의 글꼴이다.
 * 자리는 시각·장소·시선·화면 크기가 바뀔 때만 다시 계산한다.
 */

/** 이름은 그대로 두고(다른 파일이 쓴다) 값은 앱의 글꼴 목록 한 곳이다. */
export const SYSTEM_FONT = UI_FONT_STACK;

const DEG = Math.PI / 180;

/** 글자를 지평선보다 조금 위(고도 2°)에 세운다. */
const CARDINAL_ALT_DEG = 2;

/** 동·서·남·북 글자와 그 지평 좌표. */
export const CARDINAL_LABELS: readonly { text: string; h: Horizontal }[] = [
  { text: '북', h: { azDeg: 0, altDeg: CARDINAL_ALT_DEG } },
  { text: '동', h: { azDeg: 90, altDeg: CARDINAL_ALT_DEG } },
  { text: '남', h: { azDeg: 180, altDeg: CARDINAL_ALT_DEG } },
  { text: '서', h: { azDeg: 270, altDeg: CARDINAL_ALT_DEG } },
];
/** 별자리 이름은 중심이 지평선 위 이 높이(사인 값, 약 3°)보다 높을 때만 보인다. */
const NAME_MIN_UP = 0.05;
/** 화면 밖으로 이만큼(CSS px)까지 나간 글자는 그대로 둔다(가장자리에서 반쯤 보이게). */
const MARGIN_X = 100;
const MARGIN_Y = 50;

/** 글자의 모양. 살아 있는 이름표(HTML)와 정지 화면(2D 캔버스)이 같은 값을 쓴다. */
export const LABEL_STYLE = {
  cardinal: { fontPx: 18, fontWeight: '700', color: 'rgba(255, 222, 160, 0.92)' },
  constellation: { fontPx: 13, fontWeight: '400', color: 'rgba(170, 196, 255, 0.85)' },
  shadowBlurPx: 4,
  shadowColor: '#000',
} as const;

export interface LabelSpot {
  text: string;
  x: number;
  y: number;
  kind: 'cardinal' | 'constellation';
}

/**
 * 살아 있는 이름표와 같은 규칙으로 자리만 계산한다(DOM 을 건드리지 않는다).
 * project 는 지평 좌표를 화면 자리(CSS px)로: 카메라 뒤면 null, 화면 밖이어도 자르지 않는다.
 * 별자리 이름은 중심이 지평선 위 약 3°보다 높을 때만, 모든 글자는 화면 가장자리 밖 100×50 px 안에 들 때만 남긴다.
 */
export function labelSpots(
  project: (h: Horizontal) => { x: number; y: number } | null,
  items: { text: string; h: Horizontal; kind: LabelSpot['kind'] }[],
  size: { width: number; height: number },
): LabelSpot[] {
  const spots: LabelSpot[] = [];
  for (const item of items) {
    const minUp = item.kind === 'constellation' ? NAME_MIN_UP : -1;
    if (Math.sin(item.h.altDeg * DEG) < minUp) continue;
    const p = project(item.h);
    if (!p) continue;
    const { x, y } = p;
    if (!(x > -MARGIN_X && x < size.width + MARGIN_X && y > -MARGIN_Y && y < size.height + MARGIN_Y)) continue;
    spots.push({ text: item.text, x, y, kind: item.kind });
  }
  return spots;
}

/** 카메라(원점)로 지평 좌표를 화면 자리(CSS px)로 옮기는 함수. 카메라 뒤면 null, 화면 밖은 자르지 않는다. */
export function cameraProjector(
  camera: THREE.Camera,
  width: number,
  height: number,
): (h: Horizontal) => { x: number; y: number } | null {
  camera.updateMatrixWorld();
  const tmp = new THREE.Vector3();
  return (h) => {
    tmp.set(...horizontalToScene(h)).applyMatrix4(camera.matrixWorldInverse);
    if (!(tmp.z < 0)) return null; // 카메라 뒤
    tmp.set(...horizontalToScene(h)).project(camera);
    return { x: ((tmp.x + 1) / 2) * width, y: ((1 - tmp.y) / 2) * height };
  };
}

/** 장면 방향(단위 벡터)을 지평 좌표로(horizontalToScene 의 역). */
export function sceneToHorizontal(v: { x: number; y: number; z: number }): Horizontal {
  const altDeg = Math.asin(Math.max(-1, Math.min(1, v.y))) / DEG;
  const azDeg = ((Math.atan2(v.x, -v.z) / DEG) + 360) % 360;
  return { azDeg, altDeg };
}

interface Item {
  el: HTMLElement;
  text: string;
  kind: LabelSpot['kind'];
  h: Horizontal;
  /** 마지막으로 쓴 transform·display 글(값이 같으면 다시 쓰지 않는다). 문서에서 읽어 견주지 않는다: 브라우저는 읽을 때 글을 고쳐 쓴다. */
  transform: string | null;
  display: string | null;
}

/** 화면(뷰포트) 좌표의 사각형. DOMRect 와 같은 모양이지만 조절 화면 모듈을 알 필요가 없다. */
export interface OccluderRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SkyLabels {
  /**
   * 조절 판처럼 하늘을 가리는 사각형. 중심이 이 안에 드는 글자는 숨긴다(판이 반투명해 글자가 비쳐 보이지 않게).
   * 사각형은 자리가 바뀔 때만 다시 넘긴다. 다음 `layout` 부터 반영된다. 빈 배열이면 모두 푼다.
   */
  setOccluders(rects: readonly OccluderRect[]): void;
  /** 별자리 이름의 장면 방향(단위 벡터), 생성할 때 준 이름 순서대로. */
  setConstellationDirections(dirs: THREE.Vector3[]): void;
  setShowNames(show: boolean): void;
  /** 별자리 이름의 세기 0~1(별자리 선과 같은 값). 0이면 이름을 숨긴다. 방위 글자는 늘 보인다. */
  setNameGain(gain: number): void;
  layout(camera: THREE.Camera, width: number, height: number): void;
  dispose(): void;
}

function makeLabel(text: string, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const el = document.createElement('div');
  el.textContent = text;
  Object.assign(el.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    whiteSpace: 'nowrap',
    fontFamily: SYSTEM_FONT,
    textShadow: '0 0 4px #000',
    willChange: 'transform',
    ...style,
  });
  return el;
}

export function createSkyLabels(host: HTMLElement | null, constellationNames: string[]): SkyLabels {
  const layer = document.createElement('div');
  layer.className = 'sky-labels';
  Object.assign(layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
  host?.appendChild(layer);

  const style = (kind: LabelSpot['kind']): Partial<CSSStyleDeclaration> => {
    const s = LABEL_STYLE[kind];
    // 별자리 이름의 굵기는 예전처럼 정하지 않고 물려받는다(400 은 캔버스 글자에만 쓴다).
    return kind === 'cardinal' ? { fontSize: `${s.fontPx}px`, fontWeight: s.fontWeight, color: s.color } : { fontSize: `${s.fontPx}px`, color: s.color };
  };
  const cardinals: Item[] = CARDINAL_LABELS.map((c) => {
    const el = makeLabel(c.text, style('cardinal'));
    layer.appendChild(el);
    return { el, text: c.text, kind: 'cardinal', h: c.h, transform: null, display: null };
  });
  const names: Item[] = constellationNames.map((text) => {
    const el = makeLabel(text, style('constellation'));
    layer.appendChild(el);
    return { el, text, kind: 'constellation', h: { azDeg: 0, altDeg: -90 }, transform: null, display: null };
  });

  let occluders: OccluderRect[] = [];
  let showNames = false;
  let nameGain = 1;
  /** 이름에 마지막으로 쓴 opacity 글. 세기가 그대로면(밤 내내 1) 프레임마다 88개를 다시 쓰지 않는다. */
  let nameOpacity: string | null = null;

  const place = (
    item: Item,
    project: (h: Horizontal) => { x: number; y: number } | null,
    size: { width: number; height: number },
    visible: boolean,
  ) => {
    // 자리와 화면 안팎은 labelSpots 한 곳의 규칙을 따른다. 가리개는 살아 있는 화면에만 있다.
    const spot = visible ? labelSpots(project, [item], size)[0] : undefined;
    let show = spot !== undefined;
    if (spot) {
      const { x, y } = spot;
      show = !occluders.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      if (show) {
        const transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
        if (transform !== item.transform) item.el.style.transform = item.transform = transform;
      }
    }
    const display = show ? 'block' : 'none';
    if (display !== item.display) item.el.style.display = item.display = display;
  };

  return {
    setOccluders(rects) {
      // 이름표 층 기준 좌표로 바꾼다(층은 화면 전체를 덮지만 어긋나도 맞도록).
      const o = layer.getBoundingClientRect();
      occluders = rects.map((r) => ({ left: r.left - o.left, right: r.right - o.left, top: r.top - o.top, bottom: r.bottom - o.top }));
    },
    setConstellationDirections(dirs) {
      dirs.forEach((d, i) => {
        if (names[i]) names[i].h = sceneToHorizontal(d);
      });
    },
    setShowNames(show) {
      showNames = show;
    },
    setNameGain(gain) {
      nameGain = Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 0;
      const opacity = nameGain >= 1 ? '' : nameGain.toFixed(3);
      if (opacity === nameOpacity) return;
      nameOpacity = opacity;
      for (const item of names) item.el.style.opacity = opacity;
    },
    layout(camera, width, height) {
      const project = cameraProjector(camera, width, height);
      const size = { width, height };
      for (const item of cardinals) place(item, project, size, true);
      for (const item of names) place(item, project, size, showNames && nameGain > 0);
    },
    dispose() {
      layer.remove();
    },
  };
}
