/** 저장하는 설정: 자동 시점 전환 켬·끔과 어두운 하늘 알림(8-18)을 했는지. 다른 곳으로 보내지 않는다. */
export const SETTINGS_KEY = 'sky-explorer:settings';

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

/** storage 를 생략하면 localStorage. null 이면 저장소가 없는 것으로 본다. */
export function loadSettings(storage?: Pick<Storage, 'getItem'> | null): Settings {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return { ...DEFAULTS };
  try {
    const raw = s.getItem(SETTINGS_KEY);
    if (raw === null) return { ...DEFAULTS };
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof (parsed as Settings).autoSkyView === 'boolean') {
      const told = (parsed as Partial<Settings>).darkSkyNoticeShown;
      return { autoSkyView: (parsed as Settings).autoSkyView, darkSkyNoticeShown: told === true };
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
    s.setItem(SETTINGS_KEY, JSON.stringify({ autoSkyView: settings.autoSkyView, darkSkyNoticeShown: settings.darkSkyNoticeShown }));
  } catch {
    // 저장 실패는 무시한다(알림은 다음에 다시 보일 수 있다: 막지 않는다).
  }
}
