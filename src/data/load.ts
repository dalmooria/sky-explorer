/** 별 목록과 별자리 선을 불러와 검사한다. 무엇이든 잘못되면 DataLoadError. 별자리 그림의 정렬 자료는 따로(loadArtData). */
import { parseArtData, type ArtData } from '../sky/art-data';

export interface Star {
  id: number;
  hip: number | null;
  raHours: number;
  decDeg: number;
  mag: number;
  ci: number | null;
  pmRaMasYr: number;
  pmDecMasYr: number;
}

export interface Constellation {
  iau: string;
  nameKo: string;
  lines: number[][];
}

export interface SkyData {
  stars: Star[];
  byHip: Map<number, Star>;
  /** 키는 HYG id */
  names: Map<number, string>;
  constellations: Constellation[];
}

export class DataLoadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DataLoadError';
  }
}

const STAR_FIELDS = ['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'];

function dataUrl(name: string): string {
  // vite.config.ts 의 base 가 './' 이므로 앱 파일 기준의 상대 주소다.
  return `${import.meta.env.BASE_URL}data/${name}`;
}

async function fetchJson(fetchFn: typeof fetch, name: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(dataUrl(name));
  } catch (cause) {
    throw new DataLoadError(`${name}: request failed`, { cause });
  }
  if (!res.ok) throw new DataLoadError(`${name}: HTTP ${res.status}`);
  try {
    return await res.json();
  } catch (cause) {
    throw new DataLoadError(`${name}: invalid JSON`, { cause });
  }
}

function fail(message: string): never {
  throw new DataLoadError(message);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fail(`stars: ${what} is not a number`);
const numOrNull = (v: unknown, what: string): number | null => (v === null ? null : num(v, what));

function parseStars(raw: unknown): { stars: Star[]; names: Map<number, string> } {
  if (!isObject(raw) || raw.version !== 1) fail('stars: unsupported version');
  const fields = raw.fields;
  if (!Array.isArray(fields) || fields.length !== STAR_FIELDS.length || fields.some((f, i) => f !== STAR_FIELDS[i])) {
    fail('stars: unexpected fields');
  }
  if (!Array.isArray(raw.stars)) fail('stars: missing star list');
  const stars = raw.stars.map((row: unknown): Star => {
    if (!Array.isArray(row) || row.length !== STAR_FIELDS.length) fail('stars: bad row');
    return {
      id: num(row[0], 'id'),
      hip: numOrNull(row[1], 'hip'),
      raHours: num(row[2], 'raHours'),
      decDeg: num(row[3], 'decDeg'),
      mag: num(row[4], 'mag'),
      ci: numOrNull(row[5], 'ci'),
      pmRaMasYr: num(row[6], 'pmRaMasYr'),
      pmDecMasYr: num(row[7], 'pmDecMasYr'),
    };
  });
  const names = new Map<number, string>();
  if (raw.names !== undefined) {
    if (!isObject(raw.names)) fail('stars: bad names');
    for (const [id, name] of Object.entries(raw.names)) {
      if (typeof name !== 'string') fail('stars: bad name');
      names.set(Number(id), name);
    }
  }
  return { stars, names };
}

function parseConstellations(raw: unknown, byHip: Map<number, Star>): Constellation[] {
  if (!isObject(raw) || raw.version !== 1) fail('constellations: unsupported version');
  if (!Array.isArray(raw.constellations)) fail('constellations: missing list');
  return raw.constellations.map((c: unknown): Constellation => {
    if (!isObject(c) || typeof c.iau !== 'string' || typeof c.nameKo !== 'string' || !Array.isArray(c.lines)) {
      fail('constellations: bad entry');
    }
    const lines = c.lines.map((line: unknown) => {
      if (!Array.isArray(line)) fail(`constellations: ${c.iau} bad line`);
      return line.map((hip: unknown) => {
        if (typeof hip !== 'number' || !byHip.has(hip)) fail(`constellations: ${c.iau} uses HIP ${String(hip)} not in stars`);
        return hip;
      });
    });
    return { iau: c.iau, nameKo: c.nameKo, lines };
  });
}

export async function loadSkyData(fetchFn: typeof fetch = (input, init) => fetch(input, init)): Promise<SkyData> {
  const [starsRaw, constellationsRaw] = await Promise.all([
    fetchJson(fetchFn, 'stars.v1.json'),
    fetchJson(fetchFn, 'constellations.v1.json'),
  ]);
  const { stars, names } = parseStars(starsRaw);
  const byHip = new Map<number, Star>();
  for (const s of stars) if (s.hip !== null) byHip.set(s.hip, s);
  const constellations = parseConstellations(constellationsRaw, byHip);
  return { stars, byHip, names, constellations };
}

/**
 * 별자리 그림의 정렬 자료. 별 자료와 따로 받는다(Promise.all 에 넣지 않는다): 실패해도 앱은 뜬다.
 * 어떤 실패든 콘솔에 한 번 알리고 null.
 */
export async function loadArtData(fetchFn: typeof fetch = (input, init) => fetch(input, init)): Promise<ArtData | null> {
  try {
    const data = parseArtData(await fetchJson(fetchFn, 'constellation-art.v1.json'));
    if (!data) throw new DataLoadError('constellation-art.v1.json: invalid format');
    return data;
  } catch (err) {
    console.error('별자리 그림 자료를 불러오지 못했어요.', err);
    return null;
  }
}
