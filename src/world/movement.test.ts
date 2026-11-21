import { describe, expect, test } from 'vitest';
import {
  nearTelescope,
  TELESCOPE_REACH_M,
  WALKER_RADIUS_M,
  stepWalker,
  TELESCOPE_BLOCK_M,
  WALK_SPEED_MPS,
  type Walker,
} from './movement';
import movementSrc from './movement.ts?raw';
import cameraRigSrc from './camera-rig.ts?raw';
import viewModeSrc from './view-mode.ts?raw';
import { HALF_M, isBlockedCell, levelAt, SITE, surfaceAt, TELESCOPE_POS } from './terrain';

const start: Walker = { x: SITE.x, z: SITE.z };
const none = { forward: 0, strafe: 0 };
const dist = (a: Walker, b: Walker) => Math.hypot(a.x - b.x, a.z - b.z);
const telDist = (w: Walker) => Math.hypot(w.x - TELESCOPE_POS.x, w.z - TELESCOPE_POS.z);

/** 동쪽 이웃과 단 차이가 조건에 맞는 칸 쌍(망원경 가까이는 뺀다). 경계 x 와 칸 중심 z 를 준다. */
function findEastEdge(
  pred: (a: { level: number; decor: boolean }, b: { level: number; decor: boolean }) => boolean,
): { bx: number; z: number } {
  for (let r = 0; r < 48; r++) {
    for (let c = 0; c < 47; c++) {
      const xa = -HALF_M + c + 0.5;
      const z = -HALF_M + r + 0.5;
      if (Math.hypot(xa - TELESCOPE_POS.x, z - TELESCOPE_POS.z) < 4) continue;
      const a = { level: levelAt(xa, z), decor: isBlockedCell(xa, z) };
      const b = { level: levelAt(xa + 1, z), decor: isBlockedCell(xa + 1, z) };
      // 위아래 이웃도 같은 단이라 미끄러질 때 z 가 안 막히게 한다.
      const zOk = [z - 1, z + 1].every(
        (zz) => levelAt(xa, zz) >= 0 && levelAt(xa, zz) <= a.level + 1 && !isBlockedCell(xa, zz),
      );
      if (!a.decor && zOk && pred(a, b)) return { bx: xa + 0.5, z };
    }
  }
  throw new Error('조건에 맞는 칸을 찾지 못했다');
}

function walk(w: Walker, input: { forward: number; strafe: number }, az: number, totalMs: number, chunk = 50) {
  let cur = w;
  for (let t = 0; t < totalMs; t += chunk) cur = stepWalker(cur, input, az, Math.min(chunk, totalMs - t));
  return cur;
}

