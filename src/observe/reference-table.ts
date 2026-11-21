// 관측 모습 기준표를 마크다운으로 만든다. docs/observing-reference.md 의 표와 tools/print-reference-table.mjs 가 같이 쓴다.
// 앱 화면은 이 파일을 쓰지 않는다(별 목록 JSON 을 묶음에 더하지 않으려고 앱 코드에서 불러오지 않는다).
import shippedStars from '../../public/data/stars.v1.json';
import { allEquipment, equipmentLabel } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { targetById, type Target } from '../targets/targets';
import { clusterDetail, doubleDetail, moonDetail, saturnDetail, type RingTier, type SplitTier } from './detail';

export const TABLE_MOON_DIAMETER_DEG = 0.5;
export const TABLE_SATURN_RING_MAJOR_ARCSEC = 40;
export const TABLE_SATURN_TILT_DEG = 20;
export const TABLE_DOUBLE_IDS = ['albireo', 'mizar', 'epsilon-lyrae', 'almach', 'acrux'] as const;
export const TABLE_CLUSTER_ID = 'pleiades';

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

  const cluster = targetById(TABLE_CLUSTER_ID);
  if (cluster) {
    const merged = mergedStarsFor(cluster);
    parts.push(`### 산개성단 (${cluster.nameKo}, 어두운 밤의 기준 한계 등급)`);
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
  return parts.join('\n\n') + '\n';
}
