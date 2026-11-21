# 관측 모습 기준표

이 표의 단계 가운데 '근사'와 '가정'은 광학 식에서 유도했거나 이 프로젝트가 정한 값이고, 관측 안내 자료로 확인하지 못했다. 사용자의 검토를 기다린다.

이 문서는 "어떤 장비로 어떤 대상을 보면 무엇이 얼마나 보이는가"를 정하는 규칙과 그 근거를 적는다. 화면을 그리는 코드는 `src/observe/detail.ts`의 결과만 본다. 표는 `tools/print-reference-table.mjs`가 같은 코드로 찍은 것이고, 테스트가 이 문서의 표와 도구의 출력이 같은지 확인한다.

## d는 무엇이고 어디까지 믿을 수 있나

d는 "그 장비로 가까이 붙은 두 점을 따로 알아볼 수 있는 가장 작은 간격"이다. 단위는 초각(″)이고, 식은 다음과 같다.

- d = 큰 쪽(138 ÷ 구경(mm), 120 ÷ 배율)
- 138 ÷ 구경은 망원경의 빛 성질에서 오는 한계다. 120 ÷ 배율은 사람 눈이 120″까지 구별한다고 가정하고, 배율만큼 크게 보이니 나눈 값이다.

이 값은 점 둘을 구별하는 데 쓰려고 정한 가정이다(규칙 R4). 모든 것이 보이는 한계가 아니다. 대기가 흔들리면 더 나빠지고, 눈이 좋거나 대상이 밝고 대비가 크면 더 가는 것도 보인다. 그래서 이 문서의 "보인다/안 보인다"는 관측 안내 자료와 맞는지 확인한 단계만 '출처 있음'이고, 나머지는 '근사'나 '가정'이다.

12가지 조합의 d(″): 맨눈 120, 쌍안경 17.14, 70mm·20mm 2.67, 70mm·10mm 1.97, 70mm·X-Cel 1.97, 130mm·25mm 4.62, 130mm·10mm 1.85, 130mm·X-Cel 1.66, 203mm·25mm 2.50, 203mm·X-Cel 0.90, 125mm·25mm 2.40, 125mm·X-Cel 1.10.

## 규칙

| 대상 | 단계 | 규칙 | 근거 |
| --- | --- | --- | --- |
| 달 | 원판의 크기 | 각지름 ÷ 보이는 시야 | 계산 |
| 달 | 무늬의 가장 작은 크기 | max(d, 달 지도 한 칸의 각크기). 지도 한 칸은 경도 2도이고 원판 가운데에서 각지름 ÷ 57.3이다(0.5도 달이면 약 31.4″). 칸이 d보다 거칠면 "지도가 더 거칠다" | 근사 |
| 토성 | 점 | 고리의 긴 지름 < d | 근사 |
| 토성 | 귀(길쭉) | 긴 지름 ≥ d 이고, 고리와 원판 사이의 틈 < d 이거나 고리의 짧은 지름 < d | 근사. 50mm·25배 이상이면 고리가 보인다는 제조사 안내와 맞아 그 문장을 '출처 있음'으로 함께 단다 |
| 토성 | 고리가 따로 | 틈 ≥ d 이고 짧은 지름 ≥ d | 근사 |
| 토성 | 카시니 간극 | 고리가 따로 보이고, 간극의 폭 ≥ 분해능(138 ÷ 구경), 배율 ≥ 100, 기울기 ≥ 8도 | 가정 |
| 이중성 | 갈라짐 | 간격 ≥ d | 근사 |
| 이중성 | 길쭉 | d ÷ 2 ≤ 간격 < d | 가정 |
| 이중성 | 한 별 | 간격 < d ÷ 2 | 근사 |
| 산개성단 | 보이는 별의 수 | 성단 안(중심에서 긴 축의 절반 이내), 보이는 시야 안, 등급이 지금의 한계 등급 이하인 별 | 계산 |
| 산개성단 | 시야에 다 들어오는가 | 성단의 긴 축 ≤ 보이는 시야 | 계산 |
| 산개성단 | 자료의 한계 | 한계 등급 > 자료가 빠짐없이 담은 등급(주변 별이 있으면 8.0, 없으면 6.5) | 계산 |

