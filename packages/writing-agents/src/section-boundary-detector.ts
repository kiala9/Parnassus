import type {
  ArchitectOpeningContract,
  StoryFrameSemanticTarget,
  SynopsisSubmission,
} from "@muses/writing-contracts";
import {
  extractCompletedStoryFrameFields,
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
  trimStoryFrameToCleanPartial,
} from "./architect-section-complete.js";

export type ArchitectFoundationMode = "v1" | "v2";

/** V1 five-section + V2 `codexEntries` (roles/bookRules unused in V2 mode). */
export type EditableField =
  | "storyFrame"
  | "volumeMap"
  | "roles"
  | "bookRules"
  | "pendingHooks"
  | "codexEntries";

export interface SectionCheckpoint {
  field: EditableField;
  content: string;
  /** V2 submit_story_frame-only transient validation metadata. */
  synopsisSubmission?: SynopsisSubmission;
}

/** V2 Story Frame: one emission per closed card/field sentinel. */
export interface StoryFrameFieldCheckpoint {
  field: "storyFrame";
  target: StoryFrameSemanticTarget;
  value: string;
  sectionBuffer: string;
}

export interface SectionBoundaryDetectorCallbacks {
  onSectionComplete: (checkpoint: SectionCheckpoint) => void;
  /** V2 Architect metadata; deliberately not a Workshop section/tab. */
  onOpeningContractComplete?: (contract: ArchitectOpeningContract) => void;
  onPartialUpdate: (
    field: EditableField,
    buffer: string,
    options?: { force?: boolean },
  ) => void;
  /** Optional; V2 story_frame only. */
  onSemanticCheckpoint?: (checkpoint: StoryFrameFieldCheckpoint) => void;
}

export interface ResumeState {
  alreadyComplete: readonly EditableField[];
  activeField: EditableField | null;
  activeBuffer: string;
}

export interface SectionBoundaryDetectorOptions {
  readonly mode?: ArchitectFoundationMode;
  /** Canonical bodies for immutable completed sections during resume replay. */
  readonly replayCompletedContent?: Readonly<Partial<Record<EditableField, string>>>;
}

const MARKER_TO_FIELD_V1: Record<string, EditableField> = {
  story_frame: "storyFrame",
  volume_map: "volumeMap",
  roles: "roles",
  book_rules: "bookRules",
  pending_hooks: "pendingHooks",
};

const MARKER_TO_FIELD_V2: Record<string, EditableField> = {
  story_frame: "storyFrame",
  volume_map: "volumeMap",
  codex_entries: "codexEntries",
  pending_hooks: "pendingHooks",
};

/** Strict V2 section order — duplicate / skip ⇒ fail-closed. */
const V2_SECTION_ORDER: readonly EditableField[] = [
  "storyFrame",
  "volumeMap",
  "codexEntries",
  "pendingHooks",
];

/** HEAD V1: non-anchored word-only marker. */
const MARKER_RE_V1 = /===\s*SECTION:\s*(\w+)\s*===/i;
const MARKER_MAX_LEN_V1 = 40;

/**
 * V2 only: standalone marker line (Unicode / hyphen names).
 * Group 1 = full token; group 2 = section name.
 */
const MARKER_RE_V2_STREAM =
  /(?:^|\r?\n)([ \t]{0,16}===[ \t]{0,8}SECTION:[ \t]{0,16}([^=\r\n]{1,64}?)[ \t]{0,16}===[ \t]{0,16})(?=\r?\n)/i;
const MARKER_RE_V2_FINAL =
  /(?:^|\r?\n)([ \t]{0,16}===[ \t]{0,8}SECTION:[ \t]{0,16}([^=\r\n]{1,64}?)[ \t]{0,16}===[ \t]{0,16})(?=\r?\n|$)/i;
const MARKER_MAX_LEN_V2 = 160;

function markerMap(mode: ArchitectFoundationMode): Record<string, EditableField> {
  return mode === "v2" ? MARKER_TO_FIELD_V2 : MARKER_TO_FIELD_V1;
}

