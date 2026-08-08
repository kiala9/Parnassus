/**
 * Chinese-like word counting — the single counter behind the writer's
 * word gate and the pipeline's word-count governance recheck. Moved here
 * from writing-agents/writer.ts so gate and recheck can never drift.
 *
 * Each CJK char (U+3400–U+9FFF) counts as 1; each latin/alnum run counts
 * as 1 word.
 */
import { countLength, createDefaultLengthContract } from "./length-contract.js";

export function countChineseLikeWords(text: string): number {
  return countLength(text, createDefaultLengthContract(1));
}
