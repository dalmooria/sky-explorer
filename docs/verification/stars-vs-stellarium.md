# 별 위치 대조: starHorizontal 과 Stellarium

조건: 서울(북위 37.57°, 동경 126.98°, 해발 50 m), 2026-11-20 21:00 현지(12:00 UTC). 대기 굴절 없음, 고유운동 적용.

별은 이 순간 지평선 위에 있는 별 가운데 가장 밝은 5개를 계산으로 골랐다. 값은 `starHorizontal`의 결과이고,
`src/sky/star-field.test.ts`의 "docs/verification/stars-vs-stellarium.md table" 테스트가 같은 값을 0.01° 단위로 고정한다.

| 별 | HIP | 등급 | 방위 (°) | 고도 (°) | Stellarium |
|---|---|---|---|---|---|
| 베가 (Vega) | 91262 | 0.03 | 301.25 | 24.46 | 대조 건너뜀: Stellarium을 쓸 수 없는 환경 |
| 카펠라 (Capella) | 24608 | 0.08 | 56.03 | 36.73 | 대조 건너뜀: Stellarium을 쓸 수 없는 환경 |
| 리겔 (Rigel) | 24436 | 0.18 | 107.33 | 8.61 | 대조 건너뜀: Stellarium을 쓸 수 없는 환경 |
| 베텔게우스 (Betelgeuse) | 27989 | 0.45 | 88.54 | 10.32 | 대조 건너뜀: Stellarium을 쓸 수 없는 환경 |
| 알타이르 (Altair) | 97649 | 0.76 | 263.92 | 22.46 | 대조 건너뜀: Stellarium을 쓸 수 없는 환경 |

별의 위치는 작업 3의 자동 테스트(astronomy-engine 의 다른 계산 경로와의 비교, 고유운동)로 검증된다.
화면에 그리는 위치는 `src/sky/star-field.test.ts`가 셰이더와 같은 식으로 계산해 `starHorizontal`과 0.01° 이내인지 확인한다.

## 브라우저 확인

별도 기능 테스트에서 기록
