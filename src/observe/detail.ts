// 관측 모습 기준표. 어떤 세부가 보이는지 정하는 순수 함수만 둔다. 그리는 함수는 여기서 나온 단계만 본다.
// d = optics.smallestDetailArcsec = max(138 ÷ 구경, 120 ÷ 배율) 초각 (R4). 점 둘을 구별하는 가정이며 모든 것의 보이는 한계가 아니다.
import { MOON_MAG_ASSUMED, type JupiterMoon, type MoonId } from '../astro/jupiter-moons';
import { detectability } from '../astro/observability';
import type { BodyId } from '../astro/types';
import { EYE_PUPIL_MM, type OpticsResult, type Basis } from '../optics/optics';
import type { DoubleComponent, Target } from '../targets/targets';
import { offsetFromCentre } from './eyepiece-geometry';
import { CAPABILITIES, MOON_MAP, RING } from './reference-data';

export interface DetailStep { id: string; textKo: string; basis: Basis; sourceUrl?: string }
export interface MoonDetail { diskFraction: number; featureArcsec: number; mapLimited: boolean; steps: DetailStep[] }
export type RingTier = 'none' | 'ears' | 'ring' | 'cassini';
export interface SaturnDetail { ring: RingTier; gapArcsec: number; cassiniArcsec: number; steps: DetailStep[] }
export type SplitTier = 'single' | 'elongated' | 'split';
/**
 * inField: 보이는 시야(확대한 화면, 반지름 = shownFieldDeg ÷ 2) 안. 그릴지는 이것으로 정한다.
 * inTrueField: 장비의 진짜 시야(반지름 = optics.trueFovDeg ÷ 2) 안. "시야 밖"과 "확대한 화면 밖"을 가르는 데 쓴다.
 */
export interface DoubleDetail { components: { label: string; tier: SplitTier; inField: boolean; inTrueField: boolean }[]; steps: DetailStep[] }
/** visibleStars: 성단 안(중심에서 긴 축 ÷ 2 이내)이면서 보이는 시야 안이고 한계 등급 이내인 별의 수. 화면에는 성단 밖의 별도 함께 그려진다. */
/** atLeast: 자료의 한계 때문에 visibleStars 가 "이 수 이상"인 경우(= dataLimited). 화면도 같은 말로 안내한다. */
export interface PlanetDetail { disk: 'point' | 'disk'; phase: boolean; moonsShown: MoonId[]; steps: DetailStep[] }
/** fitsInField: 보이는 시야(확대한 화면)에 다 들어온다. fitsTrueField: 장비의 진짜 시야에 다 들어온다. */
export interface ClusterDetail { visibleStars: number; fitsInField: boolean; fitsTrueField: boolean; dataLimited: boolean; atLeast: boolean; steps: DetailStep[] }

/** 찾아본 안내 자료(2026-11-21 확인). 문서 docs/observing-reference.md 에 인용문을 적었다. */
export const SOURCE_CELESTRON_SATURN = 'https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn';
export const SOURCE_NASA_DOUBLES = 'https://science.nasa.gov/solar-system/skywatching/night-sky-network/aug2024-night-sky-notes/';
export const SOURCE_CELESTRON_LYRA = 'https://www.celestron.com/blogs/knowledgebase/summer-constellation-spotlight-lyra';

/** 카시니 간극을 그리려면 필요한 배율과 고리 기울기(가정). 출처에서 수치를 찾지 못했다. */
export const CASSINI_MIN_MAGNIFICATION = 100;
export const CASSINI_MIN_TILT_DEG = 8;
/**
 * 고리가 이보다 덜 기울면(|기울기| < 3°) 귀처럼 보일 장비에서도 고리는 거의 사라진 것으로 본다(가정. 각도를 준 출처는 없다).
 * 옆으로 선 고리가 거의 사라진다는 사실은 Celestron 안내(SOURCE_CELESTRON_SATURN)에서 인용한다.
 */
