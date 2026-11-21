import { describe, expect, test } from 'vitest';
import {
  BOOM_BACK_M,
  BOOM_UP_M,
  CAMERA_CLEARANCE_M,
  cameraPose,
  characterHidden,
  projectPoint,
  SKY_ALT_RANGE,
  WALK_ALT_RANGE,
} from './camera-rig';
import { CHARACTER_HEIGHT_M, EYE_HEIGHT_M } from './character-model';
import { HALF_M, heightAt, levelAt, SITE, TELESCOPE_POS } from './terrain';

const site = { x: SITE.x, z: SITE.z };
const view = (azDeg: number, altDeg = 0) => ({ azDeg, altDeg, fovDeg: 70 });

describe('cameraPose', () => {
  test('범위 상수', () => {
    expect(WALK_ALT_RANGE).toEqual({ min: -20, max: 40 });
    expect(SKY_ALT_RANGE).toEqual({ min: -10, max: 90 });
  });

  test('하늘 보기 자세: 캐릭터 눈 높이, view 그대로', () => {
    const w = { x: 3.2, z: -5.7 };
    const v = view(123, 12);
    const p = cameraPose(w, v, 1);
    expect(p.position[0]).toBeCloseTo(w.x, 9);
    expect(p.position[1]).toBeCloseTo(heightAt(w.x, w.z) + EYE_HEIGHT_M, 9);
    expect(p.position[2]).toBeCloseTo(w.z, 9);
    expect(p.view).toEqual(v);
  });

  test('걷기 자세: 방위 반대쪽 7m 뒤, 발에서 1.6m 위', () => {
    const v = view(90, 10);
    const p = cameraPose(site, v, 0);
    // 방위 90°(동)을 보니 뒤는 서쪽(−X)
    expect(p.position[0]).toBeCloseTo(site.x - BOOM_BACK_M, 9);
    expect(p.position[2]).toBeCloseTo(site.z, 9);
    expect(p.position[1]).toBeCloseTo(heightAt(site.x, site.z) + BOOM_UP_M, 9);
    expect(p.view).toEqual(v);
  });

  // 의도적으로 바꾼 단언: 예전에는 "카메라는 지형 안"이었으나, 이제 카메라는 지형 밖(높이 0 바닥) 위에 있어도 된다.
  test('지면(지형 밖은 높이 0)에서 0.4m 이상 떨어진다', () => {
    for (let r = 0; r < 48; r++) {
      for (let c = 0; c < 48; c++) {
        const w = { x: -HALF_M + c + 0.5, z: -HALF_M + r + 0.5 };
        for (let az = 0; az < 360; az += 45) {
          for (const b of [0, 0.25, 0.5, 0.75, 1]) {
            const [x, y, z] = cameraPose(w, view(az), b).position;
            expect(y, `${w.x},${w.z} az${az} b${b}`).toBeGreaterThanOrEqual(heightAt(x, z) + CAMERA_CLEARANCE_M - 1e-9);
          }
        }
      }
    }
  });

  test('칸 가장자리와 모서리 근처(벽 옆)에서도 지면에서 0.4m 이상 떨어진다', () => {
    const coords: number[] = [-HALF_M + 0.3, HALF_M - 0.3];
    for (let i = -HALF_M; i <= HALF_M; i++) {
      for (const o of [-0.05, 0.05]) {
        const v = i + o;
        if (Math.abs(v) <= HALF_M - 0.3) coords.push(v);
      }
    }
    for (const x of coords) {
      for (const z of coords) {
        for (let az = 0; az < 360; az += 45) {
          for (const b of [0, 0.5, 1]) {
            const [cx, cy, cz] = cameraPose({ x, z }, view(az), b).position;
            expect(cy, `${x},${z} az${az} b${b}`).toBeGreaterThanOrEqual(heightAt(cx, cz) + CAMERA_CLEARANCE_M - 1e-9);
          }
        }
      }
    }
  });

  test('모든 칸 중심 x 8방위(blend 0): 붐이 1.5m 이상이거나 캐릭터를 숨긴다', () => {
    for (let r = 0; r < 48; r++) {
      for (let c = 0; c < 48; c++) {
        const w = { x: -HALF_M + c + 0.5, z: -HALF_M + r + 0.5 };
        for (let az = 0; az < 360; az += 45) {
          const p = cameraPose(w, view(az), 0);
          expect(typeof p.boomM).toBe('number');
          expect(p.boomM! >= 1.5 || characterHidden(p, 0, 0.8), `${w.x},${w.z} az${az}`).toBe(true);
        }
      }
    }
  });

  test('네 가장자리에서 안쪽을 보면 붐은 7m 전체', () => {
    const e = HALF_M - 0.3;
    const cases: [number, number, number][] = [
      [0, e, 0], // 남쪽 가장자리에서 북을 본다
      [0, -e, 180],
      [e, 0, 270], // 동쪽 가장자리에서 서를 본다
      [-e, 0, 90],
    ];
    for (const [x, z, az] of cases) {
      const p = cameraPose({ x, z }, view(az), 0);
      expect(p.boomM, `${x},${z}`).toBeCloseTo(BOOM_BACK_M, 9);
    }
  });

  test('0.05m 걸을 때 카메라는 0.2m 넘게 튀지 않는다(지형을 가로지르는 직선 걷기)', () => {
    let maxJump = 0;
    let where = '';
    for (const az of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const a = (az * Math.PI) / 180;
      const dx = Math.sin(a);
      const dz = -Math.cos(a);
      const v = view(az);
      for (let off = -23; off <= 23; off += 1.7) {
        // 걷는 방향에 수직으로 비킨 선 위에서 지형을 가로지른다.
        const sx = -dz * off - dx * 23.7;
        const sz = dx * off - dz * 23.7;
        let prev: [number, number, number] | null = null;
        let prevLevel = -2;
        for (let t = 0; t <= 47.4; t += 0.05) {
          const w = { x: sx + dx * t, z: sz + dz * t };
          if (Math.abs(w.x) > 23.7 || Math.abs(w.z) > 23.7) {
            prev = null;
            continue;
          }
          const pos = cameraPose(w, v, 0).position;
          const level = levelAt(w.x, w.z);
          // 발이 단을 오르내리면 눈높이가 0.5m 뛴다(캐릭터도 그렇다). 그 한 걸음은 붐과 무관하니 건너뛴다.
          if (prev && level === prevLevel) {
            const j = Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]);
            if (j > maxJump) {
              maxJump = j;
              where = `az${az} off${off} t${t.toFixed(2)}`;
            }
          }
          prev = pos;
          prevLevel = level;
        }
      }
    }
    expect(maxJump, where).toBeLessThan(0.2);
  });

  test('사이: 카메라와 눈 사이 거리는 줄어들기만 한다', () => {
    const eye = cameraPose(site, view(40), 1).position;
    let prev = Infinity;
    for (let i = 0; i <= 10; i++) {
      const p = cameraPose(site, view(40), i / 10).position;
      const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
      expect(d).toBeLessThanOrEqual(prev + 1e-9);
      prev = d;
    }
    expect(prev).toBeCloseTo(0, 9);
  });
});

