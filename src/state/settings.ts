/** 저장하는 설정: 자동 시점 전환 켬·끔 하나. 다른 곳으로 보내지 않는다. */
export const SETTINGS_KEY = 'sky-explorer:settings';

export interface Settings {
  autoSkyView: boolean;
}

const DEFAULTS: Settings = { autoSkyView: true };

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** storage 를 생략하면 localStorage. null 이면 저장소가 없는 것으로 본다. */
export function loadSettings(storage?: Pick<Storage, 'getItem'> | null): Settings {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return { ...DEFAULTS };
  try {
    const raw = s.getItem(SETTINGS_KEY);
    if (raw === null) return { ...DEFAULTS };
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof (parsed as Settings).autoSkyView === 'boolean') {
      return { autoSkyView: (parsed as Settings).autoSkyView };
    }
  } catch {
    // 깨졌거나 저장소가 막힘: 기본값
  }
  return { ...DEFAULTS };
}

export function saveSettings(settings: Settings, storage?: Pick<Storage, 'setItem'> | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.setItem(SETTINGS_KEY, JSON.stringify({ autoSkyView: settings.autoSkyView }));
  } catch {
    // 저장 실패는 무시한다.
  }
}
