import * as THREE from 'three';
import type { Horizontal } from '../astro/types';

/** 바라보는 방향과 시야각. 방위는 북 0°, 동 90°. */
export interface View {
  azDeg: number;
  altDeg: number;
  fovDeg: number;
}

const DEG = Math.PI / 180;

/** 방위·고도를 장면 좌표(북 −Z, 동 +X, 위 +Y)로. */
export function horizontalToScene(h: Horizontal, radius = 1): [number, number, number] {
  const az = h.azDeg * DEG;
  const alt = h.altDeg * DEG;
  const c = Math.cos(alt);
  return [radius * c * Math.sin(az), radius * Math.sin(alt), -radius * c * Math.cos(az)];
}

/** `skyRotation` 의 행 우선 3×3 을 Matrix4 로. v_scene = M · v_eqj. */
export function rotationMatrix(m: number[], target = new THREE.Matrix4()): THREE.Matrix4 {
  return target.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
}

/** 카메라를 원점에 두고 view 의 방위·고도를 바라보게 한다. */
export function orientCamera(camera: THREE.PerspectiveCamera, view: View): void {
  camera.position.set(0, 0, 0);
  // 카메라의 기본 시선은 −Z(북). Y축으로 −방위만큼 돌리면 방위 쪽을, X축으로 고도만큼 들면 위를 본다.
  camera.rotation.set(view.altDeg * DEG, -view.azDeg * DEG, 0, 'YXZ');
  if (camera.fov !== view.fovDeg) {
    camera.fov = view.fovDeg;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}
