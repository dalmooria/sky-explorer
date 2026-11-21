import type { Box } from './box-mesh';

export const CHARACTER_HEIGHT_M = 1.7;
export const EYE_HEIGHT_M = 1.6;

const BOOT = 0x3a2a20;
const TROUSERS = 0x2d4a32;
const COAT = 0xb8841f;
const SLEEVE = 0x9a6e1c;
const SCARF = 0xc8382e;
const SKIN = 0xf0c9a0;
const EYE = 0x2a2a35;
const HAT_BRIM = 0x7d5230;
const HAT_CROWN = 0x5a3818;
const PACK = 0x6e6258;

/**
 * 목도리와 챙 넓은 모자를 쓴 탐험가. 발바닥이 y = 0, 앞이 −Z, 등짐이 +Z(뒤).
 * 키 1.7 m(모자 꼭대기). 상자 17개.
 */
export function characterBoxes(): Box[] {
  return [
    // 장화와 다리
    { min: [-0.26, 0, -0.18], max: [-0.04, 0.15, 0.1], color: BOOT },
    { min: [0.04, 0, -0.18], max: [0.26, 0.15, 0.1], color: BOOT },
    { min: [-0.22, 0.15, -0.1], max: [-0.03, 0.75, 0.1], color: TROUSERS },
    { min: [0.03, 0.15, -0.1], max: [0.22, 0.75, 0.1], color: TROUSERS },
    // 몸과 팔
    { min: [-0.28, 0.75, -0.15], max: [0.28, 1.3, 0.15], color: COAT },
    { min: [-0.42, 0.8, -0.1], max: [-0.28, 1.28, 0.1], color: SLEEVE },
    { min: [0.28, 0.8, -0.1], max: [0.42, 1.28, 0.1], color: SLEEVE },
    // 목도리: 목을 두르는 고리와 앞으로 늘어진 끝자락
    { min: [-0.3, 1.26, -0.19], max: [0.3, 1.38, 0.19], color: SCARF },
    { min: [0.08, 0.92, -0.2], max: [0.22, 1.26, -0.15], color: SCARF },
    // 머리와 눈
    { min: [-0.2, 1.36, -0.19], max: [0.2, 1.6, 0.19], color: SKIN },
    { min: [-0.12, 1.47, -0.2], max: [-0.06, 1.54, -0.19], color: EYE },
    { min: [0.06, 1.47, -0.2], max: [0.12, 1.54, -0.19], color: EYE },
    // 챙 넓은 모자
    { min: [-0.32, 1.58, -0.32], max: [0.32, 1.62, 0.32], color: HAT_BRIM },
    { min: [-0.2, 1.62, -0.19], max: [0.2, 1.7, 0.19], color: HAT_CROWN },
    // 등짐
    { min: [-0.2, 0.85, 0.15], max: [0.2, 1.25, 0.32], color: PACK },
    { min: [-0.15, 1.25, 0.17], max: [0.15, 1.33, 0.3], color: HAT_CROWN },
    { min: [-0.12, 0.8, 0.17], max: [0.12, 0.85, 0.3], color: BOOT },
  ];
}