토성의 길이는 고리 치수(NASA NSSDCA)에서 나온다. 고리 긴 지름 × (B 고리 안쪽 가장자리 − 토성 반지름) ÷ (2 × A 고리 바깥 가장자리)가 틈이고, 긴 지름 × (카시니 간극 바깥 − 안쪽) ÷ (2 × A 고리 바깥 가장자리)가 간극의 폭이다. 고리의 짧은 지름은 긴 지름 × |sin 기울기|다. 이중성의 간격은 각 짝별을 잰 기준 별에서의 간격이고, 시야 안인지는 주별에서의 위치를 방향각으로 더해 구한다.

## 기준표

아래 표는 달 0.5도, 토성 고리 긴 지름 40″와 기울기 20도, 실제 크기(확대 1), 어두운 밤의 한계 등급을 기준으로 한다.

<!-- 기준표 시작 -->
### 달 (각지름 0.5°)

| 장비 | d(″) | 달이 시야에서 차지하는 비율 | 무늬의 가장 작은 크기(″) | 달 지도가 더 거친가 |
| --- | --- | --- | --- | --- |
| 맨눈 | 120.00 | 0.8% | 120.0 | 아니오 |
| 쌍안경 7x50 | 17.14 | 7.6% | 31.4 | 예 |
| 70mm 굴절 망원경 · 20mm | 2.67 | 45.0% | 31.4 | 예 |
| 70mm 굴절 망원경 · 10mm | 1.97 | 90.0% | 31.4 | 예 |
| 70mm 굴절 망원경 · X-Cel LX 9mm | 1.97 | 82.7% | 31.4 | 예 |
| 130mm 반사 망원경 · 25mm | 4.62 | 26.0% | 31.4 | 예 |
| 130mm 반사 망원경 · 10mm | 1.85 | 65.0% | 31.4 | 예 |
| 130mm 반사 망원경 · X-Cel LX 9mm | 1.66 | 59.7% | 31.4 | 예 |
| 203mm 반사 망원경 · 25mm | 2.50 | 48.0% | 31.4 | 예 |
| 203mm 반사 망원경 · X-Cel LX 9mm | 0.90 | 110.2% | 31.4 | 예 |
| 125mm 복합 망원경 · 25mm | 2.40 | 50.0% | 31.4 | 예 |
| 125mm 복합 망원경 · X-Cel LX 9mm | 1.10 | 114.8% | 31.4 | 예 |

### 토성 (고리 긴 지름 40″, 기울기 20°)

| 장비 | d(″) | 분해능(″) | 배율 | 모습 | 틈(″) | 카시니 간극의 폭(″) |
| --- | --- | --- | --- | --- | --- | --- |
| 맨눈 | 120.00 | 120.00 | 1 | 점 | 4.64 | 0.71 |
| 쌍안경 7x50 | 17.14 | 2.76 | 7 | 귀(길쭉) | 4.64 | 0.71 |
| 70mm 굴절 망원경 · 20mm | 2.67 | 1.97 | 45 | 고리가 따로 | 4.64 | 0.71 |
| 70mm 굴절 망원경 · 10mm | 1.97 | 1.97 | 90 | 고리가 따로 | 4.64 | 0.71 |
| 70mm 굴절 망원경 · X-Cel LX 9mm | 1.97 | 1.97 | 100 | 고리가 따로 | 4.64 | 0.71 |
| 130mm 반사 망원경 · 25mm | 4.62 | 1.06 | 26 | 고리가 따로 | 4.64 | 0.71 |
| 130mm 반사 망원경 · 10mm | 1.85 | 1.06 | 65 | 고리가 따로 | 4.64 | 0.71 |
| 130mm 반사 망원경 · X-Cel LX 9mm | 1.66 | 1.06 | 72 | 고리가 따로 | 4.64 | 0.71 |
| 203mm 반사 망원경 · 25mm | 2.50 | 0.68 | 48 | 고리가 따로 | 4.64 | 0.71 |
| 203mm 반사 망원경 · X-Cel LX 9mm | 0.90 | 0.68 | 133 | 카시니 간극 | 4.64 | 0.71 |
| 125mm 복합 망원경 · 25mm | 2.40 | 1.10 | 50 | 고리가 따로 | 4.64 | 0.71 |
| 125mm 복합 망원경 · X-Cel LX 9mm | 1.10 | 1.10 | 139 | 고리가 따로 | 4.64 | 0.71 |

### 이중성 (실제 크기, 칸마다 그 짝별이 시야 안이면 그대로, 밖이면 "시야 밖"을 덧붙임)

