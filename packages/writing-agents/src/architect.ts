/**
 * ArchitectAgent — builds book foundation (V1 five-section or V2 four-section).
 *
 * Omitted foundationVersion: legacy V1 compatibility
 *   story_frame / volume_map / roles / book_rules / pending_hooks
 *
 * Explicit foundationVersion 1 preserves the legacy five-section parser/output:
 *   story_frame / volume_map / roles / book_rules / pending_hooks
 */

import type {
  AgentName,
  ArchitectCodexEntries,
  FoundationDraftV2,
  StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import {
  ArchitectCodexEntriesSchema,
  FoundationDraftV2Schema,
  isCompleteStoryFrameDocument,
} from "@muses/writing-contracts";
import type { AgentContext, AgentMessage } from "@muses/writing-core";
import {
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";
import { BaseAgent, extractSection } from "./base.js";
import {
  SectionBoundaryDetector,
  type EditableField,
  type SectionBoundaryDetectorCallbacks,
  type ResumeState,
} from "./section-boundary-detector.js";
import {
  assertArchitectPendingHooksInvariants,
  assertArchitectVolumeMapInvariants,
  describeSectionIncompleteness,
  type V2CompletableField,
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
  trimPendingHooksToCleanPartial,
  trimStoryFrameToCleanPartial,
  trimVolumeMapToCleanPartial,
} from "./architect-section-complete.js";
import {
  validateArchitectFoundationV2,
  ArchitectValidationError,
  projectArchitectRolesFromCodex,
  projectArchitectBookRulesFromCodex,
} from "./architect-v2-validation.js";

export type ArchitectFoundationVersion = 1 | 2;

export interface ArchitectInput {
  readonly bookTitle: string;
  readonly genre: string;
  readonly platform: string;
  readonly targetChapters: number;
  readonly chapterWordCount: number;
  readonly brief?: string;
  readonly reviewFeedback?: string;
  /**
   * Foundation contract version.
   * - 2: four sections + codex_entries JSON + Story Frame sentinel-v2
   * - 1: legacy five prose sections (roles + book_rules)
   * - omitted: V1 until the caller has hydrated explicit book metadata
   */
  readonly foundationVersion?: ArchitectFoundationVersion;
}

export interface ArchitectOutputBase {
  readonly storyFrame: string;
  readonly volumeMap: string;
  readonly pendingHooks: string;
  readonly rawResponse: string;
}

/** V1 five-section foundation (legacy). */
export interface ArchitectOutputV1 extends ArchitectOutputBase {
  /** Omitted on emitted V1 results for byte/object-shape compatibility. */
  readonly foundationVersion?: 1;
  readonly roles: string;
  readonly bookRules: string;
}

/**
 * V2 four-section foundation.
 * No empty roles/bookRules fields — use projection helpers for reviewer copy.
 */
export interface ArchitectOutputV2 extends ArchitectOutputBase {
  readonly foundationVersion: 2;
  readonly codexEntries: ArchitectCodexEntries;
  readonly storyFrameDocument: StoryFrameDocumentV2;
  readonly draft: FoundationDraftV2;
}

export type ArchitectOutput = ArchitectOutputV1 | ArchitectOutputV2;

export function isArchitectOutputV2(o: ArchitectOutput): o is ArchitectOutputV2 {
  return o.foundationVersion === 2;
}

export function isArchitectOutputV1(o: ArchitectOutput): o is ArchitectOutputV1 {
  return o.foundationVersion !== 2;
}

/** Reviewer-facing roles text: V1 raw section or V2 projection from codex. */
export function architectRolesText(out: ArchitectOutput): string {
  if (isArchitectOutputV2(out)) {
    return projectArchitectRolesFromCodex(out.codexEntries);
  }
  return out.roles;
}

/** Reviewer-facing book rules text: V1 raw section or V2 projection from codex. */
export function architectBookRulesText(out: ArchitectOutput): string {
  if (isArchitectOutputV2(out)) {
    return projectArchitectBookRulesFromCodex(out.codexEntries);
  }
  return out.bookRules;
}

export interface ArchitectResumeInput {
  readonly prefill: string;
  readonly resumeState: ResumeState;
}

export { ArchitectValidationError };

const V1_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "roles",
  "book_rules",
  "pending_hooks",
] as const;

const V2_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "codex_entries",
  "pending_hooks",
] as const;

