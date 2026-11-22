// 구조 시험(설계 12절, 12-2 · 12-12 · 12-13).
// 1) 천문 계산(src/astro)과 광학(src/optics)은 화면 코드에 기대지 않는다: 두 폴더의 소스에서 import 를 따라가며(전이적으로)
//    src/ui, src/sky, three.js, DOM 에 묶인 코드에 닿지 않는지 본다. 타입만 가져오는 import 는 실행 때 남지 않으므로 따라가지 않는다.
// 2) 앱은 WebGL2 만 요구한다: 렌더러는 three.js 의 WebGLRenderer 하나이고, three.js r163 부터 WebGL 1 을 지원하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

/** 주석과 문자열 안의 글을 지운 코드(import 경로는 따로 읽는다). */
function codeOnly(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '``')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

/** 실행 때 남는 import 의 경로들. `import type`, `export type`, 이름이 모두 `type X` 인 import 는 뺀다. */
export function runtimeImports(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out = [];
  const re = /(?:^|[;\n])\s*(import|export)\s+([^'";]*?)\s*from\s*['"]([^'"]+)['"]|(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of src.matchAll(re)) {
    if (m[4] || m[5]) {
      out.push(m[4] ?? m[5]);
      continue;
    }
    const clause = m[2].trim();
    if (/^type\b/.test(clause)) continue;
    const braces = /^\{([\s\S]*)\}$/.exec(clause);
    if (braces) {
      const names = braces[1].split(',').map((s) => s.trim()).filter(Boolean);
      if (names.length > 0 && names.every((n) => /^type\s/.test(n))) continue;
    }
    out.push(m[3]);
  }
  return out;
}

function resolve(fromFile, spec) {
  const clean = spec.replace(/\?.*$/, '');
  const base = path.resolve(path.dirname(fromFile), clean);
  for (const c of [base, `${base}.ts`, path.join(base, 'index.ts')]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  throw new Error(`cannot resolve ${spec} from ${rel(fromFile)}`);
}

/** DOM 에 묶인 코드: 브라우저 전역을 값으로 쓰는 곳. */
const DOM_GLOBALS = /\b(document|window|navigator|localStorage|sessionStorage|requestAnimationFrame|cancelAnimationFrame|HTMLElement|HTMLCanvasElement|OffscreenCanvas|Image|ResizeObserver|matchMedia)\b\s*[.(]|\bnew\s+(Image|OffscreenCanvas|ResizeObserver)\b/;

/** 시작 파일들에서 실행 때의 import 를 따라간 그래프. packages: 닿은 패키지 이름, files: 닿은 src 파일, dom: DOM 전역을 쓰는 파일. */
export function reach(starts) {
  const files = new Set();
  const packages = new Set();
  const dom = new Set();
  const edges = [];
  const queue = [...starts];
  while (queue.length > 0) {
    const f = queue.shift();
    if (files.has(f)) continue;
    files.add(f);
    if (!f.endsWith('.ts')) continue; // JSON 자료
    const text = fs.readFileSync(f, 'utf8');
    if (DOM_GLOBALS.test(codeOnly(text))) dom.add(rel(f));
    for (const spec of runtimeImports(text)) {
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const to = resolve(f, spec);
        edges.push([rel(f), rel(to)]);
        queue.push(to);
      } else {
        packages.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
        edges.push([rel(f), spec]);
      }
    }
  }
  return { files: [...files].map(rel), packages: [...packages], dom: [...dom], edges };
}

/** dir 와 그 아래 모든 폴더의 소스(.ts, 시험 제외). */
const sourcesIn = (dir) =>
  fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap((d) =>
      d.isDirectory()
        ? sourcesIn(`${dir}/${d.name}`)
        : d.name.endsWith('.ts') && !d.name.endsWith('.test.ts')
          ? [path.join(ROOT, dir, d.name)]
          : [],
    );

const forbidden = (g) => ({
  screen: g.files.filter((f) => f.startsWith('src/ui/') || f.startsWith('src/sky/')),
  three: g.packages.filter((p) => p === 'three'),
  dom: g.dom,
});

describe('the calculation modules do not depend on the screen code (12-12, 12-13)', () => {
  it('runtimeImports skips type-only imports and keeps the rest', () => {
    const t = [
      "import type { A } from './a';",
      "import { type B, type C } from './b';",
      "import { type D, e } from './d';",
      "import f from './f';",
      "import * as G from 'three';",
      "export { h } from './h';",
      "export type { I } from './i';",
      "import './side-effect';",
      "const j = await import('./j');",
      "// import k from './k';",
    ].join('\n');
    expect(runtimeImports(t)).toEqual(['./d', './f', 'three', './h', './side-effect', './j']);
  });

  it('the walk does find screen code when it is there (src/app.ts reaches src/ui, src/sky, three and the DOM)', () => {
    const f = forbidden(reach([path.join(ROOT, 'src/app.ts')]));
    expect(f.screen.length).toBeGreaterThan(0);
    expect(f.three).toEqual(['three']);
    expect(f.dom.length).toBeGreaterThan(0);
  });

  it.each(['src/astro', 'src/optics'])('%s reaches no file in src/ui or src/sky, no three.js and no DOM-bound code', (dir) => {
    const g = reach(sourcesIn(dir));
    expect(g.files.length).toBeGreaterThan(1);
    expect(forbidden(g)).toEqual({ screen: [], three: [], dom: [] });
    // 닿는 패키지는 천문 계산 라이브러리뿐이다(광학은 패키지가 없다)
    for (const p of g.packages) expect(['astronomy-engine']).toContain(p);
  });
});

describe('the app asks for a WebGL2 context only (12-2)', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

  it('three.js r187 supports WebGL2 only: its WebGLRenderer requests "webgl2" and never "webgl" or "experimental-webgl"', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.dependencies.three).toBe('^0.187.0');
    const version = JSON.parse(read('node_modules/three/package.json')).version;
    const [major, minor] = version.split('.').map(Number);
    expect(major === 0 && minor >= 163).toBe(true); // r163 에서 WebGL 1 지원을 뺐다
    const three = read('node_modules/three/build/three.module.js');
    expect(three).toContain("const contextName = 'webgl2';");
    expect(three).toContain('WebGL 1 is not supported since r163.');
    // 주석을 뺀 코드에 WebGL 1 의 컨텍스트 이름이 없다(주석 한 곳이 OffscreenCanvas.getContext("webgl") 을 말할 뿐이다)
    const code = three.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/['"](?:experimental-)?webgl['"]/);
  });

  it('the one renderer is THREE.WebGLRenderer in sky-scene.ts, with no context of the app\'s own; the app\'s own getContext calls are "2d" or "webgl2"', () => {
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) files.push(p);
      }
    };
    walk(path.join(ROOT, 'src'));
    const renderers = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/new\s+THREE\.(\w+Renderer)\s*\(([^)]*)\)/g)) renderers.push([rel(f), m[1], m[2]]);
      expect(text, rel(f)).not.toMatch(/WebGPURenderer|experimental-webgl/);
      for (const m of text.matchAll(/\.getContext\(\s*['"]([^'"]+)['"]/g)) expect(['2d', 'webgl2'], `${rel(f)}: ${m[1]}`).toContain(m[1]);
    }
    expect(renderers).toEqual([['src/sky/sky-scene.ts', 'WebGLRenderer', '{ canvas, antialias: true }']]);
  });
});
