/**
 * P9·ARCHITECT-a — section completeness / clean-partial helpers for V2 streaming.
 * Detector + resume import these; keep free of ArchitectAgent / prompt coupling.
 */
import {
  ArchitectCodexEntriesSchema,
  STORY_FRAME_CARD_FIELDS,
  STORY_FRAME_CARD_ORDER,
  StoryFrameDocumentV2Schema,
  type HookDocumentV1,
  type StoryFrameSemanticTarget,
  type VolumeMapDocumentV1,
  isCompleteStoryFrameDocument,
} from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
  unescapeStoryFrameNarrative,
} from "@muses/writing-formats";

const FIELD_END = "---END_FIELD---";
const CARD_END = "---END_CARD---";

export type SectionCompleteOk = {
  readonly complete: true;
  readonly canonical: string;
};

export type SectionCompleteNo = {
  readonly complete: false;
};

export function tryCompleteStoryFrameSection(
  raw: string,
): SectionCompleteOk | SectionCompleteNo {
  try {
    const parsed = parseStoryFrameDocumentV2(raw.replace(/\r\n?/g, "\n"));
    if (!isCompleteStoryFrameDocument(parsed.document)) {
      return { complete: false };
    }
    const checked = StoryFrameDocumentV2Schema.safeParse(parsed.document);
    if (!checked.success) return { complete: false };
    return {
      complete: true,
      canonical: parsed.canonical || encodeStoryFrameDocumentV2(checked.data),
    };
  } catch {
    return { complete: false };
  }
}

export function tryCompleteCodexEntriesSection(
  raw: string,
): SectionCompleteOk | SectionCompleteNo {
  const trimmed = raw.trim();
  if (!trimmed) return { complete: false };
  // Align with ArchitectAgent.extractCodexEntriesJson: bare JSON only.
  if (trimmed.startsWith("```") || trimmed.includes("```")) {
    return { complete: false };
  }
  if (!trimmed.startsWith("[")) {
    return { complete: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { complete: false };
  }
  const result = ArchitectCodexEntriesSchema.safeParse(parsed);
  if (!result.success) return { complete: false };
  return { complete: true, canonical: JSON.stringify(result.data, null, 2) };
}

export function tryCompleteVolumeMapSection(
  raw: string,
): SectionCompleteOk | SectionCompleteNo {
  try {
    const parsed = parseVolumeMapDocument(raw.replace(/\r\n?/g, "\n").trim());
    assertArchitectVolumeMapInvariants(parsed.document);
    return {
      complete: true,
      canonical: serializeVolumeMapDocument(parsed.document),
    };
  } catch {
    return { complete: false };
  }
}

export function tryCompletePendingHooksSection(
  raw: string,
): SectionCompleteOk | SectionCompleteNo {
  try {
    const parsed = parseHookDocument(raw.replace(/\r\n?/g, "\n").trim());
    assertArchitectPendingHooksInvariants(parsed.document);
    return {
      complete: true,
      canonical: serializeHookDocument(parsed.document),
    };
  } catch {
    return { complete: false };
  }
}

/** Sections the V2 completeness gate can reject. */
export type V2CompletableField =
  | "storyFrame"
  | "volumeMap"
  | "codexEntries"
  | "pendingHooks";

const MAX_REASON_LENGTH = 240;

function reasonFromError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_REASON_LENGTH
    ? `${flat.slice(0, MAX_REASON_LENGTH)}…`
    : flat;
}

function reasonFromIssues(
  issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey>; readonly message: string }>,
): string {
  const shown = issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
  const rest = issues.length > 3 ? ` (+${issues.length - 3} more)` : "";
  return `${shown}${rest}`;
}

/**
 * Why a streamed V2 section body failed its completeness contract.
 *
 * The stream abort only knows *which* fields never completed; without the codec
 * diagnostic the failure reads like a transport drop when the real cause is a
 * format violation the model can be told about (draft-10, 2026-07-26: hook ids
 * `hook-001`, `status: open`, missing blank line between volumes).
 */
