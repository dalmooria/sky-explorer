// 달 그리기: 위상과, 달 지도 격자(MOON_MAP)에서 읽은 표면의 밝기. 빛무리·그림자·무작위 없음.
//
// 원판의 한 점(원판 반지름 단위; e = 달의 동쪽 방향, n = 달의 북극 방향)의 밝기는 `makeShader` 한 곳에서만 정한다.
// 그리는 길은 둘이다:
//   1) 그림판(레이어)이 있으면: 달에 붙은 방향(위 = 달의 북극, 오른쪽 = 달의 동쪽)으로 보이는 부분의 원판을 한 번 그려 두고,
//      변환(회전·뒤집기)을 걸어 drawImage 로 관측창에 놓는다(drawImage 는 변환과 자르기를 따른다). 열쇠가 같으면 다시 그리지 않는다.
//   2) 없으면(시험, 캔버스가 없는 곳): 관측창의 기기 픽셀마다 같은 함수로 밝기를 구해 한 줄씩 같은 밝기를 묶어 fillRect 로 칠한다.
// putImageData 는 관측창에 쓰지 않는다(변환과 자르기를 무시한다). 그림판 안에서만 쓴다.
// 관측창보다 큰 달도 테두리 안쪽(반지름 − 테두리 굵기)까지만 그린다.
import { moonView, type MoonView } from '../astro/moon-view';
import { isDrawable, moonDetail } from './detail';
import { fieldOffsetDeg } from './eyepiece-geometry';
import { BORDER_WIDTH_PX, skyRgb, ZOOM_HINT, type DrawInput, type DrawResult, type Note, type ObserveFrame } from './frame';
import { MOON_MAP } from './reference-data';
import { fillDot } from './star-dot';
import { stepNote } from './note-role';

const DEG = Math.PI / 180;
export const MOON_TELESCOPE_NOTE = '이 화면의 달 무늬는 달 지름의 1/57보다 작은 것은 담지 못해.';
export const MOON_LARGER_NOTE = '달이 시야보다 커서 일부만 보여.';
/** 진짜 시야(확대 1)에는 들어오는데 확대한 화면(확대 4·16)보다 크다. */
export const MOON_LARGER_SCREEN_NOTE = '달이 확대한 화면보다 커서 일부만 보여.';
export const MOON_NO_MAP_NOTE = '달의 무늬는 이 화면에 그리지 않았어.';
export const MOON_NEAR_NEW_NOTE = '지금은 달이 거의 보이지 않는 때야.';
/** 조명 비율이 이보다 작으면 거의 보이지 않는 때로 본다(가정). */
const NEAR_NEW_FRACTION = 0.02;
/**
 * 지름 2px 아래의 달: 밝기 = 바탕 + (보름의 밝기 − 바탕) × 조명 비율^0.5.
 * 지수 0.5 는 가정이다(밝은 부분의 넓이에 비례하는 빛을, 눈이 느끼는 밝기에 가깝게 누그러뜨린 값).
 */
const TINY_PHASE_EXPONENT = 0.5;
/** 지도가 없을 때 원판 한 가지 밝기(가정). */
const NO_MAP_GREY = 170;
/** 원판의 반지름이 이보다 작으면(px) 위상과 무늬를 담을 수 없어 점 하나로 그린다. */
const DOT_BELOW_RADIUS_PX = 2;

export interface MoonMapData {
  cols: number;
  rows: number;
  data: Uint8Array;
}
type Libration = { lon: number; lat: number };
const NO_LIBRATION: Libration = { lon: 0, lat: 0 };

/**
 * 원판 위의 점(e: 달의 동쪽, n: 달의 북극 방향, 원판 반지름 단위)을 달 표면의 경도·위도(도)로. 정사영.
 * 지구를 향한 점은 칭동(lon, lat)이다. 원판 밖이면 null. 그리는 고리도 이 계산(`projector`)을 쓴다.
 */
export function diskToSurface(e: number, n: number, lib: Libration = NO_LIBRATION): { lonDeg: number; latDeg: number } | null {
  const zz = 1 - e * e - n * n;
  if (zz < 0) return null;
  const out = new Float64Array(2);
  projector(lib)(e, n, Math.sqrt(zz), out);
  return { lonDeg: out[0], latDeg: out[1] };
}