export const EDGE_ON_HIDDEN_TILT_DEG = 3;
/** 제조사 안내: 구경 50mm, 배율 25배면 고리가 보인다. */
export const RING_GUIDE_MIN_APERTURE_MM = 50;
export const RING_GUIDE_MIN_MAGNIFICATION = 25;
/** 달 지도 격자 한 칸 = 경도 2° = 중심에서 각지름 ÷ 2 × (2° 를 라디안으로) = 각지름 ÷ 57.3 */
const MOON_CELL_DIVISOR = 180 / Math.PI;
const MIN_DRAWABLE_PX = 2;
/** 성단의 크기를 모를 때 세는 반지름(도). 보이는 시야의 반지름과 이 값 중 작은 쪽까지만 센다. */
const UNKNOWN_SIZE_RADIUS_DEG = 0.5;

/**
 * 안내 자료가 맨눈에서 한 별로 보인다고 한 쌍(두 출처). 규칙(간격 ≥ d)보다 출처를 따른다. 눈의 d 는 그대로다.
 * 이 쌍의 구성원에서 잰 짝별(좁은 쌍)도 맨눈에서는 갈라지지 않는다.
 */
const EYE_SINGLE_OVERRIDES: readonly { targetId: string; label: string }[] = [{ targetId: 'epsilon-lyrae', label: 'ε² C' }];

/** 시야에서 나온 계산의 근거: 시야가 계산(시야 조리개 식)이거나 출처가 있을 때만 계산이다. 가정한 시야에서 나오면 근사다. */
export function fieldGeometryBasis(o: OpticsResult): Basis {
  return o.trueFovBasis === 'calculated' || o.trueFovBasis === 'cited' ? 'calculated' : 'derived';
}

const fmt = (n: number, digits = 1) => n.toFixed(digits);

