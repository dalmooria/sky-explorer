// 시험 도구: 가짜 2D 컨텍스트. 앱의 다른 모듈은 이 파일을 가져오지 않는다(fake-context.test.ts 가 확인한다).
// jsdom 에는 2D 그리기가 없으므로, 그리는 호출을 그때의 변환·자르기·스타일과 함께 기록하고
// 도형의 자리를 변환을 적용한 화면 좌표로 돌려준다.
//
// 진짜 캔버스와 같게 한 점:
// - arc 와 ellipse: 변환이 닮음 변환(회전, 같은 비율의 확대, 뒤집기)이면 arc 는 원, ellipse 는 타원으로 기록한다.
//   확대 비율이 x, y 에서 다르거나 기울이면 arc 도 타원(ellipse 도형: 긴 반지름 rx, 짧은 반지름 ry, 긴 축의 회전)으로 기록한다.
// - drawImage: 변환과 자르기를 따른다. 대상 사각형의 모서리를 변환을 적용해 기록한다.
// - putImageData: 변환, 자르기, 투명도를 모두 무시한다. 모서리는 항상 단위 행렬로 놓고 clipActive 는 false 로 기록한다.
// - stroke: 선의 굵기(lineWidthPx = lineWidth × 변환의 확대)를 기록하고, drawnOutside 는 그 절반만큼 더 나간 것으로 센다.
// - shadowBlur 와 shadowColor 를 호출마다 기록한다(관측창에는 빛무리를 쓰지 않는다).

export type Matrix = readonly [number, number, number, number, number, number]; // a b c d e f
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** 화면 좌표의 도형. 점·선분 모음은 points, 타원은 반지름(변환의 확대를 곱한 값)과 회전. */
export type Shape =
  | { type: 'arc'; cx: number; cy: number; r: number; full: boolean }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotation: number; full: boolean }
  | { type: 'rect'; x: number; y: number; width: number; height: number; corners: Array<{ x: number; y: number }> }
  | { type: 'poly'; points: Array<{ x: number; y: number }>; closed: boolean }
  | { type: 'image'; x: number; y: number; width: number; height: number; corners: Array<{ x: number; y: number }> };

export interface Style {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  lineDash: number[];
  shadowBlur: number;
  shadowColor: string;
}

export interface Call {
  op: string;
  args: unknown[];
  /** 호출 때의 변환 */
  transform: Matrix;
  /** 호출 때 clip() 이 걸려 있는가(clip() 뒤부터 짝이 되는 restore() 까지) */
  clipActive: boolean;
  style: Style;
  /** 선의 굵기(화면 픽셀). 변환의 확대를 곱한 값 */
  lineWidthPx: number;
  /** 그리는 호출만: 화면 좌표의 도형 */
  shapes: Shape[];
  draw: boolean;
}

interface State extends Style {
  matrix: Matrix;
  clip: boolean;
}

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const scaleOf = (m: Matrix): { sx: number; sy: number; uniform: number } => {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return { sx, sy, uniform: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) };
};
/** 닮음 변환인가(두 열의 길이가 같고 서로 수직). */
const isSimilarity = (m: Matrix): boolean => {
  const { sx, sy } = scaleOf(m);
  const tol = 1e-9 * Math.max(1, sx, sy);
  return Math.abs(sx - sy) <= tol && Math.abs(m[0] * m[2] + m[1] * m[3]) <= tol * Math.max(1, sx);
};
/** 단위 원을 2×2 행렬(열 (a11,a21), (a12,a22))로 옮긴 타원의 긴 반지름, 짧은 반지름, 긴 축의 회전(라디안). */
function ellipseOf(a11: number, a21: number, a12: number, a22: number): { major: number; minor: number; rotation: number } {
  const p = a11 * a11 + a12 * a12;
  const q = a11 * a21 + a12 * a22;
  const r = a21 * a21 + a22 * a22;
  const mid = (p + r) / 2;
  const diff = Math.hypot((p - r) / 2, q);
  return { major: Math.sqrt(mid + diff), minor: Math.sqrt(Math.max(0, mid - diff)), rotation: 0.5 * Math.atan2(2 * q, p - r) };
}