/**
 * 하늘의 방향(달 반지름 단위로 동쪽 east, 북쪽 north)을 달 표면의 경도·위도(도)로.
 * 달의 북극은 방향각 poleDeg 쪽, 달의 동쪽(+경도, 위난의 바다 쪽)은 그보다 90° 작은 방향각(하늘의 서쪽 쪽)이다.
 */
export function selenographicAt(east: number, north: number, poleDeg: number, lib: Libration = NO_LIBRATION): { lonDeg: number; latDeg: number } | null {
  const cp = Math.cos(poleDeg * DEG);
  const sp = Math.sin(poleDeg * DEG);
  return diskToSurface(-east * cp + north * sp, north * cp + east * sp, lib);
}

/**
 * 원판 좌표(e, n, z: z 는 지구 쪽) → 달 표면의 경도·위도. 달에 붙은 좌표(x: 경도 0°, y: 경도 90°E, z: 북극)에서
 * 지구 쪽 축 Z = 칭동의 점, 원판의 위 Y = 북극을 Z 에 수직으로 만든 것, 원판의 오른쪽 X = Y × Z (달의 동쪽).
 */
function projector(lib: Libration): (e: number, n: number, z: number, out: Float64Array) => void {
  const cL = Math.cos(lib.lon * DEG);
  const sL = Math.sin(lib.lon * DEG);
  const cB = Math.cos(lib.lat * DEG);
  const sB = Math.sin(lib.lat * DEG);
  const X = [-sL, cL, 0];
  const Y = [-sB * cL, -sB * sL, cB];
  const Z = [cB * cL, cB * sL, sB];
  return (e, n, z, out) => {
    const bx = e * X[0] + n * Y[0] + z * Z[0];
    const by = e * X[1] + n * Y[1] + z * Z[1];
    const bz = e * X[2] + n * Y[2] + z * Z[2];
    out[0] = Math.atan2(by, bx) / DEG;
    out[1] = Math.asin(Math.max(-1, Math.min(1, bz))) / DEG;
  };
}

// ---- 지도: featureArcsec 에 맞춰 이웃 칸을 평균한 격자(지도와 반지름 h 도마다 한 번 만들어 둔다)
const blurredCache = new WeakMap<MoonMapData, Map<number, Float32Array>>();