describe('stepWalker', () => {
  test('방위대로 걷기', () => {
    const f = { forward: 1, strafe: 0 };
    let r = stepWalker(start, f, 0, 1000);
    expect(r.x).toBeCloseTo(0, 6);
    expect(r.z).toBeCloseTo(-3, 6);
    r = stepWalker(start, f, 90, 1000);
    expect(r.x).toBeCloseTo(3, 6);
    expect(r.z).toBeCloseTo(0, 6);
    r = stepWalker(start, f, 180, 1000);
    expect(r.x).toBeCloseTo(0, 6);
    expect(r.z).toBeCloseTo(3, 6);
    r = stepWalker(start, { forward: 0, strafe: 1 }, 0, 1000);
    expect(r.x).toBeCloseTo(3, 6);
    expect(r.z).toBeCloseTo(0, 6);
  });

  test('대각선도 속도는 3m/s (정규화)', () => {
    const r = stepWalker(start, { forward: 1, strafe: 1 }, 30, 1000);
    expect(dist(r, start)).toBeCloseTo(WALK_SPEED_MPS, 6);
  });

  test('프레임 나눔과 무관', () => {
    const input = { forward: 1, strafe: 0.4 };
    const one = stepWalker(start, input, 20, 1000);
    let many = start;
    for (let i = 0; i < 60; i++) many = stepWalker(many, input, 20, 1000 / 60);
    expect(Math.abs(one.x - many.x)).toBeLessThan(1e-6);
    expect(Math.abs(one.z - many.z)).toBeLessThan(1e-6);
  });

  test('가장자리: 어느 방향으로 60초를 걸어도 지형 안', () => {
    for (let az = 0; az < 360; az += 15) {
      const r = walk(start, { forward: 1, strafe: 0 }, az, 60000, 100);
      expect(Math.abs(r.x)).toBeLessThanOrEqual(HALF_M - 0.3 + 1e-9);
      expect(Math.abs(r.z)).toBeLessThanOrEqual(HALF_M - 0.3 + 1e-9);
    }
  });

  test('높은 단: 두 단 이상은 못 들어가고 미끄러진다', () => {
    const { bx, z } = findEastEdge((a, b) => b.level - a.level >= 2 && !b.decor);
    // 몸 반지름 때문에 벽에는 0.3 m 보다 가까이 설 수 없다. 바로 닿은 자리에서 시작한다.
    const from = { x: bx - WALKER_RADIUS_M - 0.01, z };
    // 정동으로: 못 넘는다
    const r = walk(from, { forward: 1, strafe: 0 }, 90, 1000);
    expect(r.x).toBeLessThan(bx);
    // 남동으로: 막힌 x 는 멈추고 z 는 계속 간다
    const s = walk(from, { forward: 1, strafe: 0 }, 135, 100);
    expect(s.x).toBeLessThan(bx);
    expect(s.x).toBeCloseTo(from.x, 9);
    expect(s.z).toBeGreaterThan(from.z + 0.1);
  });

  test('한 단은 오르고, 내려가는 것은 단 수와 상관없이 된다', () => {
    const up = findEastEdge((a, b) => b.level - a.level === 1 && !b.decor);
    const r = walk({ x: up.bx - 0.05, z: up.z }, { forward: 1, strafe: 0 }, 90, 200);
    expect(r.x).toBeGreaterThan(up.bx);
    // 두 단 이상의 벽을 위에서 서쪽으로(az 270) 내려간다.
    const wall = findEastEdge((a, b) => b.level - a.level >= 2 && !b.decor);
    const d = walk({ x: wall.bx + 0.05, z: wall.z }, { forward: 1, strafe: 0 }, 270, 200);
    expect(d.x).toBeLessThan(wall.bx);
  });

  test('장식 칸으로는 들어가지 못한다', () => {
    const { bx, z } = findEastEdge((a, b) => b.decor && b.level - a.level <= 1);
    const r = walk({ x: bx - 0.05, z }, { forward: 1, strafe: 0 }, 90, 1000);
    expect(r.x).toBeLessThan(bx);
  });

  test('망원경에서 TELESCOPE_BLOCK_M 안으로는 못 들어가고 옆으로 미끄러진다', () => {
    const from = { x: TELESCOPE_POS.x - 2, z: TELESCOPE_POS.z };
    const r = walk(from, { forward: 1, strafe: 0 }, 90, 2000);
    expect(telDist(r)).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M - 1e-9);
    expect(r.x).toBeGreaterThan(TELESCOPE_POS.x - TELESCOPE_BLOCK_M - 0.4);
    // 비스듬히: 막힌 축은 멈추고 다른 축은 간다.
    const d = { x: TELESCOPE_POS.x - 1.2, z: TELESCOPE_POS.z - 1.2 };
    let cur = d;
    for (let i = 0; i < 40; i++) {
      cur = stepWalker(cur, { forward: 1, strafe: 0 }, 135, 50);
      expect(telDist(cur)).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M - 1e-9);
    }
    expect(cur.z).toBeGreaterThan(d.z + 0.3);
  });

  test('망원경을 비스듬히 향하면 둘레를 돌아 반대편으로 간다', () => {
    const from = { x: TELESCOPE_POS.x - 1.5, z: TELESCOPE_POS.z - 1.5 };
    const tx = TELESCOPE_POS.x + 0.1 - from.x;
    const tz = TELESCOPE_POS.z - from.z;
    const az = (Math.atan2(tx, -tz) * 180) / Math.PI;
    const len = Math.hypot(tx, tz);
    let cur = from;
    for (let i = 0; i < 30; i++) {
      cur = stepWalker(cur, { forward: 1, strafe: 0 }, az, 100);
      expect(telDist(cur)).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M - 1e-6);
    }
    // 진행 방향으로 망원경을 지났다.
    const along = ((cur.x - TELESCOPE_POS.x) * tx + (cur.z - TELESCOPE_POS.z) * tz) / len;
    expect(along).toBeGreaterThan(0.6);
  });

  test('긴 프레임(5초 한 번)으로도 벽, 장식, 망원경, 지형 밖을 건너뛰지 못한다', () => {
    const wall = findEastEdge((a, b) => b.level - a.level >= 2 && !b.decor);
    const w = stepWalker({ x: wall.bx - WALKER_RADIUS_M - 0.01, z: wall.z }, { forward: 1, strafe: 0 }, 90, 5000);
    expect(w.x).toBeLessThan(wall.bx);
    const decor = findEastEdge((a, b) => b.decor && b.level - a.level <= 1);
    const d = stepWalker({ x: decor.bx - 0.05, z: decor.z }, { forward: 1, strafe: 0 }, 90, 5000);
    expect(d.x).toBeLessThan(decor.bx);
    const t = stepWalker({ x: TELESCOPE_POS.x - 3, z: TELESCOPE_POS.z }, { forward: 1, strafe: 0 }, 90, 5000);
    expect(t.x).toBeLessThan(TELESCOPE_POS.x);
    // 가장자리에서 1m 안쪽에서 바깥(과 모서리)으로 한 번에 걷는다.
    const starts: [Walker, number][] = [
      [{ x: HALF_M - 1, z: 0 }, 90],
      [{ x: -(HALF_M - 1), z: 0 }, 270],
      [{ x: 0, z: HALF_M - 1 }, 180],
      [{ x: 0, z: -(HALF_M - 1) }, 0],
      [{ x: HALF_M - 2, z: HALF_M - 2 }, 135],
    ];
    for (const dtMs of [5000, 60000]) {
      for (const [from, az] of starts) {
        const e = stepWalker(from, { forward: 1, strafe: 0 }, az, dtMs);
        expect(Math.abs(e.x), `${from.x},${from.z} ${dtMs}`).toBeLessThanOrEqual(HALF_M - 0.3 + 1e-9);
        expect(Math.abs(e.z), `${from.x},${from.z} ${dtMs}`).toBeLessThanOrEqual(HALF_M - 0.3 + 1e-9);
      }
    }
  });

  test('dtMs 가 NaN/Infinity 면 제자리', () => {
    for (const dtMs of [NaN, Infinity, -Infinity]) {
      expect(stepWalker(start, { forward: 1, strafe: 0 }, 90, dtMs)).toEqual(start);
    }
  });

  test('입력 범위: 5는 1로 자르고 NaN은 0', () => {
    const big = stepWalker(start, { forward: 5, strafe: 0 }, 90, 1000);
    expect(big.x).toBeCloseTo(3, 6);
    expect(stepWalker(start, { forward: NaN, strafe: NaN }, 90, 1000)).toEqual(start);
    expect(stepWalker(start, none, 90, 1000)).toEqual(start);
  });
});