export interface FilledCircle {
  cx: number;
  cy: number;
  r: number;
  fillStyle: string;
  globalAlpha: number;
  clipActive: boolean;
}

export interface FakeContextLog {
  calls: Call[];
  draws(): Call[];
  /** 채운(fill) 완전한 원. */
  filledCircles(): FilledCircle[];
  /** 채운 원이나 타원의 도형 모두(타원은 rx, ry 의 평균 반지름). */
  filledEllipses(): Array<{ cx: number; cy: number; rx: number; ry: number; rotation: number; fillStyle: string; clipActive: boolean }>;
  strokes(): Call[];
  /** 자르기가 걸려 있지 않은 동안 (cx, cy, r) 원 밖으로 나간 그리기. 도형의 가장 먼 점(선은 굵기의 절반 더)이 r + eps 보다 멀면 밖이다. */
  drawnOutside(cx: number, cy: number, r: number, eps?: number): Call[];
  /** 지금 자르기가 걸려 있는가. */
  clipActive(): boolean;
  reset(): void;
}

export interface FakeContext {
  ctx: CanvasRenderingContext2D;
  log: FakeContextLog;
}

/** 도형에서 (cx, cy) 까지 가장 먼 거리. */
function farthest(s: Shape, cx: number, cy: number): number {
  const d = (p: { x: number; y: number }) => Math.hypot(p.x - cx, p.y - cy);
  switch (s.type) {
    case 'arc':
      return d({ x: s.cx, y: s.cy }) + s.r;
    case 'ellipse':
      return d({ x: s.cx, y: s.cy }) + Math.max(s.rx, s.ry);
    case 'rect':
    case 'image':
      return Math.max(...s.corners.map(d));
    case 'poly':
      return s.points.length === 0 ? 0 : Math.max(...s.points.map(d));
  }
}

