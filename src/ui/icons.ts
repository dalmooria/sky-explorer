/**
 * 조절 판의 작은 그림. DOM 으로 만드는 인라인 SVG 라서 이미지 파일도 바깥 글(innerHTML)도 쓰지 않는다.
 * 그림은 늘 aria-hidden: 읽어 주는 글은 단추의 aria-label 이 맡고, svg 안에 글자(text, title)를 두지 않는다.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

type Attrs = Record<string, string | number>;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs, className?: string): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (className) node.setAttribute('class', className);
  return node;
}

function svg(className: string, size: number, children: SVGElement[]): SVGSVGElement {
  const root = el('svg', { viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': 'true', focusable: 'false' }, className);
  root.append(...children);
  return root;
}

/** 나침반: 둥근 테, 북쪽을 가리키는 바늘. 북쪽 끝은 붉은 뾰족한 화살, 남쪽 끝은 밝은 회색의 뭉툭한 꼬리(색만으로 구분하지 않는다). */
export function compassIcon(): SVGSVGElement {
  return svg('ctl-compass-svg', 30, [
    el('circle', { cx: 16, cy: 16, r: 14, fill: 'rgba(8, 12, 24, 0.6)', stroke: '#e8ecf4', 'stroke-width': 2 }, 'ctl-compass-ring'),
    el('polygon', { points: '16,3 21,17 11,17', fill: '#ff5a4e' }, 'ctl-needle-n'),
    el('polygon', { points: '12.5,17 19.5,17 18,27 14,27', fill: '#d7dce4' }, 'ctl-needle-s'),
    el('circle', { cx: 16, cy: 17, r: 1.8, fill: '#0b1020' }),
  ]);
}

export type ToolKind = 'eye' | 'binocular' | 'scope';

/** 도구 그림: 맨눈(눈 모양), 쌍안경, 망원경. 선은 currentColor 라 단추의 글자색을 따른다. */
export function toolIcon(kind: ToolKind): SVGSVGElement {
  const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  if (kind === 'eye') {
    return svg('ctl-tool-svg', 28, [
      el('path', { d: 'M3 16 C8 8, 24 8, 29 16 C24 24, 8 24, 3 16 Z', ...line }),
      el('circle', { cx: 16, cy: 16, r: 4.5, fill: 'currentColor' }),
    ]);
  }
  if (kind === 'binocular') {
    return svg('ctl-tool-svg', 28, [
      el('circle', { cx: 9, cy: 20, r: 6, ...line }),
      el('circle', { cx: 23, cy: 20, r: 6, ...line }),
      el('path', { d: 'M5 16 L8 7 H12 L14 15 M27 16 L24 7 H20 L18 15 M14 15 H18', ...line }),
    ]);
  }
  return svg('ctl-tool-svg', 28, [
    // 비스듬히 하늘을 겨눈 통, 작은 접안부, 세 다리
    el('path', { d: 'M5 17 L24 6 L27 11 L8 22 Z', ...line }),
    el('path', { d: 'M9 20 L7 24', ...line }),
    el('path', { d: 'M16 16 L11 29 M16 16 L16 29 M16 16 L21 29', ...line }),
  ]);
}
