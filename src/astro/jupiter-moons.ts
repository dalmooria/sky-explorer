// 목성의 네 위성(갈릴레이 위성)이 관측창에서 놓이는 자리. 순수 계산이고 J2000(EQJ) 축을 쓴다(R23).
//
// 1) 관측자에서 목성으로 가는 벡터 J: `Equator(목성, 그 순간, 관측자, ofdate = false, 광행차 없음)` 의 vec(빛 이동 시간을 넣은 자리).
// 2) 빛 이동 시간 τ = |J| ÷ 광속: 위성의 빛도 그만큼 앞서 떠났으므로 `JupiterMoons(그 순간 − τ)` 의 목성 중심 벡터 m 을 쓴다.
// 3) 목성 쪽 단위 벡터 u 에 수직인 면에 m 을 놓는다: 동쪽 e, 북쪽 n 의 성분(J2000 의 북쪽)과 시선 성분 m·u.
//    간격 = atan2(|m 의 면 성분|, |J| + m·u), 방향각 = atan2(m·e, m·n) (북에서 동으로).
// 4) 간격이 목성의 원판 반지름(적도 반지름. 극 쪽 납작함은 넣지 않았다)보다 작으면 m·u > 0(목성보다 멀다)이면 'behind',
//    아니면 'transit'. 목성의 그림자 속에 든 위성(식)은 가리지 않는다(가정. docs/observing-reference.md 에 적었다).
// 광행차는 목성과 위성에 거의 같게 들어가 간격과 방향각에서는 사라지므로 넣지 않는다.
import { Body, C_AUDAY, Equator, JupiterMoons, KM_PER_AU, Observer } from 'astronomy-engine';
import { EQUATORIAL_RADIUS_KM } from './bodies';
import type { Place } from './types';

export type MoonId = 'io' | 'europa' | 'ganymede' | 'callisto';
export const MOON_IDS: readonly MoonId[] = ['io', 'europa', 'ganymede', 'callisto'];
export const MOON_NAME_KO: Record<MoonId, string> = { io: '이오', europa: '유로파', ganymede: '가니메데', callisto: '칼리스토' };
/**
 * 위성의 등급(가정). astronomy-engine 은 위성의 등급을 주지 않는다. 출처가 있는 값을 찾지 못해서(출처 없음, 사용자 확인 필요)
 * 네 위성 모두 충 무렵 밝기의 범위(4.6~5.7등급)에서 가장 어두운 쪽 5.7등급으로 둔다. 어두운 쪽으로 잡아서 덜 보이는 쪽으로 틀린다.
 */
export const MOON_MAG_ASSUMED = 5.7;

export interface JupiterMoon {
  id: MoonId;
  sepArcsec: number;
  paDeg: number;
  state: 'visible' | 'behind' | 'transit';
}

const DEG = Math.PI / 180;
const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;
const MS_PER_DAY = 86400000;

/**
 * 목성 중심에서의 간격과 방향각(J2000). state: 원판 뒤 'behind', 원판 앞 'transit', 그 밖 'visible'.
 * `opts.lightTime = false` 는 시험에서 빛 이동 시간의 효과를 보려고만 쓴다(위성을 그 순간의 자리에 둔다).
 */
export function jupiterMoons(place: Place, when: Date, opts: { lightTime?: boolean } = {}): JupiterMoon[] {
  const observer = new Observer(place.latDeg, place.lonDeg, place.elevationM);
  const eq = Equator(Body.Jupiter, when, observer, false, false);
  const J = eq.vec;
  const dist = Math.hypot(J.x, J.y, J.z);
  const tauMs = opts.lightTime === false ? 0 : (dist / C_AUDAY) * MS_PER_DAY;
  const moons = JupiterMoons(new Date(when.getTime() - tauMs));
  const u = [J.x / dist, J.y / dist, J.z / dist];
  const ra = Math.atan2(u[1], u[0]);
  const dec = Math.asin(Math.max(-1, Math.min(1, u[2])));
  const east = [-Math.sin(ra), Math.cos(ra), 0];
  const north = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  const radiusArcsec = Math.atan(EQUATORIAL_RADIUS_KM.jupiter / (dist * KM_PER_AU)) * RAD_TO_ARCSEC;
  return MOON_IDS.map((id) => {
    const p = moons[id];
    const m = [p.x, p.y, p.z];
    const e = m[0] * east[0] + m[1] * east[1] + m[2] * east[2];
    const n = m[0] * north[0] + m[1] * north[1] + m[2] * north[2];
    const along = m[0] * u[0] + m[1] * u[1] + m[2] * u[2];
    const sepArcsec = Math.atan2(Math.hypot(e, n), dist + along) * RAD_TO_ARCSEC;
    const pa = Math.atan2(e, n) / DEG;
    const paDeg = ((pa % 360) + 360) % 360;
    const state: JupiterMoon['state'] = sepArcsec >= radiusArcsec ? 'visible' : along > 0 ? 'behind' : 'transit';
    return { id, sepArcsec, paDeg: paDeg === 360 ? 0 : paDeg, state };
  });
}
