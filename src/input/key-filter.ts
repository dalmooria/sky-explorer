/** 키 이벤트를 걷기 입력으로 보지 말아야 하는가: 글자 입력 요소에 초점이 있거나 ctrl/meta/alt 가 눌렸을 때. */
const TEXT_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

export function isTypingTarget(doc: Pick<Document, 'activeElement'>): boolean {
  const el = doc.activeElement as HTMLElement | null;
  return !!el && (TEXT_TAGS.has(el.tagName) || el.isContentEditable === true);
}

export function shouldIgnoreKey(e: KeyboardEvent, doc: Pick<Document, 'activeElement'>): boolean {
  return e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(doc);
}
