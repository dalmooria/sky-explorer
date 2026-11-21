// 망원경 단계의 외부 기준 자료와, 그 자료를 실제로 받았는지 적은 목록.
// 뒤 작업의 테스트는 CAPABILITIES로 기대를 정한다. 받지 못한 자료는 null이며, 기억에서 채우지 않는다.
// Horizons 값(tests/fixtures/horizons-phase3.v1.json)은 시험 기준이라 앱 묶음에 넣지 않는다. 받았는지만 아래 표에 적고,
// 행 수와의 일치는 reference-data.test.ts가 확인한다.
import moonMapJson from './moon-map.v1.json';

/** 토성 고리 치수(km). NASA NSSDCA "Saturnian Rings Fact Sheet", 페이지에 적힌 값 그대로. */
export const RING: {
  saturnRadiusKm: number;
  bInnerKm: number;
  cassiniInnerKm: number;
  cassiniOuterKm: number;
  aOuterKm: number;
  sourceUrl: string;
  checked: string;
} | null = {
  saturnRadiusKm: 60268, // "Saturn Equator" 행
  bInnerKm: 91975, // "B inner edge"
  cassiniInnerKm: 117507, // "B outer edge" = 카시니 간극 안쪽
  cassiniOuterKm: 122340, // "A inner edge" = 카시니 간극 바깥쪽
  aOuterKm: 136780, // "A outer edge"
  sourceUrl: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html',
  checked: '2026-11-21',
};

function decodeRows(rows: string[], cols: number): Uint8Array {
  const out = new Uint8Array(cols * rows.length);
  rows.forEach((row, r) => {
    for (let c = 0; c < cols; c++) out[r * cols + c] = parseInt(row.slice(c * 2, c * 2 + 2), 16);
  });
  return out;
}

/** 달 표면 밝기 격자. 열 0은 경도 −180°, 가운데 열은 달 앞면(0°), 행 0은 위도 +90°. 값은 0~255. */
export const MOON_MAP: {
  cols: 180;
  rows: 90;
  data: Uint8Array;
  sourceUrl: string;
  licence: string;
  checked: string;
} | null = {
  cols: 180,
  rows: 90,
  data: decodeRows(moonMapJson.data, 180),
  sourceUrl: 'https://svs.gsfc.nasa.gov/4720',
  licence: moonMapJson.licence,
  checked: moonMapJson.checked,
};

/** 받아서 쓸 수 있는 것. 받지 못한 것은 false로 두고 자료는 null이나 빈 배열로 둔다. */
export const CAPABILITIES: {
  ringDimensions: boolean;
  moonMap: boolean;
  horizonsSaturnPole: boolean;
  horizonsJupiterMoons: boolean;
  horizonsIceGiantDiameters: boolean;
} = {
  ringDimensions: true,
  moonMap: true,
  horizonsSaturnPole: true,
  horizonsJupiterMoons: true,
  horizonsIceGiantDiameters: true,
};
