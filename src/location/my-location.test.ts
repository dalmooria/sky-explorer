import { describe, expect, test, vi } from 'vitest';
import { climateOf } from '../data/climate';
import {
  LOCATION_TIMEOUT_MS,
  MY_LOCATION_ID,
  deviceTimeZone,
  myPlace,
  requestMyLocation,
  roundCoord,
} from './my-location';

type OnOk = (p: { coords: { latitude: number; longitude: number } }) => void;
type OnErr = (e: { code: number }) => void;

const okGeo = (latitude: number, longitude: number) => ({
  getCurrentPosition: vi.fn((ok: OnOk, _err?: OnErr, _opts?: object) => ok({ coords: { latitude, longitude } })),
});
const errGeo = (code: number) => ({
  getCurrentPosition: vi.fn((_ok: OnOk, err: OnErr) => err({ code })),
});

describe('roundCoord', () => {
  test('rounds to 0.1 degree', () => {
    expect(roundCoord(37.5665)).toBe(37.6);
    expect(roundCoord(-33.8688)).toBe(-33.9);
    expect(roundCoord(126.978)).toBe(127);
  });
  test('leaves no floating point tail', () => {
    expect(String(roundCoord(0.30000000000000004))).toBe('0.3');
    expect(String(roundCoord(37.56653))).toBe('37.6');
    expect(String(roundCoord(-0.04))).toBe('0');
    expect(Object.is(roundCoord(-0.04), -0)).toBe(false);
  });
});

describe('myPlace', () => {
  test('clamps latitude and folds longitude', () => {
    expect(myPlace(95, 0, 'UTC').latDeg).toBe(90);
    expect(myPlace(-95, 0, 'UTC').latDeg).toBe(-90);
    expect(myPlace(0, 180.1, 'UTC').lonDeg).toBe(-179.9);
    expect(myPlace(0, -180.1, 'UTC').lonDeg).toBe(179.9);
    expect(myPlace(0, 180, 'UTC').lonDeg).toBe(180);
  });
  test('is a plain place without a stored climate', () => {
    const p = myPlace(37.6, 127, 'Asia/Seoul');
    expect(p.id).toBe(MY_LOCATION_ID);
    expect(p.id).toBe('my-location');
    expect(p.nameKo).toBe('내 위치');
    expect(p.elevationM).toBe(0);
    expect(p.timeZone).toBe('Asia/Seoul');
    expect(p.climate).toBeUndefined();
    expect(climateOf(p)).toBe('temperate');
    expect(climateOf(myPlace(80, 0, 'UTC'))).toBe('polar');
  });
});

describe('deviceTimeZone', () => {
  test('uses the resolved zone', () => {
    expect(deviceTimeZone(() => 'Asia/Seoul')).toEqual({ timeZone: 'Asia/Seoul', fallback: false });
  });
  test('falls back to UTC when it throws, is empty, or Intl rejects it', () => {
    const utc = { timeZone: 'UTC', fallback: true };
    expect(
      deviceTimeZone(() => {
        throw new Error('x');
      }),
    ).toEqual(utc);
    expect(deviceTimeZone(() => '')).toEqual(utc);
    expect(deviceTimeZone(() => 'Mars/Olympus')).toEqual(utc);
  });
});

describe('requestMyLocation', () => {
  test('returns only rounded values', async () => {
    const r = await requestMyLocation({ geolocation: okGeo(37.56653, 126.97796), isSecureContext: true, resolveTimeZone: () => 'Asia/Seoul' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.place.latDeg).toBe(37.6);
    expect(r.place.lonDeg).toBe(127);
    expect(r.timeZoneFallback).toBe(false);
    const text = JSON.stringify(r);
    expect(text).not.toContain('37.56');
    expect(text).not.toContain('126.97');
  });
  test('asks for coarse, cached, time limited positions', async () => {
    const geo = okGeo(1, 2);
    await requestMyLocation({ geolocation: geo, isSecureContext: true });
    expect(LOCATION_TIMEOUT_MS).toBe(15000);
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition.mock.calls[0][2]).toEqual({ enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  });
  test('reports the time zone fallback', async () => {
    const r = await requestMyLocation({ geolocation: okGeo(1, 2), isSecureContext: true, resolveTimeZone: () => 'Mars/Olympus' });
    expect(r).toMatchObject({ ok: true, timeZoneFallback: true });
    if (r.ok) expect(r.place.timeZone).toBe('UTC');
  });
  test('unsupported without geolocation', async () => {
    expect(await requestMyLocation({ geolocation: null, isSecureContext: true })).toEqual({ ok: false, reason: 'unsupported' });
  });
  test('insecure context never calls the API', async () => {
    const geo = okGeo(1, 2);
    expect(await requestMyLocation({ geolocation: geo, isSecureContext: false })).toEqual({ ok: false, reason: 'insecure' });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });
  test('maps error codes', async () => {
    const run = (code: number) => requestMyLocation({ geolocation: errGeo(code), isSecureContext: true });
    expect(await run(1)).toEqual({ ok: false, reason: 'denied' });
    expect(await run(2)).toEqual({ ok: false, reason: 'unavailable' });
    expect(await run(3)).toEqual({ ok: false, reason: 'timeout' });
  });
  test('NaN coordinates are unavailable', async () => {
    expect(await requestMyLocation({ geolocation: okGeo(NaN, 10), isSecureContext: true })).toEqual({ ok: false, reason: 'unavailable' });
    expect(await requestMyLocation({ geolocation: okGeo(10, Infinity), isSecureContext: true })).toEqual({ ok: false, reason: 'unavailable' });
  });
  test('a throwing API is unavailable', async () => {
    const geo = {
      getCurrentPosition: () => {
        throw new Error('boom');
      },
    };
    expect(await requestMyLocation({ geolocation: geo, isSecureContext: true })).toEqual({ ok: false, reason: 'unavailable' });
  });
});
