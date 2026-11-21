// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  ART_BUDGET_BYTES,
  ART_IDLE_MS,
  createArtTextureStore,
  mipBytes,
  fetchImageInBrowser,
  type ArtTextureStore,
} from './art-textures';

interface Pending {
  url: string;
  resolve(v: { width: number; height: number; rgba: Uint8ClampedArray }): void;
  reject(e: unknown): void;
}

function grey(width: number, height: number, v = 100) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function setup(opts: { maxSide?: number } = {}) {
  const pending: Pending[] = [];
  const fetchImage = vi.fn((url: string) => new Promise<{ width: number; height: number; rgba: Uint8ClampedArray }>((resolve, reject) => {
    pending.push({ url, resolve, reject });
  }));
  const onEvict = vi.fn();
  const store: ArtTextureStore = createArtTextureStore({ baseUrl: '/art/', fetchImage, maxSide: opts.maxSide ?? 512, onEvict });
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const finish = async (file: string, w = 128, h = 128, v = 100) => {
    const p = pending.find((x) => x.url === `/art/${file}`)!;
    p.resolve(grey(w, h, v));
    await flush();
  };
  return { store, fetchImage, onEvict, pending, finish, flush };
}

let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errSpy = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { errSpy.mockRestore(); vi.unstubAllGlobals(); });

describe('mipBytes', () => {
  it('sums every mip level down to 1x1', () => {
    expect(mipBytes(1024, 1024)).toBe(1398101);
    expect(mipBytes(512, 512)).toBe(349525);
    expect(mipBytes(256, 256)).toBe(87381);
    expect(mipBytes(128, 128)).toBe(21845);
    expect(mipBytes(1, 1)).toBe(1);
  });
  it('handles a non-square size', () => {
    // 4x2: 8 + 2x1 (2) + 1x1 (1) = 11
    expect(mipBytes(4, 2)).toBe(11);
    // 8x1: 8 + 4 + 2 + 1 = 15
    expect(mipBytes(8, 1)).toBe(15);
  });
});

describe('loading', () => {
  it('returns null first, fetches once, calls onLoaded once, then returns the image', async () => {
    const { store, fetchImage, finish } = setup();
    const loaded = vi.fn();
    store.onLoaded(loaded);
    expect(store.want('a.webp')).toBeNull();
    expect(store.want('a.webp')).toBeNull();
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(fetchImage).toHaveBeenCalledWith('/art/a.webp');
    await finish('a.webp');
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(loaded).toHaveBeenCalledWith('a.webp');
    const img = store.want('a.webp')!;
    expect(img.width).toBe(128);
    expect(img.data).toBeInstanceOf(Uint8Array);
    expect(img.data.length).toBe(128 * 128);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(store.bytes()).toBe(21845);
  });

  it('rejects bad names once each without loading', () => {
    const { store, fetchImage } = setup();
    for (const bad of ['../x.webp', 'A.webp', 'a.png', 'a/b.webp', '', 'a.webp ', 'http://x/a.webp']) {
      expect(store.want(bad)).toBeNull();
      expect(store.want(bad)).toBeNull();
    }
    expect(fetchImage).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledTimes(7);
  });

  it('allows at most 4 fetches in flight, FIFO', async () => {
    const { store, fetchImage, pending, finish } = setup();
    const names = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `${n}.webp`);
    names.forEach((n) => store.want(n));
    expect(fetchImage).toHaveBeenCalledTimes(4);
    expect(pending.map((p) => p.url)).toEqual(['a', 'b', 'c', 'd'].map((n) => `/art/${n}.webp`));
    await finish('b.webp');
    expect(fetchImage).toHaveBeenCalledTimes(5);
    expect(pending[4]!.url).toBe('/art/e.webp');
    await finish('a.webp');
    expect(pending[5]!.url).toBe('/art/f.webp');
    expect(fetchImage).toHaveBeenCalledTimes(6);
  });

  it('starts the next queued fetch after a failure too', async () => {
    const { store, pending, flush } = setup();
    ['a', 'b', 'c', 'd', 'e'].forEach((n) => store.want(`${n}.webp`));
    pending[0]!.reject(new Error('x'));
    await flush();
    expect(pending.length).toBe(5);
  });

  it('listener unsubscribe and throwing listener', async () => {
    const { store, finish } = setup();
    const a = vi.fn(); const b = vi.fn(() => { throw new Error('boom'); }); const c = vi.fn();
    const offA = store.onLoaded(a);
    store.onLoaded(b);
    store.onLoaded(c);
    offA();
    store.want('a.webp');
    await finish('a.webp');
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalled();
    expect(store.want('a.webp')).not.toBeNull();
  });
});

