import { describe, expect, test } from 'vitest';
import { createFakeContext } from './fake-context';

// 테스트 도구는 앱 묶음에 들어가면 안 된다: 시험 파일이 아닌 모듈은 가져오지 않는다.
const sources = import.meta.glob(['../**/*.ts', '!../**/*.test.ts', '!./fake-context.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('fake-context 사용 범위', () => {
  test('시험이 아닌 어떤 모듈도 fake-context 를 가져오지 않는다', () => {
    const names = Object.keys(sources);
    expect(names.length).toBeGreaterThan(20); // 훑기가 실제로 작동한다
    for (const [f, src] of Object.entries(sources)) expect(src, f).not.toMatch(/fake-context/);
  });
});

describe('createFakeContext', () => {
  test('변환을 적용한 화면 좌표로 원을 기록한다', () => {
    const { ctx, log } = createFakeContext();
    ctx.save();
    ctx.translate(100, 50);
    ctx.scale(2, 2);
    ctx.beginPath();
    ctx.arc(10, 5, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#123456';
    ctx.fill();
    ctx.restore();
    expect(log.filledCircles()).toEqual([{ cx: 120, cy: 60, r: 6, fillStyle: '#123456', globalAlpha: 1, clipActive: false }]);
  });

  test('rotate 와 setTransform 이 적용되고 restore 가 되돌린다', () => {
    const { ctx, log } = createFakeContext();
    ctx.save();
    ctx.rotate(Math.PI / 2);
    ctx.fillRect(10, 0, 4, 2);
    ctx.restore();
    const c = log.draws()[0].shapes[0];
    if (c.type !== 'rect') throw new Error('rect');
    expect(c.corners[0].x).toBeCloseTo(0, 9);
    expect(c.corners[0].y).toBeCloseTo(10, 9);
    ctx.setTransform(1, 0, 0, 1, 5, 7);
    ctx.beginPath();
    ctx.moveTo(1, 1);
    ctx.lineTo(3, 1);
    ctx.stroke();
    const s = log.strokes()[0].shapes[0];
    if (s.type !== 'poly') throw new Error('poly');
    expect(s.points).toEqual([{ x: 6, y: 8 }, { x: 8, y: 8 }]);
    ctx.save();
    ctx.translate(9, 9);
    ctx.restore();
    expect(ctx.getTransform().e).toBe(5);
  });

  test('clip() 뒤부터 짝이 되는 restore() 까지 자르기가 걸려 있다', () => {
    const { ctx, log } = createFakeContext();
    ctx.fillRect(0, 0, 1, 1);
    ctx.save();
    ctx.beginPath();
    ctx.arc(50, 50, 40, 0, Math.PI * 2);
    ctx.clip();
    expect(log.clipActive()).toBe(true);
    ctx.fillRect(0, 0, 500, 500);
    ctx.restore();
    expect(log.clipActive()).toBe(false);
    ctx.fillRect(0, 0, 2, 2);
    expect(log.draws().map((c) => c.clipActive)).toEqual([false, true, false]);
  });

  test('스타일과 점선과 투명도를 호출마다 기록하고 save/restore 로 되돌린다', () => {
    const { ctx, log } = createFakeContext();
    ctx.save();
    ctx.setLineDash([4, 2]);
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(10, 10, 5, 3, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, 1);
    ctx.stroke();
    const [a, b] = log.strokes();
    expect(a.style).toMatchObject({ strokeStyle: '#fff', lineWidth: 3, globalAlpha: 0.5, lineDash: [4, 2] });
    expect(b.style).toMatchObject({ lineWidth: 1, globalAlpha: 1, lineDash: [] });
    expect(a.shapes[0]).toMatchObject({ type: 'ellipse', rx: 5, ry: 3 });
    expect(b.shapes[0]).toMatchObject({ type: 'arc', full: false });
  });

  test('createImageData / putImageData', () => {
    const { ctx, log } = createFakeContext();
    const img = ctx.createImageData(4, 3);
    expect(img.data.length).toBe(48);
    ctx.translate(10, 20);
    ctx.scale(3, 3);
    ctx.putImageData(img, 1, 2);
    const s = log.draws()[0].shapes[0];
    expect(s).toMatchObject({ type: 'image', x: 1, y: 2, width: 4, height: 3 });
    if (s.type !== 'image') throw new Error('image');
    // 진짜 캔버스처럼 변환을 무시한다: (1, 2) 에 그대로 놓인다
    expect(s.corners[0]).toEqual({ x: 1, y: 2 });
    expect(s.corners[2]).toEqual({ x: 5, y: 5 });
  });

  test('drawImage 는 변환과 자르기를 따른다(대상 사각형의 모서리를 화면 좌표로)', () => {
    const { ctx, log } = createFakeContext();
    const src = { width: 4, height: 2 } as unknown as CanvasImageSource;
    ctx.save();
    ctx.beginPath();
    ctx.arc(50, 50, 10, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(10, 20);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 1, 2, 6, 3);
    ctx.restore();
    ctx.drawImage(src, 5, 6);
    const [a, b] = log.draws();
    expect(a.op).toBe('drawImage');
    expect(a.clipActive).toBe(true);
    const s = a.shapes[0];
    if (s.type !== 'image') throw new Error('image');
    expect(s.corners[0].x).toBeCloseTo(8, 9); // (1, 2) 를 90° 돌려 (−2, 1), 옮겨 (8, 21)
    expect(s.corners[0].y).toBeCloseTo(21, 9);
    expect(s.corners[2].x).toBeCloseTo(5, 9); // (7, 5) → (−5, 7) → (5, 27)
    expect(s.corners[2].y).toBeCloseTo(27, 9);
    expect(b.clipActive).toBe(false);
    expect(b.shapes[0]).toMatchObject({ type: 'image', x: 5, y: 6, width: 4, height: 2 });
  });

  test('putImageData 는 자르기도 무시한다(자르기 밖으로 나가면 밖으로 센다)', () => {
    const { ctx, log } = createFakeContext();
    ctx.save();
    ctx.beginPath();
    ctx.arc(50, 50, 10, 0, Math.PI * 2);
    ctx.clip();
    ctx.putImageData(ctx.createImageData(100, 100), 0, 0);
    ctx.restore();
    expect(log.draws()[0].clipActive).toBe(false);
    expect(log.drawnOutside(50, 50, 10)).toHaveLength(1);
  });

  test('drawnOutside: 자르기 없이 원 밖으로 나간 그리기만 돌려준다', () => {
    const { ctx, log } = createFakeContext();
    ctx.beginPath();
    ctx.arc(100, 100, 50, 0, Math.PI * 2);
    ctx.fill(); // 원과 같다: 안
    ctx.fillRect(90, 90, 10, 10); // 안
    ctx.fillRect(0, 0, 300, 300); // 밖
    ctx.clearRect(0, 0, 300, 300); // 지우기는 그린 것이 아니다
    ctx.save();
    ctx.beginPath();
    ctx.arc(100, 100, 50, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillRect(0, 0, 300, 300); // 잘려 있어 괜찮다
    ctx.restore();
    const out = log.drawnOutside(100, 100, 50);
    expect(out).toHaveLength(1);
    expect(out[0].args).toEqual([0, 0, 300, 300]);
  });
});

describe('createFakeContext: 닮지 않은 변환, 선 굵기, 그림자', () => {
  test('확대 비율이 x, y 에서 다르면 arc 는 타원으로 기록한다', () => {
    const { ctx, log } = createFakeContext();
    ctx.scale(2, 1);
    ctx.beginPath();
    ctx.arc(5, 5, 5, 0, Math.PI * 2);
    ctx.fill();
    const s = log.calls.find((c) => c.op === 'fill')!.shapes[0];
    expect(s).toMatchObject({ type: 'ellipse', cx: 10, cy: 5, rx: 10, ry: 5, full: true });
    if (s.type !== 'ellipse') throw new Error('ellipse');
    expect(Math.abs(Math.sin(s.rotation))).toBeLessThan(1e-9);
    expect(log.filledCircles()).toEqual([]); // 원이 아니다
  });
  test('기울인 변환의 타원: 긴 반지름, 짧은 반지름, 회전', () => {
    const { ctx, log } = createFakeContext();
    ctx.rotate(Math.PI / 4);
    ctx.scale(1, 3); // 회전한 뒤의 비균일 확대
    ctx.beginPath();
    ctx.ellipse(0, 0, 2, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    const s = log.calls.find((c) => c.op === 'fill')!.shapes[0];
    if (s.type !== 'ellipse') throw new Error('ellipse');
    expect(s.rx).toBeCloseTo(6, 9);
    expect(s.ry).toBeCloseTo(2, 9);
    // 긴 축은 지역 y 축을 45° 돌린 방향(135°)
    expect(Math.cos(2 * (s.rotation - (3 * Math.PI) / 4))).toBeCloseTo(1, 9);
  });
  test('닮은 변환(확대 + 회전)의 arc 는 원 그대로', () => {
    const { ctx, log } = createFakeContext();
    ctx.rotate(0.7);
    ctx.scale(3, 3);
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();
    expect(log.filledCircles()[0].r).toBeCloseTo(6, 9);
  });
  test('drawnOutside 는 선 굵기의 절반을 더한다', () => {
    const { ctx, log } = createFakeContext();
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(100, 100, 50, 0, Math.PI * 2);
    ctx.stroke(); // 선이 반지름 52 까지 닿는다
    expect(log.drawnOutside(100, 100, 50)).toHaveLength(1);
    expect(log.drawnOutside(100, 100, 52)).toHaveLength(0);
    ctx.lineWidth = 1;
    ctx.scale(2, 2); // 굵기도 화면에서는 두 배
    ctx.beginPath();
    ctx.arc(50, 50, 25, 0, Math.PI * 2);
    ctx.stroke();
    expect(log.calls.filter((c) => c.op === 'stroke').at(-1)!.lineWidthPx).toBe(2);
  });
  test('shadowBlur 와 shadowColor 를 호출마다 기록하고 save/restore 로 되돌린다', () => {
    const { ctx, log } = createFakeContext();
    ctx.fillRect(0, 0, 1, 1);
    ctx.save();
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#fff';
    ctx.fillRect(0, 0, 1, 1);
    ctx.restore();
    ctx.fillRect(0, 0, 1, 1);
    expect(log.draws().map((c) => c.style.shadowBlur)).toEqual([0, 8, 0]);
    expect(log.draws()[1].style.shadowColor).toBe('#fff');
  });
});
