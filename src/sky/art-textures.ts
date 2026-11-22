// 별자리 그림을 필요할 때 불러와 1채널로 바꾸고, 메모리 한도 안에서 보관하고, 안 쓰는 것을 놓아 주는 보관소.
// GPU(three.js 텍스처) 쪽은 그림 층이 맡는다. 여기는 받기, 변환, 보관만 한다.

export const ART_BUDGET_BYTES = 12 * 1024 * 1024;
export const ART_IDLE_MS = 10_000;
/** 그림 한 장을 받고 푸는 데 기다리는 시간. 넘으면 받기를 끊고 실패로 다룬다(멈춘 받기가 네 자리 가운데 하나를 계속 잡지 않게). 이 앱이 정한 값. */
export const ART_FETCH_TIMEOUT_MS = 20_000;
const MAX_IN_FLIGHT = 4;
const FILE_RE = /^[a-z0-9_-]+\.webp$/;

export interface ArtImage { width: number; height: number; data: Uint8Array }
export interface RgbaImage { width: number; height: number; rgba: Uint8ClampedArray }
export interface ArtTextureStore {
  /** 있으면 바로 돌려준다. 없으면 불러오기를 시작하고 null. */
  want(file: string): ArtImage | null;
  /** 지금 쓰이는 파일들. 여기에 없고 ART_IDLE_MS 넘게 쓰이지 않은 것, 한도를 넘길 때 여기에 없는 것을 오래된 순으로 버린다. */
  keep(files: readonly string[], nowMs: number): void;
  bytes(): number;
  onLoaded(listener: (file: string) => void): () => void;
  clear(): void;
}

/** 1채널 그림의 모든 밉 단계(1×1 까지)의 바이트 합. */
export function mipBytes(width: number, height: number): number {
  let w = Math.max(1, Math.floor(width));
  let h = Math.max(1, Math.floor(height));
  let total = 0;
  for (;;) {
    total += w * h;
    if (w === 1 && h === 1) return total;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
}

/** RGBA → 1채널(R=G=B면 R, 아니면 셋의 평균을 반올림). maxSide 를 넘으면 정수 배로 상자 평균으로 줄인다. */
function convert(img: RgbaImage, maxSide: number): ArtImage {
  const { width, height, rgba } = img;
  if (!(width >= 1 && height >= 1) || rgba.length < width * height * 4) {
    throw new Error(`bad image size ${width}x${height}`);
  }
  const f = Math.max(1, Math.ceil(Math.max(width, height) / maxSide));
  const ow = Math.max(1, Math.floor(width / f));
  const oh = Math.max(1, Math.floor(height / f));
  const data = new Uint8Array(ow * oh);
  const grey = (i: number): number => {
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    return r === g && g === b ? r : Math.round((r + g + b) / 3);
  };
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      if (f === 1) { data[y * ow + x] = grey((y * width + x) * 4); continue; }
      let sum = 0;
      for (let dy = 0; dy < f; dy++) {
        for (let dx = 0; dx < f; dx++) sum += grey(((y * f + dy) * width + (x * f + dx)) * 4);
      }
      data[y * ow + x] = Math.round(sum / (f * f));
    }
  }
  return { width: ow, height: oh, data };
}

interface Entry {
  state: 'loading' | 'ready' | 'failed';
  image?: ArtImage;
  bytes: number;
  lastUsed: number | null;
}

