import { describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { PALETTES } from './palette';
import { heightAt, TELESCOPE_POS } from './terrain';
import { boxesGeometry } from './box-mesh';
import { characterBoxes, CHARACTER_HEIGHT_M, EYE_HEIGHT_M } from './character-model';
import { telescopeBoxes } from './telescope-model';
import { decorBoxes, decorShapeOf, DECOR_SHAPES } from './decor';
import { buildTerrainGeometry, decorCells, isBlockedCell } from './terrain';
import { createWorldLayer } from './world-layer';
import type { Climate } from '../astro/types';

const CLIMATES: Climate[] = ['temperate', 'tropical', 'arid', 'polar'];

function meshes(obj: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}
const tris = (m: THREE.Mesh) => m.geometry.getAttribute('position').count / 3;
const byName = (obj: THREE.Object3D, name: string) =>
  meshes(obj).find((m) => m.name === name) as THREE.Mesh;
const mat = (m: THREE.Mesh) => m.material as THREE.MeshBasicMaterial;

function dist(a: THREE.Color, b: THREE.Color): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

describe('boxesGeometry', () => {
  test('상자 하나는 삼각형 12개, 바깥을 향한다', () => {
    const g = boxesGeometry([{ min: [0, 0, 0], max: [1, 2, 3], color: 0xff0000 }]);
    const pos = g.getAttribute('position');
    expect(pos.count / 3).toBe(12);
    expect(g.getAttribute('color').count).toBe(pos.count);
    const center = new THREE.Vector3(0.5, 1, 1.5);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const out = new THREE.Vector3().subVectors(a, center);
      expect(n.dot(out)).toBeGreaterThan(0);
    }
  });

  test('면마다 밝기가 다르다(윗면이 가장 밝다)', () => {
    const g = boxesGeometry([{ min: [0, 0, 0], max: [1, 1, 1], color: 0x808080 }]);
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    const seen = new Set<number>();
    let top = 0;
    let max = 0;
    for (let i = 0; i < pos.count; i++) {
      seen.add(Math.round(col.getX(i) * 1e4));
      max = Math.max(max, col.getX(i));
      if (pos.getY(i) === 1 && pos.getY(i - (i % 3)) === 1 && pos.getY(i - (i % 3) + 1) === 1) top = col.getX(i);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(top).toBe(max);
  });
});

describe('모델', () => {
  test('캐릭터: 상자 6개 이상, 발바닥 y=0, 키 1.7m, 앞은 −Z', () => {
    const boxes = characterBoxes();
    expect(boxes.length).toBeGreaterThanOrEqual(6);
    expect(CHARACTER_HEIGHT_M).toBe(1.7);
    expect(EYE_HEIGHT_M).toBe(1.6);
    expect(Math.min(...boxes.map((b) => b.min[1]))).toBeCloseTo(0, 6);
    expect(Math.max(...boxes.map((b) => b.max[1]))).toBeCloseTo(CHARACTER_HEIGHT_M, 6);
    // 앞쪽(−Z)에 튀어나온 것이 뒤쪽보다 많다(배낭은 뒤, 코는 앞).
    const minZ = Math.min(...boxes.map((b) => b.min[2]));
    const maxZ = Math.max(...boxes.map((b) => b.max[2]));
    expect(maxZ).toBeGreaterThan(0); // 배낭이 +Z(뒤)에 있다
    expect(minZ).toBeLessThan(0);
  });

  test('망원경: 높이 1.6m 이하, 바닥 y=0, 경통은 위를 비스듬히 본다', () => {
    const boxes = telescopeBoxes();
    expect(Math.max(...boxes.map((b) => b.max[1]))).toBeLessThanOrEqual(1.6);
    expect(Math.min(...boxes.map((b) => b.min[1]))).toBeCloseTo(0, 6);
    const tube = boxes.filter((b) => b.min[1] > 1.0);
    const zs = tube.map((b) => (b.min[2] + b.max[2]) / 2);
    const ys = tube.map((b) => (b.min[1] + b.max[1]) / 2);
    expect(tube.length).toBeGreaterThanOrEqual(3);
    // 앞쪽(−Z)으로 갈수록 높아진다.
    const order = zs.map((_, i) => i).sort((i, j) => zs[i] - zs[j]);
    for (let k = 1; k < order.length; k++) expect(ys[order[k]]).toBeLessThan(ys[order[k - 1]]);
  });

  test('장식: 높이 1.2m 이하, 위치와 모양은 기후대와 무관, 색만 다르다', () => {
    const a = decorBoxes(PALETTES.temperate);
    const b = decorBoxes(PALETTES.arid);
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBe(b.length);
    a.forEach((box, i) => {
      expect(box.min).toEqual(b[i].min);
      expect(box.max).toEqual(b[i].max);
    });
    // 칸마다 묶음 전체의 꼭대기가 지면 위 1.2 m 이하
    for (const cell of decorCells()) {
      const inCell = a.filter((box) => Math.abs((box.min[0] + box.max[0]) / 2 - cell.x) < 0.5 && Math.abs((box.min[2] + box.max[2]) / 2 - cell.z) < 0.5);
      expect(inCell.length).toBeGreaterThan(0);
      expect(Math.max(...inCell.map((box) => box.max[1])) - heightAt(cell.x, cell.z)).toBeLessThanOrEqual(1.2);
    }
    expect(a.some((box, i) => box.color !== b[i].color)).toBe(true);
  });
});

describe('장식 모양', () => {
  test('네 모양이 모두 한 번 이상 나온다', () => {
    const seen = new Set(decorCells().map((c) => decorShapeOf(c.x, c.z)));
    expect(seen.size).toBe(DECOR_SHAPES);
  });
  test('모양은 칸 좌표로만 정해진다(팔레트와 무관)', () => {
    const per = (p: (typeof PALETTES)['polar']) => decorBoxes(p).map((b) => b.min.concat(b.max).join(','));
    expect(per(PALETTES.polar)).toEqual(per(PALETTES.tropical));
    for (const c of decorCells()) expect(decorShapeOf(c.x, c.z)).toBe(decorShapeOf(c.x, c.z));
  });
});

describe('색 공간', () => {
  // 윗면은 밝기 계수 1 이므로 꼭짓점 색이 선형 색과 같다. 0x808080 -> 0.2159.
  test('상자의 윗면 꼭짓점 색은 선형 0.2159', () => {
    const g = boxesGeometry([{ min: [0, 0, 0], max: [1, 1, 1], color: 0x808080 }]);
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    let n = 0;
    for (let i = 0; i < pos.count; i += 3) {
      if (pos.getY(i) === 1 && pos.getY(i + 1) === 1 && pos.getY(i + 2) === 1) {
        for (let k = 0; k < 3; k++) {
          expect(col.getX(i + k)).toBeCloseTo(0.2159, 3);
          n++;
        }
      }
    }
    expect(n).toBe(6);
  });
  test('지형 윗면(땅)의 꼭짓점 색은 선형 값', () => {
    const g = buildTerrainGeometry({ ...PALETTES.temperate, top: 0x808080 });
    const col = g.getAttribute('color');
    let hit = 0;
    for (let i = 0; i < col.count; i++) if (Math.abs(col.getX(i) - 0.2159) < 0.001 && Math.abs(col.getY(i) - 0.2159) < 0.001) hit++;
    expect(hit).toBeGreaterThan(0);
  });
});

describe('createWorldLayer', () => {
  test('그리기 호출: 메시 4개 이하', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    expect(meshes(w.object).length).toBeLessThanOrEqual(4);
    expect(meshes(w.object).length).toBe(4);
  });

  test('삼각형: 합 30,000 이하, 캐릭터 400 이하', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const all = meshes(w.object);
    expect(all.reduce((s, m) => s + tris(m), 0)).toBeLessThanOrEqual(30000);
    expect(tris(byName(w.object, 'character'))).toBeLessThanOrEqual(400);
  });

  // 의도적으로 바꾼 시험: 예전에는 저사양에서 장식 메시가 아예 없다고 확인했다(보이지 않는 벽이 생겼다).
  test('저사양: 장식은 칸마다 단순한 상자 하나로 남고 나머지는 같다', () => {
    const hi = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const lo = createWorldLayer({ climate: 'temperate', quality: 'low' });
    expect(meshes(lo.object).length).toBe(4);
    expect(tris(byName(lo.object, 'decor'))).toBe(decorCells().length * 12);
    expect(tris(byName(lo.object, 'decor'))).toBeLessThan(tris(byName(hi.object, 'decor')));
    for (const n of ['terrain', 'character', 'telescope']) {
      expect(tris(byName(lo.object, n))).toBe(tris(byName(hi.object, n)));
    }
    const before = Array.from(byName(lo.object, 'decor').geometry.getAttribute('color').array);
    lo.setClimate('arid');
    expect(byName(lo.object, 'decor')).toBeDefined();
    expect(Array.from(byName(lo.object, 'decor').geometry.getAttribute('color').array)).not.toEqual(before);
  });

  for (const quality of ['high', 'low'] as const) {
    test(`${quality}: 장식 칸마다 그려진 것이 있고, 장식을 그린 칸은 모두 막힌 칸이다(그림과 충돌이 같다)`, () => {
      const w = createWorldLayer({ climate: 'temperate', quality });
      const pos = byName(w.object, 'decor').geometry.getAttribute('position');
      const drawn = new Map<string, number>(); // 칸 -> 가장 높은 꼭짓점
      for (let i = 0; i < pos.count; i++) {
        const key = `${Math.floor(pos.getX(i) + 24)},${Math.floor(pos.getZ(i) + 24)}`;
        drawn.set(key, Math.max(drawn.get(key) ?? -Infinity, pos.getY(i)));
      }
      for (const cell of decorCells()) {
        const top = drawn.get(`${Math.floor(cell.x + 24)},${Math.floor(cell.z + 24)}`);
        expect(top, `${cell.x},${cell.z}`).toBeGreaterThan(heightAt(cell.x, cell.z) + 0.3);
      }
      for (const key of drawn.keys()) {
        const [c, r] = key.split(',').map(Number);
        expect(isBlockedCell(c - 24 + 0.5, r - 24 + 0.5), key).toBe(true);
      }
      expect(meshes(w.object).length).toBeLessThanOrEqual(4);
    });
  }

  test('재질: 불투명, 깊이 사용, renderOrder > −2', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    for (const m of meshes(w.object)) {
      expect(mat(m).transparent).toBe(false);
      expect(mat(m).depthTest).toBe(true);
      expect(mat(m).depthWrite).toBe(true);
      expect(mat(m).vertexColors).toBe(true);
      expect(m.renderOrder).toBeGreaterThan(-2);
    }
  });

  test('캐릭터 자리와 방향', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const ch = byName(w.object, 'character');
    w.setCharacter({ x: 3, z: -2, headingDeg: 90, bobM: 0, visible: true });
    expect(ch.position.x).toBeCloseTo(3, 6);
    expect(ch.position.y).toBeCloseTo(heightAt(3, -2), 6);
    expect(ch.position.z).toBeCloseTo(-2, 6);
    ch.updateMatrixWorld(true);
    const front = new THREE.Vector3(0, 0, -1).transformDirection(ch.matrixWorld);
    expect(front.x).toBeCloseTo(1, 6);
    expect(front.z).toBeCloseTo(0, 6);
    w.setCharacter({ x: 3, z: -2, headingDeg: 0, bobM: 0.05, visible: true });
    expect(ch.position.y).toBeCloseTo(heightAt(3, -2) + 0.05, 6);
    ch.updateMatrixWorld(true);
    const north = new THREE.Vector3(0, 0, -1).transformDirection(ch.matrixWorld);
    expect(north.z).toBeCloseTo(-1, 6);
  });

  test('숨김: 캐릭터만 숨는다', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    w.setCharacter({ x: 0, z: 0, headingDeg: 0, bobM: 0, visible: false });
    expect(byName(w.object, 'character').visible).toBe(false);
    for (const n of ['terrain', 'decor', 'telescope']) expect(byName(w.object, n).visible).toBe(true);
    w.setCharacter({ x: 0, z: 0, headingDeg: 0, bobM: 0, visible: true });
    expect(byName(w.object, 'character').visible).toBe(true);
  });

  test('망원경 자리', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const t = byName(w.object, 'telescope');
    expect(t.position.x).toBeCloseTo(TELESCOPE_POS.x, 6);
    expect(t.position.z).toBeCloseTo(TELESCOPE_POS.z, 6);
    expect(t.position.y).toBeCloseTo(heightAt(TELESCOPE_POS.x, TELESCOPE_POS.z), 6);
  });

  test('기후대는 색만 바꾼다', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const terrain = () => byName(w.object, 'terrain');
    const decor = () => byName(w.object, 'decor');
    const oldT = terrain().geometry;
    const oldD = decor().geometry;
    const posT = Array.from(oldT.getAttribute('position').array);
    const posD = Array.from(oldD.getAttribute('position').array);
    const colT = Array.from(oldT.getAttribute('color').array);
    const colD = Array.from(oldD.getAttribute('color').array);
    const spyT = vi.spyOn(oldT, 'dispose');
    const spyD = vi.spyOn(oldD, 'dispose');
    w.setClimate('arid');
    expect(spyT).toHaveBeenCalledTimes(1);
    expect(spyD).toHaveBeenCalledTimes(1);
    expect(Array.from(terrain().geometry.getAttribute('position').array)).toEqual(posT);
    expect(Array.from(decor().geometry.getAttribute('position').array)).toEqual(posD);
    expect(Array.from(terrain().geometry.getAttribute('color').array)).not.toEqual(colT);
    expect(Array.from(decor().geometry.getAttribute('color').array)).not.toEqual(colD);
    const cur = terrain().geometry;
    const curD = decor().geometry;
    w.setClimate('arid');
    expect(terrain().geometry).toBe(cur);
    expect(decor().geometry).toBe(curD);
  });

  test('밝기', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    w.setLight(0.08);
    for (const m of meshes(w.object)) {
      expect(mat(m).color.r).toBeCloseTo(0.08, 6);
      expect(mat(m).color.g).toBeCloseTo(0.08, 6);
      expect(mat(m).color.b).toBeCloseTo(0.08, 6);
    }
  });

  test('캐릭터와 망원경의 꼭짓점 색은 네 기후대의 top 색(선형)과 다르다, 서로도 다르다', () => {
    const tops = CLIMATES.map((c) => new THREE.Color(PALETTES[c].top));
    const vertexColors = (boxes: { min: [number, number, number]; max: [number, number, number]; color: number }[]) =>
      boxes.map((box) => {
        // 윗면(밝기 계수 1)의 첫 꼭짓점 색이 상자의 선형 색이다.
        const g = boxesGeometry([box]);
        const pos = g.getAttribute('position');
        const col = g.getAttribute('color');
        for (let i = 0; i < pos.count; i += 3) {
          if ([0, 1, 2].every((k) => Math.abs(pos.getY(i + k) - box.max[1]) < 1e-6)) {
            return new THREE.Color().setRGB(col.getX(i), col.getY(i), col.getZ(i));
          }
        }
        throw new Error('no top face');
      });
    const ch = vertexColors(characterBoxes());
    const te = vertexColors(telescopeBoxes());
    expect(ch.length).toBeGreaterThanOrEqual(characterBoxes().length);
    for (const col of [...ch, ...te]) for (const top of tops) expect(dist(col, top)).toBeGreaterThan(0.1);
    for (const c1 of ch) for (const c2 of te) expect(dist(c1, c2)).toBeGreaterThan(0.05);
  });

  test('해제: 지오메트리와 재질 dispose 가 한 번씩', () => {
    const w = createWorldLayer({ climate: 'temperate', quality: 'high' });
    const spies: ReturnType<typeof vi.spyOn>[] = [];
    for (const m of meshes(w.object)) {
      spies.push(vi.spyOn(m.geometry, 'dispose'), vi.spyOn(mat(m), 'dispose'));
    }
    expect(spies.length).toBe(8);
    w.dispose();
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1);
  });
});
