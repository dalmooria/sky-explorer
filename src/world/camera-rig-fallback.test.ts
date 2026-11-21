import { expect, test, vi } from 'vitest';

// 눈 자리 말고는 어디나 아주 높은 모의 지형: 붐을 아무리 줄여도 막혀 눈 자리까지 줄어야 한다.
vi.mock('./terrain', () => ({
  HALF_M: 24,
  levelAt: () => 0,
  heightAt: (x: number, z: number) => (x === 0 && z === 0 ? 0 : 100),
}));

import { cameraPose } from './camera-rig';

test('붐이 0이 될 때까지 줄어도 카메라는 캐릭터의 눈 자리', () => {
  for (const b of [0, 0.3]) {
    const p = cameraPose({ x: 0, z: 0 }, { azDeg: 77, altDeg: 5, fovDeg: 70 }, b);
    expect(p.position[0]).toBeCloseTo(0, 9);
    expect(p.position[2]).toBeCloseTo(0, 9);
    expect(p.position[1]).toBeCloseTo(1.6, 9);
  }
});
