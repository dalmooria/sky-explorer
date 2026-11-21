import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// @types/node 가 없어 process 를 최소한으로 선언한다. 환경 변수 SKY_HTTPS=1 일 때만 임시 인증서 플러그인을 켠다(휴대폰에서 "내 위치"를 시험하는 미리 보기용).
declare const process: { env: Record<string, string | undefined> };

// 내용 보안 정책. public/_headers 의 Content-Security-Policy 와 같은 문장이다(거기에는 meta 에서 무시되는 frame-ancestors 가 더 있다).
// 일치는 tools/check-release.mjs 가 빌드 결과에서 확인한다. style-src 의 'unsafe-inline' 은 index.html 의 <style> 때문이다. script-src 는 'self' 뿐이고 인라인 스크립트는 없다.
const CSP =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'";

// 빌드한 index.html 에만 정책 meta 를 넣는다. 개발 서버(npm run dev)의 웹소켓을 connect-src 'self' 가 막을 수 있어 개발 때는 넣지 않는다.
// 스크립트보다 먼저 적용되도록 head 맨 앞에 둔다.
const cspMeta = (): Plugin => ({
  name: 'sky-csp-meta',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
});

export default defineConfig({
  base: './',
  plugins: [cspMeta(), ...(process.env.SKY_HTTPS === '1' ? [basicSsl()] : [])],
  build: {
    // three.js 의 WebGLRenderer 만으로 약 600kB(압축 후 약 165kB)라 경고 한도를 올린다. 실제 예산(처음 불러오는 용량 압축 후 3MB)은 작업 10에서 잰다.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
  },
});
