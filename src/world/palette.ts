import { Color } from 'three';
import type { Climate } from '../astro/types';

/**
 * 기후대별 지면 색(sRGB 16진수, 낮의 색). 밤의 어두운 모습은 groundLight 가 곱해서 만든다.
 * 색은 모두 이 프로젝트가 직접 고른 것이다. 기후대는 색만 바꾸고 지형의 모양은 같다.
 */
export interface Palette {
  top: number;
  side: number;
  path: number;
  water: number;
  backdrop: number;
  decorA: number;
  decorB: number;
}

export const PALETTES: Record<Climate, Palette> = {
  temperate: {
    top: 0x6b8f5a,
    side: 0x7a6650,
    path: 0xb7a27c,
    water: 0x5c86a0,
    backdrop: 0x58774a,
    decorA: 0x4f7a45,
    decorB: 0x8a6f52,
  },
  tropical: {
    top: 0x4f9a54,
    side: 0x6f5a45,
    path: 0xc4ac7e,
    water: 0x3f9aa4,
    backdrop: 0x3f7f45,
    decorA: 0x2f7d46,
    decorB: 0xc77f5a,
  },
  arid: {
    top: 0xc2a06a,
    side: 0x9a7452,
    path: 0xdcc8a0,
    water: 0x6fa0a4,
    backdrop: 0xb48f5a,
    decorA: 0x8a8f5a,
    decorB: 0xa8643f,
  },
  polar: {
    top: 0xdce6ea,
    side: 0x8d9aa5,
    path: 0xb4c2cc,
    water: 0x7a9fb8,
    backdrop: 0xc9d6dc,
    decorA: 0x8aa0aa,
    decorB: 0x6d7f8c,
  },
};

const DARK_ALT_DEG = -6;
const BRIGHT_ALT_DEG = 6;
const NIGHT_LIGHT = 0.08;

/** 해 고도(도)에 따른 지면 밝기 배율(선형 공간). -6° 이하 0.08, +6° 이상 1, 사이는 직선. */
export function groundLight(sunAltDeg: number): number {
  if (sunAltDeg <= DARK_ALT_DEG) return NIGHT_LIGHT;
  if (sunAltDeg >= BRIGHT_ALT_DEG) return 1;
  const t = (sunAltDeg - DARK_ALT_DEG) / (BRIGHT_ALT_DEG - DARK_ALT_DEG);
  return NIGHT_LIGHT + (1 - NIGHT_LIGHT) * t;
}

/**
 * 둘레 바닥(backdrop)이 해 고도 sunAltDeg 에서 화면에 나오는 색(선형 Color). 세계 층은 같은 값을
 * 정점 색(backdrop, 선형) × 재질 색(groundLight)으로 만든다. 하늘의 정지 화면이 지평선 아래를 이 색으로 채운다.
 */
export function litBackdropColor(climate: Climate, sunAltDeg: number): Color {
  return new Color(PALETTES[climate].backdrop).multiplyScalar(groundLight(sunAltDeg));
}
