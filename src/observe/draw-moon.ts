// 달 그리기: 위상과, 달 지도 격자(MOON_MAP)에서 읽은 표면의 밝기. 빛무리·그림자·무작위 없음.
// 그리는 방법: 관측창 안쪽(테두리 안)과 달 원판이 겹치는 픽셀만, 한 줄씩 같은 밝기의 이웃을 묶어 fillRect 로 칠한다.
// putImageData 는 변환과 자르기를 무시해서 쓰지 않는다(화면 배율 dpr 이 2 이면 자리가 틀어진다).
// 픽셀은 지금 변환의 기기 픽셀 경계에 맞춘다(이음매가 생기지 않게).
import { moonView, type MoonView } from '../astro/moon-view';
import { isDrawable, moonDetail } from './detail';
import { BORDER_WIDTH_PX, ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { MOON_MAP } from './reference-data';
import { fillDot } from './star-dot';

const DEG = Math.PI / 180;
export const MOON_TELESCOPE_NOTE = '이 화면의 달 무늬는 달 지름의 1/57보다 작은 것은 담지 못해.';
export const MOON_LARGER_NOTE = '달이 시야보다 커서 일부만 보여.';
/** 지도가 없을 때 원판 한 가지 밝기(가정). */
const NO_MAP_GREY = 170;
/** 원판의 반지름이 이보다 작으면(px) 위상과 무늬를 담을 수 없어 점 하나로 그린다. */
const DOT_BELOW_RADIUS_PX = 2;

/**
 * 하늘의 방향(달 반지름 단위로 동쪽 east, 북쪽 north)을 달 표면의 경도·위도(도)로. 정사영.
 * 달의 북극은 방향각 poleDeg 쪽, 달의 동쪽(+경도, 위난의 바다 쪽)은 그보다 90° 작은 방향각(하늘의 서쪽 쪽)이다.
 * 지구를 향한 면의 가운데가 경도 0°, 위도 0°(칭동은 넣지 않는다). 원판 밖이면 null.
 */
export function selenographicAt(east: number, north: number, poleDeg: number): { lonDeg: number; latDeg: number } | null {
  const cp = Math.cos(poleDeg * DEG);
  const sp = Math.sin(poleDeg * DEG);
  const n = north * cp + east * sp;
  const e = -east * cp + north * sp;
  const zz = 1 - n * n - e * e;
  if (zz < 0) return null;
  return { lonDeg: Math.atan2(e, Math.sqrt(zz)) / DEG, latDeg: Math.asin(Math.max(-1, Math.min(1, n))) / DEG };
}

// ---- 지도: featureArcsec 에 맞춰 이웃 칸을 평균한 격자(반지름 h 도마다 한 번 만들어 둔다)
const blurred = new Map<number, Float32Array>();

/** 위도 ±h, 경도 ±h ÷ cos(위도) 안의 칸 평균. h 가 한 칸의 절반(1°) 이하이면 원래 격자. */
function blurredMap(hDeg: number): Float32Array | null {
  const map = MOON_MAP;
  if (!map) return null;
  const key = Math.round(hDeg * 100) / 100;
  const known = blurred.get(key);
  if (known) return known;
  const { cols, rows, data } = map;
  const out = new Float32Array(cols * rows);
  if (key <= 1) {
    for (let i = 0; i < data.length; i++) out[i] = data[i];
  } else {
    // 줄마다 누적 합(경도는 한 바퀴 돈다)
    const prefix = new Float64Array(rows * (cols + 1));
    for (let r = 0; r < rows; r++) {
      let acc = 0;
      for (let c = 0; c < cols; c++) {
        acc += data[r * cols + c];
        prefix[r * (cols + 1) + c + 1] = acc;
      }
    }
    const rowSum = (r: number, c0: number, c1: number): number => {
      // c0..c1 (포함), 범위는 한 바퀴를 넘지 않는다
      const base = r * (cols + 1);
      const a = ((c0 % cols) + cols) % cols;
      const len = c1 - c0 + 1;
      if (a + len <= cols) return prefix[base + a + len] - prefix[base + a];
      return prefix[base + cols] - prefix[base + a] + prefix[base + (a + len - cols)];
    };
    const cellDeg = 180 / rows;
    const hRows = Math.round(key / cellDeg);
    // 줄마다 경도 방향 반폭(칸): 위도가 높을수록 같은 거리에 칸이 더 많다
    const half = new Int32Array(rows);
    for (let r = 0; r < rows; r++) {
      const cosLat = Math.max(Math.cos((90 - (r + 0.5) * cellDeg) * DEG), 1e-6);
      half[r] = Math.min(Math.floor(cols / 2) - 1, Math.round(key / cosLat / cellDeg));
    }
    for (let r = 0; r < rows; r++) {
      const r0 = Math.max(0, r - hRows);
      const r1 = Math.min(rows - 1, r + hRows);
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        let count = 0;
        for (let rr = r0; rr <= r1; rr++) {
          sum += rowSum(rr, c - half[rr], c + half[rr]);
          count += 2 * half[rr] + 1;
        }
        out[r * cols + c] = sum / count;
      }
    }
  }
  if (blurred.size >= 16) blurred.clear(); // 달의 크기와 확대마다 값이 달라서 오래된 것은 버린다
  blurred.set(key, out);
  return out;
}

