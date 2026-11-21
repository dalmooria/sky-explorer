/**
 * 키 이벤트를 걷기 입력으로 보지 말아야 하는가.
 * - ctrl/meta/alt 가 눌렸을 때(브라우저·OS 단축키)
 * - 글자를 입력하는 요소(text 류 input, textarea, contenteditable)에 초점이 있을 때: 모든 키
 * - select 와 range 슬라이더에 초점이 있을 때: 화살표 키만(그 요소가 쓴다). W/A/S/D 는 걷는다.
 */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'number', 'email', 'url', 'tel', 'password']);
const ARROW_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** 글자를 입력하는 요소인가(text 류 input, textarea, contenteditable). */
export function isTextEntry(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    // type 속성이 없거나 모르는 값이면 브라우저는 text 로 본다.
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  const attr = el.getAttribute('contenteditable');
  return (el as HTMLElement).isContentEditable === true || (attr !== null && attr.toLowerCase() !== 'false');
}

/** 화살표 키를 스스로 쓰는 요소인가(select, range 슬라이더). */
function usesArrows(el: Element): boolean {
  return el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range');
}

export function shouldIgnoreKey(e: KeyboardEvent, doc: Pick<Document, 'activeElement'>): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  const el = doc.activeElement;
  if (!el) return false;
  if (isTextEntry(el)) return true;
  return usesArrows(el) && ARROW_CODES.has(e.code);
}