export function createArtTextureStore(deps: {
  baseUrl: string;
  fetchImage(url: string): Promise<RgbaImage>;
  maxSide: number;
  onEvict?(file: string): void;
}): ArtTextureStore {
  const entries = new Map<string, Entry>();
  const queue: string[] = [];
  const listeners = new Set<(file: string) => void>();
  let badNameLogged = false;
  let evictErrorLogged = false;
  let inFlight = 0;
  let generation = 0;
  let lastKeepMs: number | null = null;

  const pump = (): void => {
    while (inFlight < MAX_IN_FLIGHT && queue.length > 0) {
      const file = queue.shift()!;
      inFlight++;
      const gen = generation;
      let p: Promise<RgbaImage>;
      try { p = deps.fetchImage(deps.baseUrl + file); } catch (e) { p = Promise.reject(e); }
      p.then(
        (rgba) => { if (gen === generation) finish(file, () => convert(rgba, deps.maxSide)); },
        (e) => { if (gen === generation) fail(file, e); },
      );
    }
  };

  const fail = (file: string, e: unknown): void => {
    inFlight--;
    const entry = entries.get(file);
    if (entry) { entry.state = 'failed'; entry.image = undefined; entry.bytes = 0; }
    console.error(`constellation illustration failed to load: ${file}`, e instanceof Error ? e.message : '');
    pump();
  };

  const finish = (file: string, make: () => ArtImage): void => {
    let image: ArtImage;
    try { image = make(); } catch (e) { fail(file, e); return; }
    inFlight--;
    const entry = entries.get(file);
    if (entry) {
      entry.state = 'ready';
      entry.image = image;
      entry.bytes = mipBytes(image.width, image.height);
      entry.lastUsed = lastKeepMs;
    }
    pump();
    for (const l of [...listeners]) {
      try { l(file); } catch (e) { console.error('art onLoaded listener threw', e); }
    }
  };

  const notifyEvict = (file: string): void => {
    try { deps.onEvict?.(file); } catch (e) {
      if (!evictErrorLogged) { evictErrorLogged = true; console.error('art onEvict threw', e); }
    }
  };
  const evict = (file: string): void => {
    entries.delete(file);
    notifyEvict(file);
  };

  const bytes = (): number => {
    let sum = 0;
    for (const e of entries.values()) if (e.state === 'ready') sum += e.bytes;
    return sum;
  };

  return {
    want(file) {
      if (!FILE_RE.test(file)) {
        if (!badNameLogged) { badNameLogged = true; console.error('ignored an invalid illustration file name'); }
        return null;
      }
      const entry = entries.get(file);
      if (!entry) {
        entries.set(file, { state: 'loading', bytes: 0, lastUsed: lastKeepMs });
        queue.push(file);
        pump();
        return null;
      }
      if (entry.state === 'ready') {
        entry.lastUsed = lastKeepMs;
        return entry.image!;
      }
      return null;
    },
    keep(files, nowMs) {
      lastKeepMs = nowMs;
      const listed = new Set(files);
      for (const f of listed) {
        const e = entries.get(f);
        if (e) e.lastUsed = nowMs;
      }
      // 아직 줄에 서 있는(받기 시작 전) 것 중 더 이상 안 쓰이는 것은 줄에서 빼고 모르는 상태로 되돌린다.
      for (let i = queue.length - 1; i >= 0; i--) {
        const f = queue[i]!;
        if (listed.has(f)) continue;
        queue.splice(i, 1);
        entries.delete(f);
      }
      for (const [f, e] of [...entries]) {
        if (listed.has(f)) continue;
        if (e.state === 'failed') entries.delete(f);
        else if (e.state === 'ready') {
          if (e.lastUsed === null) e.lastUsed = nowMs;
          else if (nowMs - e.lastUsed > ART_IDLE_MS) evict(f);
        }
      }
      while (bytes() > ART_BUDGET_BYTES) {
        let oldest: string | null = null;
        let oldestAt = Infinity;
        for (const [f, e] of entries) {
          if (e.state !== 'ready' || listed.has(f)) continue;
          const at = e.lastUsed ?? nowMs;
          if (at < oldestAt) { oldestAt = at; oldest = f; }
        }
        if (oldest === null) break;
        evict(oldest);
      }
    },
    bytes,
    onLoaded(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    clear() {
      generation++;
      inFlight = 0;
      queue.length = 0;
      const ready = [...entries].filter(([, e]) => e.state === 'ready').map(([f]) => f);
      entries.clear();
      for (const f of ready) notifyEvict(f);
    },
  };
}

/**
 * 같은 출처의 그림을 받아 RGBA 로 풀어 준다. 출처가 다르면 받지 않고 거부한다.
 * 디코더는 createImageBitmap 하나뿐이다(없거나 실패하면 거부, 다른 방법으로 다시 시도하지 않는다).
 * OffscreenCanvas 가 없을 때 떼어 둔 <canvas> 를 쓰는 것은 두 번째 디코더가 아니라 같은 일을 하는 다른 캔버스다.
 */
export async function fetchImageInBrowser(url: string): Promise<RgbaImage> {
  if (new URL(url, location.href).origin !== location.origin) throw new Error('cross-origin illustration URL refused');
  // ART_FETCH_TIMEOUT_MS 안에 끝나지 않으면 받기를 끊고(AbortController) 거부한다. 푸는 단계가 멈춰도 같은 시간에 거부한다.
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_res, rej) => {
    timer = setTimeout(() => {
      ctrl.abort();
      rej(new Error('illustration request timed out'));
    }, ART_FETCH_TIMEOUT_MS);
  });
  const work = fetchAndDecode(url, ctrl.signal);
  work.catch(() => {}); // 시간이 넘은 뒤의 거부는 아무도 기다리지 않는다
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAndDecode(url: string, signal: AbortSignal): Promise<RgbaImage> {
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (typeof createImageBitmap === 'undefined') throw new Error('createImageBitmap is not available');
  const bitmap = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    const { width, height } = bitmap;
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (typeof OffscreenCanvas !== 'undefined') {
      ctx = new OffscreenCanvas(width, height).getContext('2d');
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      ctx = canvas.getContext('2d');
    }
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0);
    return { width, height, rgba: ctx.getImageData(0, 0, width, height).data };
  } finally {
    bitmap.close();
  }
}
