/** 첫 안내를 끝냈는지만 저장한다: {"v":1,"done":true}. 다른 곳으로 보내지 않는다. */
export const GUIDE_KEY = 'sky-explorer:guide';

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** storage 를 생략하면 localStorage. null 이면 저장소가 없는 것으로 본다. 정확히 그 모양일 때만 true: 나머지는 모두 false(던지지 않는다). */
export function loadGuideDone(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const s = storage === undefined ? defaultStorage() : storage;
    if (!s) return false;
    const raw = s.getItem(GUIDE_KEY);
    if (raw === null) return false;
    const parsed: unknown = JSON.parse(raw);
    return !!parsed && typeof parsed === 'object' && (parsed as { v?: unknown }).v === 1 && (parsed as { done?: unknown }).done === true;
  } catch {
    return false; // 깨졌거나 저장소가 막힘
  }
}

export function saveGuideDone(storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const s = storage === undefined ? defaultStorage() : storage;
    if (!s) return;
    s.setItem(GUIDE_KEY, JSON.stringify({ v: 1, done: true }));
  } catch {
    // 저장 실패는 이번 세션에서만 끝난 것으로 본다.
  }
}