export class SectionBoundaryDetector {
  private readonly cb: SectionBoundaryDetectorCallbacks;
  private readonly skipFields: ReadonlySet<EditableField>;
  private readonly mode: ArchitectFoundationMode;
  private readonly markers: Record<string, EditableField>;
  private readonly replayCompletedContent: Readonly<Partial<Record<EditableField, string>>>;
  private pendingBuffer = "";
  private activeField: EditableField | null = null;
  private sectionBuffer = "";
  private completed: EditableField[] = [];
  private readonly emittedSemanticKeys = new Set<string>();
  /** V2: drop body after unknown marker until a known section opens. */
  private discardingUntilKnown = false;
  /** V2: duplicate / out-of-order known markers — no further completes. */
  private v2Failed = false;
  private v2ExpectedIndex = 0;
  private readonly replayedSkipFields = new Set<EditableField>();
  private lastReplayIndex = -1;
  private replayClosed = false;
  private replayedResumedActive = false;
  private activeReplayInProgress = false;
  private readonly resumeMode: boolean;
  private readonly resumedActiveField: EditableField | null;
  private readonly resumedActiveBuffer: string;

  constructor(
    callbacks: SectionBoundaryDetectorCallbacks,
    resume?: ResumeState,
    options?: SectionBoundaryDetectorOptions,
  ) {
    this.cb = callbacks;
    this.mode = options?.mode ?? "v1";
    this.markers = markerMap(this.mode);
    this.replayCompletedContent = options?.replayCompletedContent ?? {};
    this.resumeMode = resume !== undefined;
    this.skipFields = new Set(resume?.alreadyComplete ?? []);
    this.resumedActiveField = resume?.activeField ?? null;
    this.resumedActiveBuffer = resume?.activeBuffer.trim() ?? "";

    if (this.mode === "v2") {
      // V2: always seed completed from alreadyComplete (order + unique canonical).
      if (resume) {
        this.completed = [...resume.alreadyComplete];
        if (resume.activeField) {
          const activeIdx = V2_SECTION_ORDER.indexOf(resume.activeField);
          this.v2ExpectedIndex =
            activeIdx >= 0 ? activeIdx + 1 : resume.alreadyComplete.length;
        } else {
          this.v2ExpectedIndex = resume.alreadyComplete.length;
        }
      }
      if (resume?.activeField) {
        this.activeField = resume.activeField;
        this.sectionBuffer = resume.activeBuffer;
        if (resume.activeField === "storyFrame") {
          this.seedSemanticKeys(this.sectionBuffer);
        }
      }
      return;
    }

    // V1 HEAD: only initialize completed when resuming mid-section.
    if (resume?.activeField) {
      this.activeField = resume.activeField;
      this.sectionBuffer = resume.activeBuffer;
      this.completed = [...resume.alreadyComplete];
    }
  }

  feed(chunk: string): void {
    this.pendingBuffer += chunk;
    if (this.mode === "v2") {
      this.drainV2();
      if (
        this.activeField === "storyFrame"
        && !this.v2Failed
        && !this.skipFields.has(this.activeField)
        && !this.activeReplayInProgress
      ) {
        this.emitNewSemanticCheckpoints(this.sectionBuffer + this.pendingBuffer);
      }
    } else {
      this.drainV1();
    }
  }

  flush(): void {
    if (this.mode === "v2") {
      this.drainFinalV2();
      if (this.activeField !== null) {
        this.finishActiveSectionV2();
      }
      return;
    }

    this.drainFinalV1();
    if (this.activeField !== null) {
      const content = this.sectionBuffer.trim();
      if (!this.skipFields.has(this.activeField)) {
        this.cb.onSectionComplete({ field: this.activeField, content });
      }
      this.completed.push(this.activeField);
      this.activeField = null;
      this.sectionBuffer = "";
    }
  }

  flushPartial(): void {
    if (this.mode === "v2") {
      this.drainFinalV2();
    } else {
      this.drainFinalV1();
    }
    if (this.activeField !== null) {
      const content = this.sectionBuffer.trim();
      if (!this.skipFields.has(this.activeField)) {
        this.cb.onPartialUpdate(this.activeField, content, { force: true });
      }
      this.activeField = null;
      this.sectionBuffer = "";
    }
  }

