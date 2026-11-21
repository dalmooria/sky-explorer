import { describe, expect, test } from 'vitest';
import { vi } from 'vitest';
import { DataLoadError, loadArtData, loadSkyData } from './load';
import shippedArt from '../../public/data/constellation-art.v1.json';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';

const FIELDS = ['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'];

function starsFile(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    fields: FIELDS,
    stars: [
      [32263, 32349, 6.7525, -16.7161, -1.44, 0.009, -546.01, -1223.07],
      [500, null, 1.5, 20, 6.1, null, 0, 0],
      [600, 1001, 2.5, 30, 5.0, 0.5, 1, 2],
    ],
    names: { '32263': 'Sirius' },
    ...overrides,
  };
}

function constellationsFile(lines: number[][] = [[32349, 1001]]) {
  return { version: 1, constellations: [{ iau: 'CMa', nameKo: '큰개자리', lines }] };
}

function fakeFetch(stars: unknown, constellations: unknown, status = 200): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes('stars') ? stars : constellations;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

describe('loadSkyData', () => {
  test('404 rejects with DataLoadError', async () => {
    await expect(loadSkyData(fakeFetch(starsFile(), constellationsFile(), 404))).rejects.toBeInstanceOf(DataLoadError);
  });

  test('network failure rejects with DataLoadError', async () => {
    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await expect(loadSkyData(failing)).rejects.toBeInstanceOf(DataLoadError);
  });

  test('unknown version rejects with DataLoadError', async () => {
    await expect(loadSkyData(fakeFetch(starsFile({ version: 2 }), constellationsFile()))).rejects.toBeInstanceOf(
      DataLoadError,
    );
    const c2 = { ...constellationsFile(), version: 2 };
    await expect(loadSkyData(fakeFetch(starsFile(), c2))).rejects.toBeInstanceOf(DataLoadError);
  });

  test('unexpected field order rejects with DataLoadError', async () => {
    const swapped = starsFile({ fields: ['id', 'hip', 'decDeg', 'raHours', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'] });
    await expect(loadSkyData(fakeFetch(swapped, constellationsFile()))).rejects.toBeInstanceOf(DataLoadError);
  });

  test('null colour index stays null', async () => {
    const data = await loadSkyData(fakeFetch(starsFile(), constellationsFile()));
    const star = data.stars.find((s) => s.id === 500)!;
    expect(star.ci).toBeNull();
  });

  test('star without HIP is in stars but not in byHip', async () => {
    const data = await loadSkyData(fakeFetch(starsFile(), constellationsFile()));
    const star = data.stars.find((s) => s.id === 500)!;
    expect(star.hip).toBeNull();
    expect([...data.byHip.values()]).not.toContain(star);
    expect(data.byHip.get(32349)?.id).toBe(32263);
    expect(data.names.get(32263)).toBe('Sirius');
  });

  test('constellation line with unknown HIP rejects with DataLoadError', async () => {
    await expect(loadSkyData(fakeFetch(starsFile(), constellationsFile([[32349, 999999]])))).rejects.toBeInstanceOf(
      DataLoadError,
    );
  });

  test('the shipped data files load', async () => {
    const data = await loadSkyData(fakeFetch(shippedStars, shippedConstellations));
    expect(data.stars.length).toBe(8920);
    expect(data.constellations.length).toBe(88);
    expect(data.stars.some((s) => s.ci === null || s.hip === null)).toBe(true);
  });
});

describe('loadArtData (separate from the star data)', () => {
  const respond = (body: unknown, status = 200) =>
    vi.fn(async (_input: RequestInfo | URL) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;

  test('reads the shipped file from data/constellation-art.v1.json', async () => {
    const f = respond(shippedArt);
    const data = await loadArtData(f);
    expect(data?.items.length).toBe(76);
    expect(data?.excludedCount).toBe(9);
    expect(String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])).toBe(`${import.meta.env.BASE_URL}data/constellation-art.v1.json`);
  });

  test.each([
    ['404', () => respond({}, 404)],
    ['network failure', () => (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch],
    ['invalid JSON', () => respond('{nope')],
    ['wrong format', () => respond({ v: 2, items: [] })],
  ])('%s: resolves to null and reports once on the console', async (_name, make) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(loadArtData(make())).resolves.toBeNull();
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
