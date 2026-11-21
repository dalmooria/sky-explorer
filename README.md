# Sky Explorer

실제 천문 계산으로 밤하늘을 보여 주는 정적 웹 앱이다. TypeScript, Vite, three.js, astronomy-engine, Vitest를 쓰며 UI 프레임워크는 쓰지 않는다.

지금은 3단계(망원경)까지 만들어져 있다. 장소와 날짜를 고르면 그때 그곳의 별, 해, 달, 행성, 은하수를 보여 주고, 관측 장소의 지형을 걸어 다닐 수 있다. 장비를 골라 달, 행성, 이중성, 성단, 성운, 은하 29개를 그 장비로 본 모습으로 볼 수 있다. 확인 상태는 [1단계](docs/verification/phase-1-gates.md), [2단계](docs/verification/phase-2-exploration.md), [3단계](docs/verification/phase-3-telescope.md) 문서에 있다.

설계는 [docs/design.md](docs/design.md), 사전 조사는 [docs/research.md](docs/research.md)에 있다.

## 실행

```sh
npm install
npm run dev          # 개발 서버
npm test             # Vitest 1회 실행
npm run typecheck    # 타입 검사
npm run build        # 타입 검사 후 dist/ 생성
npm run preview:lan  # 빌드 뒤 같은 네트워크에 공개하는 미리보기
npm run preview:lan:https  # 같은 미리보기를 임시 인증서의 HTTPS로 (휴대폰에서 "내 위치" 시험용)
npm run measure:size # 빌드한 앱이 처음 불러오는 용량(gzip)
```

휴대폰에서 열 때는 컴퓨터와 같은 Wi-Fi에 연결하고 `npm run preview:lan`을 실행한다. 터미널에 표시된 Network 주소를 휴대폰 브라우저에서 연다. 끝에 `?debug=1`을 붙이면 프레임 수, 그리기 호출 수, 시점(`walk`/`sky`)과 캐릭터 좌표가 보이고, `?quality=low`를 붙이면 빛무리와 해상도를 줄이고 장식을 칸마다 작은 상자 하나로 단순하게 그린다. 별의 개수는 줄지 않는다.

휴대폰 브라우저는 보통 HTTPS가 아닌 주소에서 위치를 알려 주지 않는다. "내 위치"를 휴대폰에서 시험하려면 `npm run preview:lan:https`를 쓴다. 임시로 만든 인증서라 브라우저가 경고를 내며, 시험할 때만 넘기면 된다. 일반 빌드에는 이 인증서 코드가 들어가지 않는다.

## 조작

| 동작 | 키보드 | 터치 | 마우스 |
| --- | --- | --- | --- |
| 걷기 | W/S 또는 위·아래 방향키는 앞뒤, A/D는 옆걸음, 왼쪽·오른쪽 방향키는 돌기 | 화면 왼쪽을 누르면 그 자리에 스틱이 나타난다 | |
| 둘러보기 | | 화면 오른쪽을 끈다 | 끌기 |

- 시점은 두 가지다. 걷기 시점은 캐릭터 뒤에서 보고, 하늘 시점은 하늘을 올려다본다. 위 오른쪽 판의 버튼으로 걷기와 하늘 보기를 오간다(걷기 시점에서는 "하늘 보기", 하늘 시점에서는 "걷기"로 적혀 있다). 같은 판의 "올려다보면 하늘 보기" 스위치는 자동 전환을 켜고 끈다. 켜 두면 가만히 서서 시선을 30° 넘게 끌어올릴 때 저절로 하늘 시점으로 바뀐다.
- 도시 버튼을 누르면 세계 지도가 열린다. 밤인 곳은 어둡게 보이고, 지도를 눌러 도시를 고를 수 있다. 지도가 열려 있는 동안 3D 화면은 멈춘다.
- "내 위치"는 버튼을 눌렀을 때만 위치를 묻는다.

## 장비와 관측 화면

- 위 왼쪽 판의 장비 버튼을 누르면 장비 가방이 열린다. 맨눈, 쌍안경 7x50, 망원경 넷(70mm 굴절, 130mm 반사, 203mm 반사, 125mm 복합) 가운데 하나를 고르고, 망원경은 접안렌즈도 고른다. 마지막에 고른 장비는 이 기기에 저장된다.
- 관측 화면에 들어가는 길은 둘이다. 하늘의 대상을 눌러 뜨는 시트에서 "관측"을 누르거나, 망원경에 다가가 "망원경 보기"를 누른다. 대상을 고르지 않았으면 지금 보기 좋은 순서의 목록이 뜬다.
- 관측 화면은 그 장비로 본 모습을 실제 크기로 먼저 보여 준다. "가까이 보기"는 화면을 4배, 16배로 키울 뿐이고, 장비가 보여 주지 못하는 세부를 더 보여 주지 않는다.
- 해는 관측할 수 없다. 해를 누르면 다른 대상이 곁에 있어도 해의 경고만 뜬다. 해가 떠 있을 때 해 가까이에 있는 대상도 그리지 않고 경고하며, 대상 시트와 대상 목록도 같은 규칙으로 "볼 수 없어"라고 한다.
- 관측 화면의 "다른 대상"으로 연 목록을 닫으면 보던 관측 화면으로 돌아간다.
- 화면에는 항상 "눈으로 보는 모습(근사)"이 적혀 있다. "수치 보기"를 누르면 배율, 시야, 한계 등급 같은 값이 나오고, 값마다 근거가 붙는다.

