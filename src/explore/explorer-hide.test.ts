import { expect, test, vi } from 'vitest';
import type { CameraPose } from '../world/camera-rig';
import type { CharacterPose } from '../world/world-layer';

// 카메라가 캐릭터에 1.5 m 보다 가까우면(붐이 짧으면) 걷기 시점에서도 캐릭터를 그리지 않는다.
let boom = 7;
vi.mock('../world/camera-rig', async (importOriginal) => {
  const real = await importOriginal<typeof import('../world/camera-rig')>();
  return { ...real, cameraPose: (...a: Parameters<typeof real.cameraPose>) => ({ ...real.cameraPose(...a), boomM: boom }) };
});

import { createExplorer } from './explorer';

test('걷기 시점에서 붐이 1.5m 보다 짧으면 캐릭터를 숨기고, 길면 그린다', () => {
  let listener: (dt: number) => void = () => {};
  const chars: CharacterPose[] = [];
  const scene = {
    setCameraPose: vi.fn((_p: CameraPose) => {}),
    setCharacter: vi.fn((c: CharacterPose) => void chars.push(c)),
    setAdaptation: vi.fn(),
    onBeforeRender: vi.fn((l: (dt: number) => void) => {
      listener = l;
      return () => {};
    }),
  };
  createExplorer({
    scene,
    inputs: [{ move: () => ({ forward: 0, strafe: 0 }) }],
    viewportHeight: () => 700,
    reducedMotion: () => false,
  });
  expect(chars.at(-1)!.visible).toBe(true);
  boom = 1.4;
  listener(16);
  expect(chars.at(-1)!.visible).toBe(false);
  boom = 1.5;
  listener(16);
  expect(chars.at(-1)!.visible).toBe(true);
});
