// 장소가 같은가의 단 하나의 정의. 화면이 없는 순수 모듈이다.
// 시간대 이름은 런타임이 쓰는 표준 이름으로 맞춰 견준다: 같은 시간대에 철자가 둘인 것이 있다
// (Asia/Kolkata 와 Asia/Calcutta 처럼). 어느 철자를 표준으로 고르는지는 런타임마다 다를 수 있다.

/** 장소를 이루는 여섯 필드(기록의 SavedPlace 와 도시 목록의 Place 가 함께 가진 것). */
export interface PlaceFields { id: string; nameKo: string; latDeg: number; lonDeg: number; elevationM: number; timeZone: string }

const memo = new Map<string, string | null>();
const MEMO_MAX = 64;

/** 런타임의 표준 시간대 이름. Intl 이 받지 않는 이름이면 null. 던지지 않는다. */
export function canonicalTimeZone(timeZone: string): string | null {
  const hit = memo.get(timeZone);
  if (hit !== undefined) return hit;
  let out: string | null = null;
  if (typeof timeZone === 'string' && timeZone !== '') {
    try {
      const c = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
      out = typeof c === 'string' && c !== '' ? c : null;
    } catch {
      out = null;
    }
  }
  if (memo.size >= MEMO_MAX) memo.clear();
  memo.set(timeZone, out);
  return out;
}

/** 같은 시간대인가(표준 이름으로). 알 수 없는 이름은 무엇과도 같지 않다. */
export function sameTimeZone(a: string, b: string): boolean {
  const ca = canonicalTimeZone(a);
  return ca !== null && ca === canonicalTimeZone(b);
}

/** 하늘이 같은 자리인가: 위도·경도·시간대(id·이름·고도는 보지 않는다). 비교 규칙(diffStates)이 쓴다. */
export function sameLocation(a: PlaceFields, b: PlaceFields): boolean {
  return a.latDeg === b.latDeg && a.lonDeg === b.lonDeg && sameTimeZone(a.timeZone, b.timeZone);
}

/** 같은 장소인가: 여섯 필드가 모두 같다(시간대는 표준 이름으로). */
export function samePlace(a: PlaceFields, b: PlaceFields): boolean {
  return a.id === b.id && a.nameKo === b.nameKo && a.elevationM === b.elevationM && sameLocation(a, b);
}