describe('failure', () => {
  it('logs once, no retry while listed, retries once after dropped from keep and wanted again', async () => {
    const { store, fetchImage, pending, flush } = setup();
    store.keep(['a.webp'], 0);
    store.want('a.webp');
    pending[0]!.reject(new Error('404 https://example.test/art/a.webp'));
    await flush();
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(String(errSpy.mock.calls[0]!.join(' '))).toContain('a.webp');
    expect(store.want('a.webp')).toBeNull();
    store.keep(['a.webp'], 100);
    expect(store.want('a.webp')).toBeNull();
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    store.keep([], 200);
    expect(store.want('a.webp')).toBeNull();
    expect(fetchImage).toHaveBeenCalledTimes(2);
    pending[1]!.resolve(grey(128, 128));
    await flush();
    expect(store.want('a.webp')).not.toBeNull();
  });

  it('a bad conversion (wrong rgba length) counts as a failure', async () => {
    const { store, pending, flush } = setup();
    store.want('a.webp');
    pending[0]!.resolve({ width: 4, height: 4, rgba: new Uint8ClampedArray(3) });
    await flush();
    expect(store.want('a.webp')).toBeNull();
    expect(errSpy).toHaveBeenCalledTimes(1);
  });
});

describe('eviction', () => {
  async function loadAll(s: ReturnType<typeof setup>, files: string[], w = 128, h = 128) {
    files.forEach((f) => s.store.want(f));
    for (const f of files) await s.finish(f, w, h);
  }

  it('idle rule: kept 10000 ms is fine, 10001 ms evicts and calls onEvict', async () => {
    const s = setup();
    s.store.keep(['a.webp'], 1000);
    await loadAll(s, ['a.webp']);
    s.store.keep([], 1000 + ART_IDLE_MS);
    expect(s.onEvict).not.toHaveBeenCalled();
    expect(s.store.bytes()).toBe(21845);
    s.store.keep([], 1000 + ART_IDLE_MS + 1);
    expect(s.onEvict).toHaveBeenCalledWith('a.webp');
    expect(s.store.bytes()).toBe(0);
    expect(s.store.want('a.webp')).toBeNull();
    expect(s.fetchImage).toHaveBeenCalledTimes(2);
  });

  it('listed files are never evicted by idleness', async () => {
    const s = setup();
    s.store.keep(['a.webp'], 0);
    await loadAll(s, ['a.webp']);
    s.store.keep(['a.webp'], 10 * ART_IDLE_MS);
    expect(s.onEvict).not.toHaveBeenCalled();
  });

  it('want of a ready file refreshes its last-used time to the last keep time', async () => {
    const s = setup();
    s.store.keep(['a.webp'], 0);
    await loadAll(s, ['a.webp']);
    s.store.keep([], 5000);
    s.store.want('a.webp'); // used at 5000
    s.store.keep([], 5000 + ART_IDLE_MS);
    expect(s.onEvict).not.toHaveBeenCalled();
    s.store.keep([], 5000 + ART_IDLE_MS + 1);
    expect(s.onEvict).toHaveBeenCalledWith('a.webp');
  });

  it('budget: evicts least recently used unlisted first, bytes after each step', async () => {
    // 1024x1024 images are 1398101 bytes; 9 > 12 MiB (12582912)
    const s = setup({ maxSide: 1024 });
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((n) => `${n}.webp`);
    s.store.keep(files.slice(0, 4), 0);
    for (const f of files.slice(0, 4)) s.store.want(f);
    for (const f of files.slice(0, 4)) await s.finish(f, 1024, 1024);
    s.store.keep(files.slice(0, 8), 1);
    for (const f of files.slice(4, 8)) s.store.want(f);
    for (const f of files.slice(4, 8)) await s.finish(f, 1024, 1024);
    expect(s.store.bytes()).toBe(8 * 1398101);
    // a..d last used at 0; e..h at 1. List only e..i: a..d unlisted.
    s.store.want('i.webp');
    await s.finish('i.webp', 1024, 1024);
    expect(s.store.bytes()).toBe(9 * 1398101); // 12582909 <= 12582912
    expect(9 * 1398101).toBeLessThanOrEqual(ART_BUDGET_BYTES);
    // tenth makes it over budget
    s.store.want('j.webp');
    await s.finish('j.webp', 1024, 1024);
    expect(s.store.bytes()).toBe(10 * 1398101);
    s.store.keep(['e.webp', 'f.webp', 'g.webp', 'h.webp', 'i.webp', 'j.webp'], 2);
    // unlisted a..d are idle only 2ms; budget rule evicts one (a) -> 9 images fit
    expect(s.onEvict.mock.calls.map((c) => c[0])).toEqual(['a.webp']);
    expect(s.store.bytes()).toBe(9 * 1398101);
  });

  it('listed files survive even when over budget', async () => {
    const s = setup({ maxSide: 1024 });
    const files = Array.from({ length: 10 }, (_, i) => `f${i}.webp`);
    s.store.keep(files, 0);
    files.forEach((f) => s.store.want(f));
    // 4 at a time
    for (const f of files) {
      while (!s.pending.find((p) => p.url === `/art/${f}`)) await s.flush();
      await s.finish(f, 1024, 1024);
    }
    s.store.keep(files, 1);
    expect(s.store.bytes()).toBe(10 * 1398101);
    expect(s.onEvict).not.toHaveBeenCalled();
  });

  it('budget eviction goes in least-recently-used order', async () => {
    const s = setup({ maxSide: 1024 });
    const files = Array.from({ length: 10 }, (_, i) => `f${i}.webp`);
    for (let i = 0; i < 10; i++) {
      s.store.keep([files[i]!], i);
      s.store.want(files[i]!);
      await s.finish(files[i]!, 1024, 1024);
    }
    // refresh f0 so it is the most recent of the unlisted
    s.store.keep(['f0.webp'], 20);
    s.store.keep([], 21);
    expect(s.onEvict.mock.calls.map((c) => c[0])).toEqual(['f1.webp']);
    expect(s.store.bytes()).toBe(9 * 1398101);
  });

  it('a file that arrives after being dropped from keep is stored, then evicted by the idle rule', async () => {
    const s = setup();
    s.store.keep(['a.webp'], 0);
    s.store.want('a.webp');
    s.store.keep([], 100); // a no longer listed, still loading
    await s.finish('a.webp');
    expect(s.store.bytes()).toBe(21845);
    s.store.keep([], 100 + ART_IDLE_MS);
    expect(s.onEvict).not.toHaveBeenCalled();
    s.store.keep([], 100 + ART_IDLE_MS + 1);
    expect(s.onEvict).toHaveBeenCalledWith('a.webp');
  });
});

