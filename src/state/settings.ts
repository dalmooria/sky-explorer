/**
 * 저장하는 설정: 자동 시점 전환 켬·끔과 어두운 하늘 알림(8-18)을 했는지. 다른 곳으로 보내지 않는다.
 * 형식: {"v":1,"autoSkyView":...,"darkSkyNoticeShown":...}. 형식 번호가 없는 예전 값도 읽는다(다음에 쓸 때 v:1 로 바뀐다).
 * 더 새 형식(v > 1)은 읽지 않고(기본값) newer 로 알린다: 앱은 사용자가 설정을 바꿀 때까지 그 값을 덮어쓰지 않는다
 * (도감의 더 새 형식 규칙과 같다).
 */
export const SETTINGS_KEY = 'sky-explorer:settings';
export const SETTINGS_FORMAT = 1;

export interface Settings {
  autoSkyView: boolean;
  /** "아주 어두운 곳의 하늘"이라는 알림을 이 기기에서 이미 보였다. 그 알림 전에 저장한 값에는 없다: 없으면 false. */
  darkSkyNoticeShown: boolean;
}

const DEFAULTS: Settings = { autoSkyView: true, darkSkyNoticeShown: false };

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** storage 를 생략하면 localStorage. null 이면 저장소가 없는 것으로 본다. 던지지 않는다. */
export function readSettings(storage?: Pick<Storage, 'getItem'> | null): { settings: Settings; newer: boolean } {
  const s = storage === undefined ? defaultStorage() : storage;
  const fallback = { settings: { ...DEFAULTS }, newer: false };
  if (!s) return fallback;
  try {
    const raw = s.getItem(SETTINGS_KEY);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const o = parsed as { v?: unknown; autoSkyView?: unknown; darkSkyNoticeShown?: unknown };
    if (typeof o.v === 'number' && Number.isInteger(o.v) && o.v > SETTINGS_FORMAT) return { settings: { ...DEFAULTS }, newer: true };
    if (o.v !== undefined && o.v !== SETTINGS_FORMAT) return fallback;
    if (typeof o.autoSkyView === 'boolean') {
      return { settings: { autoSkyView: o.autoSkyView, darkSkyNoticeShown: o.darkSkyNoticeShown === true }, newer: false };
    }
  } catch {
    // 깨졌거나 저장소가 막힘: 기본값
  }
  return fallback;
}

/** storage 를 생략하면 localStorage. null 이면 저장소가 없는 것으로 본다. */
export function loadSettings(storage?: Pick<Storage, 'getItem'> | null): Settings {
  return readSettings(storage).settings;
}

export function saveSettings(settings: Settings, storage?: Pick<Storage, 'setItem'> | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.setItem(SETTINGS_KEY, JSON.stringify({ v: SETTINGS_FORMAT, autoSkyView: settings.autoSkyView, darkSkyNoticeShown: settings.darkSkyNoticeShown }));
  } catch {
    // 저장 실패는 무시한다(알림은 다음에 다시 보일 수 있다: 막지 않는다).
  }
}