describe('시작 화면 (P6)', () => {
  const feetY = heightAt(site.x, site.z);
  const pose = cameraPose(site, view(180, 0), 0);
  const points: Record<string, [number, number, number]> = {
    '캐릭터 발': [site.x, feetY, site.z],
    '캐릭터 머리': [site.x, feetY + CHARACTER_HEIGHT_M, site.z],
    '망원경 바닥': [TELESCOPE_POS.x, heightAt(TELESCOPE_POS.x, TELESCOPE_POS.z), TELESCOPE_POS.z],
    '망원경 꼭대기': [TELESCOPE_POS.x, heightAt(TELESCOPE_POS.x, TELESCOPE_POS.z) + 1.6, TELESCOPE_POS.z],
  };
  for (const aspect of [360 / 640, 1280 / 720, 640 / 360]) {
    test(`화면비 ${aspect.toFixed(3)}`, () => {
      const measured = Object.entries(points).map(([name, p]) => [name, projectPoint(pose, aspect, p)] as const);
      for (const [name, n] of measured) {
        expect(n, name).not.toBeNull();
        expect(n!.x, name).toBeGreaterThanOrEqual(-0.9);
        expect(n!.x, name).toBeLessThanOrEqual(0.9);
        expect(n!.y, name).toBeGreaterThanOrEqual(-0.45);
        expect(n!.y, name).toBeLessThanOrEqual(0.9);
      }
    });
  }
  // 낮은 가로 화면(640x360): 아래 판의 윗선이 NDC y ≈ −0.356 이라, 캐릭터와 망원경이 그 위에 있어야 한다.
  test('화면비 1.778 아래 판 위(y ≥ −0.34): 640x360', () => {
    for (const [name, p] of Object.entries(points)) {
      const n = projectPoint(pose, 640 / 360, p)!;
      expect(n.y, name).toBeGreaterThanOrEqual(-0.34);
    }
  });
});

describe('projectPoint', () => {
  test('정면 점은 화면 가운데, 뒤는 null', () => {
    const pose = { position: [0, 0, 0] as [number, number, number], view: view(0, 0) };
    const c = projectPoint(pose, 1, [0, 0, -10])!;
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.y).toBeCloseTo(0, 9);
    expect(projectPoint(pose, 1, [0, 0, 10])).toBeNull();
    // 위(+Y)는 y 양수, 오른쪽(동, +X)은 x 양수
    expect(projectPoint(pose, 1, [0, 3, -10])!.y).toBeGreaterThan(0);
    expect(projectPoint(pose, 1, [3, 0, -10])!.x).toBeGreaterThan(0);
  });

  test('세로 시야각 70°: 위쪽 35° 점은 y = 1', () => {
    const pose = { position: [0, 0, 0] as [number, number, number], view: view(0, 0) };
    const t = Math.tan((35 * Math.PI) / 180);
    expect(projectPoint(pose, 2, [0, 10 * t, -10])!.y).toBeCloseTo(1, 9);
    expect(projectPoint(pose, 2, [10 * t * 2, 0, -10])!.x).toBeCloseTo(1, 9);
  });

  test('고도·방위를 따라 돈다', () => {
    const pose = { position: [0, 0, 0] as [number, number, number], view: view(90, 45) };
    const s = Math.SQRT1_2;
    const c = projectPoint(pose, 1, [s * 10, s * 10, 0])!;
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.y).toBeCloseTo(0, 9);
  });
});