export function describeSectionIncompleteness(
  field: V2CompletableField,
  raw: string,
): string {
  const normalized = raw.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return "no content streamed for this section";

  switch (field) {
    case "storyFrame": {
      try {
        const parsed = parseStoryFrameDocumentV2(normalized);
        if (!isCompleteStoryFrameDocument(parsed.document)) {
          return "story frame is parseable but missing required cards/fields";
        }
        const checked = StoryFrameDocumentV2Schema.safeParse(parsed.document);
        if (!checked.success) return reasonFromIssues(checked.error.issues);
        return "section validates on re-check";
      } catch (error) {
        return reasonFromError(error);
      }
    }
    case "volumeMap": {
      try {
        const parsed = parseVolumeMapDocument(normalized.trim());
        assertArchitectVolumeMapInvariants(parsed.document);
        return "section validates on re-check";
      } catch (error) {
        return reasonFromError(error);
      }
    }
    case "codexEntries": {
      const trimmed = normalized.trim();
      if (trimmed.includes("```")) {
        return "markdown code fence is not allowed; body must be a bare JSON array";
      }
      if (!trimmed.startsWith("[")) {
        return "body must start with '[' (bare JSON array)";
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (error) {
        return `invalid JSON — ${reasonFromError(error)}`;
      }
      const result = ArchitectCodexEntriesSchema.safeParse(parsed);
      if (!result.success) return reasonFromIssues(result.error.issues);
      return "section validates on re-check";
    }
    case "pendingHooks": {
      try {
        const parsed = parseHookDocument(normalized.trim());
        assertArchitectPendingHooksInvariants(parsed.document);
        return "section validates on re-check";
      } catch (error) {
        return reasonFromError(error);
      }
    }
  }
}

/** Generation-only volume contract; Workshop edits use the generic codec. */
export function assertArchitectVolumeMapInvariants(
  document: VolumeMapDocumentV1,
): void {
  if (document.volumes.length !== 5) {
    throw new Error(
      `Architect volume_map requires exactly 5 volumes; received ${document.volumes.length}`,
    );
  }
  const expectedIds = ["V001", "V002", "V003", "V004", "V005"];
  document.volumes.forEach((volume, index) => {
    if (volume.id !== expectedIds[index]) {
      throw new Error(
        `Architect volume_map ids must be V001..V005 in order; position ${index + 1} is ${volume.id}`,
      );
    }
    if (volume.keyResults.length !== 3) {
      throw new Error(
        `Architect volume ${volume.id} requires exactly 3 key results; received ${volume.keyResults.length}`,
      );
    }
  });
  if (document.pacingPrinciples.length !== 6) {
    throw new Error(
      `Architect volume_map requires exactly 6 pacing principles; received ${document.pacingPrinciples.length}`,
    );
  }
}

/** Generation-only Hook contract; counters start at chapter zero. */
export function assertArchitectPendingHooksInvariants(
  document: readonly HookDocumentV1[],
): void {
  if (document.length < 3) {
    throw new Error(
      `Architect pending_hooks requires at least 3 hooks; received ${document.length}`,
    );
  }
  for (const hook of document) {
    if (hook.startChapter !== 0 || hook.lastAdvancedChapter !== 0) {
      throw new Error(
        `Architect pending hook ${hook.id} must start with startChapter=0 and lastAdvanced=0`,
      );
    }
  }
}

type StoryFrameFieldHit = {
  readonly target: StoryFrameSemanticTarget;
  readonly value: string;
};

type CanonicalStoryFrameScan = {
  /** Longest prefix that is a codec-acceptable canonical fragment (ends on END_FIELD/END_CARD). */
  readonly prefix: string;
  readonly fields: ReadonlyArray<StoryFrameFieldHit>;
};

/**
 * Walk the buffer in strict card/field order. Stops at first violation or
 * incomplete field. `prefix` is only the accepted head (never a broken tail).
 */
export function scanCanonicalStoryFramePrefix(raw: string): CanonicalStoryFrameScan {
  const fields: StoryFrameFieldHit[] = [];
  const text = raw.replace(/\r\n/g, "\n");
  if (!text.trim()) return { prefix: "", fields };

  let pos = 0;
  while (pos < text.length && (text[pos] === " " || text[pos] === "\n" || text[pos] === "\t")) {
    pos += 1;
  }
  let lastGoodEnd = pos;

  for (let cardIdx = 0; cardIdx < STORY_FRAME_CARD_ORDER.length; cardIdx++) {
    // The official codec separates cards with one blank line. Treat only
    // whitespace as framing; any other bytes still stop the canonical scan.
    while (
      pos < text.length
      && (text[pos] === " " || text[pos] === "\n" || text[pos] === "\t")
    ) {
      pos += 1;
    }
    const expectCard = STORY_FRAME_CARD_ORDER[cardIdx]!;
    if (!text.startsWith("---CARD---", pos)) {
      break;
    }
    pos += "---CARD---".length;
    if (text[pos] === "\n") pos += 1;

    const idLineEnd = text.indexOf("\n", pos);
    if (idLineEnd < 0) break;
    const idLine = text.slice(pos, idLineEnd);
    if (!idLine.startsWith("id:")) break;
    const cardId = idLine.slice(3).trim();
    if (cardId !== expectCard) break;
    pos = idLineEnd + 1;

    const expectFields = STORY_FRAME_CARD_FIELDS[expectCard];
    let fieldIdx = 0;
    let cardClosed = false;

    while (pos < text.length && fieldIdx <= expectFields.length) {
      if (text.startsWith(CARD_END, pos)) {
        if (fieldIdx !== expectFields.length) {
          // Early END_CARD — reject this card; keep prior good prefix only.
          return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
        }
        pos += CARD_END.length;
        if (text[pos] === "\n") pos += 1;
        lastGoodEnd = pos;
        cardClosed = true;
        break;
      }

      const expectField = expectFields[fieldIdx];
      if (!expectField) {
        return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
      }
      const open = `---FIELD ${expectField}---\n`;
      if (!text.startsWith(open, pos)) {
        return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
      }
      pos += open.length;
      const endPos = text.indexOf(FIELD_END, pos);
      if (endPos < 0) {
        return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
      }
      let bodyEnd = endPos;
      if (bodyEnd > pos && text[bodyEnd - 1] === "\n") bodyEnd -= 1;
      const encodedBody = text.slice(pos, bodyEnd);
      const value = unescapeStoryFrameNarrative(encodedBody);
      // Empty / whitespace-only fields are not checkpoints and do not extend
      // the clean resume prefix (stop before this field's sentinel).
      if (!value.trim()) {
        return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
      }
      fields.push({
        target: {
          section: "story_frame",
          cardId: expectCard,
          field: expectField,
        } as StoryFrameSemanticTarget,
        value,
      });
      pos = endPos + FIELD_END.length;
      if (text[pos] === "\n") pos += 1;
      lastGoodEnd = pos;
      fieldIdx += 1;
    }

    if (!cardClosed) break;
  }

  return { prefix: text.slice(0, lastGoodEnd).trimEnd(), fields };
}

/**
 * Emit checkpoints only for a codec-acceptable canonical prefix.
 * Values are unescaped narrative. Never invents targets past a broken prefix.
 */
export function extractCompletedStoryFrameFields(
  raw: string,
): ReadonlyArray<StoryFrameFieldHit> {
  return scanCanonicalStoryFramePrefix(raw).fields;
}

/**
 * Longest codec-acceptable canonical prefix (not merely last sentinel cut).
 * Wrong field/order tails are excluded.
 */
export function trimStoryFrameToCleanPartial(raw: string): string {
  if (!raw) return "";
  return scanCanonicalStoryFramePrefix(raw).prefix;
}

/** Longest volume-map prefix proven valid through a full structural boundary. */
export function trimVolumeMapToCleanPartial(raw: string): string {
  if (!raw) return "";
  const complete = tryCompleteVolumeMapSection(raw);
  if (complete.complete) return complete.canonical;

  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index] !== "---END_VOLUME_MAP---") continue;
    const candidate = lines.slice(0, index + 1).join("\n").trim();
    const checked = tryCompleteVolumeMapSection(candidate);
    if (checked.complete) return checked.canonical;
  }

  const pacingIndex = lines.lastIndexOf("---PACING_PRINCIPLES---");
  if (pacingIndex >= 0) {
    for (let count = lines.length; count > pacingIndex; count -= 1) {
      const candidateLines = lines.slice(0, count);
      while (candidateLines.at(-1) === "") candidateLines.pop();
      const pacingLines = candidateLines.slice(pacingIndex + 1);
      if (pacingLines.length > 6) continue;
      const validRows = pacingLines.every((line, rowIndex) => {
        const match = line.match(/^(\d+)\. (.+)$/);
        return (
          match !== null
          && Number(match[1]) === rowIndex + 1
          && match[2]!.trim().length > 0
        );
      });
      if (!validRows) continue;
      const completion = Array.from(
        { length: 6 - pacingLines.length },
        (_, offset) => `${pacingLines.length + offset + 1}. resume-placeholder`,
      );
      const proof = [
        ...candidateLines,
        ...completion,
        "---END_VOLUME_MAP---",
      ].join("\n");
      try {
        const parsed = parseVolumeMapDocument(proof);
        assertArchitectVolumeMapInvariants(parsed.document);
        return candidateLines.join("\n").trim();
      } catch {
        // Drop the last incomplete pacing line and retry.
      }
    }
  }

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index] !== "---END_VOLUME---") continue;
    const prefix = lines.slice(0, index + 1).join("\n").trim();
    const proof = `${prefix}\n\n---PACING_PRINCIPLES---\n1. resume-placeholder\n---END_VOLUME_MAP---`;
    try {
      const parsed = parseVolumeMapDocument(proof);
      if (parsed.document.volumes.length > 5) continue;
      const validPrefix = parsed.document.volumes.every(
        (volume, volumeIndex) =>
          volume.id === `V${String(volumeIndex + 1).padStart(3, "0")}`
          && volume.keyResults.length === 3,
      );
      if (!validPrefix) continue;
      return prefix;
    } catch {
      // Try the preceding exact END_VOLUME line.
    }
  }
  return "";
}

