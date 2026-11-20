import * as THREE from 'three';
import { horizontalToScene } from './orientation';

/**
 * 동·서·남·북 글자와 별자리 이름. 캔버스 위의 HTML 층에 두고 카메라 투영으로 자리를 잡는다.
 * 그리기 호출이 하나도 늘지 않고, 외부 글꼴 없이 기기의 글꼴로 한글을 쓴다.
 * 자리는 시각·장소·시선·화면 크기가 바뀔 때만 다시 계산한다.
 */

export const SYSTEM_FONT =
  'system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

const CARDINALS: { text: string; azDeg: number }[] = [
  { text: '북', azDeg: 0 },
  { text: '동', azDeg: 90 },
  { text: '남', azDeg: 180 },
  { text: '서', azDeg: 270 },
];

/** 글자를 지평선보다 조금 위(고도 2°)에 세운다. */
const CARDINAL_ALT_DEG = 2;
/** 별자리 이름은 중심이 지평선 위 이 높이(사인 값, 약 3°)보다 높을 때만 보인다. */
const NAME_MIN_UP = 0.05;

interface Item {
  el: HTMLElement;
  dir: THREE.Vector3;
  minUp: number;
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

  const cardinals: Item[] = CARDINALS.map((c) => {
    const el = makeLabel(c.text, { fontSize: '18px', fontWeight: '700', color: 'rgba(255, 222, 160, 0.92)' });
    layer.appendChild(el);
    return { el, dir: new THREE.Vector3(...horizontalToScene({ azDeg: c.azDeg, altDeg: CARDINAL_ALT_DEG })), minUp: -1 };
  });
  const names: Item[] = constellationNames.map((text) => {
    const el = makeLabel(text, { fontSize: '13px', color: 'rgba(170, 196, 255, 0.85)' });
    layer.appendChild(el);
    return { el, dir: new THREE.Vector3(0, -1, 0), minUp: NAME_MIN_UP };
  });

  let occluders: OccluderRect[] = [];
  let showNames = false;
  let nameGain = 1;
  const tmp = new THREE.Vector3();

  const place = (item: Item, camera: THREE.Camera, width: number, height: number, visible: boolean) => {
    let show = visible && item.dir.y >= item.minUp;
    if (show) {
      tmp.copy(item.dir).applyMatrix4(camera.matrixWorldInverse);
      show = tmp.z < 0; // 카메라 앞
    }
    if (show) {
      tmp.copy(item.dir).project(camera);
      const x = ((tmp.x + 1) / 2) * width;
      const y = ((1 - tmp.y) / 2) * height;
      show = x > -100 && x < width + 100 && y > -50 && y < height + 50;
      if (show) show = !occluders.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      if (show) item.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    item.el.style.display = show ? 'block' : 'none';
  };

  return {
    setOccluders(rects) {
      // 이름표 층 기준 좌표로 바꾼다(층은 화면 전체를 덮지만 어긋나도 맞도록).
      const o = layer.getBoundingClientRect();
      occluders = rects.map((r) => ({ left: r.left - o.left, right: r.right - o.left, top: r.top - o.top, bottom: r.bottom - o.top }));
    },
    setConstellationDirections(dirs) {
      dirs.forEach((d, i) => names[i]?.dir.copy(d));
    },
    setShowNames(show) {
      showNames = show;
    },
    setNameGain(gain) {
      nameGain = Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 0;
      const opacity = nameGain >= 1 ? '' : nameGain.toFixed(3);
      for (const item of names) item.el.style.opacity = opacity;
    },
    layout(camera, width, height) {
      camera.updateMatrixWorld();
      for (const item of cardinals) place(item, camera, width, height, true);
      for (const item of names) place(item, camera, width, height, showNames && nameGain > 0);
    },
    dispose() {
      layer.remove();
    },
  };
}
