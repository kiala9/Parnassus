import type { CpfSuppressionMask, StoryConflictWarning } from "@muses/writing-contracts";

export interface CpfMaskFilterResult {
  displayed: StoryConflictWarning[];
  maskedRepeats: Array<{ warning: StoryConflictWarning; maskId: string }>;
}

export function applyCpfMasks(
  warnings: ReadonlyArray<StoryConflictWarning>,
  masks: ReadonlyArray<CpfSuppressionMask>,
): CpfMaskFilterResult {
  const activeMasks = masks.filter((m) => m.status === "active");
  const displayed: StoryConflictWarning[] = [];
  const maskedRepeats: Array<{ warning: StoryConflictWarning; maskId: string }> = [];

  for (const warning of warnings) {
    const matchingMask = activeMasks.find((mask) => matchesMask(warning, mask));
    if (matchingMask) {
      maskedRepeats.push({ warning, maskId: matchingMask.maskId });
    } else {
      displayed.push(warning);
    }
  }

  return { displayed, maskedRepeats };
}

export function expireMasks(
  masks: ReadonlyArray<CpfSuppressionMask>,
  ctx: {
    currentChapter: number;
    matchedMaskIds: Set<string>;
    cpfPassCompleted?: boolean;
  },
): CpfSuppressionMask[] {
  return masks.map((mask) => {
    if (mask.status !== "active") return mask;

    const chapterAge = ctx.currentChapter - mask.chapterAtCreation;
    const wasMatched = ctx.matchedMaskIds.has(mask.maskId);

    // Expire after 3 chapter advances without repeat
    if (chapterAge >= 3 && !wasMatched) {
      return { ...mask, status: "expired" as const };
    }

    // Expire after a CPF pass completed with no matching repeat
    if (ctx.cpfPassCompleted && !wasMatched) {
      return { ...mask, status: "expired" as const };
    }

    return mask;
  });
}

function matchesMask(warning: StoryConflictWarning, mask: CpfSuppressionMask): boolean {
  const fp = mask.issueFingerprint;
  if (warning.kind !== cpfWarningKindForFingerprint(fp.kind)) return false;
  if (warning.subject !== fp.subject) return false;
  if (warning.predicateFamily !== fp.predicateFamily) return false;
  // Chapter range overlap: at least one warning chapter falls within [fromChapter, toChapter]
  const { fromChapter, toChapter } = fp.scope;
  const hasOverlap = warning.chapters.some(
    (ch) => ch >= fromChapter && ch <= toChapter,
  );
  return hasOverlap;
}

function cpfWarningKindForFingerprint(kind: string): StoryConflictWarning["kind"] {
  if (kind === "missing_transition" || kind === "hook_debt") {
    return "missing_transition";
  }
  return "exclusive_state_overlap";
}
