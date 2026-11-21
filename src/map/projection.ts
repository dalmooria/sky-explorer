/** 지도가 그려지는 사각형(화면 픽셀). 가로:세로는 2:1이다. */
export interface MapRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 2:1 비율을 지키며 화면 가운데에 가장 크게 맞춘다. */
export function fitMap(viewWidth: number, viewHeight: number): MapRect {
  const width = Math.min(viewWidth, viewHeight * 2);
  const height = width / 2;
  return { x: (viewWidth - width) / 2, y: (viewHeight - height) / 2, width, height };
}

/** 등장방형 투영: 왼쪽 위가 (위도 90, 경도 -180). */
export function toMap(rect: MapRect, latDeg: number, lonDeg: number): { x: number; y: number } {
  return {
    x: rect.x + ((lonDeg + 180) / 360) * rect.width,
    y: rect.y + ((90 - latDeg) / 180) * rect.height,
  };
}

/** 화면 좌표를 위도·경도로. 지도 밖이면 null. */
export function fromMap(
  rect: MapRect,
  x: number,
  y: number,
): { latDeg: number; lonDeg: number } | null {
  if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) return null;
  return {
    lonDeg: ((x - rect.x) / rect.width) * 360 - 180,
    latDeg: 90 - ((y - rect.y) / rect.height) * 180,
  };
}