| 장비 | d(″) | 알비레오 B (34.3″) | 미자르와 알코르 B (14.4″) | 미자르와 알코르 Alcor (715.5″) | 거문고자리 엡실론 ε¹ B (2.1″) | 거문고자리 엡실론 ε² C (210.9″) | 거문고자리 엡실론 ε² D (2.4″) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 맨눈 | 120.00 | 한 별 | 한 별 | 갈라짐 | 한 별 | 갈라짐 | 한 별 |
| 쌍안경 7x50 | 17.14 | 갈라짐 | 길쭉 | 갈라짐 | 한 별 | 갈라짐 | 한 별 |
| 70mm 굴절 망원경 · 20mm | 2.67 | 갈라짐 | 갈라짐 | 갈라짐 | 길쭉 | 갈라짐 | 길쭉 |
| 70mm 굴절 망원경 · 10mm | 1.97 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |
| 70mm 굴절 망원경 · X-Cel LX 9mm | 1.97 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |
| 130mm 반사 망원경 · 25mm | 4.62 | 갈라짐 | 갈라짐 | 갈라짐 | 한 별 | 갈라짐 | 길쭉 |
| 130mm 반사 망원경 · 10mm | 1.85 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |
| 130mm 반사 망원경 · X-Cel LX 9mm | 1.66 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |
| 203mm 반사 망원경 · 25mm | 2.50 | 갈라짐 | 갈라짐 | 갈라짐 | 길쭉 | 갈라짐 | 길쭉 |
| 203mm 반사 망원경 · X-Cel LX 9mm | 0.90 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |
| 125mm 복합 망원경 · 25mm | 2.40 | 갈라짐 | 갈라짐 | 갈라짐 | 길쭉 | 갈라짐 | 갈라짐 |
| 125mm 복합 망원경 · X-Cel LX 9mm | 1.10 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 | 갈라짐 |

### 산개성단 (플레이아데스, 어두운 밤의 한계 등급)

| 장비 | 한계 등급 | 보이는 별의 수 | 성단이 시야에 다 들어옴 | 자료의 한계 |
| --- | --- | --- | --- | --- |
| 맨눈 | 6.5 | 15 | 예 | 아니오 |
| 쌍안경 7x50 | 11.0 | 25 | 예 | 예 |
| 70mm 굴절 망원경 · 20mm | 11.7 | 13 | 아니오 | 예 |
| 70mm 굴절 망원경 · 10mm | 11.7 | 2 | 아니오 | 예 |
| 70mm 굴절 망원경 · X-Cel LX 9mm | 11.7 | 2 | 아니오 | 예 |
| 130mm 반사 망원경 · 25mm | 13.1 | 23 | 아니오 | 예 |
| 130mm 반사 망원경 · 10mm | 13.1 | 6 | 아니오 | 예 |
| 130mm 반사 망원경 · X-Cel LX 9mm | 13.1 | 9 | 아니오 | 예 |
| 203mm 반사 망원경 · 25mm | 14.0 | 12 | 아니오 | 예 |
| 203mm 반사 망원경 · X-Cel LX 9mm | 14.0 | 2 | 아니오 | 예 |
| 125mm 복합 망원경 · 25mm | 13.0 | 11 | 아니오 | 예 |
| 125mm 복합 망원경 · X-Cel LX 9mm | 13.0 | 2 | 아니오 | 예 |
<!-- 기준표 끝 -->

## 확대 16에서 그릴 수 있는가

관측창 지름 200px, 확대 16에서 갈라지는 짝별은 모두 2px 이상이다(1.5 × d 이상인 것은 모두 확인했다). 토성의 고리와 원판 사이의 틈은 2.1px(130mm·25mm)에서 9.5px(125mm·X-Cel)이다. 카시니 간극은 203mm·X-Cel에서 약 1.4px라서 2px에 못 미친다. 이런 것은 가장 가는 선(1px)으로 그리고 "실제로는 이보다 가늘어."라고 안내한다.

## 찾아본 근거 (2026-11-21 확인)

관측 안내 자료는 제조사(celestron.com), NASA(science.nasa.gov, nssdc.gsfc.nasa.gov), Sky & Telescope(skyandtelescope.org), Astronomical League(astroleague.org)만 봤다. 아래는 페이지에서 직접 읽은 문장이다.

