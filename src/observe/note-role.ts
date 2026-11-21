// 기준표의 단계(DetailStep)를 안내(Note)로 옮길 때 역할을 붙인다. 역할은 단계의 id 로 정한다(글로 정하지 않는다).
import type { DetailStep } from './detail';
import type { Note, NoteRole } from './frame';

const SIZE_STEPS: ReadonlySet<string> = new Set([
  'moon-disk', 'cluster-fits', 'cluster-size-unknown', 'fuzzy-fits', 'fuzzy-larger', 'fuzzy-larger-screen', 'fuzzy-much-larger', 'fuzzy-size-unknown',
]);
const VISIBILITY_STEPS: ReadonlySet<string> = new Set(['fuzzy-none-sky', 'fuzzy-none-instrument']);
const CITED_EXTRA = /^(double-(alcor-cited|epsilon-cited|.+-nasa)|saturn-ring-guide)$/;

export function stepRole(id: string): NoteRole {
  if (VISIBILITY_STEPS.has(id)) return 'visibility';
  if (SIZE_STEPS.has(id)) return 'size';
  if (CITED_EXTRA.test(id)) return 'cited-extra';
  return 'tier';
}

/** 단계 하나를 안내로. */
export function stepNote(s: Pick<DetailStep, 'id' | 'textKo' | 'basis'>): Note {
  return { text: s.textKo, basis: s.basis, role: stepRole(s.id) };
}