describe('몸 반지름 0.3m (A3)', () => {
  test('상수', () => {
    expect(WALKER_RADIUS_M).toBe(0.3);
    expect(TELESCOPE_BLOCK_M).toBe(1.0);
    expect(TELESCOPE_REACH_M).toBe(2.5);
  });

  test('높은 벽과 장식 앞에서 몸 반지름만큼 떨어져 선다', () => {
    const wall = findEastEdge((a, b) => b.level - a.level >= 2 && !b.decor);
    const r = walk({ x: wall.bx - 0.5, z: wall.z }, { forward: 1, strafe: 0 }, 90, 1000);
    expect(r.x).toBeLessThanOrEqual(wall.bx - WALKER_RADIUS_M + 1e-9);
    expect(r.x).toBeGreaterThan(wall.bx - WALKER_RADIUS_M - 0.15);
    const decor = findEastEdge((a, b) => b.decor && b.level - a.level <= 1);
    const d = walk({ x: decor.bx - 0.5, z: decor.z }, { forward: 1, strafe: 0 }, 90, 1000);
    expect(d.x).toBeLessThanOrEqual(decor.bx - WALKER_RADIUS_M + 1e-9);
    expect(d.x).toBeGreaterThan(decor.bx - WALKER_RADIUS_M - 0.15);
  });

  test('한 단 오르기와 내려가기는 그대로 된다', () => {
    const up = findEastEdge((a, b) => b.level - a.level === 1 && !b.decor);
    const r = walk({ x: up.bx - 0.5, z: up.z }, { forward: 1, strafe: 0 }, 90, 500);
    expect(r.x).toBeGreaterThan(up.bx + 0.3);
    const wall = findEastEdge((a, b) => b.level - a.level >= 2 && !b.decor);
    const d = walk({ x: wall.bx + 0.5, z: wall.z }, { forward: 1, strafe: 0 }, 270, 500);
    expect(d.x).toBeLessThan(wall.bx - 0.5); // 절벽을 지나 아래 칸 깊이 들어간다
  });

  test('시작 자리(터 가운데)에서 서고, 터에서 남쪽 길로 곧장 가장자리까지 걸어 간다', () => {
    const s0 = stepWalker(start, { forward: 1, strafe: 0 }, 180, 100);
    expect(s0.z).toBeGreaterThan(start.z + 0.29);
    const end = walk(start, { forward: 1, strafe: 0 }, 180, 20000, 10);
    expect(end.z).toBeGreaterThan(HALF_M - 0.3 - 0.05);
    expect(Math.abs(end.x)).toBeLessThan(1e-9);
  });

  test('터 가운데에서 못(물가), 둔덕, 네 가장자리 모두 걸어 갈 수 있다', () => {
    const reached = reachableNodes();
    const at = (x: number, z: number) => reached.has(nodeKey(x, z));
    // 못: 물 칸 위, 둔덕: 단 3 칸
    const water: Walker[] = [];
    const mound: Walker[] = [];
    for (const [x, z] of allNodes()) {
      if (surfaceAt(x, z) === 'water') water.push({ x, z });
      if (levelAt(x, z) === 3 && x > 8 && z < 0) mound.push({ x, z });
    }
    expect(water.some((w) => at(w.x, w.z))).toBe(true);
    expect(mound.some((w) => at(w.x, w.z))).toBe(true);
    const lim = HALF_M - 0.3;
    const edge = (f: (x: number, z: number) => boolean) => [...allNodes()].some(([x, z]) => f(x, z) && at(x, z));
    expect(edge((x) => x >= lim - 0.25)).toBe(true);
    expect(edge((x) => x <= -lim + 0.25)).toBe(true);
    expect(edge((_x, z) => z >= lim - 0.25)).toBe(true);
    expect(edge((_x, z) => z <= -lim + 0.25)).toBe(true);
  });

  test('칸 규칙(한 단 오르기, 장식 막힘)으로 닿는 칸은 모두 몸 중심으로도 들어갈 수 있다', () => {
    const reached = reachableNodes();
    const cellKey = (x: number, z: number) => `${Math.floor(x + HALF_M)},${Math.floor(z + HALF_M)}`;
    const enterable = new Set<string>();
    for (const [x, z] of allNodes()) if (reached.has(nodeKey(x, z))) enterable.add(cellKey(x, z));
    // 칸 규칙 너비 우선 탐색(칸 중심, 4방향, 장식 칸 금지, 올라가기는 한 단까지, 망원경 둘레는 제외)
    const seen = new Set<string>([cellKey(SITE.x, SITE.z)]);
    const queue: [number, number][] = [[SITE.x + 0.5, SITE.z + 0.5]];
    const missing: string[] = [];
    while (queue.length) {
      const [x, z] = queue.shift()!;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const nz = z + dz;
        const to = levelAt(nx, nz);
        if (to < 0 || isBlockedCell(nx, nz) || to - levelAt(x, z) > 1) continue;
        if (Math.abs(nx) > HALF_M - 0.5 || Math.abs(nz) > HALF_M - 0.5) continue;
        const k = cellKey(nx, nz);
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([nx, nz]);
      }
    }
    for (const k of seen) {
      const [c, r] = k.split(',').map(Number);
      const cx = c - HALF_M + 0.5;
      const cz = r - HALF_M + 0.5;
      // 가장자리 한 줄은 중심 한계(0.3 m)가 칸을 걸치므로 제외하지 않고 그대로 본다. 망원경 원 안은 제외.
      if (Math.hypot(cx - TELESCOPE_POS.x, cz - TELESCOPE_POS.z) < TELESCOPE_BLOCK_M) continue;
      if (!enterable.has(k)) missing.push(k);
    }
    expect(missing).toEqual([]);
  });

  test('망원경과 터 가장자리 사이로 지나가고, 터 안에서 망원경을 돌아 간다', () => {
    // 망원경(1.5, 3)은 터 남쪽 끝(z=4)에서 1m. 서쪽에서 동쪽으로 같은 줄을 걸어도 막히지 않고 반대편으로 간다.
    for (const z0 of [2.2, 3.4, 3.8, 4.0, 4.3]) {
      let cur = { x: TELESCOPE_POS.x - 3, z: z0 };
      for (let i = 0; i < 100; i++) {
        cur = stepWalker(cur, { forward: 1, strafe: 0 }, 90, 50);
        expect(telDist(cur), `z0 ${z0}`).toBeGreaterThanOrEqual(TELESCOPE_BLOCK_M - 1e-6);
      }
      expect(cur.x, `z0 ${z0}`).toBeGreaterThan(TELESCOPE_POS.x + 1.0);
    }
  });
});

