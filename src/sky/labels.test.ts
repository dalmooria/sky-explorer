// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cameraProjector, createSkyLabels, labelSpots, type SkyLabels } from './labels';
import { horizontalToScene, orientCamera } from './orientation';

const W = 800;
const H = 400;
let host: HTMLElement;
let labels: SkyLabels;
let camera: THREE.PerspectiveCamera;

const south = () => [...host.querySelectorAll<HTMLElement>('.sky-labels > div')].find((el) => el.textContent === '남')!;
/** 라벨의 화면 위치(translate 값). */
const pos = (el: HTMLElement) => {
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(el.style.transform)!;
  return { x: Number(m[1]), y: Number(m[2]) };
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  labels = createSkyLabels(host, ['오리온자리']);
  camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 10);
  orientCamera(camera, { azDeg: 180, altDeg: 10, fovDeg: 70 });
  labels.layout(camera, W, H);
});
afterEach(() => {
  labels.dispose();
  host.remove();
});

describe('label occluders', () => {
  test('a label whose centre is inside an occluder is hidden, outside is shown', () => {
    const { x, y } = pos(south());
    expect(south().style.display).toBe('block');
    labels.setOccluders([{ left: x - 10, top: y - 10, right: x + 10, bottom: y + 10 }]);
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('none');
    labels.setOccluders([{ left: x + 50, top: y - 10, right: x + 90, bottom: y + 10 }]);
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('block');
  });

  test('clearing the occluders shows the label again', () => {
    const { x, y } = pos(south());
    labels.setOccluders([{ left: x - 10, top: y - 10, right: x + 10, bottom: y + 10 }]);
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('none');
    labels.setOccluders([]);
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('block');
  });

  test('the label reappears when the view moves it out of the occluder', () => {
    const { x, y } = pos(south());
    labels.setOccluders([{ left: x - 10, top: y - 10, right: x + 10, bottom: y + 10 }]);
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('none');
    orientCamera(camera, { azDeg: 180, altDeg: 30, fovDeg: 70 });
    labels.layout(camera, W, H);
    expect(south().style.display).toBe('block');
  });
});

describe('labelSpots (the one placement rule)', () => {
  const items = () => [...host.querySelectorAll<HTMLElement>('.sky-labels > div')];
  const nameDir = (azDeg: number, altDeg: number) => new THREE.Vector3(...horizontalToScene({ azDeg, altDeg }));

  test('gives the same spots as the live labels for the same input, and does not touch the DOM', () => {
    const cases = [
      { view: { azDeg: 180, altDeg: 10, fovDeg: 70 }, name: { azDeg: 170, altDeg: 20 } },
      { view: { azDeg: 100, altDeg: 30, fovDeg: 50 }, name: { azDeg: 140, altDeg: 25 } }, // 이름이 화면 가장자리 밖 여유 안
      { view: { azDeg: 0, altDeg: 60, fovDeg: 90 }, name: { azDeg: 180, altDeg: 2 } }, // 이름이 너무 낮다
    ];
    for (const c of cases) {
      orientCamera(camera, c.view);
      labels.setShowNames(true);
      labels.setConstellationDirections([nameDir(c.name.azDeg, c.name.altDeg)]);
      labels.layout(camera, W, H);
      const live = items()
        .filter((el) => el.style.display !== 'none')
        .map((el) => ({ text: el.textContent, ...pos(el) }));
      const before = host.innerHTML;
      const spots = labelSpots(
        cameraProjector(camera, W, H),
        [
          { text: '북', h: { azDeg: 0, altDeg: 2 }, kind: 'cardinal' },
          { text: '동', h: { azDeg: 90, altDeg: 2 }, kind: 'cardinal' },
          { text: '남', h: { azDeg: 180, altDeg: 2 }, kind: 'cardinal' },
          { text: '서', h: { azDeg: 270, altDeg: 2 }, kind: 'cardinal' },
          { text: '오리온자리', h: c.name, kind: 'constellation' },
        ],
        { width: W, height: H },
      );
      expect(host.innerHTML).toBe(before);
      expect(spots.map((s) => ({ text: s.text, x: Number(s.x.toFixed(1)), y: Number(s.y.toFixed(1)) }))).toEqual(live);
    }
  });

  test('keeps spots just outside the edge, drops far ones, behind the camera, and names below about 3 degrees', () => {
    const project = (h: { azDeg: number; altDeg: number }) => (h.azDeg < 0 ? null : { x: h.azDeg, y: 100 });
    const spots = labelSpots(
      project,
      [
        { text: 'a', h: { azDeg: W + 99, altDeg: 10 }, kind: 'cardinal' },
        { text: 'b', h: { azDeg: W + 101, altDeg: 10 }, kind: 'cardinal' },
        { text: 'c', h: { azDeg: -1, altDeg: 10 }, kind: 'cardinal' },
        { text: 'd', h: { azDeg: 10, altDeg: 2 }, kind: 'constellation' },
        { text: 'e', h: { azDeg: 10, altDeg: 2 }, kind: 'cardinal' },
        { text: 'f', h: { azDeg: 10, altDeg: 4 }, kind: 'constellation' },
      ],
      { width: W, height: H },
    );
    expect(spots.map((s) => s.text)).toEqual(['a', 'e', 'f']);
  });
});
