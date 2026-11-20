import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    // three.js 의 WebGLRenderer 만으로 약 600kB(압축 후 약 165kB)라 경고 한도를 올린다. 실제 예산(처음 불러오는 용량 압축 후 3MB)은 작업 10에서 잰다.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
  },
});
