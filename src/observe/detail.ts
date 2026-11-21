// 관측 모습 기준표. 어떤 세부가 보이는지 정하는 순수 함수만 둔다. 그리는 함수는 여기서 나온 단계만 본다.
// d = optics.smallestDetailArcsec = max(138 ÷ 구경, 120 ÷ 배율) 초각 (R4). 점 둘을 구별하는 가정이며 모든 것의 보이는 한계가 아니다.
import type { OpticsResult, Basis } from '../optics/optics';
import type { DoubleComponent, Target } from '../targets/targets';
import { offsetFromCentre } from './eyepiece-geometry';
import { CAPABILITIES, MOON_MAP, RING } from './reference-data';

export interface DetailStep { id: string; textKo: string; basis: Basis; sourceUrl?: string }
export interface MoonDetail { diskFraction: number; featureArcsec: number; mapLimited: boolean; steps: DetailStep[] }
export type RingTier = 'none' | 'ears' | 'ring' | 'cassini';
export interface SaturnDetail { ring: RingTier; gapArcsec: number; cassiniArcsec: number; steps: DetailStep[] }
export type SplitTier = 'single' | 'elongated' | 'split';
export interface DoubleDetail { components: { label: string; tier: SplitTier; inField: boolean }[]; steps: DetailStep[] }
/** visibleStars: 성단 안(중심에서 긴 축 ÷ 2 이내)이면서 보이는 시야 안이고 한계 등급 이내인 별의 수. 화면에는 성단 밖의 별도 함께 그려진다. */
export interface ClusterDetail { visibleStars: number; fitsInField: boolean; dataLimited: boolean; steps: DetailStep[] }

/** 찾아본 안내 자료(2026-11-21 확인). 문서 docs/observing-reference.md 에 인용문을 적었다. */
export const SOURCE_CELESTRON_SATURN = 'https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn';
export const SOURCE_NASA_DOUBLES = 'https://science.nasa.gov/solar-system/skywatching/night-sky-network/aug2024-night-sky-notes/';
export const SOURCE_CELESTRON_LYRA = 'https://www.celestron.com/blogs/knowledgebase/summer-constellation-spotlight-lyra';

/** 카시니 간극을 그리려면 필요한 배율과 고리 기울기(가정). 출처에서 수치를 찾지 못했다. */
export const CASSINI_MIN_MAGNIFICATION = 100;
export const CASSINI_MIN_TILT_DEG = 8;
/** 제조사 안내: 구경 50mm, 배율 25배면 고리가 보인다. */
export const RING_GUIDE_MIN_APERTURE_MM = 50;
export const RING_GUIDE_MIN_MAGNIFICATION = 25;
/** 쌍안경으로 보는 범위(배율). 출처가 말하는 "쌍안경" 문장은 이 범위의 장비에만 적용한다. */
const BINOCULAR_MAX_MAGNIFICATION = 10;
/** 달 지도 격자 한 칸 = 경도 2° = 중심에서 각지름 ÷ 2 × (2° 를 라디안으로) = 각지름 ÷ 57.3 */
const MOON_CELL_DIVISOR = 180 / Math.PI;
const MIN_DRAWABLE_PX = 2;

const fmt = (n: number, digits = 1) => n.toFixed(digits);

export function moonDetail(angularDiameterDeg: number, o: OpticsResult, shownFieldDeg: number): MoonDetail {
  const diskFraction = angularDiameterDeg / shownFieldDeg;
  const d = o.smallestDetailArcsec;
  const steps: DetailStep[] = [
    {
      id: 'moon-disk',
      textKo: `달의 지름은 보이는 시야의 ${fmt(diskFraction * 100, diskFraction < 0.1 ? 2 : 0)}%야.`,
      basis: 'calculated',
    },
  ];
  if (!CAPABILITIES.moonMap || !MOON_MAP) {
    steps.push({ id: 'moon-no-map', textKo: '달의 무늬는 이 화면에 그리지 않았어.', basis: 'derived' });
    return { diskFraction, featureArcsec: d, mapLimited: false, steps };
  }
  const cellArcsec = (angularDiameterDeg * 3600) / MOON_CELL_DIVISOR;
  const mapLimited = cellArcsec > d;
  const featureArcsec = Math.max(d, cellArcsec);
  steps.push({
    id: 'moon-feature',
    textKo: mapLimited
      ? `보이는 가장 작은 세부는 ${fmt(d, 2)}″인데, 우리 달 지도는 한 칸이 ${fmt(cellArcsec)}″라서 무늬는 ${fmt(featureArcsec)}″보다 곱게 그릴 수 없어.`
      : `달 무늬는 ${fmt(featureArcsec, 0)}″ 정도까지 보여.`,
    basis: 'derived',
  });
  return { diskFraction, featureArcsec, mapLimited, steps };
}

