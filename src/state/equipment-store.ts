import { NAKED_EYE, isValidEquipment, type Equipment } from '../optics/equipment';

/**
 * 마지막으로 쓴 장비. 형식 번호와 장비 종류·id 만 적는다: {"v":1,"kind":...}. 다른 곳으로 보내지 않는다.
 * 형식 번호가 없는 예전 값도 읽는다(다음에 쓸 때 v:1 로 바뀐다). 더 새 형식(v 가 1보다 큰 수, 소수도)은 읽지 않고 맨눈으로 시작한다.
 * 이 값을 쓰는 곳은 아이가 장비 가방에서 장비를 고를 때 하나뿐이라(앱의 store 구독, 다시 보기는 쓰지 않는다) 저절로 덮어쓰는 일이 없다.
 * 고르면 v:1 로 바꿔 쓴다. 도감과는 다르다: 도감은 그 세션에서 아예 쓰지 않는다. 글자 번호("2")나 v:1 이 아닌 다른 값은 깨진 값(맨눈)이다.
 */
export const EQUIPMENT_KEY = 'sky-explorer:equipment';
export const EQUIPMENT_FORMAT = 1;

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
    if (!parsed || typeof parsed !== 'object') return NAKED_EYE;
    const { v, ...rest } = parsed as Record<string, unknown>;
    // 예전 값(형식 번호 없음)과 v:1 만 읽는다. 더 새 형식이나 이상한 번호는 맨눈.
    if (v !== undefined && v !== EQUIPMENT_FORMAT) return NAKED_EYE;
    if (isValidEquipment(rest)) return normalizeEquipment(rest);
  } catch {
    // 깨졌거나 저장소가 막힘: 맨눈
  }
  return NAKED_EYE;
}

export function saveEquipment(e: Equipment, storage?: Pick<Storage, 'setItem'> | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.setItem(EQUIPMENT_KEY, JSON.stringify({ v: EQUIPMENT_FORMAT, ...normalizeEquipment(e) }));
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
