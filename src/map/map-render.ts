import type { Place } from '../astro/types';
import { sunAltitudeFrom, subsolarPoint } from '../astro/subsolar';
import { isLand, MAP_COLS, MAP_ROWS } from './land-mask';
import { toMap, type MapRect } from './projection';

export type CellShade = 'day' | 'twilight' | 'night';

/** 해 고도(도)로 칸의 낮·박명·밤을 나눈다. 0도와 -6도는 박명에 든다. */
export function cellShade(sunAltDeg: number): CellShade {
  if (sunAltDeg > 0) return 'day';
  if (sunAltDeg >= -6) return 'twilight';
  return 'night';
}

export const MAP_COLORS = {
  seaDay: '#4f8fc0',
  seaTwilight: '#2f5a85',
  seaNight: '#13233d',
  landDay: '#8fbf6a',
  landTwilight: '#5f8a54',
  landNight: '#26402f',
  city: '#fff4c2',
  selected: '#ff6b6b',
  current: '#ffd23f',
  mine: '#5ee6ff',
} as const;

const SEA: Record<CellShade, string> = {
  day: MAP_COLORS.seaDay,
  twilight: MAP_COLORS.seaTwilight,
  night: MAP_COLORS.seaNight,
};
const LAND: Record<CellShade, string> = {
  day: MAP_COLORS.landDay,
  twilight: MAP_COLORS.landTwilight,
  night: MAP_COLORS.landNight,
};

export interface MapMarker {
  place: Place;
  selected: boolean;
  current: boolean;
  mine: boolean;
}

const DOT = 6;
const DOT_BIG = 10;

function markerStyle(m: MapMarker): { color: string; size: number } {
  if (m.selected) return { color: MAP_COLORS.selected, size: DOT_BIG };
  if (m.current) return { color: MAP_COLORS.current, size: DOT_BIG };
  if (m.mine) return { color: MAP_COLORS.mine, size: DOT_BIG };
  return { color: MAP_COLORS.city, size: DOT };
}

/** 지도 칸(육지·바다, 낮·밤)과 도시 점을 그린다. 글자는 그리지 않는다. */
export function drawMap(
  ctx: CanvasRenderingContext2D,
  rect: MapRect,
  when: Date,
  markers: readonly MapMarker[],
): void {
  const sub = subsolarPoint(when);
  // 사각형을 안쪽 정수 픽셀로 한 번만 맞추고, 모든 칸의 경계를 그 안에서 나눈다.
  const left = Math.ceil(rect.x);
  const right = Math.floor(rect.x + rect.width);
  const top = Math.ceil(rect.y);
  const bottom = Math.floor(rect.y + rect.height);
  const edgeX = (col: number) => left + Math.round((col * (right - left)) / MAP_COLS);
  const edgeY = (row: number) => top + Math.round((row * (bottom - top)) / MAP_ROWS);

  for (let row = 0; row < MAP_ROWS; row++) {
    const latDeg = 90 - (row + 0.5) * (180 / MAP_ROWS);
    const y0 = edgeY(row);
    const h = edgeY(row + 1) - y0;
    let runStart = 0;
    let runColor = '';
    for (let col = 0; col <= MAP_COLS; col++) {
      let color = '';
      if (col < MAP_COLS) {
        const lonDeg = -180 + (col + 0.5) * (360 / MAP_COLS);
        const shade = cellShade(sunAltitudeFrom(sub, latDeg, lonDeg));
        color = isLand(col, row) ? LAND[shade] : SEA[shade];
      }
      if (color !== runColor) {
        if (runColor !== '') {
          const x0 = edgeX(runStart);
          ctx.fillStyle = runColor;
          ctx.fillRect(x0, y0, edgeX(col) - x0, h);
        }
        runStart = col;
        runColor = color;
      }
    }
  }

  // 평범한 도시를 먼저, 강조된 도시를 나중에 그려 위에 오게 한다.
  const rank = (m: MapMarker) => (m.selected ? 3 : m.current ? 2 : m.mine ? 1 : 0);
  const ordered = [...markers].sort((a, b) => rank(a) - rank(b));
  for (const m of ordered) {
    const { color, size } = markerStyle(m);
    const p = toMap(rect, m.place.latDeg, m.place.lonDeg);
    ctx.fillStyle = color;
    // 지도 가장자리 도시는 점 사각형이 지도 밖으로 나가지 않게 안으로 민다(고르기는 실제 위치를 쓴다).
    const x = Math.min(Math.max(Math.round(p.x) - size / 2, left), right - size);
    const y = Math.min(Math.max(Math.round(p.y) - size / 2, top), bottom - size);
    ctx.fillRect(x, y, size, size);
  }
}