/** 격자의 쌍선형 보간. 열은 경도로 한 바퀴 돌고, 행은 끝에서 멈춘다. */
function sample(grid: Float32Array, lonDeg: number, latDeg: number): number {
  const cols = 180;
  const rows = 90;
  const c = (lonDeg + 180) / 2 - 0.5;
  const r = Math.min(rows - 1, Math.max(0, (90 - latDeg) / 2 - 0.5));
  const c0 = Math.floor(c);
  const fc = c - c0;
  const r0 = Math.floor(r);
  const fr = r - r0;
  const r1 = Math.min(rows - 1, r0 + 1);
  const a = ((c0 % cols) + cols) % cols;
  const b = (a + 1) % cols;
  const top = grid[r0 * cols + a] * (1 - fc) + grid[r0 * cols + b] * fc;
  const bottom = grid[r1 * cols + a] * (1 - fc) + grid[r1 * cols + b] * fc;
  return top * (1 - fr) + bottom * fr;
}

const greyStyle: string[] = Array.from({ length: 256 }, (_, g) => `rgb(${g}, ${g}, ${g})`);

/** 기기 픽셀 한 칸의 크기(틀의 단위). 변환이 없거나 읽지 못하면 1. */
function deviceStep(ctx: CanvasRenderingContext2D): number {
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  const s = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
  return Number.isFinite(s) && s > 0 ? 1 / s : 1;
}

export type MoonViewInput = Pick<MoonView, 'angularDiameterDeg' | 'illuminatedFraction' | 'brightLimbPaDeg' | 'northPolePaDeg'>;

