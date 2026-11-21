// 2도 칸의 육지/바다 격자. 원본과 만드는 방법은 tools/build-world-map.mjs 참고.
import mask from './land-mask.v1.json';

export const MAP_COLS = 180;
export const MAP_ROWS = 90;

let cells: Uint8Array | null = null;

function unpack(): Uint8Array {
  const out = new Uint8Array(MAP_COLS * MAP_ROWS);
  for (let r = 0; r < MAP_ROWS; r++) {
    const hex = mask.rowsHex[r];
    for (let c = 0; c < MAP_COLS; c++) {
      const nibble = parseInt(hex[c >> 2], 16);
      out[r * MAP_COLS + c] = (nibble >> (3 - (c & 3))) & 1;
    }
  }
  return out;
}

/** 칸 (열, 줄)이 육지인가. 열은 좌우로 이어지고(경도는 돈다), 범위 밖의 줄은 바다다. */
export function isLand(col: number, row: number): boolean {
  if (!Number.isInteger(row) || row < 0 || row >= MAP_ROWS) return false;
  const c = ((Math.trunc(col) % MAP_COLS) + MAP_COLS) % MAP_COLS;
  cells ??= unpack();
  return cells[row * MAP_COLS + c] === 1;
}