export function resolveFoundationVersion(
  input: ArchitectInput,
): ArchitectFoundationVersion {
  return input.foundationVersion === 2 ? 2 : 1;
}

/**
 * Standalone SECTION marker line (aligned with SectionBoundaryDetector MARKER_RE).
 * Only whole-line markers count — inline `=== SECTION: … ===` inside JSON / narrative
 * is ignored. Names may include Unicode / hyphens (not limited to `\w+`).
 */
const STANDALONE_SECTION_MARKER_RE =
  /(?:^|\r?\n)([ \t]{0,16}===[ \t]{0,8}SECTION:[ \t]{0,16}([^=\r\n]{1,64}?)[ \t]{0,16}===[ \t]{0,16})(?=\r?\n|$)/gi;

function leadingMarkerBreakLength(fullMatch: string): number {
  if (fullMatch.startsWith("\r\n")) return 2;
  if (fullMatch.startsWith("\n")) return 1;
  return 0;
}

export type StandaloneSectionHit = {
  readonly name: string;
  /** Index of the first character of the marker line (not the leading `\n`). */
  readonly lineStart: number;
  /** Exclusive end index of the full match (after optional leading `\n` + marker). */
  readonly matchEnd: number;
};

/** Collect standalone SECTION marker hits in document order. */
export function collectStandaloneSectionHits(raw: string): StandaloneSectionHit[] {
  const re = new RegExp(
    STANDALONE_SECTION_MARKER_RE.source,
    STANDALONE_SECTION_MARKER_RE.flags,
  );
  const hits: StandaloneSectionHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const lineStart = m.index + leadingMarkerBreakLength(m[0]!);
    hits.push({
      name: m[2]!.trim().toLowerCase(),
      lineStart,
      matchEnd: m.index + m[0]!.length,
    });
  }
  return hits;
}

/** Collect standalone SECTION marker names in document order (lowercase, trimmed). */
export function collectSectionMarkers(raw: string): string[] {
  return collectStandaloneSectionHits(raw).map((h) => h.name);
}

/**
 * Merge a V2 resume prefill with the provider's new stream without duplicating
 * replayed sections. Providers may either continue after the prefill or replay
 * some/all completed sections despite the continuation message.
 */
function sectionBodyRange(
  raw: string,
  hits: readonly StandaloneSectionHit[],
  index: number,
): { readonly start: number; readonly end: number; readonly content: string } {
  let start = hits[index]!.matchEnd;
  if (raw.startsWith("\r\n", start)) start += 2;
  else if (raw[start] === "\n") start += 1;
  const end = hits[index + 1]?.lineStart ?? raw.length;
  return { start, end, content: raw.slice(start, end).trim() };
}

function sectionNameForField(field: EditableField | null): string | null {
  if (field === null) return null;
  for (const [name, candidate] of Object.entries(V2_FIELD_BY_SECTION)) {
    if (candidate === field) return name;
  }
  return null;
}

/**
 * V1-compatible SECTION marker discovery (aligned with SectionBoundaryDetector
 * MARKER_RE_V1 / extractSection): non-anchored `=== SECTION: (\w+) ===`.
 * Do not reuse V2 standalone whole-line hits — legacy V1 may glue content to
 * the marker or place markers mid-line.
 */
const V1_SECTION_MARKER_RE = /===\s*SECTION:\s*(\w+)\s*===/gi;

type V1SectionHit = {
  readonly name: string;
  /** Index of the first `=` of the marker. */
  readonly index: number;
  readonly matchEnd: number;
};

function collectV1SectionHits(raw: string): V1SectionHit[] {
  const re = new RegExp(V1_SECTION_MARKER_RE.source, V1_SECTION_MARKER_RE.flags);
  const hits: V1SectionHit[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    hits.push({
      name: match[1]!.toLowerCase(),
      index: match.index,
      matchEnd: match.index + match[0].length,
    });
  }
  return hits;
}

