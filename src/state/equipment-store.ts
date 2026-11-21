import { NAKED_EYE, isValidEquipment, type Equipment } from '../optics/equipment';

/** 마지막으로 쓴 장비. 장비 종류와 id 만 적는다. 다른 곳으로 보내지 않는다. */
export const EQUIPMENT_KEY = 'sky-explorer:equipment';

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** storage 를 생략하면 localStorage, null 이면 저장소 없음. 없거나 깨졌거나 끼울 수 없으면 맨눈. */
export function loadEquipment(storage?: Pick<Storage, 'getItem'> | null): Equipment {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return NAKED_EYE;
  try {
    const raw = s.getItem(EQUIPMENT_KEY);
    if (raw === null) return NAKED_EYE;
    const parsed: unknown = JSON.parse(raw);
    if (isValidEquipment(parsed)) return normalizeEquipment(parsed);
  } catch {
    // 깨졌거나 저장소가 막힘: 맨눈
  }
  return NAKED_EYE;
}

export function saveEquipment(e: Equipment, storage?: Pick<Storage, 'setItem'> | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.setItem(EQUIPMENT_KEY, JSON.stringify(normalizeEquipment(e)));
  } catch {
    // 저장 실패는 무시한다.
  }
}

/** 알려진 필드만 남긴 새 객체. 호출한 쪽이 나중에 고쳐도 저장소가 바뀌지 않게 한다. */
export function normalizeEquipment(e: Equipment): Equipment {
  if (e.kind === 'binocular') return { kind: 'binocular', binocularId: e.binocularId };
  if (e.kind === 'scope') return { kind: 'scope', scopeId: e.scopeId, eyepieceId: e.eyepieceId };
  return { kind: 'eye' };
}
