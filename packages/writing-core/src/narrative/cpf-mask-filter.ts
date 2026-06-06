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

function matchesMask(warning: StoryConflictWarning, mask: CpfSuppressionMask): boolean {
  const fp = mask.issueFingerprint;
  if (warning.kind !== fp.kind) return false;
  if (warning.subject !== fp.subject) return false;
  if (warning.predicateFamily !== fp.predicateFamily) return false;
  // Chapter range overlap: at least one warning chapter falls within [fromChapter, toChapter]
  const { fromChapter, toChapter } = fp.scope;
  const hasOverlap = warning.chapters.some(
    (ch) => ch >= fromChapter && ch <= toChapter,
  );
  return hasOverlap;
}