/**
 * Merge a V1 resume prefill with the provider stream.
 *
 * Providers may continue after the prefill or replay from a known V1 SECTION
 * marker. When streamed starts (after optional whitespace) with a known V1
 * marker, rebuild as: prefill bytes before that marker + newline + streamed
 * from the marker — avoiding duplicate/glued SECTION lines. A full replay
 * that opens on `story_frame` returns the stream alone. No marker, or prose
 * before the first marker, keeps append semantics (`prefill + streamed`).
 */
export function mergeV1ResumeText(prefill: string, streamed: string): string {
  if (!prefill) return streamed;
  if (!streamed) return prefill;

  const streamedHits = collectV1SectionHits(streamed);
  const first = streamedHits[0];
  if (!first) {
    return prefill + streamed;
  }

  const known = (V1_SECTION_ORDER as readonly string[]).includes(first.name);
  if (!known) {
    return prefill + streamed;
  }

  // Non-empty text before the first marker is a body continuation, not replay.
  if (streamed.slice(0, first.index).trim().length > 0) {
    return prefill + streamed;
  }

  // Full five-section replay — drop the stale prefill (incl. partials).
  if (first.name === "story_frame") {
    return streamed;
  }

  const prefillHits = collectV1SectionHits(prefill);
  const prefillHit = prefillHits.find((hit) => hit.name === first.name);
  const prefix = (
    prefillHit ? prefill.slice(0, prefillHit.index) : prefill
  ).trimEnd();
  const suffix = streamed.slice(first.index);
  if (!prefix) return suffix;
  return `${prefix}\n${suffix}`;
}

/**
 * Preserve immutable V2 prefill bytes while accepting provider replay.
 * Completed sections must replay with equal bodies; an active clean partial
 * must be an exact prefix of the regenerated section. Only genuinely new
 * suffix bytes are appended to the original prefill.
 */
export function mergeV2ResumeText(
  prefill: string,
  streamed: string,
  resumeState: ResumeState,
): string {
  if (!prefill) return streamed;
  if (!streamed) return prefill;

  const prefillHits = collectStandaloneSectionHits(prefill);
  const streamedHits = collectStandaloneSectionHits(streamed);
  const firstStreamed = streamedHits[0];
  if (!firstStreamed) {
    if (resumeState.activeField === null && streamed.trim().length > 0) {
      throw new Error(
        "ArchitectAgent: V2 resume continuation after complete sections must start with a SECTION marker",
      );
    }
    return prefill + streamed;
  }

  // Non-empty text before the first marker is a body continuation, not replay.
  if (streamed.slice(0, firstStreamed.lineStart).trim().length > 0) {
    if (resumeState.activeField === null) {
      throw new Error(
        "ArchitectAgent: V2 resume continuation after complete sections must start with a SECTION marker",
      );
    }
    return prefill + streamed;
  }

  const prefillIndexByName = new Map(
    prefillHits.map((hit, index) => [hit.name, index] as const),
  );
  const activeSectionName = sectionNameForField(resumeState.activeField);

  for (let streamIndex = 0; streamIndex < streamedHits.length; streamIndex += 1) {
    const streamHit = streamedHits[streamIndex]!;
    const prefillIndex = prefillIndexByName.get(streamHit.name);
    if (prefillIndex === undefined) {
      const suffix = streamed.slice(streamHit.lineStart).trimStart();
      return `${prefill.trimEnd()}\n${suffix}`;
    }

    const prefillBody = sectionBodyRange(prefill, prefillHits, prefillIndex);
    const streamBody = sectionBodyRange(streamed, streamedHits, streamIndex);
    if (streamHit.name === activeSectionName) {
      const streamRawBody = streamed.slice(streamBody.start, streamBody.end);
      if (!streamRawBody.startsWith(prefillBody.content)) {
        throw new Error(
          `ArchitectAgent: V2 resume replay changed immutable active prefix ${streamHit.name}`,
        );
      }
      const suffixStart = streamBody.start + prefillBody.content.length;
      return prefill + streamed.slice(suffixStart);
    }

    if (streamBody.content !== prefillBody.content) {
      throw new Error(
        `ArchitectAgent: V2 resume replay changed immutable completed section ${streamHit.name}`,
      );
    }
  }

  // The stream only replayed immutable completed sections and added nothing.
  return prefill;
}

