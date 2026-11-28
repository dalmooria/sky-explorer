// 자료 출처 화면의 자료. author, licence, urls, checked 는 ATTRIBUTION.md 의 그 줄에서 글자 그대로 옮긴 것이다
// (sources.test.ts 가 파일을 읽어 맞춰 본다). 사용 조건을 기억으로 쓰지 않는다.
// nameKo 와 changesKo 는 이 앱이 쓴 짧은 설명이고, 줄에 적힌 것만 풀어 썼다.
// 실제 사진(맨 끝의 photo-* 항목)은 사진 목록(src/photos/photos.generated.json)에서 만든다: ATTRIBUTION.md 의 "실제 사진" 절도
// 같은 목록에서 tools/build-photos.mjs 가 쓰므로 크레딧을 두 번 적지 않는다(sources.test.ts 가 맞춰 본다).
import { licenceText, PHOTOS, type Photo } from '../photos/photos';
import { targetById } from '../targets/targets';

export interface Source {
  id: string;
  nameKo: string;
  author: string;
  licence: string;
  urls: string[];
  /** "바꾼 것". 줄이 바꾼 내용을 말하지 않으면 빈 글자(화면이 그 줄을 뺀다). */
  changesKo: string;
  checked: string;
}

const HYG = 'https://codeberg.org/astronexus/hyg/src/commit/53e3df311869e813ace5f1ad2ec4ce909f13256c/data/hyg/CURRENT/hyg_v44.csv.gz';
const NE_TERMS = 'https://www.naturalearthdata.com/about/terms-of-use/';
const STELLARIUM = 'https://github.com/Stellarium/stellarium-skycultures';
const SKYCULTURE = '2d80ce70984c14bba7da2d31a0f9b27e292861c9';

/** 사진 목록의 "바꾼 것"을 화면의 문장으로. */
const PHOTO_CHANGE_KO: Record<string, string> = {
  '크기를 줄이고 WebP로 바꿈': '크기를 줄이고 WebP로 바꿨어.',
  'WebP로 바꿈': 'WebP로 바꿨어. 크기는 그대로야.',
  '바꾸지 않음': '바꾸지 않았어.',
};

function photoSource(p: Photo): Source {
  return {
    id: `photo-${p.targetId}`,
    nameKo: `실제 사진: ${targetById(p.targetId)?.nameKo ?? p.targetId}`,
    author: p.credit,
    licence: licenceText(p),
    urls: [p.pageUrl, p.licenceUrl, ...(p.termsUrl ? [p.termsUrl] : [])],
    changesKo: PHOTO_CHANGE_KO[p.changeKo] ?? p.changeKo,
    checked: p.fetched,
  };
}

