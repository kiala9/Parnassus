/**
 * Chinese-like word counting — the single counter behind the writer's
 * word gate and the pipeline's word-count governance recheck. Moved here
 * from writing-agents/writer.ts so gate and recheck can never drift.
 *
 * Each CJK char (U+3400–U+9FFF) counts as 1; each latin/alnum run counts
 * as 1 word.
 */
export function countChineseLikeWords(text: string): number {
  const cjkChars = text.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const latinWords = text.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)?.length
    ?? 0;
  return cjkChars + latinWords;
}
