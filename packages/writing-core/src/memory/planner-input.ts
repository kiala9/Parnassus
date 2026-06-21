import type { RuntimeState } from "@muses/writing-contracts";
import { buildPlannerContext, type PlannerContextSlots } from "./planner-context.js";
import type { NarrativeReadModel } from "./read-model.js";

const RANGE_CAP = 12;

export interface BuildPlannerInputOpts {
  readonly brief?: string;
  readonly previousChapterExcerpt?: string;
  readonly wordBudget?: number;
}

export interface PlannerInputLike extends PlannerContextSlots {
  readonly chapterNumber: number;
  readonly userContext?: string;
  readonly previousChapterExcerpt?: string;
  readonly wordBudget?: number;
}

/** Parse "51" | "51-55" | "51–55" into chapter numbers. */
export function parseChapterRange(range: string): number[] {
  const span = range.match(/^\s*(\d+)\s*[-–—~到]\s*(\d+)\s*$/);
  if (span) {
    const start = Number(span[1]);
    const end = Number(span[2]);
    if (start >= 1 && start <= end && end - start + 1 <= RANGE_CAP) {
      return Array.from({ length: end - start + 1 }, (_unused, i) => start + i);
    }
    return [];
  }

  const single = range.match(/^\s*(\d+)\s*$/);
  if (single) {
    const chapter = Number(single[1]);
    return chapter >= 1 ? [chapter] : [];
  }

  return [];
}

export function buildPlannerInput(
  state: RuntimeState,
  chapter: number,
  opts: BuildPlannerInputOpts = {},
  readModel?: NarrativeReadModel,
): PlannerInputLike {
  return {
    chapterNumber: chapter,
    ...buildPlannerContext(state, chapter, undefined, readModel),
    ...(opts.brief ? { userContext: opts.brief } : {}),
    ...(opts.previousChapterExcerpt
      ? { previousChapterExcerpt: opts.previousChapterExcerpt }
      : {}),
    ...(typeof opts.wordBudget === "number" && opts.wordBudget > 0
      ? { wordBudget: opts.wordBudget }
      : {}),
  };
}