/**
 * V2-only section body extract: range between consecutive **standalone** markers.
 * Unlike base `extractSection`, mid-line lookalikes (e.g. narrative
 * `=== SECTION: volume_map ===`) cannot hijack a real section.
 * `sectionName` is bare (`story_frame`) or `SECTION: story_frame`.
 */
export function extractV2Section(raw: string, sectionName: string): string {
  const want = sectionName
    .trim()
    .replace(/^SECTION:\s*/i, "")
    .toLowerCase();
  const hits = collectStandaloneSectionHits(raw);
  const idx = hits.findIndex((h) => h.name === want);
  if (idx < 0) return "";
  let contentStart = hits[idx]!.matchEnd;
  if (raw.startsWith("\r\n", contentStart)) contentStart += 2;
  else if (raw[contentStart] === "\n") contentStart += 1;
  const end = hits[idx + 1]?.lineStart ?? raw.length;
  return raw.slice(contentStart, end).trim();
}

const V2_FIELD_BY_SECTION: Readonly<Record<(typeof V2_SECTION_ORDER)[number], EditableField>> = {
  story_frame: "storyFrame",
  volume_map: "volumeMap",
  codex_entries: "codexEntries",
  pending_hooks: "pendingHooks",
};

function isCompleteV2ResumeSection(
  field: EditableField,
  content: string,
): boolean {
  if (field === "storyFrame") return tryCompleteStoryFrameSection(content).complete;
  if (field === "volumeMap") return tryCompleteVolumeMapSection(content).complete;
  if (field === "codexEntries") return tryCompleteCodexEntriesSection(content).complete;
  if (field === "pendingHooks") return tryCompletePendingHooksSection(content).complete;
  return false;
}

/** Derive the only detector state compatible with a V2 resume prefill. */
export function deriveV2ResumeState(prefill: string): ResumeState {
  if (!prefill.trim()) {
    return { alreadyComplete: [], activeField: null, activeBuffer: "" };
  }

  const names = collectSectionMarkers(prefill);
  if (names.length === 0) {
    throw new Error("ArchitectAgent: V2 resume prefill has no standalone SECTION marker");
  }
  for (let index = 0; index < names.length; index += 1) {
    if (names[index] !== V2_SECTION_ORDER[index]) {
      throw new Error(
        `ArchitectAgent: V2 resume prefill must be a contiguous canonical prefix; got ${names.join(" → ")}`,
      );
    }
  }

  const alreadyComplete: EditableField[] = [];
  let activeField: EditableField | null = null;
  let activeBuffer = "";
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index] as (typeof V2_SECTION_ORDER)[number];
    const field = V2_FIELD_BY_SECTION[name];
    const content = extractV2Section(prefill, name);
    if (!content) {
      throw new Error(`ArchitectAgent: V2 resume prefill section ${name} is empty`);
    }
    if (isCompleteV2ResumeSection(field, content)) {
      if (activeField !== null) {
        throw new Error(
          "ArchitectAgent: V2 resume prefill cannot contain a complete section after a partial section",
        );
      }
      // A Hook GFM table has no document-end sentinel. A codec-valid row prefix
      // may therefore still be an interrupted `partial` snapshot. Without the
      // snapshot status, classify the final pending_hooks body conservatively as
      // active; validateV2ResumeInput may promote it when the supplied snapshot
      // explicitly says the section was complete.
      if (field === "pendingHooks" && index === names.length - 1) {
        activeField = field;
        activeBuffer = content;
        continue;
      }
      alreadyComplete.push(field);
      continue;
    }
    if (index !== names.length - 1) {
      throw new Error(
        `ArchitectAgent: V2 resume prefill partial ${name} must be the final section`,
      );
    }
    const cleanPartial = field === "storyFrame"
      ? trimStoryFrameToCleanPartial(content)
      : field === "volumeMap"
        ? trimVolumeMapToCleanPartial(content)
        : field === "pendingHooks"
          ? trimPendingHooksToCleanPartial(content)
          : "";
    if (!cleanPartial || cleanPartial !== content) {
      throw new Error(
        `ArchitectAgent: V2 resume prefill section ${name} is not a canonical clean partial`,
      );
    }
    activeField = field;
    activeBuffer = cleanPartial;
  }

  return { alreadyComplete, activeField, activeBuffer };
}

