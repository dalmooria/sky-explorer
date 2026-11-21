import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';

// @types/node 가 없어 process 를 최소한으로 선언한다. 환경 변수 SKY_HTTPS=1 일 때만 임시 인증서 플러그인을 켠다(휴대폰에서 "내 위치"를 시험하는 미리 보기용).
declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  base: './',
  plugins: process.env.SKY_HTTPS === '1' ? [basicSsl()] : [],
  build: {
    // three.js 의 WebGLRenderer 만으로 약 600kB(압축 후 약 165kB)라 경고 한도를 올린다. 실제 예산(처음 불러오는 용량 압축 후 3MB)은 작업 10에서 잰다.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
  },
});