  currentField(): EditableField | null {
    return this.activeField;
  }

  completedFields(): readonly EditableField[] {
    return this.completed;
  }

  foundationMode(): ArchitectFoundationMode {
    return this.mode;
  }

  // ─── V1 drain (byte-identical semantics to HEAD) ─────────────────────

  private drainV1(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE_V1);
      if (!match || match.index === undefined) {
        const safeLen = Math.max(0, this.pendingBuffer.length - MARKER_MAX_LEN_V1);
        if (safeLen > 0 && this.activeField !== null) {
          this.sectionBuffer += this.pendingBuffer.slice(0, safeLen);
          this.pendingBuffer = this.pendingBuffer.slice(safeLen);
        }
        break;
      }

      const markerKey = match[1]!.toLowerCase();
      const field = this.markers[markerKey];
      if (!field) {
        // HEAD: drop through marker (textBefore discarded with the slice).
        this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
        continue;
      }

      const textBefore = this.pendingBuffer.slice(0, match.index);
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
      if (this.pendingBuffer.startsWith("\n")) this.pendingBuffer = this.pendingBuffer.slice(1);

      if (this.activeField !== null) {
        this.sectionBuffer += textBefore;
        const content = this.sectionBuffer.trim();
        if (!this.skipFields.has(this.activeField)) {
          this.cb.onSectionComplete({ field: this.activeField, content });
        }
        this.completed.push(this.activeField);
      }