function validateV2ResumeInput(resume: ArchitectResumeInput): ResumeState {
  const derived = deriveV2ResumeState(resume.prefill);
  const supplied = resume.resumeState;
  const sameComplete =
    derived.alreadyComplete.length === supplied.alreadyComplete.length
    && derived.alreadyComplete.every(
      (field, index) => field === supplied.alreadyComplete[index],
    );
  if (
    sameComplete
    && derived.activeField === supplied.activeField
    && derived.activeBuffer === supplied.activeBuffer
  ) {
    return derived;
  }

  // Only pending_hooks is grammatically ambiguous: it has no end sentinel.
  // Trust an explicit `complete` snapshot only after proving the exact prefill
  // body is codec-valid and the supplied order is the conservative derived
  // prefix plus pendingHooks.
  if (
    derived.activeField === "pendingHooks"
    && supplied.activeField === null
    && supplied.activeBuffer === ""
    && supplied.alreadyComplete.length === derived.alreadyComplete.length + 1
    && derived.alreadyComplete.every(
      (field, index) => field === supplied.alreadyComplete[index],
    )
    && supplied.alreadyComplete.at(-1) === "pendingHooks"
    && tryCompletePendingHooksSection(derived.activeBuffer).complete
  ) {
    return {
      alreadyComplete: supplied.alreadyComplete,
      activeField: null,
      activeBuffer: "",
    };
  }

  throw new Error(
    "ArchitectAgent: V2 resume prefill and resumeState describe different canonical bytes",
  );
}

/**
 * V2 only: reject non-empty text before the first **standalone** SECTION marker.
 * extractSection would otherwise silently ignore opening explanations.
 * Inline SECTION lookalikes do not count as the first marker.
 */
export function assertNoNonEmptyPreamble(raw: string, label: string): void {
  const re = new RegExp(
    STANDALONE_SECTION_MARKER_RE.source,
    STANDALONE_SECTION_MARKER_RE.flags.replace("g", ""),
  );
  const m = re.exec(raw);
  if (!m) {
    // Missing markers handled by assertExactSectionLayout / missing-section checks.
    return;
  }
  // Match is `(?:^|\n)(markerLine)`; line content starts after optional leading \n.
  const lineStart = m.index + leadingMarkerBreakLength(m[0]!);
  const before = raw.slice(0, lineStart);
  if (before.trim().length > 0) {
    throw new Error(
      `ArchitectAgent: ${label} non-empty preamble before first SECTION is rejected`,
    );
  }
}

/**
 * Reject unexpected, duplicate, or out-of-order SECTION markers.
 * Exact set + order must match `expected`.
 */
export function assertExactSectionLayout(
  raw: string,
  expected: readonly string[],
  label: string,
): void {
  const found = collectSectionMarkers(raw);
  const allowed = new Set(expected);
  for (const name of found) {
    if (!allowed.has(name)) {
      throw new Error(
        `ArchitectAgent: ${label} unexpected SECTION: ${name} (allowed: ${expected.join(", ")})`,
      );
    }
  }
  const seen = new Set<string>();
  for (const name of found) {
    if (seen.has(name)) {
      throw new Error(`ArchitectAgent: ${label} duplicate SECTION: ${name}`);
    }
    seen.add(name);
  }
  if (found.length !== expected.length) {
    throw new Error(
      `ArchitectAgent: ${label} expected sections [${expected.join(" → ")}], got [${found.join(" → ")}]`,
    );
  }
  for (let i = 0; i < expected.length; i++) {
    if (found[i] !== expected[i]) {
      throw new Error(
        `ArchitectAgent: ${label} SECTION order must be ${expected.join(" → ")}; got ${found.join(" → ")}`,
      );
    }
  }
}

/**
 * codex_entries body: **bare JSON array only** (must start with `[`).
 * Any markdown fence is rejected — aligned with tryCompleteCodexEntriesSection.
 */
export function extractCodexEntriesJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("```") || trimmed.includes("```")) {
    throw new Error(
      "codex_entries must be a bare JSON array; markdown code fences are rejected",
    );
  }
  if (!trimmed.startsWith("[")) {
    throw new Error("codex_entries must be a bare JSON array starting with '['");
  }
  return trimmed;
}

export class ArchitectAgent extends BaseAgent<ArchitectInput, ArchitectOutput> {
  override readonly name: AgentName = "architect";

