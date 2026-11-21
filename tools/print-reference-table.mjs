// 관측 모습 기준표를 마크다운으로 찍는다: node tools/print-reference-table.mjs
// 표 만드는 코드는 TypeScript(src/observe/reference-table.ts)라서 vite 로 불러온다(vite-node, ts-node 는 설치돼 있지 않다).
// docs/observing-reference.md 의 "기준표" 블록을 이 출력으로 바꾸면 된다. 테스트가 둘이 같은지 확인한다.
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const mod = await server.ssrLoadModule('/src/observe/reference-table.ts');
  process.stdout.write(mod.renderReferenceTable());
} finally {
  await server.close();
}