| 물음 | 출처와 문장 | 이 표에서의 쓰임 |
| --- | --- | --- |
| 고리가 보이는 장비 | Celestron, [The Ultimate Guide to Observing Saturn](https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn): "A small telescope with an aperture of at least 50mm and a modest power of 25x is sufficient to reveal Saturn's rings and its brightest moon, Titan." 또 "With a smaller aperture telescope, you can see the rings as a small, cream-colored oval encircling the planet." | 출처 있음. 50mm·25배 이상이면 점이 아니다. 작은 장비에서는 고리가 타원으로 보인다는 문장은 '귀(길쭉)' 단계와 맞다 |
| 카시니 간극 | 같은 글: "A larger aperture telescope, under steady viewing conditions, will reveal the intricate divisions within the rings." 그리고 "even the Cassini Division will be visible when the rings are at a favorable tilt to see it." | 큰 구경, 안정된 대기, 알맞은 기울기가 필요하다는 방향만 맞다. 숫자(배율 100, 기울기 8도)는 없어서 '가정' 그대로 |
| 토성에 쓰는 배율 | Astronomical League, [Solar System Observing Program](https://www.astroleague.org/solar-system-observing-program-outer-solar-system/): "Under average conditions use a power of about 40X per inch of telescope aperture." 그리고 간극은 "most easily seen on the two protrusions of the rings on either side of the planet known as ansae." | 권장 배율이지 최소 배율이 아니라서 상수를 바꾸지 않았다 |
| 미자르와 알코르 | NASA Night Sky Network, [Seeing Double (2024년 8월)](https://science.nasa.gov/solar-system/skywatching/night-sky-network/aug2024-night-sky-notes/): "Mizar and Alcor: located in the handle of the Big Dipper, this pair can be seen with the naked eye." Astronomical League, [Binocular Double Star Program Appendix B](https://www.astroleague.org/binocular-double-star-program-appendix-b/)는 이 쌍을 맨눈 대상으로 싣고 간격을 706″로 적는다(이 앱의 WDS 값은 715.5″) | 출처 있음. 맨눈에서 알코르가 갈라진다는 단계를 '출처 있음'으로 단다 |
| 거문고자리 엡실론 | Celestron, [Summer Constellation Spotlight: Lyra](https://www.celestron.com/blogs/knowledgebase/summer-constellation-spotlight-lyra): "Epsilon Lyrae appears to the naked eye as a single star. Through binoculars, it resolves into two stars, Epsilon 1 and Epsilon 2. Through a telescope using high power in steady-seeing conditions, each star resolves into two additional stars". NASA 같은 글: 작은 망원경이면 둘로, 큰 망원경이면 네 별로 보인다 | 쌍안경에서 넓은 쌍(210.9″)이 갈라지는 것은 맞아서 '출처 있음'. 좁은 쌍(2.1″, 2.4″)은 "높은 배율"이라고만 해서 숫자는 근거가 없다. 맨눈에서는 단일로 보인다고 하는데 표는 210.9″ ≥ d(120″)라서 "갈라짐"이라고 한다. 아래 "맞지 않는 점"을 본다 |
| 플레이아데스 | Sky & Telescope, [How Many Pleiades Can YOU See?](https://skyandtelescope.org/astronomy-news/many-pleiades-can-see10222014/) (2014-10-22): "beginning observers will usually say five." 그리고 "The bright five plus two not-so-difficult core cluster stars make seven. Add in seven more faint hanger-ons (we'll count Asterope as one) and you've got 14." | 맨눈 표의 15개(어두운 밤, 6.5등급까지의 별)와 같은 정도다. 단계의 근거는 계산 그대로이고 이 문장은 맞는지 견주는 데만 썼다 |

찾지 못한 것(출처 없음, 단계는 '근사'나 '가정' 그대로): 알비레오가 7배 쌍안경에서 갈라지는가. 카시니 간극이 보이는 구경과 배율의 숫자. 거문고자리 엡실론의 좁은 쌍이 갈라지는 구경의 숫자. Sky & Telescope의 여러 글은 자동 접속을 막아(HTTP 403) 읽지 못했다. 그 글들에 대해 검색 결과 요약이 말한 내용("3인치 이상", "2인치 25배")은 페이지에서 읽은 것이 아니므로 쓰지 않았다.

### 출처에 맞춰 고침

없다. 어떤 문장도 규칙의 상수를 바꿀 만큼 분명한 숫자를 주지 않았다.

### 맞지 않는 점

- 거문고자리 엡실론의 넓은 쌍(약 3.5′)은 Celestron 글에서 맨눈에 한 별로 보인다고 하지만, 이 표는 맨눈의 d를 120″로 가정해서 "갈라짐"이라고 한다. 눈이 좋으면 갈라 보는 사람도 있으나 이 앱에서 확인하지 못했다. d는 규칙 R4가 정한 값이라 이 작업에서 고치지 않고 사용자의 판단을 기다린다.