// 0.25 m 격자 위의 몸 중심 자리. 네 방향으로 한 칸씩 stepWalker 로 갈 수 있으면 이어진다.
const NODE_M = 0.25;
const nodeKey = (x: number, z: number) => `${Math.round(x / NODE_M)},${Math.round(z / NODE_M)}`;
function* allNodes(): Generator<[number, number]> {
  const n = Math.round(HALF_M / NODE_M);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) yield [i * NODE_M, j * NODE_M];
}
function reachableNodes(): Set<string> {
  const seen = new Set<string>([nodeKey(SITE.x, SITE.z)]);
  const queue: [number, number][] = [[SITE.x, SITE.z]];
  const dirs: [number, number, number][] = [[0, -1, 0], [1, 0, 90], [0, 1, 180], [-1, 0, 270]]; // dx, dz, 방위
  const ms = (NODE_M / WALK_SPEED_MPS) * 1000;
  while (queue.length) {
    const [x, z] = queue.pop()!;
    for (const [dx, dz, az] of dirs) {
      const nx = x + dx * NODE_M;
      const nz = z + dz * NODE_M;
      if (Math.abs(nx) > HALF_M || Math.abs(nz) > HALF_M) continue;
      const k = nodeKey(nx, nz);
      if (seen.has(k)) continue;
      const r = stepWalker({ x, z }, { forward: 1, strafe: 0 }, az, ms);
      if (Math.abs(r.x - nx) < 1e-6 && Math.abs(r.z - nz) < 1e-6) {
        seen.add(k);
        queue.push([nx, nz]);
      }
    }
  }
  return seen;
}

describe('nearTelescope', () => {
  test('2.4m면 true, 2.6m면 false', () => {
    expect(nearTelescope({ x: TELESCOPE_POS.x + 2.4, z: TELESCOPE_POS.z })).toBe(true);
    expect(nearTelescope({ x: TELESCOPE_POS.x + 2.6, z: TELESCOPE_POS.z })).toBe(false);
  });
});

describe('순수성', () => {
  test('세 모듈은 three.js 를 직접 가져오지 않는다', () => {
    const sources = { 'movement.ts': movementSrc, 'camera-rig.ts': cameraRigSrc, 'view-mode.ts': viewModeSrc };
    for (const [f, src] of Object.entries(sources)) {
      expect(src, f).not.toMatch(/from\s+['"]three['"]/);
    }
  });
});
