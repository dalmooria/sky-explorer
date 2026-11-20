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

export interface SkyLabels {
  /** 별자리 이름의 장면 방향(단위 벡터), 생성할 때 준 이름 순서대로. */
  setConstellationDirections(dirs: THREE.Vector3[]): void;
  setShowNames(show: boolean): void;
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

  let showNames = false;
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
      if (show) item.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    item.el.style.display = show ? 'block' : 'none';
  };

  return {
    setConstellationDirections(dirs) {
      dirs.forEach((d, i) => names[i]?.dir.copy(d));
    },
    setShowNames(show) {
      showNames = show;
    },
    layout(camera, width, height) {
      camera.updateMatrixWorld();
      for (const item of cardinals) place(item, camera, width, height, true);
      for (const item of names) place(item, camera, width, height, showNames);
    },
    dispose() {
      layer.remove();
    },
  };
}