  /** Pure prompt load by foundation version (no mutable agent state). */
  protected loadPromptForVersion(version: ArchitectFoundationVersion): LoadedPrompt {
    return loadPrompt(
      {
        agent: this.name,
        version: this.promptVersion,
        language: this.language,
        domain: this.domain,
      },
      { fileName: version === 1 ? "architect-v1" : "architect" },
    );
  }

  /** Default loadOwnPrompt unused for versioned architect — prefer loadPromptForVersion. */
  protected override loadOwnPrompt(): LoadedPrompt {
    return this.loadPromptForVersion(1);
  }

  protected override buildUserMessage(
    input: ArchitectInput,
    _ctx: AgentContext,
  ): string {
    const version = resolveFoundationVersion(input);
    const lines = [
      `请为标题为"${input.bookTitle}"的${input.genre}小说生成完整基础设定。`,
      ``,
      `## 书籍元信息`,
      `- 平台：${input.platform}`,
      `- 题材：${input.genre}`,
      `- 目标章数：${input.targetChapters}章`,
      `- 每章字数：${input.chapterWordCount}字`,
    ];
    if (version === 2) {
      lines.push(`- foundationVersion：2`);
    }
    if (input.brief) {
      lines.push(``, `## 创作 brief`, input.brief);
    }
    if (input.reviewFeedback) {
      lines.push(``, `## 上一轮审核反馈`, input.reviewFeedback);
    }
    if (version === 2) {
      lines.push(
        ``,
        `## 输出模式`,
        `请严格按 system 中的 Foundation V2 四 SECTION 契约输出（story_frame / volume_map / codex_entries / pending_hooks）。`,
        `角色、世界规则、秘籍、术语、秘密只能出现在 codex_entries 的 JSON 中；伏笔只能在 pending_hooks。`,
        `禁止输出 roles / book_rules SECTION，禁止乱序、重复或额外 SECTION。`,
      );
    }
    return lines.join("\n");
  }

