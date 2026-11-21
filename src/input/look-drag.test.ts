// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import { createExplorer } from '../explore/explorer';
import { createPointerZones } from './pointer-zones';

describe('끌어서 올려다보기', () => {
  test('고도 25에서 45까지 이어 끌면 하늘 보기로 바뀌어도 끌기가 끊기지 않는다', () => {
    const canvas = document.createElement('div');
    Object.defineProperty(canvas, 'clientWidth', { value: 1000 });
    Object.defineProperty(canvas, 'clientHeight', { value: 700 });
    const ptr = (type: string, id: number, x: number, y: number, pointerType = 'touch') => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(e, 'pointerId', { value: id });
      Object.defineProperty(e, 'pointerType', { value: pointerType });
      canvas.dispatchEvent(e);
    };
    let explorer: ReturnType<typeof createExplorer>;
    const zones = createPointerZones({ canvas, stickEnabled: () => explorer.state().mode === 'walk', onLook: (dx, dy) => explorer.look(dx, dy) });
    explorer = createExplorer({
      scene: { setCameraPose: vi.fn(), setCharacter: vi.fn(), setAdaptation: vi.fn(), onBeforeRender: () => () => {} },
      inputs: [zones],
      onEnterSky: () => zones.releaseStick(),
      viewportHeight: () => 700,
      reducedMotion: () => false,
      initial: { view: { azDeg: 180, altDeg: 25, fovDeg: 70 }, mode: 'walk', autoSkyView: true },
    });
    // 왼편에 스틱을 누른 채(가만히), 오른편에서 끌기: 10 px = 1 deg
    ptr('pointerdown', 1, 100, 400);
    ptr('pointerdown', 2, 800, 100);
    let y = 100;
    for (let i = 0; i < 20; i++) {
      y += 10;
      ptr('pointermove', 2, 800, y);
      if (i === 0) expect(explorer.state().mode).toBe('walk');
    }
    expect(explorer.state().mode).toBe('sky');
    expect(explorer.state().view.altDeg).toBeCloseTo(45);
    expect(zones.stick()).toBeNull(); // 스틱은 풀렸다
    zones.destroy();
  });
});
