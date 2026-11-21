// 관측 모습 기준표를 마크다운으로 만든다. docs/observing-reference.md 의 표와 tools/print-reference-table.mjs 가 같이 쓴다.
// 앱 화면은 이 파일을 쓰지 않는다(별 목록 JSON 을 묶음에 더하지 않으려고 앱 코드에서 불러오지 않는다).
import shippedStars from '../../public/data/stars.v1.json';
import { allEquipment, equipmentLabel } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { targetById, type Target } from '../targets/targets';
import { MOON_NAME_KO, type JupiterMoon } from '../astro/jupiter-moons';
import type { BodyId } from '../astro/types';
import { clusterDetail, doubleDetail, fuzzyDetail, moonDetail, planetDetail, planetHiddenReason, saturnDetail, type FuzzyVisibility, type RingTier, type SplitTier } from './detail';

export const TABLE_MOON_DIAMETER_DEG = 0.5;
export const TABLE_SATURN_RING_MAJOR_ARCSEC = 40;
export const TABLE_SATURN_TILT_DEG = 20;
export const TABLE_DOUBLE_IDS = ['albireo', 'mizar', 'epsilon-lyrae', 'almach', 'acrux'] as const;
export const TABLE_FUZZY_IDS = ['m13', 'omega-centauri', '47-tucanae', 'orion-nebula', 'ring-nebula', 'lagoon-nebula', 'carina-nebula', 'andromeda', 'lmc', 'm81', 'm82'] as const;
export const TABLE_CLUSTER_IDS = ['pleiades', 'hyades', 'beehive', 'double-cluster', 'jewel-box'] as const;
/** 행성 표의 표본(각지름 ″, 조명 비율, 등급). 실제 어느 날의 값이 아니라 단계의 경계를 보이려고 고른 값이다. */
export const TABLE_PLANETS: { label: string; body: BodyId; diamArcsec: number; fraction: number; mag: number }[] = [
  { label: '금성 40″·조명 0.25', body: 'venus', diamArcsec: 40, fraction: 0.25, mag: -4.5 },
  { label: '금성 12″·조명 0.9', body: 'venus', diamArcsec: 12, fraction: 0.9, mag: -3.9 },
  { label: '화성 20″·조명 0.99', body: 'mars', diamArcsec: 20, fraction: 0.99, mag: -2 },
  { label: '화성 5″·조명 0.9', body: 'mars', diamArcsec: 5, fraction: 0.9, mag: 1.5 },
  { label: '목성 45″', body: 'jupiter', diamArcsec: 45, fraction: 0.99, mag: -2.5 },
  { label: '천왕성 3.7″', body: 'uranus', diamArcsec: 3.7, fraction: 1, mag: 5.7 },
  { label: '해왕성 2.3″', body: 'neptune', diamArcsec: 2.3, fraction: 1, mag: 7.8 },
];
/** 목성의 위성 표본(45″ 목성의 중심에서의 간격). 이오는 목성 앞을 지나는 중이다. */
export const TABLE_JUPITER_MOONS: JupiterMoon[] = [
  { id: 'io', sepArcsec: 15, paDeg: 90, state: 'transit' },
  { id: 'europa', sepArcsec: 60, paDeg: 270, state: 'visible' },
  { id: 'ganymede', sepArcsec: 300, paDeg: 90, state: 'visible' },
  { id: 'callisto', sepArcsec: 590, paDeg: 270, state: 'visible' },
];

export interface SkyStar { id: number; raHours: number; decDeg: number; mag: number }

/** 앱의 별 목록(6.5등급 이하, J2000 그대로). */
export function skyStars(): SkyStar[] {
  const f = shippedStars.fields as string[];
  const [iId, iRa, iDec, iMag] = ['id', 'raHours', 'decDeg', 'mag'].map((k) => f.indexOf(k));
  return (shippedStars.stars as number[][]).map((r) => ({ id: r[iId], raHours: r[iRa], decDeg: r[iDec], mag: r[iMag] }));
}

