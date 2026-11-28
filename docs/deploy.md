# 배포 준비

이 문서는 빌드를 점검하는 법과, 사용자가 직접 할 배포 절차를 적는다.

## 하지 않은 것

호스팅 설정을 하지 않았다. 앱을 어디에도 배포하지 않았다. 아래의 배포 절차는 모두 사용자가 직접 할 일이다. 이 저장소에는 배포된 주소가 없다.

## 한 것

2026-11-23에 공개 저장소(https://github.com/dalmooria/sky-explorer)를 사용자가 만들었고 `main`을 푸시했다. 올라간 것은 소스와 문서뿐이고, 사이트는 뜨지 않는다.

## 준비된 것

- `npm run check:release`: 빌드 결과(`dist/`)를 글자와 바이트로 점검한다. 네트워크에 접속하지 않는다.
- `dist/THIRD-PARTY-LICENSES.txt`: 번들에 든 three.js와 astronomy-engine의 라이선스 고지 전문. `npm run build`의 마지막 단계(`tools/third-party-licenses.mjs`)가 설치된 패키지의 파일에서 그대로 옮겨 만든다.
- `public/_headers`: 보안 머리글. 빌드하면 `dist/_headers`로 복사된다.
- `index.html`의 정책 `meta`: 빌드한 결과에만 들어간다(개발 서버에는 넣지 않는다).
- `npm run serve:dist`: `dist/`를 `_headers`의 머리글과 함께 띄우는 작은 서버.
- `docs/trial-test.md`: 시범 배포에서 사용자가 볼 것의 표.

## 빌드와 점검

```sh
npm run build          # 타입 검사 뒤 dist/ 생성, 이어서 dist/THIRD-PARTY-LICENSES.txt 생성
npm run check:release  # 점검. 빌드하지 않으므로 먼저 build 를 실행한다
npm run measure:size   # 처음 불러오는 용량
```

`check:release`는 하나라도 어긋나면 종료 코드 1로 끝나고 어긋난 것의 목록을 보인다. `dist/index.html`이 없으면 점검하지 않고 종료 코드 1로 끝난다. 점검 항목은 다음과 같다(`tools/check-release.mjs`의 `checkRelease`).

1. 처음 불러오는 용량(gzip)이 예산(3 MiB) 이하인가. `measure:size`와 같은 계산이다.
2. `dist/data/art/`와 `dist`의 모든 파일을 바이트로 확인한다(이름이 아니다). `dist/data/art/`의 파일 이름 집합이 `dist/data/constellation-art.v1.json`의 `items`와 `tools/constellation-art-review.json`이 싣기로 한 그림의 집합과 같고, 파일마다 SHA-256이 `tools/constellation-art-hashes.json`에 고정된 이름의 값과 같은가. 하위 폴더와 `LICENSE.md` 밖의 파일이 없는가. `dist` 어디에든(폴더, 확장자, 이름과 상관없이) 원본 85장 가운데 하나와 바이트가 같은 파일이 있으면, 싣기로 한 그림이 제 이름으로 `data/art/`에 있는 경우만 빼고 실패한다. 그림 형식 파일(webp, png, jpg, jpeg, gif, avif, svg는 확장자의 대소문자와 상관없이, 또 파일 머리의 바이트로도)은 `public/`의 git 추적 파일과 같은 경로, 같은 바이트일 때만 허용한다. 빌드 자체가 만든 다른 그림이 생기면 실패하는 것이 맞다. 고정한 해시는 저장소에 들어 있어 `data-src/` 없이 확인한다. 글꼴 `dist/fonts/Galmuri11.woff2`는 SHA-256이 `public/fonts/LICENSE.md`에 적힌 값과 같은가.
3. 요청에 쓰이는 바깥 주소가 없는가: `<script src>`, `<link href>`, `<img src>`, CSS의 `url()`과 `@import`, 그리고 JS에서 `fetch(`, `import(`, `new Worker(`, `new SharedWorker(`, `XMLHttpRequest`의 `open(`, `navigator.sendBeacon(`, `new WebSocket(`, `new EventSource(`의 인자로 쓰인 글자 상수가 `http:`, `https:`, `ws:`, `wss:`, `//`로 시작하는 경우. JS 안에 쓰인 CSS의 `url()`도 본다.
4. 글자로만 쓰인 주소(출처, 근거 문헌)가 허용된 주소인가. 허용 목록은 `ATTRIBUTION.md`, `src/attribution/sources.ts`, `docs/observing-reference.md`, `public/data/` 아래의 사용 조건 문서, 생성된 자료의 출처 칸에서 읽는다. 끝의 문장 부호는 떼고 비교하고, 허용된 주소로 시작하는 주소도 받는다. 표준 이름공간 `http://www.w3.org/`는 허용한다. 소스 코드가 제품 이름을 이어 붙여 만드는 `https://www.celestron.com/products/`만 이름을 적어 따로 허용한다.
5. 개인 경로와 로컬 주소의 무늬가 `dist`의 모든 글자 파일(`_headers` 포함)에 없는가. 개인 경로는 맥·리눅스·윈도의 사용자 폴더 경로와 `file:` 주소다. 로컬 주소는 `10.`, `172.16.`~`172.31.`, `192.168`로 시작하는 주소, 루프백 주소, IPv6 루프백(`[::1]` 같은 자리와 홀로 쓰인 낱말)이다.
6. 빌드한 `index.html`에 정책 `meta`가 있고, `dist/_headers`의 정책과 같은가(`frame-ancestors`만 다르다). 인라인 스크립트가 없는가.
7. `dist/THIRD-PARTY-LICENSES.txt`가 실행에 쓰는 패키지마다 설치된 판의 이름과 라이선스 글을 설치된 파일과 바이트로 같게 담는가. 파일에서 잘라 낸 글마다 MIT 글의 네 부분이 다 있고, SHA-256이 `tools/third-party-license-pins.json`에 그 판으로 고정된 값과 같은가. 패키지의 판이 바뀌어 고정값의 판과 다르면 실패한다: 설치된 파일의 라이선스 글을 다시 확인하고 그 파일에서 해시를 다시 계산해 고정값을 고친다.
8. `dist` 어디에도 심볼릭 링크가 없는가(파일이든 폴더든, 가리키는 곳이 없는 링크든). 링크는 따라가지 않는다.
9. `dist/data/photos/`(실제 사진)의 파일 집합이 `tools/photo-hashes.json`에 고정한 파일과 `LICENSE.md`뿐이고(하위 폴더 없음), 파일마다 SHA-256이 고정값과 같은가. 앱이 읽는 사진 목록(`src/photos/photos.generated.json`)의 파일과 고정한 파일이 같은가. 사진은 처음 불러오는 용량(1번)에 들지 않는다(단추를 눌렀을 때 받는다).

**한계.** 3번은 지정한 호출의 바로 안에 있는 글자 상수만 본다. 다음은 보이지 않는다: 주소를 실행 중에 만들어 붙이거나 변수에 담아 `fetch`에 넘기는 것, 글자를 이어 붙인 것(`"https:" + "//..."`), 지정한 호출 밖에 쓰인 `//`로 시작하는 주소(예: 요소의 `src`에 넣는 값), 호출을 다른 이름에 담아 부르는 것(`const f = fetch; f(...)`, `sendBeacon.bind(...)`). `https:`처럼 체계가 붙은 글자는 4번(글자로만 쓰인 주소)에서 허용 목록에 없으면 걸린다. 5번의 `10.`으로 시작하는 주소는 앞에 낱말 글자가 붙어 있으면(`x10.0.0.7`) 표시하지 않는다. 지금의 `fetch`는 모두 변수를 인자로 받는다. 실제로 나가는 요청은 브라우저에서 세어야 한다. 이 점검은 글자만 보고, 네트워크에 접속하지 않는다.

## 보안 머리글

정책은 다음과 같다.

```
default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'
```

`_headers`에는 이 정책에 `frame-ancestors 'none'`을 더하고, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: geolocation=(self)`를 넣었다.

- `style-src`에 `'unsafe-inline'`이 있는 까닭은 `index.html`에 인라인 `<style>`이 있기 때문이다. 스크립트에는 `'unsafe-inline'`도 `'unsafe-eval'`도 없다. 빌드한 `index.html`에 인라인 스크립트는 없다.
- `img-src 'self' data:`: 이미지 요청은 같은 출처와 `data:`뿐이다. 이 앱에서 `data:`를 쓰는 곳은 `index.html`의 탭 아이콘(`<link rel="icon" href="data:,">`) 하나다. 별자리 그림은 파일을 받아 `createImageBitmap`으로 풀고(주소를 거치지 않는다), 은하수 그림은 같은 출처의 파일이다. 아이콘 요청에 `img-src`가 적용되는지는 CSP 명세에서 확인하지 못했다. 확인 필요(브라우저에서는 `data:`를 빼면 위반 보고가 나는지 보아야 한다).
- `blob:`은 `img-src`에도 작업자에도 넣지 않았다. 앱에는 `blob:` 주소로 그리는 이미지나 CSS 그림이 없고 작업자(Worker)도 없다. 이전 정책에 있던 `img-src blob:`과 `worker-src blob:`은 필요한 근거가 없어 뺐다. `worker-src` 줄은 두지 않아 작업자는 `default-src 'self'`로 돌아간다. 명세(W3C CSP Level 3, https://www.w3.org/TR/CSP3/, 2026-11-22)는 `worker-src`가 없으면 `child-src`로, 그것도 없으면 `script-src`로, 끝내 `default-src`로 넘어간다고 적고 있다(1.3절 "deferring to `child-src` if not present (which likewise defers to `script-src` and eventually `default-src`)").
- 도감 내보내기는 `blob:` 주소의 내려받기 링크를 쓴다. 이것이 어느 지시어의 대상인지는 위 명세에서 확인하지 못했다(받아 읽은 부분에 `blob:` 내려받기의 규칙이 없고, 탐색 지시어는 `form-action`과 `frame-ancestors`만 나온다). 확인 필요. 이전 정책으로도, 지금의 정책으로 다시 돌린 내보내기에서도 브라우저가 내려받기를 막지 않았다(아래 "브라우저에서 확인한 것").
- `frame-ancestors`는 `meta`에서 무시되므로 `meta`에는 넣지 않고 `_headers`에만 넣는다.
- 정책 때문에 앱의 어떤 기능이 깨지면 `public/_headers`와 `vite.config.ts`의 정책을 함께 고치고 까닭을 이 문서에 적는다. `check:release`가 두 정책이 같은지 확인한다.

### 브라우저에서 확인한 것 (2026-11-22)

`npm run build` 뒤 `node tools/serve-dist.mjs`(`serve:dist`)로 빌드한 결과를 띄우고, 데스크톱 Chromium(Playwright, 헤드리스)으로 열어 확인했다. 이 서버는 `dist/_headers`의 머리글(정책 포함)을 응답에 붙인다. 확인한 날은 2026-11-22이고, 기록은 `docs/verification/phase-5-finish.md`에 있다.

- 처음에는 `blob:`을 뺀 뒤가 아니라 이전 정책으로 다음을 했다: 처음 화면, 별자리 그림 켜기와 그림 받기, 관측 화면, 기록 남기기, 장비 비교, 하늘 비교 시작과 그만두기, 도감, 내보내기(파일이 내려받아졌다), 가져오기 선택, 자료 출처. 정책 위반 보고, 콘솔의 오류와 경고, 같은 출처가 아닌 곳으로 나간 요청은 모두 0건이었다.
- 이어서 `blob:`과 워커 항목을 뺀 지금의 정책으로 내보내기·가져오기, 그림, 처음부터 끝까지의 흐름을 다시 돌려 통과를 확인했다. 지도, 내 위치, 관측, 장비 비교, 하늘 비교, 도감, 그림을 이 머리글을 붙인 서버에서 돌려 콘솔 오류 0건, 정책 위반 0건이었다는 기록(확인 표의 9번)도 있다. 지금의 정책으로 다시 돌린 범위는 기록의 문장이 말하는 위 세 가지이고, 그 밖의 화면까지 지금의 정책으로 한 번 더 돌렸다고는 적혀 있지 않다.
- 확인하지 않은 것: 실제 호스팅이 `_headers`를 적용하는지(아래 호스팅 절), 실제 휴대폰, Safari. 이 확인은 로컬 서버와 데스크톱 헤드리스 Chromium에서만 했다.

## 푸시 전에

첫 공개 푸시(2026-11-23) 전에 다음을 했다. 뒤의 푸시에서도 1과 3을 다시 한다.

1. `docs/verification/phase-1-gates.md` 0절의 푸시 전 점검(작업 트리의 개인 경로·로컬 주소 검색, `public/data/stars.LICENSE.md`와 `ATTRIBUTION.md`가 들어 있는가, 커밋 기록의 작성자·커미터 이름과 전자우편).
2. 커밋 기록의 작성자 주소와 세션 줄. 모든 커밋에 작성자 주소가 들어 있고, 커밋 메시지에 세션 줄이 들어 있다(`6db9daa`까지 280개 가운데 253개). 공개 푸시 뒤에는 되돌릴 수 없으므로, 그대로 둘지 이력을 고칠지 푸시 전에 사용자가 정한다. 이 저장소의 작업에서는 이력을 고치지 않았다(새 커밋만 더했다). 사용자가 2026-11-23에 정했다: 이력을 고치지 않고 그대로 공개한다. 그대로 푸시했다.
3. `npm run build`와 `npm run check:release`를 다시 돌린다.

## 호스팅이 `_headers`를 어떻게 다루는가

공식 문서에서 확인한 것만 적는다. 확인한 날은 2026-11-22이다.

**Cloudflare Pages** (https://developers.cloudflare.com/pages/configuration/headers/)

- `_headers`는 확장자 없는 글자 파일이고 정적 파일 폴더에 둔다. 틀 없이 올릴 때는 빌드 결과 폴더에 바로 둘 수 있다. 이 파일 자체는 내려주지 않는다.
- 첫 줄에 주소 무늬, 다음 줄들에 들여쓴 `이름: 값`을 쓴다. 규칙은 100개까지, 한 줄은 2,000자까지다.
- 정적 파일의 응답에 적용된다. Pages Functions가 만든 응답에는 적용되지 않는다(이 앱은 Functions를 쓰지 않는다).
- 이 파일에서 정한 머리글은 Cloudflare가 보통 보내는 것을 덮어쓴다.

**GitHub Pages**

- 확인 필요: GitHub Pages가 `_headers` 파일을 적용하는지, 사용자 지정 머리글을 붙일 수 있는지를 공식 문서에서 찾지 못했다. 아래 문서들(Pages의 한도, 공개 범위, 게시 원본)에는 사용자 지정 머리글이 나오지 않는다. 그래서 `_headers`가 적용되지 않는다고 단정하지 않는다. 적용되지 않는다면 `meta`의 정책만 남고 `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`, `nosniff`는 붙지 않는다. 실제 응답 머리글은 배포한 뒤 브라우저의 개발자 도구로 직접 본다.

## Cloudflare Pages로 올리는 절차 (사용자가 직접)

미리 만든 `dist/` 폴더를 올리는 방법이다. 공식 문서(https://developers.cloudflare.com/pages/get-started/direct-upload/, 2026-11-22)에 있는 두 가지다.

1. 대시보드: Workers & Pages에서 "Create application", "Get started", "Drag and drop your files"를 고르고, 프로젝트 이름을 넣고, 빌드 결과 폴더를 끌어다 놓은 뒤 "Deploy site"를 누른다. 올린 뒤 "Save and Deploy"를 누른다.
2. 명령: `npx wrangler pages deploy dist`

저장소를 연결해 Cloudflare가 직접 빌드하게 하는 방법은 이 문서에서 확인하지 않았다. 확인 필요.

### 접근 제한

공식 문서(https://developers.cloudflare.com/pages/configuration/preview-deployments/, https://developers.cloudflare.com/pages/platform/known-issues/, 2026-11-22)에서 확인한 것:

- 미리 보기 배포 주소는 기본으로 공개다. "Settings > General"에서 "Enable access policy"를 고르면 미리 보기 배포를 Cloudflare 계정 사용자로 제한한다. 이 설정은 미리 보기 배포만 보호하고, `*.pages.dev` 주소나 사용자 지정 도메인은 보호하지 않는다고 적혀 있다.
- `*.pages.dev` 주소를 Cloudflare Access 뒤에 두는 절차는 "Known issues" 문서의 "Enable Access on your `*.pages.dev` domain" 절에 있다. 사용자 지정 도메인을 쓰는데 `*.pages.dev`만 Access로 보호하면 사용자 지정 도메인 방문자에게는 인증 화면이 뜨지만 동작하지 않는다고 적혀 있다. 이미 Access 정책이 켜진 도메인에는 사용자 지정 도메인을 붙일 수 없다고도 적혀 있다.
- 확인 필요: 특정 전자우편 주소만 들어오게 하는 정책의 세부 설정은 미리 보기 문서에 없다. Cloudflare Access 정책 문서를 따로 읽어야 한다.

## GitHub Pages로 올리는 절차 (사용자가 직접)

공식 문서(https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site, 2026-11-22)에서 확인한 것:

1. 원격 저장소를 만들고 푸시한다(2026-11-23에 했다: https://github.com/dalmooria/sky-explorer. 푸시 전 점검은 `docs/verification/phase-1-gates.md`의 0절을 따른다).
2. "Settings > Pages"의 "Build and deployment"에서 원본을 "GitHub Actions"로 고른다.
3. 워크플로를 만든다. 문서가 설명하는 흐름은 기본 브랜치에 푸시될 때 실행하고, 코드를 가져오고, 필요하면 빌드한 뒤, `actions/upload-pages-artifact`로 정적 파일을 올리고, `actions/deploy-pages`로 배포하는 것이다. 이 저장소에는 그 워크플로가 없다.

한도와 금지 사항(https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits, 2026-11-22): 게시한 사이트는 1 GB를 넘을 수 없고, 월 100 GB의 소프트 대역폭 한도가 있다. 온라인 사업을 돌리는 무료 호스팅으로 쓰면 안 된다.

### 접근 제한

공식 문서(https://docs.github.com/en/pages/getting-started-with-github-pages/changing-the-visibility-of-your-github-pages-site, 2026-11-22)는 "Pages 사이트를 비공개로 게시하려면 조직이 GitHub Enterprise Cloud를 써야 한다"고 적고 있다. 다른 요금제의 조건은 그 문서에 없다. 이 저장소는 공개 저장소로 만들 것이므로, 주소를 제한한 시범 배포에는 GitHub Pages보다 접근 정책을 쓸 수 있는 방법이 필요하다. 확인 필요: 개인 계정에서 접근을 제한하는 방법이 있는지.

## 시험하는 방법

시범 배포의 접근 제한은 위 "접근 제한"의 방법을 쓴다. 호스팅 없이 시험하는 방법은 둘이다.

**내 컴퓨터에서.** `npm run build` 뒤 `npm run serve:dist`를 실행한다. 기본은 컴퓨터 자신의 주소(루프백)에만 열리고 포트는 4180이다. 터미널에 나온 주소를 브라우저에서 연다. 응답 머리글은 개발자 도구의 네트워크 탭에서 본다. `--port 번호`로 포트를, `--dist 폴더`로 띄울 폴더를 바꾼다. 이 서버는 GET과 HEAD만 받고, 폴더 목록을 보이지 않으며, 없는 주소를 `index.html`로 돌리지 않는다. `_headers`는 요청마다 다시 읽으므로 다시 빌드해도 서버를 다시 띄울 필요가 없다.

**같은 네트워크의 휴대폰에서.** `npm run serve:dist -- --host 0.0.0.0`으로 띄우면 같은 Wi-Fi의 다른 기기가 접속할 수 있다. 터미널에 이 컴퓨터의 네트워크 주소가 나오면 휴대폰 브라우저에서 그 주소를 연다. 같은 네트워크의 누구나 열 수 있으므로 시험이 끝나면 `Ctrl+C`로 끈다.

## HTTPS가 필요한 까닭

"내 위치"는 브라우저가 안전한 연결(HTTPS)에서만 위치를 내준다(설계 문서 "내 위치" 절: "위치 기능은 HTTPS에서만 동작하므로 배포도 HTTPS여야 한다."). 브라우저의 동작이다: 안전한 연결이 아닌 주소에서는 위치 기능을 쓸 수 없다. 그래서 위 `--host 0.0.0.0`의 HTTP 서버에서는 "내 위치"를 시험할 수 없다. 휴대폰에서 "내 위치"를 시험하려면 다음 중 하나를 쓴다.

- 호스팅의 HTTPS 주소(위 두 호스팅 모두 이 문서에서 HTTPS 지원을 따로 확인하지 않았다. 확인 필요).
- `npm run preview:lan:https`(임시 인증서, 브라우저가 경고를 낸다).
- `npm run serve:dist -- --https --cert 인증서파일 --key 키파일`. 이 도구는 임시 인증서를 만들지 않는다. 인증서와 키 파일은 사용자가 준비해야 한다. 파일을 주지 않고 `--https`만 쓰면 오류로 끝난다.

## 일반 공개 전의 절차

`docs/design.md`의 문장을 그대로 옮긴다. "계획의 끝" 절:

> 구현 계획은 배포할 수 있는 빌드와 비공개 주소에서의 시험까지를 다룬다 (작성자 판단). 저장소의 공개와 서비스의 공개는 별개다. 저장소는 자료의 사용 조건 때문에 처음부터 공개하지만, 누구나 열 수 있는 주소에는 일반 공개 단계 전까지 배포하지 않는다. 시험은 같은 네트워크의 기기나 접근이 제한된 주소에서 한다. 일반 공개는 게임물관리위원회 사전 확인을 거친 뒤의 별도 단계다.

18절 "확인하지 못한 것":

> 게임물 등급분류의 비영리 예외에 해당하는지. 공개 전에 게임물관리위원회에 사전 확인을 요청한다.

10절의 "학습 확인":

> 공개 전에 초등 고학년 어린이 몇 명이 도움 없이 첫 관측을 마치는지, 비교 뒤에 무엇이 왜 달랐는지 자기 말로 설명하는지 지켜본다. 참여할 어린이는 사용자가 구한다.

어린이 시험은 `docs/trial-test.md`를 쓴다.
