// 관측창 안의 별. 하늘의 별(6.5등급까지)과 대상의 주변 별(R16)을 합치고, 그 날짜의 자리(고유운동)로 옮긴다.
// 데이터에 있는 별만 나온다: 별을 더하거나 자리를 바꾸지 않는다.
import { decAtEpoch, starAtEpoch, yearsSinceJ2000 } from '../astro/stars';
import type { Star } from '../data/load';
import type { CatalogStar, Target } from '../targets/targets';
import { fieldOffsetDeg, offsetFromCentre } from './eyepiece-geometry';
import type { DrawInput, Note, ObserveFrame } from './frame';

const DEG = Math.PI / 180;
/** 짝별의 자리에서 이 안의 하늘의 별은 그 짝별로 본다(WDS 와 HYG 의 자리는 20″쯤 다를 수 있다). */
export const COMPONENT_MATCH_ARCSEC = 60;

export interface EpochStar {
  id: number;
  raHours: number;
  decDeg: number;
  mag: number;
  ci: number | null;
}

/**
 * 주별에서 본 짝별의 자리(동쪽, 북쪽, ″). 다른 짝별에서 잰 짝별은 그 짝별의 자리에 더한다.
 * detail.ts 의 시야 판정과 같은 식이다.
 */
export function componentOffsetsArcsec(t: Target): { label: string; east: number; north: number }[] {
  const comps = t.double?.components ?? [];
  const memo = new Map<string, { east: number; north: number }>();
  const at = (label: string, depth: number): { east: number; north: number } => {
    const known = memo.get(label);
    if (known) return known;
    const c = comps.find((x) => x.label === label);
    if (!c || depth > comps.length) return { east: 0, north: 0 };
    const base = c.from === 'primary' ? { east: 0, north: 0 } : at(c.from, depth + 1);
    const pa = c.paDeg * DEG;
    const p = { east: base.east + c.sepArcsec * Math.sin(pa), north: base.north + c.sepArcsec * Math.cos(pa) };
    memo.set(label, p);
    return p;
  };
  return comps.map((c) => ({ label: c.label, ...at(c.label, 0) }));
}

/** 중심에서 본 별의 (동쪽, 북쪽) ″. */
function eastNorthArcsec(centre: { raHours: number; decDeg: number }, star: { raHours: number; decDeg: number }) {
  const o = offsetFromCentre(centre, star);
  const s = o.sepDeg * 3600;
  return { east: s * Math.sin(o.paDeg * DEG), north: s * Math.cos(o.paDeg * DEG) };
}

/**
 * 하늘의 별과 대상의 주변 별을 합쳐(같은 id 는 한 번) 그 날짜의 자리로 옮긴다.
 * 이중성이면 주별 자신과 짝별의 자리에서 60″ 안의 별을 뺀다(이중성 그리기가 직접 그린다).
 */
export function fieldStarsAtEpoch(input: DrawInput): EpochStar[] {
  return epochStars(input, null);
}

/**
 * fieldStarsAtEpoch 가운데 중심에서 radiusDeg 안에 들 수 있는 별만(순서와 값은 같다). 관측창이 그리는 길은 이것을 쓴다:
 * 흘려보내기 동안 관측창은 프레임마다 다시 그리는데, 별 8,920개를 모두 옮기면 대부분 시야 밖이라 버린다.
 * 거르는 규칙은 그 날짜의 적위가 중심과 radiusDeg 보다 더 다른 별을 빼는 것이다. 두 점의 각거리는 적위의 차보다 작지 않으므로
 * 뺀 별은 어느 날짜에도 시야(inView) 안이나 성단의 별 세기(clusterDetail)에 들지 않는다. 적위는 starAtEpoch 와 같은 식(decAtEpoch)
 * 이라 고유운동의 상한을 따로 두지 않는다. 극을 넘은 적위(|적위| > 90°)는 이 비교가 맞지 않아 거르지 않는다.
 * 같은 id 는 거르기 전에 먼저 나온 것 하나로 정한다(뺀 하늘의 별 대신 같은 id 의 주변 별이 나오지 않게).
 */
export function fieldStarsNear(input: DrawInput, centre: { decDeg: number }, radiusDeg: number): EpochStar[] {
  return epochStars(input, { decDeg: centre.decDeg, radiusDeg });
}

/** 적위의 차를 비교할 때의 여유(도). inView 의 1e-9 보다 넉넉하다. */
const NEAR_SLACK_DEG = 1e-6;

/**
 * 하늘의 별 목록의 id 모음(목록 안에 같은 id 가 있으면 null). 목록은 앱이 한 번 싣고 바꾸지 않으므로 목록마다 한 번만 만든다.
 * 같은 id 가 없으면 하늘의 별끼리는 거를 것이 없고, 주변 별만 이 모음과 견주면 된다(프레임마다 8,920개를 Set 에 넣지 않는다).
 */
const skyIdsCache = new WeakMap<readonly Star[], ReadonlySet<number> | null>();
function uniqueSkyIds(stars: readonly Star[]): ReadonlySet<number> | null {
  if (skyIdsCache.has(stars)) return skyIdsCache.get(stars)!;
  const ids = new Set<number>();
  for (const s of stars) ids.add(s.id);
  const unique = ids.size === stars.length ? ids : null;
  skyIdsCache.set(stars, unique);
  return unique;
}

