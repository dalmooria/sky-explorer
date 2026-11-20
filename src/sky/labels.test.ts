// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createSkyLabels, type SkyLabels } from './labels';
import { orientCamera } from './orientation';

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
