import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { MAP_COLS, MAP_ROWS } from './land-mask';
import { cellShade, drawMap, MAP_COLORS, type MapMarker } from './map-render';
import type { MapRect } from './projection';

interface Fill {
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function fakeContext() {
  const fills: Fill[] = [];
  const ctx = {
    fillStyle: '' as string,
    fillRect(x: number, y: number, w: number, h: number) {
      fills.push({ color: this.fillStyle, x, y, w, h });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
}

describe('cellShade', () => {
  it('고도에 따라 낮·박명·밤', () => {
    expect(cellShade(5)).toBe('day');
    expect(cellShade(-3)).toBe('twilight');
    expect(cellShade(-6.1)).toBe('night');
    expect(cellShade(0)).toBe('twilight');
    expect(cellShade(-6)).toBe('twilight');
  });
});

describe('drawMap', () => {
  const rect: MapRect = { x: 10, y: 20, width: 360, height: 180 };
  const when = new Date('2026-11-21T03:00:00Z');
  const pick = (id: string) => PLACES.find((p) => p.id === id)!;
  const markers: MapMarker[] = [
    { place: pick('seoul'), selected: true, current: false, mine: false },
    { place: pick('london'), selected: false, current: true, mine: false },
    { place: pick('auckland'), selected: false, current: false, mine: true },
    { place: pick('honolulu'), selected: false, current: false, mine: false },
  ];

  it('칸 수 + 표식 수를 넘지 않게 칠하고, 표식마다 점이 하나씩, 모두 rect 안', () => {
    const { ctx, fills } = fakeContext();
    drawMap(ctx, rect, when, markers);
    expect(fills.length).toBeLessThanOrEqual(MAP_COLS * MAP_ROWS + markers.length);
    // 같은 색의 이어진 칸을 합치므로 실제로는 훨씬 적다
    expect(fills.length).toBeLessThan(MAP_COLS * MAP_ROWS);
    const dotColors = [
      MAP_COLORS.selected,
      MAP_COLORS.current,
      MAP_COLORS.mine,
      MAP_COLORS.city,
    ];
    for (const c of dotColors) {
      expect(fills.filter((f) => f.color === c)).toHaveLength(1);
    }
    for (const f of fills) {
      expect(f.x).toBeGreaterThanOrEqual(rect.x);
      expect(f.y).toBeGreaterThanOrEqual(rect.y);
      expect(f.x + f.w).toBeLessThanOrEqual(rect.x + rect.width);
      expect(f.y + f.h).toBeLessThanOrEqual(rect.y + rect.height);
      expect(Number.isInteger(f.x) && Number.isInteger(f.y)).toBe(true);
      expect(Number.isInteger(f.w) && f.w > 0).toBe(true);
      expect(Number.isInteger(f.h) && f.h > 0).toBe(true);
    }
  });

  it('소수 좌표 rect에서도 모든 칠이 rect 안, w·h는 양의 정수', () => {
    const frac: MapRect = { x: 0.5, y: 10.4, width: 301.3, height: 150.65 };
    const { ctx, fills } = fakeContext();
    drawMap(ctx, frac, when, markers);
    for (const f of fills) {
      expect(f.x).toBeGreaterThanOrEqual(frac.x);
      expect(f.y).toBeGreaterThanOrEqual(frac.y);
      expect(f.x + f.w).toBeLessThanOrEqual(frac.x + frac.width);
      expect(f.y + f.h).toBeLessThanOrEqual(frac.y + frac.height);
      expect(Number.isInteger(f.w) && f.w > 0).toBe(true);
      expect(Number.isInteger(f.h) && f.h > 0).toBe(true);
    }
  });

  it('가장자리 도시의 표식 사각형도 지도 안에 들어온다 (320x160)', () => {
    const small: MapRect = { x: 0, y: 0, width: 320, height: 160 };
    const edge: MapMarker[] = ['auckland', 'honolulu', 'tromso', 'ushuaia'].map((id) => ({
      place: pick(id),
      selected: true,
      current: false,
      mine: false,
    }));
    // 도시 네 곳은 반올림 덕에 겨우 들어오므로, 지도 모서리(경도 180, 위도 -90)의 가짜 도시도 함께 본다.
    edge.push({
      place: { ...pick('auckland'), id: 'corner', latDeg: -90, lonDeg: 180 },
      selected: true,
      current: false,
      mine: false,
    });
    const { ctx, fills } = fakeContext();
    drawMap(ctx, small, when, edge);
    const dots = fills.filter((f) => f.color === MAP_COLORS.selected);
    expect(dots).toHaveLength(5);
    for (const f of dots) {
      expect(f.x).toBeGreaterThanOrEqual(small.x);
      expect(f.y).toBeGreaterThanOrEqual(small.y);
      expect(f.x + f.w).toBeLessThanOrEqual(small.x + small.width);
      expect(f.y + f.h).toBeLessThanOrEqual(small.y + small.height);
    }
  });

  it('표식이 없으면 칸만 칠하고 전체 면적이 rect와 같다', () => {
    const { ctx, fills } = fakeContext();
    drawMap(ctx, rect, when, []);
    const area = fills.reduce((s, f) => s + f.w * f.h, 0);
    expect(area).toBeCloseTo(rect.width * rect.height, 6);
  });

  it('낮과 밤 색이 모두 나온다', () => {
    const { ctx, fills } = fakeContext();
    drawMap(ctx, rect, when, []);
    const colors = new Set(fills.map((f) => f.color));
    expect(colors.has(MAP_COLORS.landDay) || colors.has(MAP_COLORS.seaDay)).toBe(true);
    expect(colors.has(MAP_COLORS.landNight) || colors.has(MAP_COLORS.seaNight)).toBe(true);
  });
});
