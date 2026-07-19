import type { ArchitectFoundationMode, EditableField } from "./section-boundary-detector.js";
import {
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
  trimPendingHooksToCleanPartial,
  trimStoryFrameToCleanPartial,
  trimVolumeMapToCleanPartial,
} from "./architect-section-complete.js";

type SectionStatus = "empty" | "partial" | "complete";

export interface SectionSnapshot {
  status: SectionStatus;
  content: string;
}

const FIELD_TO_MARKER: Record<EditableField, string> = {
  storyFrame: "SECTION: story_frame",
  volumeMap: "SECTION: volume_map",
  roles: "SECTION: roles",
  bookRules: "SECTION: book_rules",
  pendingHooks: "SECTION: pending_hooks",
  codexEntries: "SECTION: codex_entries",
};

const SECTION_ORDER_V1: readonly EditableField[] = [
  "storyFrame",
  "volumeMap",
  "roles",
  "bookRules",
  "pendingHooks",
];

const SECTION_ORDER_V2: readonly EditableField[] = [
  "storyFrame",
  "volumeMap",
  "codexEntries",
  "pendingHooks",
];

export interface BuildResumePrefillOptions {
  readonly mode?: ArchitectFoundationMode;
}

/** Legacy prose trim (V1 roles / free text). */
export function trimToCleanBoundary(raw: string): string {
  if (!raw) return "";

  const lastParaBreak = raw.lastIndexOf("\n\n");
  if (lastParaBreak > raw.length * 0.5) return raw.slice(0, lastParaBreak);

  const candidates = [
    raw.lastIndexOf("。"),
    raw.lastIndexOf(". "),
    raw.lastIndexOf("！"),
    raw.lastIndexOf("？"),
  ];
  const lastSentence = Math.max(...candidates);
  if (lastSentence > raw.length * 0.3) return raw.slice(0, lastSentence + 1);

  return raw;
}

/** Half JSON is never clean; only a schema-valid array becomes resume text. */
function trimCodexClean(raw: string): string {
  const ok = tryCompleteCodexEntriesSection(raw);
  return ok.complete ? ok.canonical : "";
}

/**
 * Mode/field-aware clean partial for resume prefill.
 * Returns "" when the partial is not safe to resume from (e.g. half JSON).
 */
export function trimSectionForResume(
  field: EditableField,
  raw: string,
  mode: ArchitectFoundationMode = "v1",
): string {
  if (!raw) return "";
  if (mode === "v1") return trimToCleanBoundary(raw);
  if (field === "storyFrame") return trimStoryFrameToCleanPartial(raw);
  if (field === "codexEntries") return trimCodexClean(raw);
  if (field === "volumeMap") return trimVolumeMapToCleanPartial(raw);
  if (field === "pendingHooks") return trimPendingHooksToCleanPartial(raw);
  return trimToCleanBoundary(raw);
}

/**
 * Prefill = canonical complete sections in order + at most one trailing clean partial.
 * V2: empty gap stops; pseudo-complete SF/codex that fail schema stop (not echoed).
 * Never stitch later sections after a partial / unclean gap.
 */
export function buildResumePrefill(
  sections:
    | Partial<Record<EditableField, SectionSnapshot>>
    | Record<EditableField, SectionSnapshot>,
  options?: BuildResumePrefillOptions,
): string {
  const mode: ArchitectFoundationMode = options?.mode ?? "v1";
  const order = mode === "v2" ? SECTION_ORDER_V2 : SECTION_ORDER_V1;
  const parts: string[] = [];

  for (const field of order) {
    const sec = sections[field];
    if (!sec || sec.status === "empty") {
      if (mode === "v2") break;
      continue;
    }

    if (sec.status === "complete") {
      if (mode === "v2" && field === "storyFrame") {
        const ok = tryCompleteStoryFrameSection(sec.content);
        if (!ok.complete) break;
        parts.push(`=== ${FIELD_TO_MARKER[field]} ===`);
        parts.push(ok.canonical);
        parts.push("");
        continue;
      }
      if (mode === "v2" && field === "codexEntries") {
        const ok = tryCompleteCodexEntriesSection(sec.content);
        if (!ok.complete) break;
        parts.push(`=== ${FIELD_TO_MARKER[field]} ===`);
        parts.push(ok.canonical);
        parts.push("");
        continue;
      }
      if (mode === "v2" && (field === "volumeMap" || field === "pendingHooks")) {
        const ok = field === "volumeMap"
          ? tryCompleteVolumeMapSection(sec.content)
          : tryCompletePendingHooksSection(sec.content);
        if (!ok.complete) break;
        parts.push(`=== ${FIELD_TO_MARKER[field]} ===`);
        parts.push(ok.canonical);
        parts.push("");
        continue;
      }
      parts.push(`=== ${FIELD_TO_MARKER[field]} ===`);
      parts.push(sec.content);
      parts.push("");
      continue;
    }

    const cleaned = trimSectionForResume(field, sec.content, mode);
    if (!cleaned) break;
    parts.push(`=== ${FIELD_TO_MARKER[field]} ===`);
    parts.push(cleaned);
    parts.push("");
    break;
  }

  return parts.join("\n").trim();
}
