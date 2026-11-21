import { expect, test, vi } from 'vitest';

// 눈 자리만 지형인 모의 지형: 붐을 아무리 줄여도 지형 밖이라 마지막 보루(눈 자리)로 돌아와야 한다.
vi.mock('./terrain', () => ({
  HALF_M: 24,
  levelAt: (x: number, z: number) => (Math.abs(x) < 0.05 && Math.abs(z) < 0.05 ? 0 : -1),
  heightAt: () => 0,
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