      this.activeField = field;
      this.sectionBuffer = "";
    }
  }

  private drainFinalV1(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE_V1);
      if (!match || match.index === undefined) break;

      const markerKey = match[1]!.toLowerCase();
      const field = this.markers[markerKey];
      if (!field) {
        this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
        continue;
      }

      const textBefore = this.pendingBuffer.slice(0, match.index);
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
      if (this.pendingBuffer.startsWith("\n")) this.pendingBuffer = this.pendingBuffer.slice(1);

      if (this.activeField !== null) {
        this.sectionBuffer += textBefore;
        const content = this.sectionBuffer.trim();
        if (!this.skipFields.has(this.activeField)) {
          this.cb.onSectionComplete({ field: this.activeField, content });
        }
        this.completed.push(this.activeField);
      }

      this.activeField = field;
      this.sectionBuffer = "";
    }

    if (this.pendingBuffer.length > 0 && this.activeField !== null) {
      this.sectionBuffer += this.pendingBuffer;
    }
    this.pendingBuffer = "";
  }

  // ─── V2 drain (standalone / Unicode / discard / fail-closed) ─────────

  private drainV2(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE_V2_STREAM);
      if (!match || match.index === undefined) {
        const safeLen = Math.max(0, this.pendingBuffer.length - MARKER_MAX_LEN_V2);
        if (safeLen > 0) {
          if (this.discardingUntilKnown || this.v2Failed) {
            this.pendingBuffer = this.pendingBuffer.slice(safeLen);
          } else if (this.activeField !== null) {
            this.sectionBuffer += this.pendingBuffer.slice(0, safeLen);
            this.pendingBuffer = this.pendingBuffer.slice(safeLen);
          }
        }
        break;
      }

      const markerKey = match[2]!.trim().toLowerCase();
      const field = this.markers[markerKey];
      const textBefore = this.pendingBuffer.slice(0, match.index);
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
      if (this.pendingBuffer.startsWith("\r\n")) this.pendingBuffer = this.pendingBuffer.slice(2);
      else if (this.pendingBuffer.startsWith("\n")) this.pendingBuffer = this.pendingBuffer.slice(1);

      if (!field) {
        this.handleUnknownMarkerV2(textBefore);
        continue;
      }

      this.handleKnownMarkerV2(field, textBefore);
    }
  }

  private drainFinalV2(): void {
    while (true) {
      const match = this.pendingBuffer.match(MARKER_RE_V2_FINAL);
      if (!match || match.index === undefined) break;

      const markerKey = match[2]!.trim().toLowerCase();
      const field = this.markers[markerKey];
      const textBefore = this.pendingBuffer.slice(0, match.index);
      this.pendingBuffer = this.pendingBuffer.slice(match.index + match[0].length);
      if (this.pendingBuffer.startsWith("\r\n")) this.pendingBuffer = this.pendingBuffer.slice(2);
      else if (this.pendingBuffer.startsWith("\n")) this.pendingBuffer = this.pendingBuffer.slice(1);

      if (!field) {
        this.handleUnknownMarkerV2(textBefore);
        continue;
      }

      this.handleKnownMarkerV2(field, textBefore);
    }

    if (this.pendingBuffer.length > 0) {
      if (!this.discardingUntilKnown && !this.v2Failed && this.activeField !== null) {
        this.sectionBuffer += this.pendingBuffer;
      }
    }
    this.pendingBuffer = "";
  }

  private handleUnknownMarkerV2(textBefore: string): void {
    if (this.resumeMode) {
      // Strict V2 resume merging cannot retain an unknown standalone section.
      // Reject it before finishing the active buffer, otherwise a clean-looking
      // checkpoint could be published for a stream the merger must discard.
      this.v2Failed = true;
      this.discardingUntilKnown = true;
      this.activeField = null;
      this.sectionBuffer = "";
      return;
    }
    if (this.activeField !== null) {
      this.sectionBuffer += textBefore;
      this.finishActiveSectionV2();
    }
    this.discardingUntilKnown = true;
    this.activeField = null;
    this.sectionBuffer = "";
  }

  private handleKnownMarkerV2(field: EditableField, textBefore: string): void {
    if (
      this.activeField === null
      && this.resumedActiveField === null
      && this.resumeMode
      && !this.replayClosed
      && textBefore.trim().length > 0
    ) {
      // A resume whose durable prefix ends on a completed section must open
      // the next section (or replay the prefix) with a marker. Otherwise the
      // bytes are ambiguous continuation of immutable content. Fail before a
      // later valid marker can publish checkpoints for an invalid stream.
      this.v2Failed = true;
      this.discardingUntilKnown = true;
      this.sectionBuffer = "";
      return;
    }

    if (this.discardingUntilKnown) {
      this.discardingUntilKnown = false;
      if (!this.beginV2Section(field)) return;
      return;
    }

    if (this.activeField !== null) {
      const startsResumeReplay =
        this.activeField === this.resumedActiveField
        && !this.replayClosed
        && textBefore.trim().length === 0
        && (this.skipFields.has(field) || field === this.resumedActiveField);
      if (startsResumeReplay) {
        // The saved active buffer already exists durably. Do not re-emit it as
        // a partial checkpoint while switching into provider replay.
        this.activeField = null;
        this.sectionBuffer = "";
      } else {
        this.sectionBuffer += textBefore;
        this.finishActiveSectionV2();
      }
    }

    if (!this.beginV2Section(field)) return;
  }

  /**
   * Begin a V2 section.
   * - Resume replay of alreadyComplete (skipFields) is absorbed — no fail-closed.
   * - True duplicate / out-of-order known markers ⇒ fail-closed.
   */
  private beginV2Section(field: EditableField): boolean {
    if (this.v2Failed) {
      this.discardingUntilKnown = true;
      this.activeField = null;
      this.sectionBuffer = "";
      return false;
    }
    const idx = V2_SECTION_ORDER.indexOf(field);
    if (idx < 0) {
      this.v2Failed = true;
      this.discardingUntilKnown = true;
      this.activeField = null;
      this.sectionBuffer = "";
      return false;
    }

    if (this.skipFields.has(field)) {
      if (
        this.replayClosed
        || this.replayedSkipFields.has(field)
        || (this.lastReplayIndex >= 0 && idx <= this.lastReplayIndex)
      ) {
        this.v2Failed = true;
        this.discardingUntilKnown = true;
        this.activeField = null;
        this.sectionBuffer = "";
        return false;
      }
      this.replayedSkipFields.add(field);
      this.lastReplayIndex = idx;
      this.activeField = field;
      this.sectionBuffer = "";
      if (field === "storyFrame") this.emittedSemanticKeys.clear();
      return true;
    }

    // A provider may replay the prefill's active section marker (possibly
    // after replaying completed prefix markers) and regenerate that section
    // from its beginning. Accept this once; the final text merger replaces
    // the old active prefix with the replayed section.
    if (
      field === this.resumedActiveField
      && !this.replayClosed
      && !this.replayedResumedActive
      && idx === this.v2ExpectedIndex - 1
    ) {
      this.replayedResumedActive = true;
      this.replayClosed = true;
      this.activeReplayInProgress = true;
      this.activeField = field;
      this.sectionBuffer = "";
      return true;
    }

    this.replayClosed = true;
    if (this.completed.includes(field) || idx !== this.v2ExpectedIndex) {
      this.v2Failed = true;
      this.discardingUntilKnown = true;
      this.activeField = null;
      this.sectionBuffer = "";
      return false;
    }
    this.v2ExpectedIndex = idx + 1;
    this.activeField = field;
    this.sectionBuffer = "";
    if (field === "storyFrame") this.emittedSemanticKeys.clear();
    return true;
  }

  private finishActiveSectionV2(): void {
    const field = this.activeField;
    if (field === null) return;
    const rawContent = this.sectionBuffer;
    const content = this.sectionBuffer.trim();

    if (this.skipFields.has(field)) {
      const expected = this.replayCompletedContent[field];
      if (expected !== undefined && content !== expected) {
        this.v2Failed = true;
        this.activeField = null;
        this.sectionBuffer = "";
        return;
      }
    }

    if (
      this.activeReplayInProgress
      && field === this.resumedActiveField
      && !rawContent.startsWith(this.resumedActiveBuffer)
    ) {
      this.v2Failed = true;
      this.activeReplayInProgress = false;
      this.activeField = null;
      this.sectionBuffer = "";
      return;
    }

    if (!this.skipFields.has(field)) {
      const unchangedResumedPartial =
        field === this.resumedActiveField
        && content === this.resumedActiveBuffer;
      if (unchangedResumedPartial) {
        this.cb.onPartialUpdate(field, content, { force: true });
      } else if (this.v2Failed) {
        this.cb.onPartialUpdate(field, content, { force: true });
      } else if (field === "storyFrame") {
        this.emitNewSemanticCheckpoints(this.sectionBuffer);
        const ok = tryCompleteStoryFrameSection(content);
        if (ok.complete) {
          this.cb.onSectionComplete({ field, content: ok.canonical });
          this.completed.push(field);
        } else {
          this.cb.onPartialUpdate(field, content, { force: true });
        }
      } else if (field === "codexEntries") {
        const ok = tryCompleteCodexEntriesSection(content);
        if (ok.complete) {
          this.cb.onSectionComplete({ field, content: ok.canonical });
          this.completed.push(field);
        } else {
          this.cb.onPartialUpdate(field, content, { force: true });
        }
      } else {
        const ok = field === "volumeMap"
          ? tryCompleteVolumeMapSection(content)
          : tryCompletePendingHooksSection(content);
        if (ok.complete) {
          this.cb.onSectionComplete({ field, content: ok.canonical });
          this.completed.push(field);
        } else {
          this.cb.onPartialUpdate(field, content, { force: true });
        }
      }
    }
    // skipFields replay: absorb only — do not re-push (unique/canonical).

    this.activeField = null;
    this.sectionBuffer = "";
    this.activeReplayInProgress = false;
  }

  private emitNewSemanticCheckpoints(scan: string): void {
    if (!this.cb.onSemanticCheckpoint) return;
    const found = extractCompletedStoryFrameFields(scan);
    const cleanSectionBuffer = trimStoryFrameToCleanPartial(scan);
    for (const item of found) {
      const key = `${item.target.cardId}:${item.target.field}`;
      if (this.emittedSemanticKeys.has(key)) continue;
      this.emittedSemanticKeys.add(key);
      this.cb.onSemanticCheckpoint({
        field: "storyFrame",
        target: item.target,
        value: item.value,
        sectionBuffer: cleanSectionBuffer,
      });
    }
  }

  private seedSemanticKeys(scan: string): void {
    for (const item of extractCompletedStoryFrameFields(scan)) {
      this.emittedSemanticKeys.add(`${item.target.cardId}:${item.target.field}`);
    }
  }
}