| 근거 | 뜻 |
| --- | --- |
| 계산 | 출처가 있는 값이나 천문 계산에서 식으로 나온 값이다 |
| 출처 있음 | 제조사 자료나 천체 목록 같은 출처에서 그대로 가져온 값이다 |
| 근사 | 가정한 값이 섞인 식에서 나왔거나, 눈으로 보는 모습을 어림한 것이다 |
| 가정 | 출처를 찾지 못해 정한 값이다. 사용자의 확인이 필요하다 |

어떤 장비로 무엇이 어디까지 보이는지의 규칙과 표는 [docs/observing-reference.md](docs/observing-reference.md)에 있다.

## 내 위치와 개인정보

세 가지를 나눠서 적는다.

1. **앱이 하는 일.** 위치는 0.1°로 반올림한 좌표만 쓴다. 반올림하기 전의 값은 위치를 받는 순간의 함수 밖으로 나가지 않고 저장하거나 기록하지 않는다. 이 기기에는 반올림한 좌표와 시간대만 저장하며, 어디로도 보내지 않는다.
2. **브라우저가 하는 일.** 위치를 얻는 과정에서 브라우저가 자체 위치 서비스에 접속할 수 있다. 앱은 이를 통제하지 못한다.
3. **호스팅이 하는 일.** 정적 호스팅은 방문자의 IP 같은 접속 기록을 남길 수 있다. 위치 기능과는 상관없이 모든 방문에 해당하며 앱이 통제하지 못한다.

## 데이터를 다시 만들기

앱이 읽는 데이터는 `public/data/`에 들어 있다. 원본을 `data-src/`에 내려받아 `tools/`의 스크립트로 다시 만든다. 원본 주소와 고정한 판은 [data-src/README.md](data-src/README.md)에 있다.

```sh
node tools/build-constellations.mjs --fetch  # 별자리 선과 한국어 이름 -> constellations.v1.json
node tools/build-stars.mjs --fetch           # 별 목록(6.5등급 이하) -> stars.v1.json
node tools/fetch-horizons.mjs                # 시험 기준값(JPL Horizons) -> tests/fixtures/horizons.v1.json
node tools/fetch-horizons-phase3.mjs         # 토성 북극·목성 위성·천왕성/해왕성 기준값(JPL Horizons) -> tests/fixtures/horizons-phase3.v1.json
node tools/build-moon-map.mjs --fetch        # 달 표면 밝기 격자(NASA SVS CGI Moon Kit) -> src/observe/moon-map.v1.json
```

- `--fetch`를 빼면 이미 `data-src/`에 있는 원본으로만 다시 만든다.
- `build-stars.mjs`는 `constellations.v1.json`을 읽으므로 `build-constellations.mjs`를 먼저 실행한다.
- `fetch-horizons.mjs --parse-only`는 이미 받은 응답만 다시 해석한다. 앱과 자동 테스트는 Horizons를 호출하지 않는다.
- 은하수 그림 `public/data/milky-way.jpg`는 스크립트 없이 직접 넣은 파일이다. 출처는 `ATTRIBUTION.md`에 있다.

## 자료 출처

모든 자료의 저작자, 사용 조건, 원본 위치, 수정 내용, 확인일은 [ATTRIBUTION.md](ATTRIBUTION.md)의 표에 있다. 별 목록의 자세한 설명은 [public/data/stars.LICENSE.md](public/data/stars.LICENSE.md)에 있다.

## 라이선스

코드는 [MIT 라이선스](LICENSE)를 따른다. 데이터 파일과 그림은 코드와 별개이며 각자의 사용 조건을 따른다.

- 별 목록과 별자리 선, 별자리 한국어 이름은 CC BY-SA이다. 이 자료를 가져다 쓰면 같은 조건으로 공개해야 한다.
- 은하수 그림은 NASA 자료로 공공 저작물이다. 크레디트 요청이 있다.

출처와 조건은 [ATTRIBUTION.md](ATTRIBUTION.md)와 각 데이터 파일에 적는다.

실행 중에는 제3자 서버로 요청을 보내지 않으며, 분석 도구를 쓰지 않는다.