/** 고리 치수를 쓸 수 있는가. 없으면 고리의 틈과 카시니 간극은 계산하지 않는다. */
function ringKnown(): typeof RING {
  return CAPABILITIES.ringDimensions ? RING : null;
}

export function saturnDetail(view: { ringMajorArcsec: number | null; ringTiltDeg: number }, o: OpticsResult): SaturnDetail {
  const d = o.smallestDetailArcsec;
  const major = view.ringMajorArcsec;
  if (major === null) {
    return {
      ring: 'none',
      gapArcsec: 0,
      cassiniArcsec: 0,
      steps: [{ id: 'saturn-ring-unknown', textKo: '고리의 크기를 몰라서 고리는 그리지 않아.', basis: 'assumed' }],
    };
  }
  const dims = ringKnown();
  if (!dims) {
    const ring: RingTier = major < d ? 'none' : 'ears';
    return {
      ring,
      gapArcsec: 0,
      cassiniArcsec: 0,
      steps: [
        {
          id: 'saturn-ring-no-dims',
          textKo: '고리의 치수를 받지 못해서 고리는 그리지 않았어. 점이나 길쭉한 덩어리로만 보여 줘.',
          basis: 'assumed',
        },
      ],
    };
  }
  const gapArcsec = (major * (dims.bInnerKm - dims.saturnRadiusKm)) / (2 * dims.aOuterKm);
  const minorArcsec = major * Math.abs(Math.sin((view.ringTiltDeg * Math.PI) / 180));
  const cassiniArcsec = (major * (dims.cassiniOuterKm - dims.cassiniInnerKm)) / (2 * dims.aOuterKm);

  let ring: RingTier;
  if (major < d) ring = 'none';
  else if (gapArcsec < d || minorArcsec < d) ring = 'ears';
  else if (
    cassiniArcsec >= o.resolutionArcsec &&
    o.magnification >= CASSINI_MIN_MAGNIFICATION &&
    Math.abs(view.ringTiltDeg) >= CASSINI_MIN_TILT_DEG
  ) ring = 'cassini';
  else ring = 'ring';

  const steps: DetailStep[] = [];
  const text: Record<RingTier, string> = {
    none: `고리의 긴 지름 ${fmt(major, 0)}″가 가장 작은 세부 ${fmt(d, 2)}″보다 작아서 토성은 점으로 보여.`,
    ears: `고리는 보이지만 고리와 원판 사이의 틈(${fmt(gapArcsec, 2)}″)이나 고리의 짧은 지름(${fmt(minorArcsec, 1)}″)이 ${fmt(d, 2)}″보다 작아서 양옆으로 튀어나온 귀처럼 보여.`,
    ring: `틈(${fmt(gapArcsec, 2)}″)과 고리의 짧은 지름(${fmt(minorArcsec, 1)}″)이 모두 ${fmt(d, 2)}″보다 커서 고리가 토성과 따로 보여.`,
    cassini: `카시니 간극의 폭(${fmt(cassiniArcsec, 2)}″)이 분해능(${fmt(o.resolutionArcsec, 2)}″)보다 넓고 배율과 기울기도 충분해서 가는 어두운 선이 보여.`,
  };
  steps.push({ id: `saturn-ring-${ring}`, textKo: text[ring], basis: ring === 'cassini' ? 'assumed' : 'derived' });
  if (ring !== 'none' && o.apertureMm >= RING_GUIDE_MIN_APERTURE_MM && o.magnification >= RING_GUIDE_MIN_MAGNIFICATION) {
    steps.push({
      id: 'saturn-ring-guide',
      textKo: '제조사 안내도 구경 50mm, 배율 25배면 고리가 보인다고 해.',
      basis: 'cited',
      sourceUrl: SOURCE_CELESTRON_SATURN,
    });
  }
  if (ring === 'ring') {
    steps.push({
      id: 'saturn-no-cassini',
      textKo: `카시니 간극은 분해능 ${fmt(o.resolutionArcsec, 2)}″, 배율 ${fmt(o.magnification, 0)}배, 기울기 ${fmt(Math.abs(view.ringTiltDeg), 0)}°로는 안 보여. (필요: 간극의 폭 ${fmt(cassiniArcsec, 2)}″ 이상의 분해능, 배율 ${CASSINI_MIN_MAGNIFICATION}배 이상, 기울기 ${CASSINI_MIN_TILT_DEG}° 이상)`,
      basis: 'assumed',
    });
  }
  return { ring, gapArcsec, cassiniArcsec, steps };
}

function tierOf(sepArcsec: number, d: number): SplitTier {
  if (sepArcsec >= d) return 'split';
  if (sepArcsec >= d / 2) return 'elongated';
  return 'single';
}