export function moonDetail(angularDiameterDeg: number, o: OpticsResult, shownFieldDeg: number): MoonDetail {
  const diskFraction = angularDiameterDeg / shownFieldDeg;
  const d = o.smallestDetailArcsec;
  const steps: DetailStep[] = [
    {
      id: 'moon-disk',
      textKo:
        diskFraction > 1
          ? '달이 시야보다 커. 한 번에 다 들어오지 않아.'
          : `달은 보이는 시야의 ${fmt(diskFraction * 100, diskFraction < 0.1 ? 2 : 0)}%를 채워.`,
      basis: fieldGeometryBasis(o),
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
      ? '이 장비는 더 작은 무늬도 보지만, 우리 달 지도가 거칠어서 그만큼 작은 무늬는 그리지 못해.'
      : '이 장비로 볼 수 있는 달 무늬는 우리 달 지도에 다 들어 있어.',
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

  // 귀가 될 모양인데 고리가 거의 옆으로 섰으면(|기울기| < 3°, 가정) 고리는 보이지 않는 점이다.
  const hidden = ring === 'ears' && Math.abs(view.ringTiltDeg) < EDGE_ON_HIDDEN_TILT_DEG;
  // 그 밖에는 틈은 갈라 볼 수 있는데 짧은 지름만 d 보다 작을 때만 "옆으로 서 있다"고 말한다. 틈도 못 가르면 원인은 낮은 배율이다.
  const edgeOn = hidden || (ring === 'ears' && minorArcsec < d && gapArcsec >= d);
  if (hidden) ring = 'none';
  const steps: DetailStep[] = [];
  if (edgeOn) {
    steps.push({
      id: 'saturn-ring-edge-on',
      textKo: '고리가 옆으로 서 있어서 거의 안 보여.',
      // |기울기| < 3° 규칙(가정)으로 보여 주는 문장은 가정이고, 짧은 지름 < d 이면서 틈 ≥ d 라는 규칙으로 보여 주는 것만 출처 있음이다.
      basis: hidden ? 'assumed' : 'cited',
      sourceUrl: SOURCE_CELESTRON_SATURN,
    });
  } else {
    const text: Record<RingTier, string> = {
      none: '토성은 작은 점으로 보여.',
      ears: '고리가 토성 양옆으로 튀어나온 귀처럼 보여.',
      ring: '고리가 토성과 따로 떨어져 보여.',
      cassini: '고리 사이의 가는 어두운 선까지 보여.',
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
  }
  if (ring === 'ring') {
    // 장비는 충분한데(배율, 분해능) 고리의 기울기만 모자라면 이유를 기울기로 말한다.
    const onlyTilt =
      cassiniArcsec >= o.resolutionArcsec && o.magnification >= CASSINI_MIN_MAGNIFICATION && Math.abs(view.ringTiltDeg) < CASSINI_MIN_TILT_DEG;
    steps.push({
      id: 'saturn-no-cassini',
      textKo: onlyTilt ? '지금은 고리가 많이 누워 있어서 고리 사이의 가는 선이 안 보여.' : '고리 사이의 가는 어두운 선은 이 장비로는 아직 안 보여.',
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
  const trueRadiusArcsec = (o.trueFovDeg * 3600) / 2;
  const components: DoubleDetail['components'] = [];
  const steps: DetailStep[] = [];
  // 맨눈에서 한 별이라고 출처가 말한 쌍과, 그 쌍에서 잰 짝별
  const eyeSingle = new Set<string>();
  if (o.kind === 'eye') {
    for (const ov of EYE_SINGLE_OVERRIDES) if (ov.targetId === t.id) eyeSingle.add(ov.label);
    for (const c of comps) if (c.from !== 'primary' && eyeSingle.has(c.from)) eyeSingle.add(c.label);
  }
  for (const c of comps) {
    const overridden = eyeSingle.has(c.label);
    const tier: SplitTier = overridden ? 'single' : tierOf(c.sepArcsec, d);
    const p = positionOf(c.label, comps);
    const sep = Math.hypot(p.east, p.north);
    const inField = sep <= radiusArcsec;
    // 진짜 시야는 보이는 시야보다 좁지 않다(확대 ≥ 1). 보이는 시야 안이면 진짜 시야 안으로 본다.
    const inTrueField = inField || sep <= trueRadiusArcsec;
    components.push({ label: c.label, tier, inField, inTrueField });
    const word = { split: '두 별로 갈라져 보여.', elongated: '길쭉하게 보여.', single: '한 별로 보여.' }[tier];
    if (overridden && EYE_SINGLE_OVERRIDES.some((ov) => ov.targetId === t.id && ov.label === c.label)) {
      steps.push({
        id: `double-${c.label}`,
        textKo: `${c.label}: 맨눈으로는 한 별로 보인다고 안내 자료에 적혀 있어.`,
        basis: 'cited',
        sourceUrl: SOURCE_CELESTRON_LYRA,
      });
      steps.push({
        id: `double-${c.label}-nasa`,
        textKo: '미국 항공우주국 안내 자료도 같은 말을 해.',
        basis: 'cited',
        sourceUrl: SOURCE_NASA_DOUBLES,
      });
    } else {
      steps.push({ id: `double-${c.label}`, textKo: `${c.label}: ${word}`, basis: tier === 'elongated' ? 'assumed' : 'derived' });
    }
    if (t.id === 'mizar' && c.label === 'Alcor' && tier === 'split' && o.kind === 'eye') {
      steps.push({
        id: 'double-alcor-cited',
        textKo: '미자르와 알코르는 맨눈으로도 따로 보인다고 안내 자료에 적혀 있어.',
        basis: 'cited',
        sourceUrl: SOURCE_NASA_DOUBLES,
      });
    }
    if (t.id === 'epsilon-lyrae' && c.label === 'ε² C' && tier === 'split' && o.kind === 'binocular') {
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

/** skyHides: 장비의 한계 등급으로는 성단 안의 별이 보이는데 하늘이 밝아 줄어든 한계로는 하나도 안 보인다. */
function countText(n: number, dataLimited: boolean, skyHides: boolean): string {
  if (n === 0) return dataLimited ? '자료 안에서는 보이는 별이 없어.' : skyHides ? '하늘이 밝아서 성단의 별이 안 보여.' : '이 장비로는 성단의 별이 보이지 않아.';
  return dataLimited ? `자료 안에서 성단의 별 ${n}개 이상이 보여.` : `성단 안에서 별 ${n}개가 보여.`;
}

export function clusterDetail(
  t: Target,
  stars: readonly { raHours: number; decDeg: number; mag: number }[],
  limitingMag: number,
  shownFieldDeg: number,
  /** 보이는 시야의 근거(optics.trueFovBasis). 모르면 가정으로 본다. */
  fieldBasis: Basis = 'assumed',
  /**
   * trueFovDeg: 장비의 진짜 시야(확대하기 전). 없으면 보이는 시야와 같다고 본다.
   * instrumentLimitMag: 하늘 밝기를 빼기 전의 장비의 한계 등급. 없으면 limitingMag 와 같다고 본다(하늘 탓이 없다).
   */
  opts: { trueFovDeg?: number; instrumentLimitMag?: number } = {},
): ClusterDetail {
  const majorArcmin = t.sizeArcmin?.major ?? null;
  const sizeKnown = majorArcmin !== null;
  const completeTo = t.field ? t.field.completeToMag : 6.5;
  const steps: DetailStep[] = [];
  if (!Number.isFinite(limitingMag) || !Number.isFinite(shownFieldDeg)) {
    steps.push({ id: 'cluster-limit-unknown', textKo: '얼마나 어두운 별까지 보이는지 몰라서 별을 세지 않았어.', basis: 'assumed' });
    return { visibleStars: 0, fitsInField: false, fitsTrueField: false, dataLimited: true, atLeast: true, steps };
  }
  const clusterRadiusDeg = sizeKnown ? majorArcmin / 60 / 2 : UNKNOWN_SIZE_RADIUS_DEG;
  const fieldRadiusDeg = shownFieldDeg / 2;
  const centre = t.position;
  const instrumentLimitMag = opts.instrumentLimitMag ?? limitingMag;
  let visibleStars = 0;
  // 장비의 한계 등급(하늘 밝기를 빼기 전)으로 센 수: 0 개일 때 하늘 탓인지 장비 탓인지 가른다
  let instrumentStars = 0;
  if (centre) {
    const cut = Math.max(limitingMag, instrumentLimitMag);
    for (const s of stars) {
      if (!(s.mag <= cut)) continue;
      const sep = offsetFromCentre(centre, s).sepDeg;
      if (sep <= clusterRadiusDeg && sep <= fieldRadiusDeg) {
        if (s.mag <= instrumentLimitMag) instrumentStars++;
        if (s.mag <= limitingMag) visibleStars++;
      }
    }
  }
  // 하늘이 한계 등급을 줄였으면(R7, 가정) 그 한계로 센 수도 가정이다
  const skyLoss = instrumentLimitMag > limitingMag;
  const trueFovDeg = opts.trueFovDeg ?? shownFieldDeg;
  const fitsInField = sizeKnown && majorArcmin / 60 <= shownFieldDeg;
  const fitsTrueField = fitsInField || (sizeKnown && majorArcmin / 60 <= trueFovDeg);
  const dataLimited = limitingMag > completeTo;
  steps.push({
    id: 'cluster-count',
    textKo: countText(visibleStars, dataLimited, skyLoss && instrumentStars > 0),
    basis: skyLoss ? 'assumed' : 'derived',
  });
  if (sizeKnown) {
    steps.push({
      id: 'cluster-fits',
      // 시야 = 장비의 진짜 시야. 진짜 시야에는 들어오는데 확대한 화면보다 크면 그렇게 말한다.
      textKo: fitsInField ? '성단이 시야에 다 들어와.' : fitsTrueField ? '성단이 확대한 화면보다 커서 일부만 보여.' : '성단이 시야보다 커서 일부만 보여.',
      // 시야가 계산이고 성단의 크기가 출처에서 온 것일 때만 계산이다.
      basis: (fieldBasis === 'calculated' || fieldBasis === 'cited') && t.sizeArcmin?.basis === 'cited' ? 'calculated' : 'derived',
    });
  } else {
    steps.push({
      id: 'cluster-size-unknown',
      textKo: '성단의 크기를 몰라서 시야 가운데 가까운 별만 세었어.',
      basis: 'assumed',
    });
  }
  if (dataLimited) {
    steps.push({
      id: 'cluster-data-limit',
      textKo: '이 장비는 더 어두운 별도 보지만 우리 자료에는 그 별들이 없어.',
      basis: 'derived',
    });
  }
  return { visibleStars, fitsInField, fitsTrueField, dataLimited, atLeast: dataLimited, steps };
}

/** 그 단계의 세부가 이 틀에서 2px 이상으로 보이는가. 아니면 ZOOM_HINT 를 안내한다. */
export function isDrawable(featureArcsec: number, frame: { px(angleDeg: number): number }): boolean {
  return frame.px(featureArcsec / 3600) >= MIN_DRAWABLE_PX;
}

/** 이 조명 비율보다 작을 때만 위상(둥글지 않은 모양)을 그린다(가정. 출처에서 찾지 못했다). */
export const PHASE_FRACTION_MAX = 0.95;
/** 위상이 눈에 띄게 바뀌는 행성(지구보다 안쪽의 수성·금성과, 가까운 화성). */
const PHASE_BODIES: ReadonlySet<BodyId> = new Set(['mercury', 'venus', 'mars']);
const PLANET_NAME_KO: Partial<Record<BodyId, string>> = {
  mercury: '수성',
  venus: '금성',
  mars: '화성',
  jupiter: '목성',
  saturn: '토성',
  uranus: '천왕성',
  neptune: '해왕성',
};

/**
 * 행성의 단계. 원판: 각지름 ≥ d 이면 'disk', 아니면 'point'.
 * 위상: 수성·금성·화성이 'disk' 이고 조명 비율 < 0.95 일 때.
 * 위성(목성): 맨눈에서는 없다. 그 밖에는 'visible' 이고 목성 중심에서의 간격 ≥ d 이며 위성의 등급(가정)이
 * 한계 등급(부르는 쪽이 넘긴다. 화면은 하늘 밝기를 뺀 값, 기준표는 장비의 값) 안인 것.
 */
export function planetDetail(
  input: { body: BodyId; angularDiameterArcsec: number; illuminatedFraction: number; moons?: readonly JupiterMoon[]; limitingMag?: number },
  o: OpticsResult,
): PlanetDetail {
  const d = o.smallestDetailArcsec;
  const name = PLANET_NAME_KO[input.body] ?? '이 행성';
  const disk: PlanetDetail['disk'] = input.angularDiameterArcsec >= d ? 'disk' : 'point';
  const steps: DetailStep[] = [
    {
      id: `planet-${disk}`,
      textKo: disk === 'disk' ? `${name}은 작은 원판으로 보여.` : `${name}은 별처럼 작은 점으로 보여.`,
      basis: 'derived',
    },
  ];
  const phaseBody = PHASE_BODIES.has(input.body);
  const phase = phaseBody && disk === 'disk' && input.illuminatedFraction < PHASE_FRACTION_MAX;
  if (phaseBody && disk === 'disk') {
    steps.push(
      phase
        ? { id: 'planet-phase', textKo: '해를 받은 쪽만 밝아서 둥글지 않은 모양으로 보여.', basis: 'assumed' }
        : { id: 'planet-round', textKo: '지금은 거의 둥글게 다 밝아 보여.', basis: 'assumed' },
    );
  }
  const moonsShown: MoonId[] = [];
  if (input.body === 'jupiter' && o.kind !== 'eye' && input.moons) {
    const limit = input.limitingMag ?? o.limitingMag;
    for (const m of input.moons) {
      if (m.state === 'visible' && m.sepArcsec >= d && MOON_MAG_ASSUMED <= limit) moonsShown.push(m.id);
    }
    steps.push({
      id: 'planet-moons',
      textKo: moonsShown.length > 0 ? `목성 곁의 위성 ${moonsShown.length}개를 따로 알아볼 수 있어.` : '목성의 위성은 지금 따로 알아볼 수 없어.',
      // 위성의 등급이 가정이고 간격은 d 와 견주었다
      basis: 'assumed',
    });
  }
  return { disk, phase, moonsShown, steps };
}

/**
 * 행성이 보이지 않는 이유. 장비의 한계 등급보다 어두우면 'instrument', 장비로는 보이는데 하늘이 밝아 줄어든 한계보다
 * 어두우면 'sky', 보이면 null. 화면과 기준표가 함께 쓴다.
 */
export function planetHiddenReason(magnitude: number, instrumentLimitMag: number, skyLimitMag: number): 'instrument' | 'sky' | null {
  if (magnitude > instrumentLimitMag) return 'instrument';
  if (magnitude > skyLimitMag) return 'sky';
  return null;
}

// ---------------------------------------------------------------- 구상성단, 성운, 은하 (R19. 모두 가정이다)
/** 'unknown': 등급 자료가 없다. */
export type FuzzyVisibility = 'none' | 'faint' | 'clear' | 'unknown';
export interface FuzzyDetail { visible: FuzzyVisibility; pointLike: boolean; fitsInField: boolean; opacity: number; steps: DetailStep[] }

/** 얼룩의 가장 진한 곳의 최대 진하기(가정). */
export const FUZZY_MAX_OPACITY = 0.6;
/** 진하기가 사출동공에 따라 줄어드는 정도(가정): 0.35 + 0.65 × min(1, 사출동공 ÷ 7mm). 눈동자 7mm 이상이면 눈이 빛을 다 받는다고 본다. */
/** 긴 축이 진짜 시야의 이 배보다 크면 "훨씬 커서 가운데만"이라고 말한다(가정). */
export const FUZZY_MUCH_LARGER_RATIO = 1.5;
export const FUZZY_PUPIL_BASE = 0.35;
export const FUZZY_PUPIL_SLOPE = 0.65;
/** 흐리게(faint, unknown) 보이는 대상의 진하기에 곱하는 값(가정). */
export const FUZZY_FAINT_FACTOR = 0.5;
/** 구상성단에서 낱별이 보이기 시작한다고 안내하는 구경(mm)과 배율(가정). */
export const GLOBULAR_STARS_MIN_APERTURE_MM = 100;
export const GLOBULAR_STARS_MIN_MAGNIFICATION = 100;

export const FUZZY_TEXT = {
  noneInstrument: '이 장비로는 보이지 않아.',
  noneSky: '하늘이 밝아서 안 보여.',
  unknown: '이 대상은 밝기 자료가 없어서 흐리게 그렸어.',
  point: '작은 점처럼 보여.',
  fits: '시야에 다 들어와.',
  /** 긴 축이 진짜 시야보다 크고 1.5배 이하. */
  larger: '시야보다 커서 일부만 보여.',
  /** 긴 축이 진짜 시야의 1.5배보다 크다. */
  muchLarger: '시야보다 훨씬 커서 가운데만 보여.',
  /** 진짜 시야에는 들어오는데 확대한 화면보다 크다(확대 4·16). */
  largerThanScreen: '확대한 화면보다 커서 일부만 보여.',
  sizeUnknown: '크기를 몰라서 작은 점으로 그렸어.',
  grey: '사진과 달리 눈으로는 회색으로 보여.',
  blueBand: '밝기는 파란빛 기준의 값이야.',
  noOrientation: '방향 자료가 없어서 가로로 그렸어.',
  globularStars: '큰 망원경으로는 가장자리의 별이 낱낱이 보이기 시작해. 이 화면에는 그 별들의 자료가 없어서 그리지 않았어.',
} as const;

/**
 * 구상성단, 성운, 은하가 이 장비와 하늘에서 어떻게 보이는지(눈으로 본 근사. 사진이 아니다).
 * sky 는 틀(ObserveFrame)의 값: 하늘 밝기를 뺀 한계 등급과 하늘 밝기(0~1). 보이는 정도는 대상 시트의 맨눈 안내와 같은 detectability 다.
 * 진하기 = 0.6 × (0.35 + 0.65 × min(1, 사출동공 ÷ 7)) × (clear 1, faint·unknown 0.5) × (1 − 하늘 밝기). 0.6 을 넘지 않는다. none 은 0.
 */
export function fuzzyDetail(t: Target, o: OpticsResult, sky: { limitingMag: number; skyBrightness: number }, shownFieldDeg: number): FuzzyDetail {
  const visible: FuzzyVisibility = detectability(t.kind, t.mag, sky.limitingMag);
  const steps: DetailStep[] = [];
  const size = t.sizeArcmin;
  const majorArcsec = size ? size.major * 60 : null;
  const pointLike = majorArcsec !== null && majorArcsec < o.smallestDetailArcsec;
  const fitsInField = size !== null && size.major / 60 <= shownFieldDeg;
  if (visible === 'none') {
    // 장비 자체의 한계로는 보이는데 밝은 하늘이 가렸으면 하늘 탓이다.
    const instrumentShows = detectability(t.kind, t.mag, o.limitingMag) !== 'none';
    const step: DetailStep = instrumentShows
      ? { id: 'fuzzy-none-sky', textKo: FUZZY_TEXT.noneSky, basis: 'assumed' }
      : { id: 'fuzzy-none-instrument', textKo: FUZZY_TEXT.noneInstrument, basis: 'assumed' };
    return { visible, pointLike, fitsInField, opacity: 0, steps: [step] };
  }
  if (visible === 'unknown') steps.push({ id: 'fuzzy-unknown', textKo: FUZZY_TEXT.unknown, basis: 'assumed' });

  if (!size) {
    steps.push({ id: 'fuzzy-size-unknown', textKo: FUZZY_TEXT.sizeUnknown, basis: 'assumed' });
  } else if (pointLike) {
    steps.push({ id: 'fuzzy-point', textKo: FUZZY_TEXT.point, basis: 'assumed' });
  } else {
    // 시야 = 장비의 진짜 시야(확대하기 전). 진짜 시야에는 들어오는데 확대한 화면만 넘으면 화면의 문장이다.
    const majorDeg = size.major / 60;
    const which = fitsInField
      ? { id: 'fuzzy-fits', textKo: FUZZY_TEXT.fits }
      : majorDeg <= o.trueFovDeg
        ? { id: 'fuzzy-larger-screen', textKo: FUZZY_TEXT.largerThanScreen }
        : majorDeg > FUZZY_MUCH_LARGER_RATIO * o.trueFovDeg
          ? { id: 'fuzzy-much-larger', textKo: FUZZY_TEXT.muchLarger }
          : { id: 'fuzzy-larger', textKo: FUZZY_TEXT.larger };
    steps.push({
      ...which,
      // 시야가 계산이거나 출처가 있고 대상의 크기가 출처에서 온 것일 때만 계산이다(순수한 기하).
      basis: fieldGeometryBasis(o) === 'calculated' && size.basis === 'cited' ? 'calculated' : 'derived',
    });
  }
  if (t.kind === 'nebula' || t.kind === 'galaxy') steps.push({ id: 'fuzzy-grey', textKo: FUZZY_TEXT.grey, basis: 'assumed' });
  if (t.magBand === 'B') steps.push({ id: 'fuzzy-band-b', textKo: FUZZY_TEXT.blueBand, basis: 'assumed' });
  if (size && !pointLike && size.minor !== null && size.minor !== size.major && size.paDeg === null) {
    steps.push({ id: 'fuzzy-no-orientation', textKo: FUZZY_TEXT.noOrientation, basis: 'assumed' });
  }
  if (t.kind === 'globular' && o.apertureMm >= GLOBULAR_STARS_MIN_APERTURE_MM && o.magnification >= GLOBULAR_STARS_MIN_MAGNIFICATION) {
    steps.push({ id: 'fuzzy-globular-stars', textKo: FUZZY_TEXT.globularStars, basis: 'assumed' });
  }
  const pupil = FUZZY_PUPIL_BASE + FUZZY_PUPIL_SLOPE * Math.min(1, o.exitPupilMm / EYE_PUPIL_MM);
  const factor = visible === 'clear' ? 1 : FUZZY_FAINT_FACTOR;
  const opacity = Math.min(FUZZY_MAX_OPACITY, FUZZY_MAX_OPACITY * pupil * factor * (1 - sky.skyBrightness));
  return { visible, pointLike, fitsInField, opacity: Math.max(0, opacity), steps };
}