export const SOURCES: readonly Source[] = [
  {
    id: 'astronomy-engine',
    nameKo: '해, 달, 행성의 자리를 계산하는 도구(astronomy-engine 2.1.19)',
    author: 'Don Cross',
    licence: 'MIT. 전체 글은 THIRD-PARTY-LICENSES.txt 파일에 있어',
    urls: ['https://github.com/cosinekitty/astronomy'],
    changesKo: '바꾸지 않았어.',
    checked: '2026-11-22',
  },
  {
    id: 'three-js',
    nameKo: '3D 하늘을 그리는 도구(three.js)',
    author: 'three.js authors',
    licence: 'MIT. 전체 글은 THIRD-PARTY-LICENSES.txt 파일에 있어',
    urls: ['https://github.com/mrdoob/three.js'],
    changesKo: '바꾸지 않았어.',
    checked: '2026-11-22',
  },
  {
    id: 'constellation-lines',
    nameKo: '별자리 선 88개',
    author: 'Stellarium 기여자 (stellarium-skycultures, western)',
    licence: 'CC BY-SA (원본 description.md: "Text and data: CC BY-SA", 판 미명시). 같은 조건으로 공개',
    urls: [`${STELLARIUM}/tree/${SKYCULTURE}/western`],
    changesKo: '별자리 선만 골라 별 번호를 잇는 꺾은선으로 바꿨어. 선 굵기 표시는 지웠고, 남쪽삼각형자리의 코드 표기를 고쳤어.',
    checked: '2026-11-20',
  },
  {
    id: 'constellation-names-ko',
    nameKo: '별자리의 한국어 이름 88개',
    author: '한국어 위키백과 기여자',
    licence: 'CC BY-SA 4.0. 같은 조건으로 공개',
    urls: ['https://ko.wikipedia.org/w/index.php?title=%EA%B5%AD%EC%A0%9C%EC%B2%9C%EB%AC%B8%EC%97%B0%EB%A7%B9_%EC%A7%80%EC%A0%95_%EB%B3%84%EC%9E%90%EB%A6%AC&oldid=40397389'],
    changesKo: '표에서 별자리마다 이름만 뽑아 썼어. 문서에 적힌 그대로고, 다른 곳과 맞춰 보지는 않았어.',
    checked: '2026-11-20',
  },
  {
    id: 'star-catalog',
    nameKo: '별 8,920개의 자리와 밝기',
    author: 'David Nash (astronexus), HYG 데이터베이스 v4.4 (Hipparcos·Yale Bright Star·Gliese 목록을 합친 자료)',
    licence: 'CC BY-SA 4.0. 같은 조건으로 공개. 원천인 ESA Hipparcos/Tycho 자료에는 비영리 조건이 따로 있으나 HYG 저장소의 라이선스 파일에는 적혀 있지 않음',
    urls: [HYG],
    changesKo: '밝기 6.5등급 이하인 별만 골랐어. 해는 빼고, 열 8개만 남기고 숫자의 자릿수를 줄였어.',
    checked: '2026-11-20',
  },
  {
    id: 'milky-way',
    nameKo: '은하수 그림',
    author: 'NASA/Goddard Space Flight Center Scientific Visualization Studio, "Deep Star Maps 2020" (ID 4851, 시각화 Ernie Wright). Gaia DR2: ESA/Gaia/DPAC',
    licence: '공공 저작물(public domain). SVS 도움말: "All of our content is in the public domain (unless otherwise noted), meaning that it is free to download, use, and redistribute for whatever purposes you see fit." 4851 페이지에는 다른 조건이 적혀 있지 않음. 크레디트 요청(4851 페이지 원문): "Please give credit for this item to: NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC". NASA 로고·표지는 쓰지 않음',
    urls: ['https://svs.gsfc.nasa.gov/4851/', 'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k_print.jpg', 'https://svs.gsfc.nasa.gov/help/'],
    changesKo: '바꾸지 않았어.',
    checked: '2026-11-21',
  },
  {
    id: 'constellation-art',
    nameKo: '별자리 그림 76장',
    author: 'Johan Meuris (원본 description.md: "Illustrations by Johan Meuris."). Stellarium 스카이컬처 저장소에 실려 있음',
    licence: '원본 description.md: "Illustrations: Free Art License". 판 번호는 원본 어느 파일에도 적혀 있지 않음. 사용 조건의 풀이는 적지 않는다',
    urls: [`${STELLARIUM}/tree/${SKYCULTURE}/western/illustrations`],
    changesKo: '바꾸지 않았어.',
    checked: '2026-11-22',
  },
  {
    id: 'art-alignment',
    nameKo: '그림을 하늘에 맞추는 자료',
    author: 'Stellarium 팀("Stellarium\'s team"): 그림 속 기준별 위치(index.json의 image.anchors). 별 좌표: David Nash (astronexus), HYG 데이터베이스 v4.4',
    licence: '위치: 원본 description.md: "Text and data: CC BY-SA" (판 미명시). 별 좌표: CC BY-SA 4.0',
    urls: [`${STELLARIUM}/blob/${SKYCULTURE}/western/index.json`, HYG],
    changesKo: '그림 속 기준별의 위치를 0~1 사이 숫자로 바꿨어. 기준별의 하늘 좌표(적경과 적위)는 HYG 별 자료에서 가져왔어.',
    checked: '2026-11-22',
  },
  {
    id: 'galmuri-font',
    nameKo: '한글 픽셀 글꼴(Galmuri11)',
    author: 'Lee Minseo (원본 dist/LICENSE.txt 첫 줄: "Copyright (c) 2019–2025 Lee Minseo (quiple@quiple.dev)")',
    licence: 'SIL Open Font License, Version 1.1 (원본 dist/LICENSE.txt: "This font software is licensed under the SIL Open Font License, Version 1.1."). 저작권 줄 뒤에 Reserved Font Name 지정은 없음. 조건 2: "Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any software, provided that each copy contains the above copyright notice and this license." 사용 조건 원문은 public/fonts/LICENSE.md에 함께 둔다',
    urls: [
      'https://github.com/quiple/galmuri/tree/bdb86ae89466a361eb8df861222736b81ff975ef',
      'https://raw.githubusercontent.com/quiple/galmuri/bdb86ae89466a361eb8df861222736b81ff975ef/dist/Galmuri11.woff2',
      'https://raw.githubusercontent.com/quiple/galmuri/bdb86ae89466a361eb8df861222736b81ff975ef/dist/LICENSE.txt',
    ],
    changesKo: '바꾸지 않았어.',
    checked: '2026-11-22',
  },
  {
    id: 'places-30',
    nameKo: '도시 30곳의 위도와 경도',
    author: 'Natural Earth (Tom Patterson, Nathaniel Vaughn Kelso 외 기여자)',
    licence: '퍼블릭 도메인. Natural Earth 이용 약관 원문: "All versions of Natural Earth raster + vector map data found on this website are in the public domain. You may use the maps in any manner, including modifying the content and design, electronic dissemination, and offset printing." 출처 표시는 필요 없으나 밝힌다',
    urls: ['https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_populated_places.geojson', NE_TERMS],
    changesKo: '도시 30곳의 위도와 경도만 소수 둘째 자리로 반올림해 썼어. 한국어 이름과 시간대는 이 앱이 직접 적었어.',
    checked: '2026-11-21',
  },
  {
    id: 'land-mask',
    nameKo: '세계 지도의 육지 격자',
    author: 'Natural Earth (Tom Patterson, Nathaniel Vaughn Kelso 외 기여자)',
    licence: '퍼블릭 도메인. 위 도시 좌표와 같은 이용 약관(https://www.naturalearthdata.com/about/terms-of-use/). 출처 표시는 필요 없으나 밝힌다',
    urls: ['https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_110m_land.geojson', NE_TERMS],
    changesKo: '육지를 2도 칸으로 나눠서, 칸의 가운데가 육지 안이면 육지로 표시했어. 해안선의 자세한 모양은 사라졌어.',
    checked: '2026-11-21',
  },
  {
    id: 'equipment-specs',
    nameKo: '쌍안경 1종, 망원경 4종, 접안렌즈의 사양',
    author: 'Celestron (제품 페이지의 공개 사양). 제조사 로고·사진·문구는 쓰지 않음',
    licence: '사실 값(구경, 초점거리, 배율, 시야, 겉보기 시야, 시야 조리개)만 옮겼다. 별도의 사용 허가 조건은 확인하지 못함',
    urls: [
      'https://www.celestron.com/products/cometron-7x50-binoculars',
      'https://www.celestron.com/products/astromaster-70az-telescope',
      'https://www.celestron.com/products/starsense-explorer-130mm-smartphone-app-enabled-tabletop-dobsonian-telescope',
      'https://www.celestron.com/products/starsense-explorer-8-smartphone-app-enabled-dobsonian-telescope',
      'https://www.celestron.com/products/nexstar-5se-computerized-telescope',
      'https://www.celestron.com/products/x-cel-lx-9mm-eyepiece-125in',
    ],
    changesKo: '구경과 초점거리는 제품 페이지의 값 그대로야. 같이 들어 있는 접안렌즈의 겉보기 시야 50도는 페이지에 없어서 가정한 값이야.',
    checked: '2026-11-21',
  },
  {
    id: 'openngc-targets',
    nameKo: '성단, 성운, 은하 16개의 위치와 크기',
    author: 'Mattia Verga와 OpenNGC 기여자. OpenNGC는 NED, HyperLEDA, SIMBAD, HEASARC 등을 합친 자료',
    licence: 'CC BY-SA 4.0 (저장소 README.md: "OpenNGC is released under CC-BY-SA-4.0 license"; .reuse/dep5는 모든 파일에 CC-BY-SA-4.0). 같은 조건으로 공개. 원본 README의 자료 출처 문구(NED, HyperLEDA, SIMBAD 이용 안내)를 따른다',
    urls: ['https://github.com/mattiaverga/OpenNGC/tree/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files'],
    changesKo: '필요한 천체의 위치, 밝기, 크기, 방향만 옮겼어. 이중성단의 위치와 크기는 이 앱이 새로 계산한 어림값이야.',
    checked: '2026-11-21',
  },
  {
    id: 'wds-double-stars',
    nameKo: '이중성 5개의 간격과 방향',
    author: 'Washington Double Star Catalog (WDS), 미국 해군천문대(U.S. Naval Observatory)가 관리. 요약 파일은 조지아 주립대학교 서버에서 배포',
    licence: '사용 허가 조건 문구는 찾지 못함. 사용 안내(wdstext.html)의 요청: "If the WDS and associated databases were helpful for your research work, the following acknowledgement would be appreciated: \'This research has made use of the Washington Double Star Catalog maintained at the U.S. Naval Observatory.\'" 이 요청에 따라 여기에 밝힌다. 파일 자체는 저장소에 넣지 않고 필요한 줄의 값만 옮김',
    urls: ['https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_summ2.txt', 'https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_format.txt', 'https://www.astro.gsu.edu/wds/wdstext.html'],
    changesKo: '5개 이중성의 간격, 방향, 밝기, 마지막으로 잰 해만 옮겼어. 파일 자체는 넣지 않았어.',
    checked: '2026-11-21',
  },
  {
    id: 'target-field-stars',
    nameKo: '관측 대상 둘레의 별',
    author: 'David Nash (astronexus), HYG 데이터베이스 v4.4',
    licence: 'CC BY-SA 4.0 (위 별 목록과 같은 자료, 같은 커밋). 같은 조건으로 공개',
    urls: [HYG],
    changesKo: '관측 대상 중심에서 가까운 별 가운데 6.5등급보다 어둡고 8.0등급까지인 것을 골랐어. 숫자의 자릿수를 줄였어.',
    checked: '2026-11-21',
  },
  {
    id: 'saturn-rings',
    nameKo: '토성 고리의 크기',
    author: 'NASA Goddard Space Flight Center, National Space Science Data Center Archive (NSSDCA), Saturnian Rings Fact Sheet (Dr. David R. Williams)',
    licence: '사용 허가 조건 문구는 페이지에서 찾지 못함. 사실 값(수치)만 옮김',
    urls: ['https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html'],
    changesKo: '페이지 표의 값을 그대로 옮겼어. 천 단위 쉼표만 지웠어.',
    checked: '2026-11-21',
  },
  {
    id: 'moon-map',
    nameKo: '달 표면의 밝기 지도',
    author: 'NASA Scientific Visualization Studio, "CGI Moon Kit" (ID 4720, 시각화 Ernie Wright, 과학자 Noah Petro). 자료: Lunar Reconnaissance Orbiter 카메라(LROC WAC, 애리조나 주립대)와 레이저 고도계(LOLA)',
    licence: '공공 저작물(public domain). SVS 도움말: "All of our content is in the public domain (unless otherwise noted)". 4720 페이지에는 다른 조건이 적혀 있지 않음. 크레디트 요청(4720 페이지 원문): "Please give credit for this item to: NASA\'s Scientific Visualization Studio". NASA 로고·표지는 쓰지 않음',
    urls: ['https://svs.gsfc.nasa.gov/4720', 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg', 'https://svs.gsfc.nasa.gov/help/'],
    changesKo: '달 그림을 2도 칸마다 평균 밝기로 줄였어. 그림 자체는 넣지 않았어. 위도 70도 밖은 다른 지도로 메운 부분이라 잰 값이 아니야.',
    checked: '2026-11-21',
  },
  {
    id: 'observing-reference',
    nameKo: '관측 모습을 설명한 글의 출처',
    author: 'Celestron(블로그 글), NASA Night Sky Network, Astronomical League, Sky & Telescope',
    licence: '글의 문장은 문서에 짧게 인용하고 출처를 밝힌다(자료 복사 아님). 별도의 사용 허가 조건은 확인하지 못함',
    urls: [
      'https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn',
      'https://www.celestron.com/blogs/knowledgebase/summer-constellation-spotlight-lyra',
      'https://science.nasa.gov/solar-system/skywatching/night-sky-network/aug2024-night-sky-notes/',
      'https://www.astroleague.org/solar-system-observing-program-outer-solar-system/',
      'https://www.astroleague.org/binocular-double-star-program-appendix-b/',
      'https://skyandtelescope.org/astronomy-news/many-pleiades-can-see10222014/',
    ],
    changesKo: '글을 앱에 싣지 않고 출처 주소만 밝혀 뒀어.',
    checked: '2026-11-21',
  },
  ...PHOTOS.map(photoSource),
];

/** ATTRIBUTION.md 에는 있지만 화면에 넣지 않는 줄의 id. */
export const NOT_IN_APP: readonly string[] = [
  // 개발용 도구(@vitejs/plugin-basic-ssl): 빌드 산출물에 들어가지 않는다
  'plugin-basic-ssl',
  // 시험 기준값(Horizons): 시험에서만 쓰고 앱에는 싣지 않는다
  'horizons-fixtures',
];

/** 하늘 보기에서 처음 밤하늘을 볼 때 한 번 알리는 문장(설계 8절, 8-18). 출처 화면에서 다시 읽을 수 있다. */
export const DARK_SKY_NOTICE_TEXT = '여기는 불빛이 없는 아주 어두운 곳의 하늘이야. 도시에서는 별이 이만큼 많이 보이지 않아.';

export const NOTES_KO: readonly string[] = [
  '별똥별은 계산이 아니라 꾸밈이야.',
  '망원경 화면은 눈으로 보는 모습을 어림한 거야.',
  '미션의 설명과 스탬프 이름은 이 앱이 쓴 글이야.',
  '도감은 이 기기에만 저장돼.',
  DARK_SKY_NOTICE_TEXT,
];