export function createFakeContext(): FakeContext {
  const calls: Call[] = [];
  let state: State = { matrix: IDENTITY, clip: false, fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, globalAlpha: 1, lineDash: [], shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)' };
  const stack: State[] = [];
  let path: Shape[] = [];
  let sub: Array<{ x: number; y: number }> | null = null;

  const flushSub = (closed = false) => {
    if (sub && sub.length > 0) path.push({ type: 'poly', points: sub, closed });
    sub = null;
  };
  const style = (): Style => ({ fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, lineWidth: state.lineWidth, globalAlpha: state.globalAlpha, lineDash: [...state.lineDash], shadowBlur: state.shadowBlur, shadowColor: state.shadowColor });
  const record = (op: string, args: unknown[], shapes: Shape[] = [], draw = false) => {
    calls.push({ op, args, transform: state.matrix, clipActive: state.clip, style: style(), lineWidthPx: state.lineWidth * scaleOf(state.matrix).uniform, shapes, draw });
  };
  const rectShape = (type: 'rect' | 'image', x: number, y: number, w: number, h: number, m: Matrix = state.matrix): Shape => ({
    type,
    x, y, width: w, height: h,
    corners: [apply(m, x, y), apply(m, x + w, y), apply(m, x + w, y + h), apply(m, x, y + h)],
  });
  const snapshotPath = (): Shape[] => {
    flushSub();
    return [...path];
  };

  // 임의의 필드(font, textAlign …)는 그냥 담아 두는 칸이다.
  const target: Record<string, unknown> = {
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
  };
  const methods = {
    save() {
      stack.push({ ...state, lineDash: [...state.lineDash] });
      record('save', []);
    },
    restore() {
      record('restore', []);
      const s = stack.pop();
      if (s) state = s;
    },
    translate(x: number, y: number) {
      state = { ...state, matrix: mul(state.matrix, [1, 0, 0, 1, x, y]) };
      record('translate', [x, y]);
    },
    rotate(a: number) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      state = { ...state, matrix: mul(state.matrix, [c, s, -s, c, 0, 0]) };
      record('rotate', [a]);
    },
    scale(x: number, y: number) {
      state = { ...state, matrix: mul(state.matrix, [x, 0, 0, y, 0, 0]) };
      record('scale', [x, y]);
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      state = { ...state, matrix: mul(state.matrix, [a, b, c, d, e, f]) };
      record('transform', [a, b, c, d, e, f]);
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      state = { ...state, matrix: [a, b, c, d, e, f] };
      record('setTransform', [a, b, c, d, e, f]);
    },
    resetTransform() {
      state = { ...state, matrix: IDENTITY };
      record('resetTransform', []);
    },
    getTransform() {
      const [a, b, c, d, e, f] = state.matrix;
      return { a, b, c, d, e, f };
    },
    setLineDash(d: number[]) {
      state = { ...state, lineDash: [...d] };
      record('setLineDash', [d]);
    },
    getLineDash() {
      return [...state.lineDash];
    },
    beginPath() {
      path = [];
      sub = null;
      record('beginPath', []);
    },
    closePath() {
      flushSub(true);
      record('closePath', []);
    },
    moveTo(x: number, y: number) {
      flushSub();
      sub = [apply(state.matrix, x, y)];
      record('moveTo', [x, y]);
    },
    lineTo(x: number, y: number) {
      (sub ??= []).push(apply(state.matrix, x, y));
      record('lineTo', [x, y]);
    },
    arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) {
      flushSub();
      const c = apply(state.matrix, x, y);
      const full = Math.abs(a1 - a0) >= 2 * Math.PI - 1e-9;
      if (isSimilarity(state.matrix)) {
        path.push({ type: 'arc', cx: c.x, cy: c.y, r: r * scaleOf(state.matrix).uniform, full });
      } else {
        const m = state.matrix;
        const e = ellipseOf(m[0] * r, m[1] * r, m[2] * r, m[3] * r);
        path.push({ type: 'ellipse', cx: c.x, cy: c.y, rx: e.major, ry: e.minor, rotation: e.rotation, full });
      }
      record('arc', [x, y, r, a0, a1, ccw]);
    },
    ellipse(x: number, y: number, rx: number, ry: number, rotation: number, a0: number, a1: number, ccw?: boolean) {
      flushSub();
      const m = state.matrix;
      const c = apply(m, x, y);
      const full = Math.abs(a1 - a0) >= 2 * Math.PI - 1e-9;
      if (isSimilarity(m)) {
        const { sx } = scaleOf(m);
        path.push({ type: 'ellipse', cx: c.x, cy: c.y, rx: rx * sx, ry: ry * sx, rotation: rotation + Math.atan2(m[1], m[0]), full });
      } else {
        // 지역 타원 R(rotation)·diag(rx, ry) 에 변환을 곱한다.
        const cr = Math.cos(rotation);
        const sr = Math.sin(rotation);
        const l11 = cr * rx, l21 = sr * rx, l12 = -sr * ry, l22 = cr * ry;
        const e = ellipseOf(m[0] * l11 + m[2] * l21, m[1] * l11 + m[3] * l21, m[0] * l12 + m[2] * l22, m[1] * l12 + m[3] * l22);
        path.push({ type: 'ellipse', cx: c.x, cy: c.y, rx: e.major, ry: e.minor, rotation: e.rotation, full });
      }
      record('ellipse', [x, y, rx, ry, rotation, a0, a1, ccw]);
    },
    rect(x: number, y: number, w: number, h: number) {
      flushSub();
      path.push(rectShape('rect', x, y, w, h));
      record('rect', [x, y, w, h]);
    },
    clip() {
      record('clip', [], snapshotPath());
      state = { ...state, clip: true };
    },
    fill() {
      record('fill', [], snapshotPath(), true);
    },
    stroke() {
      record('stroke', [], snapshotPath(), true);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      record('fillRect', [x, y, w, h], [rectShape('rect', x, y, w, h)], true);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      record('strokeRect', [x, y, w, h], [rectShape('rect', x, y, w, h)], true);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      record('clearRect', [x, y, w, h], [rectShape('rect', x, y, w, h)]); // 지우기는 "그린 것"이 아니다
    },
    fillText(text: string, x: number, y: number) {
      const p = apply(state.matrix, x, y);
      record('fillText', [text, x, y], [{ type: 'poly', points: [p], closed: false }], true);
    },
    strokeText(text: string, x: number, y: number) {
      const p = apply(state.matrix, x, y);
      record('strokeText', [text, x, y], [{ type: 'poly', points: [p], closed: false }], true);
    },
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    createImageData(w: number, h: number) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: 'srgb' };
    },
    drawImage(img: { width?: number; height?: number }, ...a: number[]) {
      // 진짜 캔버스처럼 변환과 자르기를 따른다. 기록하는 도형은 대상 사각형(변환을 적용한 모서리).
      let dx: number, dy: number, dw: number, dh: number;
      if (a.length >= 8) [, , , , dx, dy, dw, dh] = a;
      else if (a.length >= 4) [dx, dy, dw, dh] = a;
      else [dx, dy, dw, dh] = [a[0], a[1], img.width ?? 0, img.height ?? 0];
      record('drawImage', [img, ...a], [rectShape('image', dx, dy, dw, dh)], true);
    },
    putImageData(img: { width: number; height: number }, dx: number, dy: number) {
      // 진짜 캔버스처럼 변환, 자르기, 투명도를 무시한다.
      calls.push({
        op: 'putImageData', args: [img, dx, dy], transform: IDENTITY, clipActive: false,
        style: { ...style(), globalAlpha: 1 }, lineWidthPx: 0,
        shapes: [rectShape('image', dx, dy, img.width, img.height, IDENTITY)], draw: true,
      });
    },
  };
  Object.assign(target, methods);
  for (const k of ['fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha', 'shadowBlur', 'shadowColor'] as const) {
    Object.defineProperty(target, k, {
      get: () => state[k],
      set: (v: never) => {
        state = { ...state, [k]: v };
      },
      enumerable: true,
    });
  }

  const log: FakeContextLog = {
    calls,
    draws: () => calls.filter((c) => c.draw),
    filledCircles: () =>
      calls
        .filter((c) => c.op === 'fill')
        .flatMap((c) =>
          c.shapes.flatMap((s) => (s.type === 'arc' && s.full ? [{ cx: s.cx, cy: s.cy, r: s.r, fillStyle: c.style.fillStyle, globalAlpha: c.style.globalAlpha, clipActive: c.clipActive }] : [])),
        ),
    filledEllipses: () =>
      calls
        .filter((c) => c.op === 'fill')
        .flatMap((c) =>
          c.shapes.flatMap((s) => {
            if (s.type === 'ellipse') return [{ cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry, rotation: s.rotation, fillStyle: c.style.fillStyle, clipActive: c.clipActive }];
            if (s.type === 'arc') return [{ cx: s.cx, cy: s.cy, rx: s.r, ry: s.r, rotation: 0, fillStyle: c.style.fillStyle, clipActive: c.clipActive }];
            return [];
          }),
        ),
    strokes: () => calls.filter((c) => c.op === 'stroke' || c.op === 'strokeRect'),
    drawnOutside: (cx, cy, r, eps = 1e-6) =>
      calls.filter((c) => {
        if (!c.draw || c.clipActive) return false;
        const pad = c.op === 'stroke' || c.op === 'strokeRect' ? c.lineWidthPx / 2 : 0; // 선은 굵기의 절반만큼 더 나간다
        return c.shapes.some((s) => farthest(s, cx, cy) + pad > r + eps);
      }),
    clipActive: () => state.clip,
    reset() {
      calls.length = 0;
    },
  };
  return { ctx: target as unknown as CanvasRenderingContext2D, log };
}
