import { describe, expect, test, vi } from 'vitest';

// 실제 지도에는 망원경 둘레에 장식 칸이나 벽이 없어, 밀어낸 자리가 막히는 경우를 만들 수 없다.
// 그래서 지형을 흉내 낸 모의 모듈로 그 경우를 시험한다(지도는 건드리지 않는다).
vi.mock('./terrain', () => ({
  HALF_M: 24,
  TELESCOPE_POS: { x: 1.5, z: 3 },
  levelAt: (x: number, z: number) => (Math.abs(x) <= 24 && Math.abs(z) <= 24 ? 0 : -1),
  heightAt: () => 0,
  // 밀어낸 자리(약 (0.91, 3.11))만 막힌 좁은 장식 띠.
  isBlockedCell: (x: number, z: number) => x >= 0.9 && x < 0.95 && z < 3.2,
}));

import { stepWalker, TELESCOPE_BLOCK_M } from './movement';

describe('망원경 둘레 밀어내기가 막힐 때', () => {
  test('걸음 전체를 버리지 않고 한 축씩 미끄러진다', () => {
    const from = { x: 0.8, z: 3.3 };
    const r = stepWalker(from, { forward: 1, strafe: 0 }, 45, 100);
    // x 로 가면 원 안(막힘), z 로는 갈 수 있다.
    expect(r.x).toBeCloseTo(0.8, 9);
    expect(r.z).toBeCloseTo(3.3 - 0.3 * Math.SQRT1_2, 6);
    expect(Math.hypot(r.x - 1.5, r.z - 3)).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M);
  });
});
