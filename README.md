# Sky Explorer

실제 천문 계산으로 밤하늘을 보여 주는 정적 웹 앱이다. TypeScript, Vite, three.js, astronomy-engine, Vitest를 쓰며 UI 프레임워크는 쓰지 않는다.

설계는 [docs/design.md](docs/design.md), 사전 조사는 [docs/research.md](docs/research.md)에 있다.

## 명령

```sh
npm install
npm run dev        # 개발 서버
npm run build      # 타입 검사 후 dist/ 생성
npm test           # Vitest 1회 실행
npm run typecheck  # 타입 검사
```

## 라이선스

코드는 [MIT 라이선스](LICENSE)를 따른다. 데이터 파일과 그림은 코드와 별개이며 각자의 사용 조건을 따른다. 출처와 조건은 [ATTRIBUTION.md](ATTRIBUTION.md)와 각 데이터 파일에 적는다.

실행 중에는 제3자 서버로 요청을 보내지 않으며, 분석 도구를 쓰지 않는다.