/** 위도 ±h, 경도 ±h ÷ cos(위도) 안의 칸 평균. h 가 한 칸의 절반 이하이면 원래 격자. */
function blurredMap(map: MoonMapData, hDeg: number): Float32Array {
  let cache = blurredCache.get(map);
  if (!cache) blurredCache.set(map, (cache = new Map()));
  const key = Math.round(hDeg * 100) / 100;
  const known = cache.get(key);
  if (known) return known;
  const { cols, rows, data } = map;
  const cellDeg = 180 / rows;
  const out = new Float32Array(cols * rows);
  if (key <= cellDeg / 2) {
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
      const base = r * (cols + 1);
      const a = ((c0 % cols) + cols) % cols;
      const len = c1 - c0 + 1;
      if (a + len <= cols) return prefix[base + a + len] - prefix[base + a];
      return prefix[base + cols] - prefix[base + a] + prefix[base + (a + len - cols)];
    };
    const hRows = Math.round(key / cellDeg);
    // 줄마다 경도 방향 반폭(칸): 위도가 높을수록 같은 거리에 칸이 더 많다
    const half = new Int32Array(rows);
    for (let r = 0; r < rows; r++) {
      const cosLat = Math.max(Math.cos((90 - (r + 0.5) * cellDeg) * DEG), 1e-6);
      half[r] = Math.min(Math.floor(cols / 2) - 1, Math.round(key / cosLat / (360 / cols)));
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
  if (cache.size >= 16) cache.clear(); // 달의 크기와 확대마다 값이 달라서 오래된 것은 버린다
  cache.set(key, out);
  return out;
}

/** 격자의 쌍선형 보간. 열 0 은 경도 −180°, 행 0 은 위도 +90°. 열은 경도로 한 바퀴 돌고, 행은 끝에서 멈춘다. */
function sample(map: MoonMapData, grid: Float32Array, lonDeg: number, latDeg: number): number {
  const { cols, rows } = map;
  const c = ((lonDeg + 180) / 360) * cols - 0.5;
  const r = Math.min(rows - 1, Math.max(0, ((90 - latDeg) / 180) * rows - 0.5));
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

/** 원판의 한 점(e, n, z)이 해를 받는가. 밝은 쪽은 북극에서 동쪽으로 limbFromPoleDeg 돈 방향(원판의 동쪽 e 는 방향각이 90° 작은 쪽). */
function makeLit(k: number, limbFromPoleDeg: number): (e: number, n: number, z: number) => boolean {
  const cosI = Math.max(-1, Math.min(1, 2 * k - 1));
  const sinI = Math.sqrt(1 - cosI * cosI);
  const cb = Math.cos(limbFromPoleDeg * DEG);
  const sb = Math.sin(limbFromPoleDeg * DEG);
  return (e, n, z) => (n * cb - e * sb) * sinI + z * cosI > 0;
}

/** 원판의 한 점(e, n, z)의 표면 밝기 0~255(위상과 상관없이). 지도가 없으면 한 가지 밝기. */
function makeAlbedo(lib: Libration, map: MoonMapData | null, grid: Float32Array | null): (e: number, n: number, z: number) => number {
  if (!map || !grid) return () => NO_MAP_GREY;
  const project = projector(lib);
  const out = new Float64Array(2);
  return (e, n, z) => {
    project(e, n, z, out);
    return Math.min(255, Math.max(0, Math.round(sample(map, grid, out[0], out[1]))));
  };
}

/** 원판의 한 점(e, n)의 밝기 0~255. 어두운 쪽이나 원판 밖이면 −1. 위의 두 함수를 합친 것(직접 칠하기가 쓴다). */
function makeShader(lit: ReturnType<typeof makeLit>, albedo: ReturnType<typeof makeAlbedo>): (e: number, n: number) => number {
  return (e, n) => {
    const zz = 1 - e * e - n * n;
    if (zz < 0) return -1;
    const z = Math.sqrt(zz);
    return lit(e, n, z) ? albedo(e, n, z) : -1;
  };
}

const greyStyle: string[] = Array.from({ length: 256 }, (_, g) => `rgb(${g}, ${g}, ${g})`);

/** 기기 픽셀 한 칸의 크기(틀의 단위). 변환이 없거나 읽지 못하면 1. */
function deviceScale(ctx: CanvasRenderingContext2D): number {
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  const s = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
  return Number.isFinite(s) && s > 0 ? s : 1;
}

export type MoonViewInput = Pick<MoonView, 'angularDiameterDeg' | 'illuminatedFraction' | 'brightLimbPaDeg' | 'northPolePaDeg'> & {
  librationDeg?: Libration;
};
export interface MoonDrawOptions {
  /** 달 지도. 없으면 모듈의 MOON_MAP. null 이면 지도 없이 그린다. */
  map?: MoonMapData | null;
  createLayer?: DrawInput['createLayer'];
}

/**
 * 그려 둔 원판의 열쇠에 쓰는 반올림 폭. 반올림 오차(폭의 절반)가 화면의 어느 점도 0.5 기기 픽셀 넘게 옮기지 않게
 * 원판의 기기 픽셀 반지름 Rd 에 맞춘다: 조명 비율 0.25 ÷ Rd(경계는 원판에서 −(2k − 1) 에 있다),
 * 밝은 쪽 방향과 칭동은 0.5 ÷ Rd 라디안. 작은 달에서는 0.002 와 0.25° 를 넘지 않는다.
 */
export function cacheSteps(Rd: number): { k: number; limbDeg: number; libDeg: number } {
  const r = Math.max(1, Rd);
  const angleDeg = Math.min(0.25, Math.max(1e-4, 0.5 / r / DEG));
  return { k: Math.min(0.002, Math.max(1e-6, 0.25 / r)), limbDeg: angleDeg, libDeg: angleDeg };
}

// 그려 둔 원판: 한 개만 둔다(쌓이지 않는다).
let layerCache: { key: string; factory: NonNullable<DrawInput['createLayer']>; source: CanvasImageSource } | null = null;
/**
 * 다시 그릴 때 쓰는 그림판과 픽셀 버퍼. 크기 N(과 만든 공장)이 같으면 새로 만들지 않고 다시 쓴다(해마다 넘기기에서는 매 장면 다시 그린다).
 * 다시 쓸 때는 버퍼를 0 으로 지우고 다 채운 뒤 putImageData 로 그림판 전체를 덮어쓴다(putImageData 는 섞지 않고 바꾼다).
 */
let layerStore: {
  factory: NonNullable<DrawInput['createLayer']>;
  n: number;
  layer: ReturnType<NonNullable<DrawInput['createLayer']>>;
  img: ImageData;
} | null = null;

/** 정해진 달의 값으로 그린다(시험은 위상을 골라 쓴다). */
export function drawMoonView(ctx: CanvasRenderingContext2D, frame: ObserveFrame, v: MoonViewInput, opts: MoonDrawOptions = {}): DrawResult {
  const map = opts.map === undefined ? MOON_MAP : opts.map;
  const detail = moonDetail(v.angularDiameterDeg, frame.optics, frame.shownFieldDeg);
  const hasMap = map !== null && !detail.steps.some((s) => s.id === 'moon-no-map');
  const telescopeNote = hasMap && frame.optics.kind === 'telescope';
  const notes: Note[] = [];
  for (const s of detail.steps) {
    // 넘치는지는 다른 그리기와 같이 진짜 시야와 견준다: 진짜 시야에 들어오면 확대한 화면만 넘친 것이다.
    if (s.id === 'moon-disk' && detail.diskFraction > 1) {
      const overTrueField = v.angularDiameterDeg > frame.optics.trueFovDeg;
      notes.push({ text: overTrueField ? MOON_LARGER_NOTE : MOON_LARGER_SCREEN_NOTE, basis: s.basis, role: 'size' });
    }
    else if (s.id === 'moon-feature' && !hasMap) notes.push({ text: MOON_NO_MAP_NOTE, basis: 'derived', role: 'other' });
    else if (s.id === 'moon-feature' && telescopeNote) continue; // 같은 말: 아래 1/57 문장 하나만
    else notes.push(stepNote(s));
  }
  if (telescopeNote) notes.push({ text: MOON_TELESCOPE_NOTE, basis: 'derived', role: 'other' });
  if (hasMap && frame.zoom < 16 && !isDrawable(detail.featureArcsec, frame)) notes.push({ text: ZOOM_HINT, role: 'hint' });
  const k = Math.min(1, Math.max(0, v.illuminatedFraction));
  if (k < NEAR_NEW_FRACTION) notes.push({ text: MOON_NEAR_NEW_NOTE, basis: 'assumed', role: 'visibility' });

  const R = frame.px(v.angularDiameterDeg / 2);
  if (!(R > 0) || !Number.isFinite(R)) return { notes, drew: false };
  const radiusArcsec = (v.angularDiameterDeg * 3600) / 2;
  const blurDeg = Math.round(((detail.featureArcsec / 2 / radiusArcsec) / DEG) * 100) / 100;
  const grid = hasMap && map ? blurredMap(map, blurDeg) : null;
  const usedMap = hasMap ? map : null;
  const lib = v.librationDeg ?? NO_LIBRATION;

  if (R < DOT_BELOW_RADIUS_PX) {
    // 위상도 무늬도 담을 수 없는 크기: 점 하나. 밝기는 조명 비율에 따라(가정), 거의 안 보이는 때는 그리지 않는다.
    if (k < NEAR_NEW_FRACTION) return { notes, drew: false };
    const full = usedMap && grid ? sample(usedMap, grid, lib.lon, lib.lat) : NO_MAP_GREY;
    const bg = skyRgb(frame.skyBrightness);
    const f = Math.pow(k, TINY_PHASE_EXPONENT);
    const c = bg.map((b) => Math.min(255, Math.max(0, Math.round(b + (full - b) * f))));
    fillDot(ctx, frame.cx, frame.cy, Math.max(R, (0.8 * frame.radiusPx) / 100), `rgb(${c[0]}, ${c[1]}, ${c[2]})`);
    return { notes, drew: true };
  }

  const s = deviceScale(ctx);
  const rc = frame.radiusPx - BORDER_WIDTH_PX;
  // 그려 둔 원판의 열쇠와 같은 값으로 그린다(반올림한 값). 반올림 폭은 기기 픽셀 반지름에 맞춰 화면에서 0.5px 이하만 옮긴다.
  const st = cacheSteps(Math.round(R * s));
  const kq = Math.round(k / st.k) * st.k;
  const limbQ = Math.round((((v.brightLimbPaDeg - v.northPolePaDeg) % 360 + 360) % 360) / st.limbDeg) * st.limbDeg;
  const libQ = { lon: Math.round(lib.lon / st.libDeg) * st.libDeg, lat: Math.round(lib.lat / st.libDeg) * st.libDeg };
  const lit = makeLit(kq, limbQ);
  const albedo = makeAlbedo(libQ, usedMap, grid);

  // 화면에서 달의 동쪽(e)과 북극(n) 방향의 단위 벡터
  const q = frame.zenithAngleDeg;
  const orient = frame.optics.orientation;
  const east = fieldOffsetDeg(1, v.northPolePaDeg - 90, q, orient);
  const north = fieldOffsetDeg(1, v.northPolePaDeg, q, orient);

  if (opts.createLayer) {
    drawViaLayer(ctx, frame, opts.createLayer, lit, albedo, { R, rc, s, east, north, mapCols: usedMap?.cols ?? 180 }, `${libQ.lon}|${libQ.lat}|${blurDeg}|${usedMap ? 'map' : 'none'}`, `${kq}|${limbQ}`);
    return { notes, drew: true };
  }
  drawDirect(ctx, frame, makeShader(lit, albedo), { R, rc, step: 1 / s, east, north });
  return { notes, drew: true };
}

interface Geometry {
  R: number;
  rc: number;
  east: { x: number; y: number };
  north: { x: number; y: number };
}

// 표면 밝기(위상과 상관없이)를 그림판의 픽셀마다 담아 둔다: 크기·평균 폭·칭동이 같으면 위상이 바뀌어도 다시 쓴다. 한 개만 둔다.
let albedoCache: { key: string; data: Int16Array } | null = null;

/**
 * 표면 밝기는 한 변이 block 픽셀인 칸의 가운데에서 한 번 구해 칸 전체에 쓴다(block 은 지도 한 칸이 화면에서 차지하는 크기의 1/4, 1~4).
 * 지도 한 칸보다 작은 차이라 보이지 않고, 첫 그리기가 빨라진다. 원판 밖에 걸친 칸은 픽셀마다 구한다.
 */
function albedoBuffer(N: number, visible: number, Rd: number, albedo: ReturnType<typeof makeAlbedo>, cellPx: number): Int16Array {
  const data = new Int16Array(N * N).fill(-1);
  const block = Math.max(1, Math.min(4, Math.floor(cellPx / 4)));
  const v2 = visible * visible;
  for (let bj = 0; bj < N; bj += block) {
    for (let bi = 0; bi < N; bi += block) {
      const bx = (bi + Math.min(block, N - bi) / 2 - visible) / Rd;
      const by = (bj + Math.min(block, N - bj) / 2 - visible) / Rd;
      const bzz = 1 - bx * bx - by * by;
      const blockValue = bzz > 0 ? albedo(bx, -by, Math.sqrt(bzz)) : -1;
      for (let j = bj; j < Math.min(N, bj + block); j++) {
        const y = j + 0.5 - visible;
        for (let i = bi; i < Math.min(N, bi + block); i++) {
          const x = i + 0.5 - visible;
          if (x * x + y * y > v2) continue;
          const e = x / Rd;
          const n = -y / Rd;
          const zz = 1 - e * e - n * n;
          if (zz < 0) continue;
          data[j * N + i] = blockValue >= 0 ? blockValue : albedo(e, n, Math.sqrt(zz));
        }
      }
    }
  }
  return data;
}

/** 그림판: 달에 붙은 방향(오른쪽 = 달의 동쪽, 위 = 북극)으로 보이는 부분(중심에서 min(R, rc) 안)을 기기 픽셀로 그려 두고 돌려 놓는다. */
function drawViaLayer(
  ctx: CanvasRenderingContext2D,
  frame: ObserveFrame,
  factory: NonNullable<DrawInput['createLayer']>,
  lit: ReturnType<typeof makeLit>,
  albedo: ReturnType<typeof makeAlbedo>,
  g: Geometry & { s: number; mapCols: number },
  albedoKeyPart: string,
  litKey: string,
): void {
  const Rd = Math.round(g.R * g.s); // 기기 픽셀로 반올림한 달의 반지름
  const visible = Math.min(Rd, Math.floor(g.rc * g.s));
  const N = Math.max(1, 2 * visible);
  const aKey = `${N}|${Rd}|${albedoKeyPart}`;
  const key = `${aKey}|${litKey}`;
  if (!layerCache || layerCache.key !== key || layerCache.factory !== factory) {
    if (!albedoCache || albedoCache.key !== aKey) {
      const cellPx = Rd * (360 / g.mapCols) * DEG;
      albedoCache = { key: aKey, data: albedoBuffer(N, visible, Rd, albedo, cellPx) };
    }
    const surface = albedoCache.data;
    if (!layerStore || layerStore.factory !== factory || layerStore.n !== N) {
      const made = factory(N, N);
      layerStore = { factory, n: N, layer: made, img: made.ctx.createImageData(N, N) };
    } else {
      layerStore.img.data.fill(0);
    }
    const { layer, img } = layerStore;
    const data = img.data;
    for (let j = 0; j < N; j++) {
      const n = -(j + 0.5 - visible) / Rd;
      for (let i = 0; i < N; i++) {
        const grey = surface[j * N + i];
        if (grey < 0) continue;
        const e = (i + 0.5 - visible) / Rd;
        if (!lit(e, n, Math.sqrt(Math.max(0, 1 - e * e - n * n)))) continue;
        const o = (j * N + i) * 4;
        data[o] = grey;
        data[o + 1] = grey;
        data[o + 2] = grey;
        data[o + 3] = 255;
      }
    }
    layer.ctx.putImageData(img, 0, 0);
    layerCache = { key, factory, source: layer.source };
  }
  const half = visible / g.s;
  ctx.save();
  // 그림의 x 축 → 화면에서 달의 동쪽, y 축(아래) → 화면에서 북극의 반대쪽. 크기는 틀의 단위(기기 픽셀 ÷ s).
  ctx.transform(g.east.x, g.east.y, -g.north.x, -g.north.y, frame.cx, frame.cy);
  ctx.drawImage(layerCache.source, -half, -half, 2 * half, 2 * half);
  ctx.restore();
}

/** 직접 칠하기: 관측창 안쪽과 원판이 겹치는 기기 픽셀만, 한 줄씩 같은 밝기를 묶어 fillRect. */
function drawDirect(ctx: CanvasRenderingContext2D, frame: ObserveFrame, shade: (e: number, n: number) => number, g: Geometry & { step: number }): void {
  const { R, rc, step } = g;
  const { cx, cy } = frame;
  // 화면 벡터(dx, dy) 의 원판 성분: e = (dx, dy)·east / R, n = (dx, dy)·north / R (east, north 는 서로 수직인 단위 벡터)
  const yTop = Math.max(cy - R, cy - rc);
  const yBottom = Math.min(cy + R, cy + rc);
  let current = '';
  for (let j = Math.floor(yTop / step); j * step < yBottom; j++) {
    const y0 = j * step;
    const y1 = y0 + step;
    const dy = y0 + step / 2 - cy;
    if (Math.abs(dy) > R) continue;
    const dyMax = Math.max(Math.abs(y0 - cy), Math.abs(y1 - cy));
    if (dyMax > rc) continue;
    const wD = Math.sqrt(R * R - dy * dy);
    const wE = Math.sqrt(rc * rc - dyMax * dyMax);
    const iStart = Math.max(Math.ceil((cx - wE) / step), Math.ceil((cx - wD) / step - 0.5));
    const iEnd = Math.min(Math.floor((cx + wE) / step) - 1, Math.floor((cx + wD) / step - 0.5));
    if (iEnd < iStart) continue;
    const e0 = (dy * g.east.y) / R;
    const n0 = (dy * g.north.y) / R;
    const ex = g.east.x / R;
    const nx = g.north.x / R;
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
      const grey = shade(e0 + ex * dx, n0 + nx * dx);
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
}

export function drawMoon(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  return drawMoonView(ctx, frame, moonView(input.place, input.when), { createLayer: input.createLayer });
}