/** 하늘의 별(≤ 6.5)과 대상의 주변 별(6.5~8.0)을 합친 것. 같은 id 는 한 번. */
export function mergedStarsFor(t: Target): SkyStar[] {
  const seen = new Set<number>();
  const out: SkyStar[] = [];
  for (const s of [...skyStars(), ...(t.field?.stars ?? [])]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push({ id: s.id, raHours: s.raHours, decDeg: s.decDeg, mag: s.mag });
  }
  return out;
}

const RING_KO: Record<RingTier, string> = { none: '점', ears: '귀(길쭉)', ring: '고리가 따로', cassini: '카시니 간극' };
const FUZZY_KO: Record<FuzzyVisibility, string> = { none: '안 보임', faint: '흐림', clear: '또렷', unknown: '자료 없음' };
const SPLIT_KO: Record<SplitTier, string> = { single: '한 별', elongated: '길쭉', split: '갈라짐' };
const n = (x: number, digits: number) => x.toFixed(digits);

function table(head: string[], rows: string[][]): string {
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

export function renderReferenceTable(): string {
  const combos = allEquipment().map((eq) => ({ label: equipmentLabel(eq), o: opticsOf(eq) }));
  const parts: string[] = [];

  parts.push(`### 달 (각지름 ${TABLE_MOON_DIAMETER_DEG}°)`);
  parts.push(
    table(
      ['장비', 'd(″)', '달이 시야에서 차지하는 비율', '무늬의 가장 작은 크기(″)', '달 지도가 더 거친가'],
      combos.map((c) => {
        const m = moonDetail(TABLE_MOON_DIAMETER_DEG, c.o, c.o.trueFovDeg);
        return [c.label, n(c.o.smallestDetailArcsec, 2), `${n(m.diskFraction * 100, 1)}%`, n(m.featureArcsec, 1), m.mapLimited ? '예' : '아니오'];
      }),
    ),
  );

  parts.push(`### 토성 (고리 긴 지름 ${TABLE_SATURN_RING_MAJOR_ARCSEC}″, 기울기 ${TABLE_SATURN_TILT_DEG}°)`);
  parts.push(
    table(
      ['장비', 'd(″)', '분해능(″)', '배율', '모습', '틈(″)', '카시니 간극의 폭(″)'],
      combos.map((c) => {
        const s = saturnDetail({ ringMajorArcsec: TABLE_SATURN_RING_MAJOR_ARCSEC, ringTiltDeg: TABLE_SATURN_TILT_DEG }, c.o);
        return [c.label, n(c.o.smallestDetailArcsec, 2), n(c.o.resolutionArcsec, 2), n(c.o.magnification, 0), RING_KO[s.ring], n(s.gapArcsec, 2), n(s.cassiniArcsec, 2)];
      }),
    ),
  );

  const doubles = TABLE_DOUBLE_IDS.map((id) => targetById(id)).filter((t): t is Target => t !== undefined);
  const columns = doubles.flatMap((t) => (t.double?.components ?? []).map((c) => ({ t, c })));
  parts.push('### 이중성 (실제 크기. 짝별이 시야 밖이면 "시야 밖"을 덧붙임)');
  parts.push(
    table(
      ['장비', 'd(″)', ...columns.map(({ t, c }) => `${t.nameKo} ${c.label} (${n(c.sepArcsec, 1)}″)`)],
      combos.map((cb) => {
        const cells = columns.map(({ t, c }) => {
          const r = doubleDetail(t, cb.o, cb.o.trueFovDeg).components.find((x) => x.label === c.label);
          return r ? `${SPLIT_KO[r.tier]}${r.inField ? '' : ' (시야 밖)'}` : '-';
        });
        return [cb.label, n(cb.o.smallestDetailArcsec, 2), ...cells];
      }),
    ),
  );

  for (const cluster of TABLE_CLUSTER_IDS.map((id) => targetById(id)).filter((t): t is Target => t !== undefined)) {
    const merged = mergedStarsFor(cluster);
    const size = cluster.sizeArcmin ? `긴 지름 ${n(cluster.sizeArcmin.major, 1).replace(/\.0$/, '')}′` : '크기 자료 없음';
    const mag = cluster.mag === null ? '밝기 자료 없음' : `${n(cluster.mag, 1)}등급`;
    parts.push(`### 산개성단 (${cluster.nameKo}, ${size}, ${mag}, 어두운 밤의 기준 한계 등급)`);
    parts.push(
      table(
        ['장비', '한계 등급', '보이는 별의 수', '성단이 시야에 다 들어옴', '자료의 한계'],
        combos.map((c) => {
          const r = clusterDetail(cluster, merged, c.o.limitingMag, c.o.trueFovDeg, c.o.trueFovBasis);
          const count = r.atLeast
            ? r.visibleStars === 0 ? '자료 안에서는 없음' : `${r.visibleStars}개 이상 (자료의 한계)`
            : `${r.visibleStars}개`;
          return [c.label, n(c.o.limitingMag, 1), count, r.fitsInField ? '예' : '아니오', r.dataLimited ? '예' : '아니오'];
        }),
      ),
    );
  }
  const fuzzy = TABLE_FUZZY_IDS.map((id) => targetById(id)).filter((t): t is Target => t !== undefined);
  parts.push('### 구상성단, 성운, 은하 (어두운 밤, 확대 1, 칸: 보이는 정도, 가운데의 진하기. "점처럼"은 긴 축이 d보다 작은 것, "시야 넘침"은 긴 축이 보이는 시야보다 큰 것)');
  parts.push(
    table(
      ['장비', 'd(″)', '사출동공(mm)', ...fuzzy.map((t) => `${t.nameKo} (${t.mag === null ? '밝기 없음' : `${n(t.mag, 2)}${t.magBand ?? ''}`})`)],
      combos.map((c) => {
        const cells = fuzzy.map((t) => {
          const r = fuzzyDetail(t, c.o, { limitingMag: c.o.limitingMag, skyBrightness: 0 }, c.o.trueFovDeg);
          if (r.visible === 'none') return FUZZY_KO.none;
          return `${FUZZY_KO[r.visible]} ${n(r.opacity, 2)}${r.pointLike ? ' 점처럼' : ''}${r.fitsInField ? '' : ' 시야 넘침'}`;
        });
        return [c.label, n(c.o.smallestDetailArcsec, 2), n(c.o.exitPupilMm, 2), ...cells];
      }),
    ),
  );
  const moonsText = TABLE_JUPITER_MOONS.map((m) => `${MOON_NAME_KO[m.id]} ${n(m.sepArcsec, 0)}″${m.state === 'visible' ? '' : '(목성 앞)'}`).join(', ');
  parts.push(`### 행성 (실제 크기, 어두운 밤의 기준 한계 등급. 목성의 위성: ${moonsText})`);
  parts.push(
    table(
      ['장비', 'd(″)', '한계 등급', ...TABLE_PLANETS.map((p) => `${p.label} (${n(p.mag, 1)}등급)`), '목성의 위성'],
      combos.map((c) => {
        const cells = TABLE_PLANETS.map((p) => {
          if (planetHiddenReason(p.mag, c.o.limitingMag, c.o.limitingMag)) return '안 보임';
          const r = planetDetail({ body: p.body, angularDiameterArcsec: p.diamArcsec, illuminatedFraction: p.fraction }, c.o);
          return r.disk === 'point' ? '점' : r.phase ? '원판·위상' : '원판';
        });
        const jupiter = TABLE_PLANETS.find((p) => p.body === 'jupiter')!;
        const moons = planetDetail(
          { body: 'jupiter', angularDiameterArcsec: jupiter.diamArcsec, illuminatedFraction: jupiter.fraction, moons: TABLE_JUPITER_MOONS },
          c.o,
        ).moonsShown;
        const moonCell = c.o.kind === 'eye' ? '없음(맨눈)' : moons.length === 0 ? '없음' : moons.map((id) => MOON_NAME_KO[id]).join(', ');
        return [c.label, n(c.o.smallestDetailArcsec, 2), n(c.o.limitingMag, 1), ...cells, moonCell];
      }),
    ),
  );
  return parts.join('\n\n') + '\n';
}
