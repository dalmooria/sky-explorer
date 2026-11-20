# 출처와 사용 조건

| 자료 | 저작자 | 사용 조건 | 원본 위치 | 수정 내용 | 확인일 |
| --- | --- | --- | --- | --- | --- |
| astronomy-engine 2.1.19 | Don Cross | MIT | https://github.com/cosinekitty/astronomy | 없음 (npm 패키지로 번들) | 2026-11-20 |
| three.js | three.js authors | MIT | https://github.com/mrdoob/three.js | 없음 (npm 패키지로 번들) | 2026-11-20 |
| 별자리 선 (88개, HIP 번호 꺾은선) | Stellarium 기여자 (stellarium-skycultures, western) | CC BY-SA (원본 `description.md`: "Text and data: CC BY-SA", 판 미명시). 같은 조건으로 공개 | https://github.com/Stellarium/stellarium-skycultures/tree/2d80ce70984c14bba7da2d31a0f9b27e292861c9/western | `index.json`에서 별자리 선만 추려 HIP 번호 배열로 변환. 선 굵기 표시 "thin"을 제거. 남쪽삼각형자리 코드 `Tra`를 IAU 표기 `TrA`로 바꿈 | 2026-11-20 |
| 별자리 한국어 이름 (88개) | 한국어 위키백과 기여자 | CC BY-SA 4.0. 같은 조건으로 공개 | https://ko.wikipedia.org/w/index.php?title=%EA%B5%AD%EC%A0%9C%EC%B2%9C%EB%AC%B8%EC%97%B0%EB%A7%B9_%EC%A7%80%EC%A0%95_%EB%B3%84%EC%9E%90%EB%A6%AC&oldid=40397389 (문서 "국제천문연맹 지정 별자리", 판 40397389) | 표에서 IAU 약어별 이름만 추출. 문서 표기 그대로이며 다른 곳과 대조하지 않음 | 2026-11-20 |
| 별 목록 (6.5등급 이하 8,920개) | David Nash (astronexus), HYG 데이터베이스 v4.4 (Hipparcos·Yale Bright Star·Gliese 목록을 합친 자료) | CC BY-SA 4.0. 같은 조건으로 공개. 원천인 ESA Hipparcos/Tycho 자료에는 비영리 조건이 따로 있으나 HYG 저장소의 라이선스 파일에는 적혀 있지 않음 | https://codeberg.org/astronexus/hyg/src/commit/53e3df311869e813ace5f1ad2ec4ce909f13256c/data/hyg/CURRENT/hyg_v44.csv.gz | 6.5등급 이하 별만 추림 (별자리 선에 쓰인 별은 모두 이미 포함). 해 제외. 열 8개만 남김. 자릿수 줄임. 빈 HIP·색지수는 null, 빈 고유운동은 0. 고유 이름 표 추가. 상세는 `public/data/stars.LICENSE.md` | 2026-11-20 |
