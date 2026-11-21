import { describe, expect, test, vi } from 'vitest';

// 실제 지도에는 망원경 둘레에 장식 칸이나 벽이 없어, 밀어낸 자리가 막히는 경우를 만들 수 없다.
// 그래서 지형을 흉내 낸 모의 모듈로 그 경우를 시험한다(지도는 건드리지 않는다).
vi.mock('./terrain', () => ({
  HALF_M: 24,
  TELESCOPE_POS: { x: 1.5, z: 3 },
  levelAt: (x: number, z: number) => (Math.abs(x) <= 24 && Math.abs(z) <= 24 ? 0 : -1),
  heightAt: () => 0,
  // 밀어낸 자리(약 (0.97, 3.85))의 몸 왼쪽 모서리(x 0.67)만 막힌 좁은 장식 띠.
  isBlockedCell: (x: number) => x >= 0.6 && x < 0.68,
}));

import { stepWalker, TELESCOPE_BLOCK_M } from './movement';

describe('망원경 둘레 밀어내기가 막힐 때', () => {
  test('걸음 전체를 버리지 않고 한 축씩 미끄러진다', () => {
    // 북동쪽(az 45)으로 100 ms: x 로 가면 원 밖, 그다음 z 로 가면 원 안 -> 밀어낸 자리는 막혀 있다.
    const from = { x: 0.8, z: 4.0 };
    const r = stepWalker(from, { forward: 1, strafe: 0 }, 45, 100);
    expect(r.x).toBeCloseTo(0.8 + 0.3 * Math.SQRT1_2, 6);
    expect(r.z).toBeCloseTo(4.0, 9);
    expect(Math.hypot(r.x - 1.5, r.z - 3)).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M);
  });
});
