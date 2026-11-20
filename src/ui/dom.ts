/** 조절 화면이 함께 쓰는 작은 DOM 도우미. */
export function button(className: string, text: string, ariaLabel?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
  return b;
}

export function div(className: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  return d;
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');
