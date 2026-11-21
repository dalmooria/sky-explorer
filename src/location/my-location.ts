import type { Place } from '../astro/types';

export const MY_LOCATION_ID = 'my-location';
export const LOCATION_TIMEOUT_MS = 15_000;
/** 위치를 10분까지는 브라우저가 기억해 둔 값으로 받아도 된다. */
const LOCATION_MAX_AGE_MS = 600_000;

export type LocationFailure = 'unsupported' | 'insecure' | 'denied' | 'unavailable' | 'timeout';

/** 0.1° 단위로 반올림한다. 부동소수 꼬리와 −0 을 남기지 않는다. */
export function roundCoord(deg: number): number {
  return Math.round(deg * 10) / 10 + 0;
}

/** `Intl` 이 받아 주는 시간대 이름인가. */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function deviceTimeZone(
  resolve: () => string = () => Intl.DateTimeFormat().resolvedOptions().timeZone,
): { timeZone: string; fallback: boolean } {
  try {
    const tz = resolve();
    if (typeof tz === 'string' && isValidTimeZone(tz)) return { timeZone: tz, fallback: false };
  } catch {
    // 아래에서 세계 표준시로 돌아간다.
  }
  return { timeZone: 'UTC', fallback: true };
}

/** 좌표는 이미 반올림된 값이어야 한다. 위도는 −90~90으로 자르고 경도는 −180~180으로 접는다. */
export function myPlace(latDeg: number, lonDeg: number, timeZone: string): Place {
  const lat = Math.min(90, Math.max(-90, latDeg));
  const lon = lonDeg >= -180 && lonDeg <= 180 ? lonDeg : ((((lonDeg + 180) % 360) + 360) % 360) - 180;
  return {
    id: MY_LOCATION_ID,
    nameKo: '내 위치',
    latDeg: roundCoord(lat),
    lonDeg: roundCoord(lon),
    elevationM: 0,
    timeZone,
  };
}

type Result = { ok: true; place: Place; timeZoneFallback: boolean } | { ok: false; reason: LocationFailure };

/**
 * 버튼을 눌렀을 때만 부른다. 반올림 전의 좌표는 아래 성공 콜백 안에서만 존재하고,
 * 저장도 기록도 전송도 하지 않는다. 바깥으로 나가는 것은 반올림한 값뿐이다.
 */
export function requestMyLocation(
  deps: {
    geolocation?: Pick<Geolocation, 'getCurrentPosition'> | null;
    isSecureContext?: boolean;
    resolveTimeZone?: () => string;
  } = {},
): Promise<Result> {
  const geolocation = 'geolocation' in deps ? deps.geolocation : typeof navigator !== 'undefined' ? navigator.geolocation : null;
  const secure = deps.isSecureContext ?? (typeof window !== 'undefined' ? window.isSecureContext : true);
  if (secure === false) return Promise.resolve({ ok: false, reason: 'insecure' });
  if (!geolocation) return Promise.resolve({ ok: false, reason: 'unsupported' });
  return new Promise<Result>((resolve) => {
    try {
      geolocation.getCurrentPosition(
        (pos) => {
          const lat = roundCoord(pos.coords.latitude);
          const lon = roundCoord(pos.coords.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            resolve({ ok: false, reason: 'unavailable' });
            return;
          }
          const tz = deviceTimeZone(deps.resolveTimeZone);
          resolve({ ok: true, place: myPlace(lat, lon, tz.timeZone), timeZoneFallback: tz.fallback });
        },
        (err) => {
          const reason: LocationFailure = err?.code === 1 ? 'denied' : err?.code === 3 ? 'timeout' : 'unavailable';
          resolve({ ok: false, reason });
        },
        { enableHighAccuracy: false, timeout: LOCATION_TIMEOUT_MS, maximumAge: LOCATION_MAX_AGE_MS },
      );
    } catch {
      resolve({ ok: false, reason: 'unavailable' });
    }
  });
}