function epochStars(input: DrawInput, near: { decDeg: number; radiusDeg: number } | null): EpochStar[] {
  const t = input.target;
  const skyIds = uniqueSkyIds(input.skyStars);
  // 하늘의 별에 같은 id 가 없으면 하늘의 별은 seen 에 넣지 않고, 주변 별은 skyIds 와 seen 으로 견준다.
  const seen = new Set<number>();
  const out: EpochStar[] = [];
  const primary = t.star && t.double ? starAtEpoch(t.star, input.when) : null;
  const comps = primary ? componentOffsetsArcsec(t) : [];
  const years = yearsSinceJ2000(input.when);
  const maxDiff = near ? near.radiusDeg + NEAR_SLACK_DEG : Infinity;
  const nearComponent = (p: { raHours: number; decDeg: number }): boolean => {
    if (!primary) return false;
    // 시야의 별 대부분은 멀리 있다: 1° 넘게 떨어지면 계산하지 않는다
    if (Math.abs(p.decDeg - primary.decDeg) > 1) return false;
    const en = eastNorthArcsec(primary, p);
    return comps.some((c) => Math.hypot(c.east - en.east, c.north - en.north) <= COMPONENT_MATCH_ARCSEC);
  };
  const take = (s: Star | CatalogStar, sky: boolean) => {
    if (!sky || !skyIds) {
      if (seen.has(s.id) || (!sky && skyIds?.has(s.id))) return;
      seen.add(s.id);
    }
    if (primary && t.star && s.id === t.star.id) return;
    if (near) {
      const dec = decAtEpoch(s, years);
      if (Math.abs(dec) <= 90 && Math.abs(dec - near.decDeg) > maxDiff) return;
    }
    const p = starAtEpoch(s, input.when);
    if (nearComponent(p)) return;
    out.push({ id: s.id, raHours: p.raHours, decDeg: p.decDeg, mag: s.mag, ci: s.ci });
  };
  for (const s of input.skyStars) take(s, true);
  for (const s of t.field?.stars ?? []) take(s, false);
  return out;
}

/** 시야(보이는 시야의 반지름) 안이고 한계 등급 이내인 별. x, y 는 관측창 중심에서의 자리(도, 오른쪽·아래가 +). */
export function inView(
  stars: readonly EpochStar[],
  centre: { raHours: number; decDeg: number },
  frame: ObserveFrame,
): { x: number; y: number; mag: number; ci: number | null; id: number }[] {
  const radiusDeg = frame.shownFieldDeg / 2;
  const out: { x: number; y: number; mag: number; ci: number | null; id: number }[] = [];
  for (const s of stars) {
    if (!(s.mag <= frame.limitingMag)) continue;
    if (Math.abs(s.decDeg - centre.decDeg) > radiusDeg + 1e-9) continue;
    const o = offsetFromCentre(centre, s);
    if (o.sepDeg > radiusDeg) continue;
    const v = fieldOffsetDeg(o.sepDeg, o.paDeg, frame.zenithAngleDeg, frame.optics.orientation);
    out.push({ x: v.x, y: v.y, mag: s.mag, ci: s.ci, id: s.id });
  }
  return out;
}

/** 하늘의 별과 대상의 주변 별을 합쳐(같은 id 는 한 번), 그 날짜의 위치로 옮기고, 보이는 시야 안과 한계 등급 이내만. 화면 자리(도)와 함께. */
export function starsInView(
  input: DrawInput,
  centre: { raHours: number; decDeg: number },
  frame: ObserveFrame,
): { x: number; y: number; mag: number; ci: number | null; id: number }[] {
  return inView(fieldStarsNear(input, centre, frame.shownFieldDeg / 2), centre, frame);
}

// ---------------------------------------------------------------- R16: 자료가 빠짐없이 담은 등급의 안내
/** 하늘의 별 목록(stars.v1.json)이 담은 가장 어두운 등급. 대상의 주변 별이 없으면 이 등급까지가 화면의 별이다. */
export const SKY_STARS_COMPLETE_MAG = 6.5;

/** 이 대상의 화면에 그리는 별이 빠짐없이 들어 있는 등급: 주변 별 자료가 있으면 그 completeToMag(8.0), 없으면 6.5. */
export function completeToMagOf(t: Target): number {
  return t.field ? t.field.completeToMag : SKY_STARS_COMPLETE_MAG;
}

/** "8등급", "6.5등급": 자료의 값을 소수 첫째 자리까지(0 이면 정수로) 쓴다. */
const magText = (mag: number) => (Math.round(mag * 10) / 10).toString();
export const catalogueLimitText = (completeToMag: number) =>
  `이 화면의 별은 ${magText(completeToMag)}등급까지만 들어 있어. 진짜 하늘에는 더 어두운 별이 많아.`;

/**
 * 설계 §9, 판정 R16. 자료의 별(둘레의 별)을 그리는 화면에서 지금의 한계 등급(하늘 밝기를 뺀 값)이 자료가 빠짐없이 담은
 * 등급보다 깊으면 "이 화면의 별은 N등급까지만 들어 있어. …" 한 문장. 등급은 자료에서 온 값이라 출처 있음이다. 아니면 null.
 * 시야 안에 자료의 별이 하나도 없어도 말한다: 빈 시야가 바로 자료의 한계 때문일 수 있다(8"·X-Cel 로 본 M13).
 * 이중성, 산개성단, 구상성단·성운·은하 그리기가 함께 쓴다(같은 말을 한다).
 */
export function catalogueNotice(t: Target, frame: Pick<ObserveFrame, 'limitingMag'>): Note | null {
  const complete = completeToMagOf(t);
  if (!(frame.limitingMag > complete)) return null;
  return { text: catalogueLimitText(complete), basis: 'cited', role: 'catalogue' };
}
