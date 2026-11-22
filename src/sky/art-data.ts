/**
 * 별자리 그림 정렬 자료(constellation-art.v1.json)의 타입과 검사. 이 파일 한 곳에서만 검사한다.
 * 불러올 수 있는 그림 파일은 items 의 file 뿐이다. 별자리 이름에서 파일 이름을 만들지 않는다.
 */

export interface ArtAnchor {
  u: number;
  v: number;
  hip: number;
  raDeg: number;
  decDeg: number;
}

export interface ArtItem {
  iau: string;
  file: string;
  pixel: [number, number];
  anchors: ArtAnchor[];
}

export interface ArtData {
  items: ArtItem[];
  excludedCount: number;
}

const IAU_RE = /^[A-Za-z]{2,4}$/;
const FILE_RE = /^[a-z0-9_-]+\.webp$/;
const MAX_PIXEL = 4096;
/** 정렬 별의 그림 좌표는 그림 밖으로 조금 나가도 된다. */
const UV_MIN = -0.5;
const UV_MAX = 1.5;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parseAnchor(raw: unknown): ArtAnchor | null {
  if (!isObj(raw)) return null;
  const { u, v, hip, raDeg, decDeg } = raw;
  if (!isFiniteNum(u) || u < UV_MIN || u > UV_MAX) return null;
  if (!isFiniteNum(v) || v < UV_MIN || v > UV_MAX) return null;
  if (!isFiniteNum(hip) || !Number.isSafeInteger(hip) || hip < 1) return null; // 히파르코스 번호는 1 이상의 안전한 정수
  if (!isFiniteNum(raDeg) || raDeg < 0 || raDeg >= 360) return null;
  if (!isFiniteNum(decDeg) || decDeg < -90 || decDeg > 90) return null;
  return { u, v, hip, raDeg, decDeg };
}

function parseItem(raw: unknown): ArtItem | null {
  if (!isObj(raw)) return null;
  const { iau, file, pixel, anchors } = raw;
  if (typeof iau !== 'string' || !IAU_RE.test(iau)) return null;
  if (typeof file !== 'string' || !FILE_RE.test(file)) return null;
  if (!Array.isArray(pixel) || pixel.length !== 2) return null;
  const [w, h] = pixel as unknown[];
  for (const p of [w, h]) {
    if (!isFiniteNum(p) || !Number.isInteger(p) || p <= 0 || p > MAX_PIXEL) return null;
  }
  if (!Array.isArray(anchors) || anchors.length !== 3) return null;
  const out: ArtAnchor[] = [];
  for (const a of anchors) {
    const parsed = parseAnchor(a);
    if (!parsed) return null;
    out.push(parsed);
  }
  return { iau, file, pixel: [w as number, h as number], anchors: out };
}

/** 형식이 하나라도 틀리면 null. 돌려주는 것은 위에 적은 필드만 담은 새 객체다. */
export function parseArtData(raw: unknown): ArtData | null {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.items)) return null;
  const items: ArtItem[] = [];
  const iaus = new Set<string>();
  const files = new Set<string>();
  for (const r of raw.items) {
    const item = parseItem(r);
    if (!item || iaus.has(item.iau) || files.has(item.file)) return null;
    iaus.add(item.iau);
    files.add(item.file);
    items.push(item);
  }
  const excludedCount = Array.isArray(raw.excluded) ? raw.excluded.length : 0;
  return { items, excludedCount };
}
