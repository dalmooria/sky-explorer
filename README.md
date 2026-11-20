# Sky Explorer

실제 천문 계산으로 밤하늘을 보여 주는 정적 웹 앱이다. TypeScript, Vite, three.js, astronomy-engine, Vitest를 쓰며 UI 프레임워크는 쓰지 않는다.

지금은 1단계(하늘 바탕)까지 만들어져 있다. 장소와 날짜를 고르면 그때 그곳의 별, 해, 달, 행성, 은하수를 보여 준다. 1단계의 확인 상태는 [docs/verification/phase-1-gates.md](docs/verification/phase-1-gates.md)에 있다.

설계는 [docs/design.md](docs/design.md), 사전 조사는 [docs/research.md](docs/research.md)에 있다.

## 실행

```sh
npm install
npm run dev          # 개발 서버
npm test             # Vitest 1회 실행
npm run typecheck    # 타입 검사
npm run build        # 타입 검사 후 dist/ 생성
npm run preview:lan  # 빌드 뒤 같은 네트워크에 공개하는 미리보기
npm run measure:size # 빌드한 앱이 처음 불러오는 용량(gzip)
```

휴대폰에서 열 때는 컴퓨터와 같은 Wi-Fi에 연결하고 `npm run preview:lan`을 실행한다. 터미널에 표시된 Network 주소를 휴대폰 브라우저에서 연다. 끝에 `?debug=1`을 붙이면 프레임 수와 그리기 호출 수가 보이고, `?quality=low`를 붙이면 빛무리와 해상도를 줄인다. 별의 개수는 줄지 않는다.

## 데이터를 다시 만들기

앱이 읽는 데이터는 `public/data/`에 들어 있다. 원본을 `data-src/`에 내려받아 `tools/`의 스크립트로 다시 만든다. 원본 주소와 고정한 판은 [data-src/README.md](data-src/README.md)에 있다.

```sh
node tools/build-constellations.mjs --fetch  # 별자리 선과 한국어 이름 -> constellations.v1.json
node tools/build-stars.mjs --fetch           # 별 목록(6.5등급 이하) -> stars.v1.json
node tools/fetch-horizons.mjs                # 시험 기준값(JPL Horizons) -> tests/fixtures/horizons.v1.json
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
