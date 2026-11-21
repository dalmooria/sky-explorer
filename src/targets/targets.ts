import type { BodyId } from '../astro/types';
import data from './targets.generated.json';

export type TargetKind = 'moon' | 'planet' | 'double' | 'openCluster' | 'globular' | 'nebula' | 'galaxy';

/** HYG의 별. 하늘의 별(src/data/load.ts 의 Star)과 같은 필드다. */
export interface CatalogStar {
  id: number;
  hip: number | null;
  raHours: number;
  decDeg: number;
  mag: number;
  ci: number | null;
  pmRaMasYr: number;
  pmDecMasYr: number;
}

export interface DoubleComponent {
  label: string; // 'B', 'Alcor', 'ε² C' …
  from: 'primary' | string; // 간격과 방향각을 잰 기준. 다른 짝별의 label 일 수 있다
  sepArcsec: number;
  paDeg: number; // WDS 의 마지막 관측값 (관측 시점의 방향각이며 J2000 으로 세차 보정하지 않았다)
  mag: number;
  ci: number | null;
  epochYear: number;
  wdsId: string;
}

export interface Target {
  id: string;
  nameKo: string;
  kind: TargetKind;
  body?: BodyId; // 달과 행성
  position?: { raHours: number; decDeg: number }; // 성단·성운·은하 (J2000, 고유운동 없음)
  star?: CatalogStar; // 이중성의 주별 (고유운동 포함)
  mag: number | null;
  magBand: 'V' | 'B' | null; // 행성은 null (그때그때 bodyState 의 등급을 쓴다)
  sizeArcmin: { major: number; minor: number | null; paDeg: number | null; basis: 'cited' | 'derived' } | null;
  double?: { primaryMag: number; primaryCi: number | null; components: DoubleComponent[] };
  field?: { radiusDeg: number; completeToMag: number; stars: CatalogStar[] }; // R16. 6.5등급 이하는 들어 있지 않다
  firstFour: boolean;
  source: string;
  sourceUrl: string;
  licence: string;
  checked: string;
}

type Row = (number | null)[];

/** 생성 파일은 주변 별을 표(열 이름은 starFields)로 담아 작게 둔다. */
function toStar(fields: readonly string[], row: Row): CatalogStar {
  const o: Record<string, number | null> = {};
  fields.forEach((f, i) => {
    o[f] = row[i];
  });
  return o as unknown as CatalogStar;
}

function toTarget(raw: (typeof data.targets)[number]): Target {
  const t = raw as unknown as Omit<Target, 'field'> & { field?: Omit<NonNullable<Target['field']>, 'stars'> & { stars: Row[] } };
  if (!t.field) return t as Target;
  return { ...t, field: { ...t.field, stars: t.field.stars.map((r) => toStar(data.starFields, r)) } };
}

export const TARGETS: readonly Target[] = data.targets.map(toTarget);

/** 설계의 후보 가운데 넣지 못한 것과 이유. */
export const OMITTED: readonly { nameKo: string; reason: string }[] = data.omitted;

/** WDS 를 쓸 수 있었는가. 거짓이면 짝별은 HYG 에 따로 든 별뿐이다(미자르의 B, 거문고자리 엡실론의 좁은 짝이 없다). */
export const HAS_WDS: boolean = data.hasWds;

export function targetById(id: string): Target | undefined {
  return TARGETS.find((t) => t.id === id);
}

/** R10: 달과 수성~토성 말고는 하늘에 표식을 그린다. */
export function needsMarker(t: Target): boolean {
  return !(t.kind === 'moon' || (t.kind === 'planet' && t.body !== 'uranus' && t.body !== 'neptune'));
}
