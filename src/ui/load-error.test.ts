// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadSkyData } from '../data/load';
import { LOAD_ERROR_MESSAGE, loadWithRetry, runStartup, START_ERROR_MESSAGE } from './load-error';

const goodStars = {
  version: 1,
  fields: ['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'],
  stars: [[1, 10, 1, 2, 3, 0.5, 0, 0]],
  names: {},
};
const goodConstellations = { version: 1, constellations: [] };

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test('shows the message and a retry button on failure, then loads on retry', async () => {
  let failing = true;
  const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
    if (failing) return new Response('nope', { status: 404 });
    const body = String(input).includes('stars') ? goodStars : goodConstellations;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;

  const loaded = loadWithRetry(document.body, () => loadSkyData(fakeFetch));

  const button = await vi.waitFor(() => {
    const b = document.querySelector<HTMLButtonElement>('button');
    if (!b) throw new Error('no button yet');
    return b;
  });
  expect(document.body.textContent).toContain(LOAD_ERROR_MESSAGE);
  expect(LOAD_ERROR_MESSAGE).toBe('별 지도를 불러오지 못했어. 다시 시도해 볼까?');
  expect(button.textContent).toBe('다시 시도');
  expect(parseFloat(button.style.minHeight)).toBeGreaterThanOrEqual(44);
  expect(parseFloat(button.style.minWidth)).toBeGreaterThanOrEqual(44);

  failing = false;
  button.click();
  const data = await loaded;
  expect(data.stars).toHaveLength(1);
  expect(document.body.textContent).not.toContain(LOAD_ERROR_MESSAGE);
  expect(document.querySelector('button')).toBeNull();
});

test('a second failure shows the message again', async () => {
  const fakeFetch = vi.fn(async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
  void loadWithRetry(document.body, () => loadSkyData(fakeFetch));
  const first = await vi.waitFor(() => document.querySelector<HTMLButtonElement>('button') ?? Promise.reject());
  first.click();
  await vi.waitFor(() => {
    const b = document.querySelector<HTMLButtonElement>('button');
    if (!b || b === first) throw new Error('not yet');
  });
  expect(document.body.textContent).toContain(LOAD_ERROR_MESSAGE);
  expect(document.querySelectorAll('button')).toHaveLength(1);
});

test('a late startup failure is logged and shows the general message with a retry button', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const retry = vi.fn();
  await runStartup(document.body, () => Promise.reject(new Error('boom')), retry);
  expect(error).toHaveBeenCalledTimes(1);
  expect(START_ERROR_MESSAGE).toBe('문제가 생겼어. 다시 시도해 볼까?');
  expect(document.body.textContent).toContain(START_ERROR_MESSAGE);
  const button = document.querySelector<HTMLButtonElement>('button')!;
  expect(button.textContent).toBe('다시 시도');
  button.click();
  expect(retry).toHaveBeenCalledTimes(1);
});

test('a successful startup shows nothing', async () => {
  await runStartup(document.body, () => Promise.resolve(), vi.fn());
  expect(document.body.children.length).toBe(0);
});
