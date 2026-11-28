// 실제 사진(우주 망원경과 천문대가 찍은 것)의 목록. 자료는 tools/build-photos.mjs 가 만든 photos.generated.json 이다.
// 크레딧은 받은 곳의 자료 페이지에 적힌 글자 그대로이고(도구가 SOURCES.md 의 표에서 옮긴다), 여기서는 고치지 않는다.
// 사진 파일은 이 모듈이 불러오지 않는다: 화면이 "실제 사진 보기"를 눌렀을 때 photoUrl 로 처음 받는다.
import data from './photos.generated.json';

export interface Photo {
  targetId: string;
  /** public/data/photos/ 안의 파일 이름. */
  file: string;
  width: number;
  height: number;
  bytes: number;
  /** 사진 아래의 설명 한 줄(이 앱이 쓴 글). */
  descKo: string;
  /** 받은 곳의 크레딧, 글자 그대로. */
  credit: string;
  /** 조건의 이름(예: CC BY 4.0). */
  licence: string;
  licenceUrl: string;
  /** 받은 곳 사이트의 사용 조건 페이지(NOIRLab). 없으면 null. */
  termsUrl: string | null;
  sourceName: string;
  sourceId: string;
  pageUrl: string;
  fetched: string;
  /** 바꾼 것: "크기를 줄이고 WebP로 바꿈", "WebP로 바꿈", "바꾸지 않음". */
  changeKo: string;
  originalFile: string;
  originalWidth: number;
  originalHeight: number;
}

export const PHOTOS: readonly Photo[] = data.items;

/** 사진 화면의 한 줄(눈으로 보는 모습과 다르다는 말). */
export const PHOTO_INTRO = '우주 망원경이나 천문대가 찍은 실제 사진이야. 망원경에 눈을 대고 보는 모습과는 달라.';
export const PHOTO_BUTTON = '실제 사진 보기';
export const PHOTO_LOADING = '사진을 받고 있어.';
export const PHOTO_FAILED = '사진을 받지 못했어. 나중에 다시 해 봐.';

const byTarget = new Map(PHOTOS.map((p) => [p.targetId, p]));

/** 그 대상의 사진. 없으면 undefined(단추를 보이지 않는다). */
export function photoFor(targetId: string | null | undefined): Photo | undefined {
  return targetId ? byTarget.get(targetId) : undefined;
}

/** 사진의 주소. 자료 불러오기(src/data/load.ts)와 같은 규칙: vite 의 base('./') 기준의 같은 출처 주소다. */
export function photoUrl(p: Pick<Photo, 'file'>): string {
  return `${import.meta.env.BASE_URL}data/photos/${p.file}`;
}

/** 자료 출처 화면과 ATTRIBUTION.md 의 "사용 조건" 칸: 이름과 주소(tools/build-photos.mjs 의 licenceCell 과 같은 글). */
export const licenceText = (p: Pick<Photo, 'licence' | 'licenceUrl'>): string => `${p.licence} (${p.licenceUrl})`;