/** 정해진 달의 값으로 그린다(시험은 위상을 골라 쓴다). */
export function drawMoonView(ctx: CanvasRenderingContext2D, frame: ObserveFrame, v: MoonViewInput): DrawResult {
  const detail = moonDetail(v.angularDiameterDeg, frame.optics, frame.shownFieldDeg);
  const notes: Note[] = [];
  for (const s of detail.steps) {
    if (s.id === 'moon-disk' && detail.diskFraction > 1) notes.push({ text: MOON_LARGER_NOTE, basis: s.basis });
    else notes.push({ text: s.textKo, basis: s.basis });
  }
  const hasMap = MOON_MAP !== null && !detail.steps.some((s) => s.id === 'moon-no-map');
  if (hasMap && frame.optics.kind === 'telescope') notes.push({ text: MOON_TELESCOPE_NOTE, basis: 'derived' });
  if (hasMap && frame.zoom < 16 && !isDrawable(detail.featureArcsec, frame)) notes.push({ text: ZOOM_HINT });

  const R = frame.px(v.angularDiameterDeg / 2);
  const radiusArcsec = (v.angularDiameterDeg * 3600) / 2;
  const grid = hasMap ? blurredMap((detail.featureArcsec / 2 / radiusArcsec) / DEG) : null;
  if (!(R > 0) || !Number.isFinite(R)) return { notes };

  if (R < DOT_BELOW_RADIUS_PX) {
    // 위상도 무늬도 담을 수 없는 크기: 지구를 향한 면 가운데의 (평균한) 밝기로 점 하나
    const g = grid ? Math.round(sample(grid, 0, 0)) : NO_MAP_GREY;
    fillDot(ctx, frame.cx, frame.cy, Math.max(R, (0.8 * frame.radiusPx) / 100), greyStyle[Math.min(255, Math.max(0, g))]);
    return { notes };
  }

  const step = deviceStep(ctx);
  const rc = frame.radiusPx - BORDER_WIDTH_PX;
  const { cx, cy } = frame;
  const q = frame.zenithAngleDeg * DEG;
  const cq = Math.cos(q);
  const sq = Math.sin(q);
  const flipX = frame.optics.orientation === 'upright' ? 1 : -1;
  const flipY = frame.optics.orientation === 'rotated180' ? -1 : 1;
  const cp = Math.cos(v.northPolePaDeg * DEG);
  const sp = Math.sin(v.northPolePaDeg * DEG);
  const cb = Math.cos(v.brightLimbPaDeg * DEG);
  const sb = Math.sin(v.brightLimbPaDeg * DEG);
  const cosI = Math.max(-1, Math.min(1, 2 * v.illuminatedFraction - 1));
  const sinI = Math.sqrt(1 - cosI * cosI);

  const yTop = Math.max(cy - R, cy - rc);
  const yBottom = Math.min(cy + R, cy + rc);
  let current = '';
  for (let j = Math.floor(yTop / step); j * step < yBottom; j++) {
    const y0 = j * step;
    const y1 = y0 + step;
    const yc = y0 + step / 2;
    const dy = yc - cy;
    if (Math.abs(dy) > R) continue;
    const dyMax = Math.max(Math.abs(y0 - cy), Math.abs(y1 - cy));
    if (dyMax > rc) continue;
    const wD = Math.sqrt(R * R - dy * dy);
    const wE = Math.sqrt(rc * rc - dyMax * dyMax);
    const iStart = Math.max(Math.ceil((cx - wE) / step), Math.ceil((cx - wD) / step - 0.5));
    const iEnd = Math.min(Math.floor((cx + wE) / step) - 1, Math.floor((cx + wD) / step - 0.5));
    if (iEnd < iStart) continue;
    // 이 줄에서 하늘의 동·북 성분은 x 에 대해 직선이다: east = e0 + ex·x, north = n0 + nx·x (달 반지름 단위)
    const uy = (flipY * dy) / R;
    const e0 = -uy * sq;
    const n0 = -uy * cq;
    const ex = (-flipX * cq) / R;
    const nx = (flipX * sq) / R;
    let runStart = -1;
    let runGrey = -1;
    const flush = (endExclusive: number) => {
      if (runStart < 0) return;
      const style = greyStyle[runGrey];
      if (style !== current) {
        ctx.fillStyle = style;
        current = style;
      }
      ctx.fillRect(runStart * step, y0, (endExclusive - runStart) * step, step);
      runStart = -1;
    };
    for (let i = iStart; i <= iEnd; i++) {
      const dx = (i + 0.5) * step - cx;
      const east = e0 + ex * dx;
      const north = n0 + nx * dx;
      const zz = 1 - east * east - north * north;
      const z = zz > 0 ? Math.sqrt(zz) : 0;
      const u = north * cb + east * sb;
      let grey = -1;
      if (u * sinI + z * cosI > 0) {
        if (grid) {
          const n = north * cp + east * sp;
          const e = -east * cp + north * sp;
          const lat = Math.asin(Math.max(-1, Math.min(1, n))) / DEG;
          const lon = Math.atan2(e, z) / DEG;
          grey = Math.min(255, Math.max(0, Math.round(sample(grid, lon, lat))));
        } else grey = NO_MAP_GREY;
      }
      if (grey !== runGrey || grey < 0) {
        flush(i);
        if (grey >= 0) {
          runStart = i;
          runGrey = grey;
        } else runGrey = -1;
      }
    }
    flush(iEnd + 1);
  }
  return { notes };
}

export function drawMoon(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  return drawMoonView(ctx, frame, moonView(input.place, input.when));
}
