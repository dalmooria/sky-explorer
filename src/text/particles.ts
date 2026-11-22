/**
 * Korean particles that depend on how a word is read out loud. One owner for the table of final consonants and for every
 * particle function; nothing here touches the DOM.
 *
 * A trailing "mm" is read three different ways today, and each function keeps its own reading:
 *  1. objectParticle, subjectParticle, topicParticle and conjunctionParticle read the last letter only: "m" is read "엠" and
 *     ends in a consonant, so "25mm" gets "을", "이", "은" and "과".
 *  2. eyepieceParticle reads "mm" as "밀리미터" (no final consonant): "9mm" gets "를".
 *  3. directionalParticle also reads "mm" as "밀리미터": "20mm" gets "로". Its other rules (digits, ㄹ final) are its own.
 */

/** 읽으면 받침으로 끝나는 숫자(영 일 삼 육 칠 팔)와 로마자(엘 엠 엔 알). */
export const CONSONANT_ENDINGS = new Set(['0', '1', '3', '6', '7', '8', 'L', 'M', 'N', 'R']);

/** 마지막 글자를 읽은 소리가 받침으로 끝나는가. 한글은 음절의 받침, 숫자와 로마자는 읽는 소리로, 그 밖에는 거짓. */
export function hasFinalConsonant(word: string): boolean {
  const s = word.trim();
  if (s === '') return false;
  const last = s[s.length - 1];
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return CONSONANT_ENDINGS.has(last.toUpperCase());
}
/** 목적격 조사 "을/를". */
export const objectParticle = (word: string): '을' | '를' => (hasFinalConsonant(word) ? '을' : '를');
/** 주격 조사 "이/가". */
export const subjectParticle = (word: string): '이' | '가' => (hasFinalConsonant(word) ? '이' : '가');
/** 보조사 "은/는". */
export const topicParticle = (word: string): '은' | '는' => (hasFinalConsonant(word) ? '은' : '는');
/** 접속 조사 "과/와". */
export const conjunctionParticle = (word: string): '과' | '와' => (hasFinalConsonant(word) ? '과' : '와');

/** 접안렌즈 이름의 목적격 조사: "mm"는 "밀리미터"로 읽어 "를"(9mm를), 그 밖에는 읽는 소리대로. */
export function eyepieceParticle(name: string): '을' | '를' {
  return /mm$/i.test(name.trim()) ? '를' : objectParticle(name);
}

/**
 * 방향의 조사 "로/으로": 받침이 없거나 ㄹ 받침이면 "로", 그 밖의 받침이면 "으로". 숫자와 로마자는 읽는 소리로 본다.
 * "mm"는 "밀리미터"로 읽는다(20mm로). 숫자는 끝자리를 읽고, 0 으로 끝나면 십·백·천·만(받침이 ㄹ 이 아님)이라 "으로".
 * 로마자는 엠·엔만 ㄹ 이 아닌 받침(엘·알은 ㄹ). 그 밖에는 "로".
 */
export function directionalParticle(word: string): '로' | '으로' {
  const s = word.trim();
  if (s === '') return '로';
  if (/mm$/i.test(s)) return '로';
  const last = s[s.length - 1];
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }
  const digits = /(\d+)$/.exec(s)?.[1];
  if (digits) {
    if (digits.endsWith('0')) return '으로'; // 영, 십, 백, 천, 만
    return '36'.includes(digits[digits.length - 1]) ? '으로' : '로'; // 삼, 육 / 일 칠 팔(ㄹ), 이 사 오 구
  }
  return 'MN'.includes(last.toUpperCase()) ? '으로' : '로';
}