  override async invoke(
    input: ArchitectInput,
    ctx: AgentContext,
  ): Promise<ArchitectOutput> {
    const version = resolveFoundationVersion(input);
    const prompt = this.loadPromptForVersion(version);
    const userMessage = this.buildUserMessage(input, ctx);
    const continuationFrom = (
      ctx as AgentContext & { readonly continuationFrom?: string }
    ).continuationFrom;
    const baseMessages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: userMessage },
    ];
    const messages: AgentMessage[] =
      continuationFrom !== undefined
        ? [
            ...baseMessages,
            { role: "assistant", content: continuationFrom },
            {
              role: "user",
              content: this.buildContinuationMessage(input),
            },
          ]
        : baseMessages;
    return this.executeAndParseMessages(input, ctx, messages);
  }

  async invokeStreaming(
    input: ArchitectInput,
    ctx: AgentContext,
    callbacks: SectionBoundaryDetectorCallbacks,
    resume?: ArchitectResumeInput,
  ): Promise<ArchitectOutput> {
    const version = resolveFoundationVersion(input);
    const prompt = this.loadPromptForVersion(version);
    const userMessage = this.buildUserMessage(input, ctx);
    const messages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: userMessage },
    ];
    if (resume) {
      messages.push(
        { role: "assistant", content: resume.prefill },
        { role: "user", content: this.buildContinuationMessage(input) },
      );
    }

    const detectorResume = resume
      ? version === 2
        ? validateV2ResumeInput(resume)
        : resume.resumeState
      : undefined;
    const replayCompletedContent =
      version === 2 && resume && detectorResume
        ? Object.fromEntries(
            detectorResume.alreadyComplete.map((field) => {
              const sectionName = sectionNameForField(field);
              if (sectionName === null) {
                throw new Error(`ArchitectAgent: unsupported V2 resume field ${field}`);
              }
              return [field, extractV2Section(resume.prefill, sectionName)];
            }),
          )
        : undefined;
    // Last partial body per field: the only place the rejected bytes survive,
    // and what turns a bare field list into an actionable format diagnostic.
    const lastPartialByField = new Map<EditableField, string>();
    const trackedCallbacks: SectionBoundaryDetectorCallbacks = {
      onSectionComplete: (checkpoint) => callbacks.onSectionComplete(checkpoint),
      onPartialUpdate: (field, buffer, options) => {
        lastPartialByField.set(field, buffer);
        callbacks.onPartialUpdate(field, buffer, options);
      },
      ...(callbacks.onSemanticCheckpoint
        ? {
            onSemanticCheckpoint: (checkpoint) =>
              callbacks.onSemanticCheckpoint?.(checkpoint),
          }
        : {}),
    };
    const detector = new SectionBoundaryDetector(trackedCallbacks, detectorResume, {
      mode: version === 1 ? "v1" : "v2",
      ...(replayCompletedContent ? { replayCompletedContent } : {}),
    });
    let streamedText = "";
    const onAgentDelta = ctx.onAgentDelta;

    try {
      await ctx.runtime.stream(
        {
          agent: this.name,
          stage: ctx.stage,
          bookId: ctx.bookId,
          ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
          messages,
          route: ctx.route,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        },
        {
          onTextDelta: (delta) => {
            onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "text",
              delta,
            });
            streamedText += delta;
            detector.feed(delta);
          },
          onThinkingDelta: (delta) => {
            onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "thinking",
              delta,
            });
          },
        },
      );
    } catch (error) {
      detector.flushPartial();
      throw error;
    }

    detector.flush();
    if (version === 2) {
      const completed = detector.completedFields();
      const missing = Object.values(V2_FIELD_BY_SECTION).filter(
        (field) => !completed.includes(field),
      );
      if (missing.length > 0) {
        const details = missing
          .map(
            (field) =>
              `${field}: ${describeSectionIncompleteness(
                field as V2CompletableField,
                lastPartialByField.get(field) ?? "",
              )}`,
          )
          .join("; ");
        throw new Error(
          `ArchitectAgent: V2 sections failed the format contract: ${missing.join(", ")} — ${details}`,
        );
      }
    }
    let fullText = streamedText;
    if (resume) {
      if (version === 2) {
        if (!detectorResume) {
          throw new Error("ArchitectAgent: missing validated V2 resume state");
        }
        fullText = mergeV2ResumeText(
          resume.prefill,
          streamedText,
          detectorResume,
        );
      } else {
        fullText = mergeV1ResumeText(resume.prefill, streamedText);
      }
    }
    return this.parseResponse(fullText, input, ctx);
  }

  protected override parseResponse(
    raw: string,
    input: ArchitectInput,
    _ctx: AgentContext,
  ): ArchitectOutput {
    const version = resolveFoundationVersion(input);
    if (version === 1) {
      return this.parseV1Response(raw);
    }
    return this.parseV2Response(raw);
  }

  /**
   * Legacy five-section parser — original tolerant extractSection behavior.
   * Does **not** enforce exact SECTION layout (V1 acceptance: zero regression).
   */
  private parseV1Response(raw: string): ArchitectOutputV1 {
    void V1_SECTION_ORDER; // documented order only; not enforced for V1
    const storyFrame = extractSection(raw, "SECTION: story_frame");
    const volumeMap = extractSection(raw, "SECTION: volume_map");
    const roles = extractSection(raw, "SECTION: roles");
    const bookRules = extractSection(raw, "SECTION: book_rules");
    const pendingHooks = extractSection(raw, "SECTION: pending_hooks");

    const missing: string[] = [];
    if (!storyFrame) missing.push("story_frame");
    if (!volumeMap) missing.push("volume_map");
    if (!roles) missing.push("roles");
    if (!bookRules) missing.push("book_rules");
    if (!pendingHooks) missing.push("pending_hooks");
    if (missing.length > 0) {
      throw new Error(
        `ArchitectAgent: foundation output missing required section(s): ${missing.join(", ")}`,
      );
    }

    return {
      storyFrame,
      volumeMap,
      roles,
      bookRules,
      pendingHooks,
      rawResponse: raw,
    };
  }

  /**
   * V2 four-section parse + format codecs + final integrity validation.
   * Length budgets are prompt targets only — never treated as format errors.
   */
  private parseV2Response(raw: string): ArchitectOutputV2 {
    const normalizedRaw = raw.replace(/\r\n?/g, "\n");
    assertNoNonEmptyPreamble(normalizedRaw, "foundation V2");
    assertExactSectionLayout(normalizedRaw, V2_SECTION_ORDER, "foundation V2");

    // V2 uses whole-line range extract (not base extractSection).
    const storyFrame = extractV2Section(normalizedRaw, "story_frame");
    const volumeMap = extractV2Section(normalizedRaw, "volume_map");
    const codexEntriesRaw = extractV2Section(normalizedRaw, "codex_entries");
    const pendingHooks = extractV2Section(normalizedRaw, "pending_hooks");

    const missing: string[] = [];
    if (!storyFrame) missing.push("story_frame");
    if (!volumeMap) missing.push("volume_map");
    if (!codexEntriesRaw) missing.push("codex_entries");
    if (!pendingHooks) missing.push("pending_hooks");
    if (missing.length > 0) {
      throw new Error(
        `ArchitectAgent: foundation V2 output missing required section(s): ${missing.join(", ")}`,
      );
    }

    let storyFrameDocument: StoryFrameDocumentV2;
    let storyFrameCanonical: string;
    try {
      const parsed = parseStoryFrameDocumentV2(storyFrame);
      if (
        "incomplete" in parsed.document
        && (parsed.document as { incomplete?: boolean }).incomplete
      ) {
        throw new Error("story_frame is incomplete (missing cards/fields/DOC_END)");
      }
      if (!isCompleteStoryFrameDocument(parsed.document)) {
        throw new Error("story_frame failed complete-document check");
      }
      storyFrameDocument = parsed.document;
      // Store codec canonical form (not raw LLM whitespace drift).
      storyFrameCanonical =
        parsed.canonical && parsed.canonical.length > 0
          ? parsed.canonical
          : storyFrame;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`ArchitectAgent: story_frame parse failed: ${msg}`);
    }

    const volumeMapCanonical = canonicalizeV2VolumeMapSection(volumeMap);
    const pendingHooksCanonical = canonicalizeV2PendingHooksSection(pendingHooks);

    let codexEntries: ArchitectCodexEntries;
    try {
      const jsonText = extractCodexEntriesJson(codexEntriesRaw);
      const parsedJson: unknown = JSON.parse(jsonText);
      const result = ArchitectCodexEntriesSchema.safeParse(parsedJson);
      if (!result.success) {
        throw new Error(result.error.issues.map((i) => i.message).join("; "));
      }
      codexEntries = result.data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `ArchitectAgent: codex_entries must be a bare JSON array of character|world_rule|cheat|glossary|secret entries: ${msg}`,
      );
    }

    validateArchitectFoundationV2({ storyFrameDocument, codexEntries });

    // draft via contract schema (single source of truth for FoundationDraftV2 shape)
    const draft = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      story_frame: storyFrameCanonical,
      volume_map: volumeMapCanonical,
      codex_entries: codexEntries,
      pending_hooks: pendingHooksCanonical,
    });

    return {
      foundationVersion: 2,
      storyFrame: storyFrameCanonical,
      volumeMap: volumeMapCanonical,
      pendingHooks: pendingHooksCanonical,
      codexEntries,
      storyFrameDocument,
      draft,
      rawResponse: raw,
    };
  }
}

/**
 * Align final V2 volume_map with detector checkpoints: prefer
 * `tryCompleteVolumeMapSection` canonical. Otherwise only the strict
 * parse + invariant path (same errors as before) — then re-serialize.
 * No repair / representation widening.
 */
function canonicalizeV2VolumeMapSection(raw: string): string {
  const ok = tryCompleteVolumeMapSection(raw);
  if (ok.complete) return ok.canonical;

  try {
    const parsed = parseVolumeMapDocument(raw);
    assertArchitectVolumeMapInvariants(parsed.document);
    return serializeVolumeMapDocument(parsed.document);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`ArchitectAgent: volume_map parse failed: ${msg}`);
  }
}

function canonicalizeV2PendingHooksSection(raw: string): string {
  const ok = tryCompletePendingHooksSection(raw);
  if (ok.complete) return ok.canonical;

  try {
    const parsed = parseHookDocument(raw);
    assertArchitectPendingHooksInvariants(parsed.document);
    return serializeHookDocument(parsed.document);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`ArchitectAgent: pending_hooks parse failed: ${msg}`);
  }
}
