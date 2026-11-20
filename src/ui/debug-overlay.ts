import type { SkyScene } from '../sky/sky-scene';
import { SYSTEM_FONT } from '../sky/labels';

/**
 * `?debug=1` 전용 화면 구석 표시: 프레임 수, 그리기 호출 수, 삼각형 수, 점 크기 상한,
 * 그리고 WEBGL_lose_context 로 컨텍스트를 잃게 했다가 되살리는 버튼.
 */
export function createDebugOverlay(container: HTMLElement, canvas: HTMLCanvasElement, scene: SkyScene): () => void {
  // three 가 만든 것과 같은 컨텍스트가 돌아온다. 확장은 잃기 전에 한 번만 얻어 둔다.
  const gl = canvas.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_lose_context') ?? null;

  const box = document.createElement('div');
  box.className = 'debug-overlay';
  Object.assign(box.style, {
    position: 'absolute',
    left: '8px',
    top: '50%',
    transform: 'translateY(-50%)',
    padding: '8px',
    background: 'rgba(0, 0, 0, 0.6)',
    color: '#9fe8a8',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '12px',
    lineHeight: '1.5',
    borderRadius: '6px',
    zIndex: '10',
  });
  const text = document.createElement('pre');
  text.style.margin = '0 0 6px';
  text.style.font = 'inherit';

  const makeButton = (label: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    Object.assign(b.style, { minWidth: '44px', minHeight: '44px', marginRight: '6px', fontFamily: SYSTEM_FONT, fontSize: '14px' });
    return b;
  };
  const lose = makeButton('컨텍스트 잃기');
  const restore = makeButton('컨텍스트 되살리기');
  let lost = false;
  const sync = () => {
    lose.disabled = !ext || lost;
    restore.disabled = !ext || !lost;
  };
  lose.addEventListener('click', () => ext && !lost && ext.loseContext());
  restore.addEventListener('click', () => ext && lost && ext.restoreContext());
  const onLost = () => {
    lost = true;
    sync();
  };
  const onRestored = () => {
    lost = false;
    sync();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  sync();

  box.append(text, lose, restore);
  container.appendChild(box);

  const refresh = () => {
    const s = scene.stats();
    text.textContent = [
      `fps ${s.fps.toFixed(1)}`,
      `그리기 호출 ${s.drawCalls}`,
      `삼각형 ${s.triangles.toLocaleString('en-US')}`,
      `점 크기 상한 ${scene.maxPointSize()}px`,
      lost ? '컨텍스트 잃음' : '',
    ]
      .filter(Boolean)
      .join('\n');
  };
  refresh();
  const timer = window.setInterval(refresh, 500);

  return () => {
    window.clearInterval(timer);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    box.remove();
  };
}