describe('clear', () => {
  it('forgets everything, calls onEvict for ready images, ignores late arrivals, cancels the queue', async () => {
    const s = setup();
    s.store.want('a.webp');
    await s.finish('a.webp');
    ['b', 'c', 'd', 'e', 'f'].forEach((n) => s.store.want(`${n}.webp`)); // e,f... queue: b,c,d,e in flight, f queued
    expect(s.fetchImage).toHaveBeenCalledTimes(5);
    const loaded = vi.fn();
    s.store.onLoaded(loaded);
    s.store.clear();
    expect(s.onEvict).toHaveBeenCalledTimes(1);
    expect(s.onEvict).toHaveBeenCalledWith('a.webp');
    expect(s.store.bytes()).toBe(0);
    await s.finish('b.webp');
    expect(loaded).not.toHaveBeenCalled();
    expect(s.store.bytes()).toBe(0);
    expect(s.fetchImage).toHaveBeenCalledTimes(5); // queued f never started
    // the store works again and old completions do not eat the new slots
    ['g', 'h', 'i', 'j'].forEach((n) => s.store.want(`${n}.webp`));
    expect(s.fetchImage).toHaveBeenCalledTimes(9);
  });
});

describe('conversion', () => {
  it('grey pixels use R; non-grey pixels use the rounded mean; alpha is ignored', async () => {
    const s = setup();
    s.store.want('a.webp');
    const rgba = new Uint8ClampedArray([
      10, 10, 10, 0,      // grey, alpha 0
      200, 200, 200, 255,
      10, 20, 20, 255,    // 50/3 = 16.67 -> 17
      1, 1, 2, 255,       // 4/3 = 1.33 -> 1
    ]);
    s.pending[0]!.resolve({ width: 2, height: 2, rgba });
    await s.flush();
    expect(Array.from(s.store.want('a.webp')!.data)).toEqual([10, 200, 17, 1]);
  });

  it('first row of data is the top row of the picture', async () => {
    const s = setup();
    s.store.want('a.webp');
    const rgba = new Uint8ClampedArray([1, 1, 1, 255, 2, 2, 2, 255, 3, 3, 3, 255, 4, 4, 4, 255]);
    s.pending[0]!.resolve({ width: 2, height: 2, rgba });
    await s.flush();
    expect(Array.from(s.store.want('a.webp')!.data)).toEqual([1, 2, 3, 4]);
  });

  it('does not downscale when max side <= maxSide', async () => {
    const s = setup({ maxSide: 512 });
    s.store.want('a.webp');
    s.pending[0]!.resolve(grey(512, 256));
    await s.flush();
    const img = s.store.want('a.webp')!;
    expect([img.width, img.height]).toEqual([512, 256]);
  });

  it('downscales by the smallest integer factor with a box average (4x4 -> 1x1 analogue)', async () => {
    const s = setup({ maxSide: 1 });
    s.store.want('a.webp');
    const vals = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]; // sum 1200 / 16 = 75
    const rgba = new Uint8ClampedArray(64);
    vals.forEach((v, i) => { rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; });
    s.pending[0]!.resolve({ width: 4, height: 4, rgba });
    await s.flush();
    const img = s.store.want('a.webp')!;
    expect([img.width, img.height, img.data.length]).toEqual([1, 1, 1]);
    expect(Array.from(img.data)).toEqual([75]);
  });

  it('keeps boxes separate and in place (4x2 with maxSide 2 -> 2x1)', async () => {
    const s = setup({ maxSide: 2 });
    s.store.want('a.webp');
    const vals = [10, 20, 100, 200, 30, 40, 50, 150]; // left box 100/4=25, right box 500/4=125
    const rgba = new Uint8ClampedArray(32);
    vals.forEach((v, i) => { rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; });
    s.pending[0]!.resolve({ width: 4, height: 2, rgba });
    await s.flush();
    const img = s.store.want('a.webp')!;
    expect([img.width, img.height]).toEqual([2, 1]);
    expect(Array.from(img.data)).toEqual([25, 125]);
  });

  it('1024x1024 with maxSide 256 gives 256x256 and 16-pixel means; bytes follow the stored size', async () => {
    const s = setup({ maxSide: 256 });
    s.store.want('a.webp');
    const w = 1024;
    const rgba = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const v = (Math.floor(y / 4) + Math.floor(x / 4)) % 2 === 0 ? 0 : 160; // each 4x4 block constant
      const i = (y * w + x) * 4;
      rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
    }
    // inside the first block make values vary: mean must be the plain average
    for (let k = 0; k < 16; k++) { const i = ((k >> 2) * w + (k & 3)) * 4; rgba[i] = rgba[i + 1] = rgba[i + 2] = k * 10; }
    s.pending[0]!.resolve({ width: w, height: w, rgba });
    await s.flush();
    const img = s.store.want('a.webp')!;
    expect([img.width, img.height, img.data.length]).toEqual([256, 256, 65536]);
    expect(img.data[0]).toBe(75); // 0..150 step 10, mean 75
    expect(img.data[1]).toBe(160);
    expect(img.data[256]).toBe(160);
    expect(img.data[257]).toBe(0);
    expect(s.store.bytes()).toBe(87381);
  });

  it('floors dimensions and ignores the remainder when not divisible', async () => {
    const s = setup({ maxSide: 2 });
    s.store.want('a.webp');
    s.pending[0]!.resolve(grey(5, 3, 80)); // f = ceil(5/2) = 3 -> 1x1
    await s.flush();
    const img = s.store.want('a.webp')!;
    expect([img.width, img.height]).toEqual([1, 1]);
    expect(img.data[0]).toBe(80);
  });
});


describe('fetchImageInBrowser (mocked globals smoke test)', () => {
  it('fetches same-origin, decodes, reads pixels and closes the bitmap', async () => {
    const close = vi.fn();
    const bitmap = { width: 2, height: 1, close };
    const data = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]);
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }));
    const ctx = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    vi.stubGlobal('OffscreenCanvas', class { constructor(public w: number, public h: number) {} getContext() { return ctx; } });
    const out = await fetchImageInBrowser('/art/a.webp');
    expect(fetchMock).toHaveBeenCalledWith('/art/a.webp', { credentials: 'same-origin' });
    expect(out).toEqual({ width: 2, height: 1, rgba: data });
    expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects on a non-ok response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    await expect(fetchImageInBrowser('/art/a.webp')).rejects.toThrow();
  });

  it('falls back to a detached canvas when OffscreenCanvas is missing', async () => {
    const close = vi.fn();
    const data = new Uint8ClampedArray([9, 9, 9, 255]);
    const ctx = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) })));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close })));
    vi.stubGlobal('OffscreenCanvas', undefined);
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const out = await fetchImageInBrowser('/art/a.webp');
    expect(out.rgba).toBe(data);
    expect(close).toHaveBeenCalled();
    spy.mockRestore();
  });
});
