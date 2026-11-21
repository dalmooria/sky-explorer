import * as THREE from 'three';
import type { Climate } from '../astro/types';
import type { Quality } from '../sky/quality';
import { boxesGeometry } from './box-mesh';
import { characterBoxes } from './character-model';
import { decorBoxes, decorStandInBoxes } from './decor';
import { PALETTES } from './palette';
import { buildTerrainGeometry, heightAt, TELESCOPE_POS } from './terrain';
import { telescopeBoxes } from './telescope-model';

export interface CharacterPose {
  x: number;
  z: number;
  headingDeg: number;
  bobM: number;
  visible: boolean;
}

export interface WorldLayer {
  readonly object: THREE.Group;
  /** 지형과 장식을 새 색으로 다시 만든다. 같은 값이면 아무것도 하지 않는다. */
  setClimate(climate: Climate): void;
  /** groundLight 의 값. 모든 재질의 color 에 곱수로 넣는다(선형). */
  setLight(level: number): void;
  setCharacter(pose: CharacterPose): void;
  dispose(): void;
}

// 하늘 바탕(atmosphere, renderOrder −2)보다 나중에 그린다.
const WORLD_RENDER_ORDER = -1;

function makeMesh(name: string, geometry: THREE.BufferGeometry): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.renderOrder = WORLD_RENDER_ORDER;
  return mesh;
}

export function createWorldLayer(options: { climate: Climate; quality: Quality }): WorldLayer {
  const object = new THREE.Group();
  object.name = 'world';
  let climate = options.climate;
  // 저사양도 장식 칸에는 단순한 상자를 그린다(막힌 칸이 보이지 않는 벽이 되지 않게).
  const decorFor = options.quality === 'low' ? decorStandInBoxes : decorBoxes;

  const terrain = makeMesh('terrain', buildTerrainGeometry(PALETTES[climate]));
  const decor = makeMesh('decor', boxesGeometry(decorFor(PALETTES[climate])));
  const character = makeMesh('character', boxesGeometry(characterBoxes()));
  const telescope = makeMesh('telescope', boxesGeometry(telescopeBoxes()));
  telescope.position.set(TELESCOPE_POS.x, heightAt(TELESCOPE_POS.x, TELESCOPE_POS.z), TELESCOPE_POS.z);
  const meshes = [terrain, decor, character, telescope];
  for (const m of meshes) object.add(m);
  let disposed = false;

  return {
    object,
    setClimate(next) {
      if (disposed || next === climate) return;
      climate = next;
      const palette = PALETTES[next];
      terrain.geometry.dispose();
      terrain.geometry = buildTerrainGeometry(palette);
      decor.geometry.dispose();
      decor.geometry = boxesGeometry(decorFor(palette));
    },
    setLight(level) {
      for (const m of meshes) (m.material as THREE.MeshBasicMaterial).color.setRGB(level, level, level);
    },
    setCharacter(pose) {
      character.visible = pose.visible;
      character.position.set(pose.x, heightAt(pose.x, pose.z) + pose.bobM, pose.z);
      // 모델의 앞은 −Z, 방위각은 동쪽으로 늘어난다. rotation.y 는 위에서 볼 때 반시계가 +.
      character.rotation.y = -THREE.MathUtils.degToRad(pose.headingDeg);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        object.remove(m);
      }
    },
  };
}
