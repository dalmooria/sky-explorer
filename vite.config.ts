import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    // three.js 의 WebGLRenderer 만으로 약 600kB(압축 후 약 165kB)다. 처음 불러오는 용량 목표는 압축 후 3MB.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
  },
});