/** 주별에서 본 짝별의 위치(동쪽, 북쪽, 초각). 다른 짝별에서 잰 것은 그 짝별의 위치에 더한다. */
function positionOf(label: string, comps: readonly DoubleComponent[], depth = 0): { east: number; north: number } {
  const c = comps.find((x) => x.label === label);
  if (!c || depth > comps.length) return { east: 0, north: 0 };
  const base = c.from === 'primary' ? { east: 0, north: 0 } : positionOf(c.from, comps, depth + 1);
  const pa = (c.paDeg * Math.PI) / 180;
  return { east: base.east + c.sepArcsec * Math.sin(pa), north: base.north + c.sepArcsec * Math.cos(pa) };
}

export function doubleDetail(t: Target, o: OpticsResult, shownFieldDeg: number): DoubleDetail {
  const d = o.smallestDetailArcsec;
  const comps = t.double?.components ?? [];
  const radiusArcsec = (shownFieldDeg * 3600) / 2;
  const components: DoubleDetail['components'] = [];
  const steps: DetailStep[] = [];
  for (const c of comps) {
    const tier = tierOf(c.sepArcsec, d);
    const p = positionOf(c.label, comps);
    const inField = Math.hypot(p.east, p.north) <= radiusArcsec;
    components.push({ label: c.label, tier, inField });
    const from = c.from === 'primary' ? '주별' : c.from;
    const word = { split: '두 별로 갈라져 보여', elongated: '길쭉하게 보여', single: '한 별로 보여' }[tier];
    steps.push({
      id: `double-${c.label}`,
      textKo: `${c.label}: ${from}에서 ${fmt(c.sepArcsec)}″, 가장 작은 세부 ${fmt(d, 2)}″라서 ${word}.`,
      basis: tier === 'elongated' ? 'assumed' : 'derived',
    });
    if (t.id === 'mizar' && c.label === 'Alcor' && tier === 'split' && o.magnification === 1) {
      steps.push({
        id: 'double-alcor-cited',
        textKo: '미자르와 알코르는 맨눈으로도 따로 보인다고 안내 자료에 적혀 있어.',
        basis: 'cited',
        sourceUrl: SOURCE_NASA_DOUBLES,
      });
    }
    if (t.id === 'epsilon-lyrae' && c.label === 'ε² C' && tier === 'split' && o.magnification > 1 && o.magnification <= BINOCULAR_MAX_MAGNIFICATION) {
      steps.push({
        id: 'double-epsilon-cited',
        textKo: '거문고자리 엡실론은 쌍안경으로 두 별로 보인다고 안내 자료에 적혀 있어.',
        basis: 'cited',
        sourceUrl: SOURCE_CELESTRON_LYRA,
      });
    }
  }
  return { components, steps };
}

export function clusterDetail(
  t: Target,
  stars: readonly { raHours: number; decDeg: number; mag: number }[],
  limitingMag: number,
  shownFieldDeg: number,
): ClusterDetail {
  const majorArcmin = t.sizeArcmin?.major ?? null;
  const clusterRadiusDeg = majorArcmin === null ? Infinity : majorArcmin / 60 / 2;
  const fieldRadiusDeg = shownFieldDeg / 2;
  const centre = t.position;
  let visibleStars = 0;
  if (centre) {
    for (const s of stars) {
      if (s.mag > limitingMag) continue;
      const sep = offsetFromCentre(centre, s).sepDeg;
      if (sep <= clusterRadiusDeg && sep <= fieldRadiusDeg) visibleStars++;
    }
  }
  const fitsInField = majorArcmin !== null && majorArcmin / 60 <= shownFieldDeg;
  const completeTo = t.field ? t.field.completeToMag : 6.5;
  const dataLimited = limitingMag > completeTo;
  const steps: DetailStep[] = [
    {
      id: 'cluster-count',
      textKo: `이 시야와 한계 등급 ${fmt(limitingMag)}에서 성단 안의 별 ${visibleStars}개가 보여.`,
      basis: 'calculated',
    },
    {
      id: 'cluster-fits',
      textKo: fitsInField ? '성단이 시야에 다 들어와.' : '성단이 시야보다 커서 일부만 보여.',
      basis: 'calculated',
    },
  ];
  if (dataLimited) {
    steps.push({
      id: 'cluster-data-limit',
      textKo: `이 장비는 ${completeTo}등급보다 어두운 별도 보지만 우리 자료에는 그 별들이 없어.`,
      basis: 'calculated',
    });
  }
  return { visibleStars, fitsInField, dataLimited, steps };
}

/** 그 단계의 세부가 이 틀에서 2px 이상으로 보이는가. 아니면 ZOOM_HINT 를 안내한다. */
export function isDrawable(featureArcsec: number, frame: { px(angleDeg: number): number }): boolean {
  return frame.px(featureArcsec / 3600) >= MIN_DRAWABLE_PX;
}