/** Longest hook-table prefix that the official ten-column codec accepts. */
export function trimPendingHooksToCleanPartial(raw: string): string {
  if (!raw) return "";
  try {
    const parsed = parseHookDocument(raw.replace(/\r\n?/g, "\n").trim());
    if (
      parsed.document.every(
        (hook) => hook.startChapter === 0 && hook.lastAdvancedChapter === 0,
      )
    ) {
      return serializeHookDocument(parsed.document);
    }
  } catch {
    // Fall through: discard only the malformed/incomplete trailing row.
  }

  const text = raw.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (!text.endsWith("\n")) lines.pop();
  while (lines.at(-1) === "") lines.pop();

  for (let count = lines.length; count >= 2; count -= 1) {
    const candidate = lines.slice(0, count).join("\n");
    try {
      const parsed = parseHookDocument(candidate);
      if (
        parsed.document.every(
          (hook) => hook.startChapter === 0 && hook.lastAdvancedChapter === 0,
        )
      ) {
        return serializeHookDocument(parsed.document);
      }
    } catch {
      // Try the preceding full row.
    }
  }
  return "";
}

/** Half JSON is never a clean resume partial. */
export function isCleanCodexEntriesPartial(raw: string): boolean {
  return tryCompleteCodexEntriesSection(raw).complete;
}
