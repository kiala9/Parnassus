/**
 * muses_* tools registered into OpenCode's `tool` map.
 *
 * Each tool is one Pipeline stage. The host agent (Claude / GPT / etc.)
 * calls them in sequence; between calls, the user has the chance to
 * inspect outputs and decide whether to advance. Approval gates for
 * state-mutating actions use OpenCode's `ctx.ask()` — no custom UI.
 *
 * The cross-tool state cache lives in BookSession (session-store.ts),
 * indexed by bookId. Tools can call each other in sequence because the
 * Pipeline state machine in writing-core enforces the legal transition
 * order — out-of-order calls throw.
 */

import { tool, type ToolContext, type ToolDefinition } from "@opencode-ai/plugin/tool";
import type { PluginInput } from "@opencode-ai/plugin";

/** SDK client type, extracted via PluginInput so we don't need a direct dep
 *  on @opencode-ai/sdk. */
type OpencodeClient = PluginInput["client"];
import type {
  AuditReport,
  ChapterSummary,
  ChapterTag,
  StatePatchProposal,
} from "@muses/writing-contracts";
import { partitionIssues } from "@muses/writing-contracts";
import type {
  ArchitectOutput,
  ComposerOutput,
  ExtractorOutput,
  PlannerOutput,
  ReviserOutput,
  WriterOutput,
} from "@muses/writing-agents";
import { REVISE_MODES } from "@muses/writing-agents";
import type { MusesPluginConfig } from "../config/schema.js";
import type { LLMClient } from "@muses/writing-core";
import type { BookSession, SessionStore } from "../session/session-store.js";
import { createArchiveTools } from "./archive-tools.js";

export interface MusesToolsDeps {
  readonly sessionStore: SessionStore;
  readonly llmProvider: LLMClient;
  readonly config: MusesPluginConfig;
  /**
   * Book directory — passed through to SessionStore so per-chapter
   * snapshots persist under `<bookDir>/.swarm/chapters/NNNN/`. Omitted
   * by tests that want pure in-memory behavior.
   */
  readonly bookDir?: string;
  /**
   * OpenCode SDK client. Captured from `PluginInput.client` at plugin
   * init time. Used by `muses_test_spawn` (SPIKE / task #26) to call
   * `session.create + session.prompt`. Optional so the smoke test can
   * skip wiring it up.
   */
  readonly opencodeClient?: OpencodeClient;
}

export type MusesToolName =
  | "muses_create_book"
  | "muses_approve_book_bible"
  | "muses_reject_book_bible"
  | "muses_begin_chapter"
  | "muses_skip_planning"
  | "muses_import_chapter"
  | "muses_audit_only"
  | "muses_plan"
  | "muses_approve_plan"
  | "muses_reject_plan"
  | "muses_compose"
  | "muses_write"
  | "muses_edit_draft"
  | "muses_extract"
  | "muses_reconcile"
  | "muses_audit"
  | "muses_revise"
  | "muses_approve"
  | "muses_reject"
  | "muses_rewind"
  | "muses_consolidate"
  | "muses_approve_consolidation"
  | "muses_reject_consolidation"
  | "muses_list_archives"
  | "muses_show_archive"
  | "muses_status"
  | "muses_test_spawn";

export type MusesTools = Record<MusesToolName, ToolDefinition>;

export function createMusesTools(deps: MusesToolsDeps): MusesTools {
  const { sessionStore, llmProvider, config, bookDir, opencodeClient } = deps;

  function bookSession(): BookSession {
    return sessionStore.getOrCreate({
      bookId: config.bookId,
      routerConfig: config.routing!,
      llmProvider,
      ...(bookDir !== undefined ? { bookDir } : {}),
      ...(config.styleBaselineSize !== undefined
        ? { styleBaselineSize: config.styleBaselineSize }
        : {}),
    });
  }

  // -------------------------------------------------------------------------

  const muses_create_book = tool({
    description:
      "Invoke the Architect (Calliope) to produce the 5-section book foundation: story_frame / volume_map / roles / book_rules / pending_hooks. **Proposal pattern** — outputs a StatePatchProposal that the user must explicitly approve via muses_approve_book_bible. Refuses if the book already has a bible (use muses_rewind back to a blank snapshot first if you really want to re-architect). Refuses mid-chapter — must be at idle/completed.",
    args: {
      bookTitle: tool.schema
        .string()
        .min(1)
        .describe("Working title for the book."),
      genre: tool.schema
        .string()
        .min(1)
        .describe(
          "Genre tag — e.g. '玄幻', '都市', '仙侠', '历史穿越'. The Architect uses this to pick rule lists.",
        ),
      platform: tool.schema
        .string()
        .min(1)
        .describe("Distribution platform (e.g. '起点', '番茄', '七猫')."),
      targetChapters: tool.schema
        .number()
        .int()
        .positive()
        .describe("Planned total chapter count for the whole book."),
      chapterWordCount: tool.schema
        .number()
        .int()
        .positive()
        .describe("Target word count per chapter."),
      brief: tool.schema
        .string()
        .optional()
        .describe(
          "Free-form creative brief: setting, tone, MC archetype, what the user wants to read about. The Architect leans on this heavily.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      const proposal = await session.pipeline.createBook({
        bookTitle: args.bookTitle,
        genre: args.genre,
        platform: args.platform,
        targetChapters: args.targetChapters,
        chapterWordCount: args.chapterWordCount,
        ...(args.brief ? { brief: args.brief } : {}),
      });
      session.cache.bookBible = proposal;

      const delta = proposal.jsonDelta;
      const seededHookCount = delta.hookOps?.upsert.length ?? 0;
      return {
        title: `Book bible proposal — ${args.bookTitle}`,
        output: [
          `**Proposal**: ${proposal.proposalId}`,
          `**Generated by**: ${proposal.generatedBy.agent}@${proposal.generatedBy.agentVersion} via ${proposal.generatedBy.model}`,
          `**Seeded hooks**: ${seededHookCount}`,
          ``,
          `## Rationale`,
          ``,
          proposal.rationale,
          ``,
          `## Story frame (preview)`,
          ``,
          (delta.bookBiblePatch?.storyFrame ?? "").slice(0, 600),
          ``,
          `## Volume map (preview)`,
          ``,
          (delta.bookBiblePatch?.volumeMap ?? "").slice(0, 400),
          ``,
          `## Roles (preview)`,
          ``,
          (delta.bookBiblePatch?.roles ?? "").slice(0, 400),
          ``,
          `## book_rules`,
          ``,
          "```yaml",
          (delta.bookBiblePatch?.bookRules ?? "").trim(),
          "```",
          ``,
          `---`,
          `**Book bible is NOT yet applied.** Show the user the proposal.`,
          `- Approve → call \`muses_approve_book_bible\`. The 4 prose sections land in state.bookBible and the seeded hooks land in state.hooks.`,
          `- Reject → call \`muses_reject_book_bible\` with a reason and rerun \`muses_create_book\` with a tweaked brief.`,
        ].join("\n"),
        metadata: {
          proposalId: proposal.proposalId,
          bookTitle: args.bookTitle,
          seededHookCount,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_approve_book_bible = tool({
    description:
      "Apply the pending book bible proposal. **Triggers an OpenCode permission prompt (ctx.ask)** — book creation is the most consequential state mutation in the system, so the user must explicitly approve. After this lands, the chapter loop (muses_begin_chapter → muses_plan → …) is usable.",
    args: {
      note: tool.schema.string().optional().describe("Optional audit note."),
    },
    async execute(args, ctx: ToolContext) {
      const session = bookSession();
      const proposal = session.cache.bookBible;
      if (!proposal) {
        throw new Error(
          "muses_approve_book_bible: no pending book bible. Run muses_create_book first.",
        );
      }
      await ctx.ask({
        permission: "muses.state-mutation",
        patterns: [`book:${config.bookId}:create-book`],
        always: [],
        metadata: {
          proposalId: proposal.proposalId,
          rationale: proposal.rationale,
          diffSummary: proposal.diffView.line.slice(0, 800),
        },
      });
      const newState = session.pipeline.approveBookBible(args.note ?? "user");
      delete session.cache.bookBible;
      delete session.cache.architect;
      return {
        title: `Book bible applied (${proposal.proposalId})`,
        output: [
          `✓ Book bible applied.`,
          `✓ ${newState.hooks.length} seed hook(s) now in state.`,
          `✓ Story frame / volume map / roles / book_rules persisted.`,
          ``,
          `Next: call \`muses_begin_chapter\` with chapter=1 to start the first chapter.`,
        ].join("\n"),
        metadata: {
          proposalId: proposal.proposalId,
          seededHookCount: newState.hooks.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_reject_book_bible = tool({
    description:
      "Reject the pending book bible. State stays blank, so the user can call muses_create_book again with a different brief.",
    args: {
      reason: tool.schema
        .string()
        .min(1)
        .describe("Why the user is rejecting (recorded in audit trail)."),
    },
    async execute(args) {
      const session = bookSession();
      const pending = session.cache.bookBible;
      if (!pending) {
        throw new Error(
          "muses_reject_book_bible: no pending book bible.",
        );
      }
      const id = pending.proposalId;
      session.pipeline.rejectBookBible(args.reason, "user");
      delete session.cache.bookBible;
      delete session.cache.architect;
      return `Book bible ${id} rejected (${args.reason}). State remains blank — call muses_create_book again with a tweaked brief.`;
    },
  });

  // -------------------------------------------------------------------------

  const muses_begin_chapter = tool({
    description:
      "Begin a new chapter cycle. MUST be called before muses_plan for each chapter. Resets the pipeline's per-chapter cache. After this returns, call muses_plan next.",
    args: {
      chapter: tool.schema
        .number()
        .int()
        .positive()
        .describe("Chapter number (1-indexed)."),
      chapterTag: tool.schema
        .enum([
          "opening",
          "buildup",
          "climax",
          "aftermath",
          "transit",
          "filler",
        ])
        .optional()
        .describe(
          "Semantic tag used by the router to pick a different model for high-stakes chapters (e.g. 'climax' → opus). Optional.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      session.pipeline.beginChapter(
        args.chapter,
        args.chapterTag as ChapterTag | undefined,
      );
      session.cache = {};
      return `Chapter ${args.chapter} cycle started${args.chapterTag ? ` (tag: ${args.chapterTag})` : ""}. Next call: muses_plan.`;
    },
  });

  // -------------------------------------------------------------------------
  // Alternate entry points (Subproject B) — skip planning / import chapter /
  // audit-only. These bypass parts of the canonical chain. **CRITICAL**: the
  // user takes responsibility for the inputs they hand in.
  // -------------------------------------------------------------------------

  const muses_skip_planning = tool({
    description:
      "**CRITICAL: skips the LLM Planner — the user takes responsibility for the memo correctness.** Wraps a user-supplied chapter memo into the cache and advances the pipeline to `awaiting_compose`, so muses_compose can pick it up next. Use this when the user already has a memo (hand-written, brought from another tool, or recycled from a previous attempt). The supplied memo must be markdown — frontmatter is optional. Refuses if the pipeline is mid-chapter; only allowed at idle/completed/failed.",
    args: {
      chapter: tool.schema
        .number()
        .int()
        .positive()
        .describe("Chapter number (1-indexed)."),
      memo: tool.schema
        .string()
        .min(1)
        .describe(
          "The chapter memo body in markdown. Will be passed to Composer/Writer as `plan.body`. Frontmatter fields (goal/threadRefs/etc.) default to empty if not supplied separately.",
        ),
      goal: tool.schema
        .string()
        .optional()
        .describe(
          "Optional one-line goal for the chapter. If omitted, defaults to '(user-supplied memo)'. Surfaces in muses_status and routing.",
        ),
      isGoldenOpening: tool.schema
        .boolean()
        .optional()
        .describe("True for chapters 1-3 (carries the Golden Opening flag downstream)."),
      threadRefs: tool.schema
        .array(tool.schema.string().min(1))
        .optional()
        .describe(
          "Optional list of hook ids the memo touches (e.g. ['H001','H007']). Composer uses this to scope hook visibility.",
        ),
      chapterTag: tool.schema
        .enum([
          "opening",
          "buildup",
          "climax",
          "aftermath",
          "transit",
          "filler",
        ])
        .optional()
        .describe(
          "Semantic tag forwarded to the router (mirrors muses_begin_chapter). Optional.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      // Wrap the user memo into a minimal PlannerOutput so Composer can
      // consume it just like a real Planner result. **Must populate the cache
      // BEFORE the Pipeline transition** so a subsequent muses_compose call
      // (which checks `session.cache.plan`) finds it.
      const planLike: PlannerOutput = {
        frontmatter: {
          chapter: args.chapter,
          goal: args.goal ?? "(user-supplied memo)",
          isGoldenOpening: args.isGoldenOpening ?? false,
          ...(args.chapterTag !== undefined ? { chapterTag: args.chapterTag } : {}),
          threadRefs: args.threadRefs ?? [],
        },
        body: args.memo,
        rawResponse: args.memo,
      };
      session.cache = { plan: planLike };
      session.pipeline.skipPlanning(
        args.chapter,
        args.chapterTag as ChapterTag | undefined,
      );

      return {
        title: `Skipped planner — chapter ${args.chapter}`,
        output: [
          `**Planner step skipped.** User memo cached as \`session.cache.plan\`.`,
          `**Chapter**: ${args.chapter}${args.chapterTag ? ` (tag: ${args.chapterTag})` : ""}`,
          `**Goal**: ${planLike.frontmatter.goal}`,
          `**threadRefs**: ${planLike.frontmatter.threadRefs.join(", ") || "(none)"}`,
          ``,
          `## Memo body (preview, first 400 chars)`,
          ``,
          args.memo.slice(0, 400),
          args.memo.length > 400 ? `\n... [省略 ${args.memo.length - 400} 字] ...` : "",
          ``,
          `---`,
          `**Pipeline phase**: \`awaiting_compose\`. Next call: \`muses_compose\`.`,
          `*Reminder: the LLM Planner was skipped — the user is responsible for the memo's correctness, threadRefs accuracy, and 7-section coverage.*`,
        ].join("\n"),
        metadata: {
          chapter: args.chapter,
          goal: planLike.frontmatter.goal,
          threadRefsCount: planLike.frontmatter.threadRefs.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_import_chapter = tool({
    description:
      "**CRITICAL: skips Planner + Composer + Writer — the user takes responsibility for the prose.** Imports a fully-written chapter directly into the pipeline. Advances to `awaiting_review` with the prose stored as the chapter draft. From there the user can run muses_extract → muses_reconcile → muses_audit normally, OR jump straight to muses_audit_only for QA without state mutation. If a memo is supplied it gets cached too (so muses_audit / muses_revise have memo context); otherwise the audit may degrade gracefully on missing memo references. Refuses if the pipeline is mid-chapter; only allowed at idle/completed/failed.",
    args: {
      chapter: tool.schema
        .number()
        .int()
        .positive()
        .describe("Chapter number (1-indexed)."),
      text: tool.schema
        .string()
        .min(1)
        .describe("Full chapter prose. Will be stored as `latestChapterText` and used by Extractor / Auditor / Reviser as if Writer had just produced it."),
      memo: tool.schema
        .string()
        .optional()
        .describe(
          "Optional accompanying chapter memo (markdown). If supplied, wraps it into a minimal PlannerOutput and caches it as `session.cache.plan` so downstream audit/revise have memo context. If omitted, those stages may degrade.",
        ),
      goal: tool.schema
        .string()
        .optional()
        .describe("Optional one-line goal (only used if memo is supplied)."),
      isGoldenOpening: tool.schema
        .boolean()
        .optional()
        .describe("True for chapters 1-3 (only used if memo is supplied)."),
      threadRefs: tool.schema
        .array(tool.schema.string().min(1))
        .optional()
        .describe("Optional list of hook ids the chapter touches (only used if memo is supplied)."),
      chapterTag: tool.schema
        .enum([
          "opening",
          "buildup",
          "climax",
          "aftermath",
          "transit",
          "filler",
        ])
        .optional()
        .describe("Semantic tag forwarded to the router. Optional."),
    },
    async execute(args) {
      const session = bookSession();
      // Build cache state BEFORE the pipeline transition so anything that
      // reads `session.cache.plan` immediately afterward (e.g. muses_audit
      // precondition or downstream tools) finds it.
      const newCache: typeof session.cache = {};
      if (args.memo !== undefined) {
        const planLike: PlannerOutput = {
          frontmatter: {
            chapter: args.chapter,
            goal: args.goal ?? "(user-supplied memo)",
            isGoldenOpening: args.isGoldenOpening ?? false,
            ...(args.chapterTag !== undefined ? { chapterTag: args.chapterTag } : {}),
            threadRefs: args.threadRefs ?? [],
          },
          body: args.memo,
          rawResponse: args.memo,
        };
        newCache.plan = planLike;
      }
      // Also seed cache.write so muses_audit / muses_revise can find the
      // chapter prose without re-running the Writer (they look at cache.write).
      newCache.write = {
        chapterTitle: `第 ${args.chapter} 章`,
        chapterText: args.text,
        rawResponse: args.text,
      };
      session.cache = newCache;

      session.pipeline.importChapter({
        chapter: args.chapter,
        text: args.text,
        ...(args.chapterTag !== undefined ? { tag: args.chapterTag as ChapterTag } : {}),
      });

      const wordCount = args.text.length;
      const memoBlock = args.memo
        ? `**Memo cached**: ${args.memo.length} chars (downstream audit/revise will have memo context).`
        : `**No memo supplied** — muses_audit / muses_revise may degrade without memo context. Re-supply via another muses_skip_planning if needed before running them.`;

      return {
        title: `Imported chapter ${args.chapter} (${wordCount} chars)`,
        output: [
          `**Planner + Composer + Writer skipped.** User-written prose cached as \`session.cache.write\`.`,
          `**Chapter**: ${args.chapter}${args.chapterTag ? ` (tag: ${args.chapterTag})` : ""}`,
          `**Char count (zh)**: ${wordCount}`,
          memoBlock,
          ``,
          `## Prose preview (first 400 chars)`,
          ``,
          args.text.slice(0, 400),
          wordCount > 400 ? `\n... [省略 ${wordCount - 400} 字] ...` : "",
          ``,
          `---`,
          `**Pipeline phase**: \`awaiting_review\`. From here the user can:`,
          `- Run \`muses_extract\` → \`muses_reconcile\` → \`muses_audit\` → \`muses_approve\` to fold the chapter into state (canonical path).`,
          `- Or run \`muses_audit_only\` to QA the prose WITHOUT state mutation (skips extract + reconcile).`,
          `*Reminder: the Planner / Composer / Writer were skipped — the user is responsible for the prose quality, plot fidelity, and continuity.*`,
        ].join("\n"),
        metadata: {
          chapter: args.chapter,
          wordCount,
          hasMemo: args.memo !== undefined,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_audit_only = tool({
    description:
      "Run audit on the current draft WITHOUT extracting + reconciling. Transitions `awaiting_review` → `awaiting_audit` directly. Use this for QA on a draft you don't want to fold into state (e.g. evaluating an imported chapter, or sanity-checking a Writer output before deciding whether to keep it). **IMPORTANT side-effect**: after the subsequent muses_audit completes, the pipeline lands at `awaiting_decisions` with NO pending proposal — so muses_approve will refuse. Only muses_revise (to fix issues), muses_write (to rewrite), and muses_reject (to throw the draft away) are valid next actions. Precondition: the pipeline must be at `awaiting_review`.",
    args: {},
    async execute() {
      const session = bookSession();
      session.pipeline.auditOnly();
      return {
        title: `Audit-only mode — ch.${session.pipeline.chapter()}`,
        output: [
          `**Pipeline phase**: \`awaiting_audit\`. Extract + reconcile were skipped — no state proposal will be produced for this draft.`,
          ``,
          `## Next steps`,
          ``,
          `1. Call \`muses_audit\` to produce the AuditReport (the auditor still runs the LLM).`,
          `2. After the audit, the pipeline lands at \`awaiting_decisions\`. Because no proposal exists, **\`muses_approve\` will refuse** — the user can only:`,
          `   - \`muses_revise\` to spot-fix / polish / rework the draft against audit issues`,
          `   - \`muses_write\` to rewrite (returns to awaiting_review for a new audit cycle)`,
          `   - \`muses_reject\` to throw the draft away (lands at \`failed\`)`,
          ``,
          `*If you later decide to apply the draft to state after all, you'll need to run \`muses_extract\` → \`muses_reconcile\` from \`awaiting_review\` BEFORE calling muses_audit_only — there's no path back from this branch to creating a proposal for the same draft.*`,
        ].join("\n"),
        metadata: {
          chapter: session.pipeline.chapter(),
          phase: session.pipeline.phase(),
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_plan = tool({
    description:
      "Run the Planner agent to produce a chapter_memo (YAML frontmatter + 7-section markdown). **Subproject E**: after this returns the pipeline halts at `awaiting_plan_review` — SHOW THE MEMO TO THE USER and call `muses_approve_plan` only after they explicitly approve. If the user wants a different angle, call `muses_plan` again to re-roll; if they want to reject outright, call `muses_reject_plan`. The composer/writer cannot run until the memo is approved.",
    args: {
      isGoldenOpening: tool.schema
        .boolean()
        .optional()
        .describe("True for chapters 1-3 (triggers Golden Opening rules)."),
      userContext: tool.schema
        .string()
        .optional()
        .describe(
          "User's specific instruction for this chapter (overrides outline). E.g. '本章重点写师徒矛盾'.",
        ),
      previousChapterExcerpt: tool.schema
        .string()
        .optional()
        .describe(
          "Last screen of previous chapter (~500 chars) for transition continuity.",
        ),
      arcFocus: tool.schema
        .string()
        .optional()
        .describe("What the current volume's arc is pushing toward."),
      recentSummaries: tool.schema
        .string()
        .optional()
        .describe("Rendered table of last 3 chapter summaries."),
    },
    async execute(args, ctx) {
      const session = bookSession();
      const result = (await session.pipeline.plan({
        chapterNumber: session.pipeline.chapter(),
        ...(args.isGoldenOpening !== undefined
          ? { isGoldenOpening: args.isGoldenOpening }
          : {}),
        ...(args.userContext ? { userContext: args.userContext } : {}),
        ...(args.previousChapterExcerpt
          ? { previousChapterExcerpt: args.previousChapterExcerpt }
          : {}),
        ...(args.arcFocus ? { arcFocus: args.arcFocus } : {}),
        ...(args.recentSummaries
          ? { recentSummaries: args.recentSummaries }
          : {}),
      })) as PlannerOutput;
      session.cache.plan = result;

      ctx.metadata({
        title: `Planner — ch.${result.frontmatter.chapter}`,
        metadata: {
          goal: result.frontmatter.goal,
          chapterTag: result.frontmatter.chapterTag,
          threadRefs: result.frontmatter.threadRefs,
        },
      });

      return {
        title: `Planner output — chapter ${result.frontmatter.chapter}`,
        output: [
          `**目标**：${result.frontmatter.goal}`,
          `**chapterTag**：${result.frontmatter.chapterTag ?? "(unset)"}`,
          `**threadRefs**：${result.frontmatter.threadRefs.join(", ") || "(none)"}`,
          ``,
          `## Memo body`,
          ``,
          result.body,
          ``,
          `---`,
          `**Pipeline phase**: \`awaiting_plan_review\` (Subproject E). The memo is NOT yet locked in.`,
          `**Next step**: Show this memo to the user.`,
          `- Approve → call \`muses_approve_plan\` (triggers ctx.ask). Then \`muses_compose\`.`,
          `- Re-roll → call \`muses_plan\` again with tweaked args (overwrites the cached memo).`,
          `- Reject outright → call \`muses_reject_plan\` with a reason.`,
        ].join("\n"),
        metadata: {
          chapter: result.frontmatter.chapter,
          goal: result.frontmatter.goal,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_approve_plan = tool({
    description:
      "Approve the pending planner memo (Subproject E). **Triggers a ctx.ask permission prompt** — the planner memo is the structural intent of the chapter, so the user must explicitly confirm before composer/writer run. Pre: phase === awaiting_plan_review (set by muses_plan / muses_skip_planning lands directly at awaiting_compose so it doesn't need approval). After this returns, call muses_compose.",
    args: {},
    async execute(_args, ctx: ToolContext) {
      const session = bookSession();
      if (session.pipeline.phase() !== "awaiting_plan_review") {
        throw new Error(
          `muses_approve_plan: phase is ${session.pipeline.phase()}, expected awaiting_plan_review. Run muses_plan first (muses_skip_planning lands directly at awaiting_compose and does not need approval).`,
        );
      }
      const memo = session.pipeline.pendingPlanMemoView() as
        | PlannerOutput
        | undefined;
      await ctx.ask({
        permission: "muses.plan-approval",
        patterns: [
          `book:${config.bookId}:chapter:${session.pipeline.chapter()}:approve-plan`,
        ],
        always: [],
        metadata: {
          chapter: session.pipeline.chapter(),
          goal: memo?.frontmatter.goal,
          threadRefs: memo?.frontmatter.threadRefs,
          memoPreview: memo?.body?.slice(0, 400) ?? "",
        },
      });
      session.pipeline.approvePlanMemo("user");
      return {
        title: `Plan memo approved — ch.${session.pipeline.chapter()}`,
        output: [
          `Planner memo for chapter ${session.pipeline.chapter()} approved.`,
          ``,
          `**Pipeline phase**: \`${session.pipeline.phase()}\`. Next call: \`muses_compose\`.`,
        ].join("\n"),
        metadata: {
          chapter: session.pipeline.chapter(),
          phase: session.pipeline.phase(),
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_reject_plan = tool({
    description:
      "Reject the pending planner memo (Subproject E). The memo is archived to .swarm/archive/rejected/ (inspectable via muses_list_archives / muses_show_archive) and the pipeline transitions to `failed`. Next: call muses_begin_chapter to retry from scratch (which re-rolls the Planner), or muses_skip_planning to bypass the LLM Planner with a hand-written memo. **No ctx.ask** — rejection is non-destructive (memo lives in the archive). Pre: phase === awaiting_plan_review.",
    args: {
      reason: tool.schema
        .string()
        .min(1)
        .describe(
          "Why the user is rejecting the memo. Recorded in the archive payload so a future grep through .swarm/archive/ can recover the rationale.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      if (session.pipeline.phase() !== "awaiting_plan_review") {
        throw new Error(
          `muses_reject_plan: phase is ${session.pipeline.phase()}, expected awaiting_plan_review. Run muses_plan first.`,
        );
      }
      const chapter = session.pipeline.chapter();
      session.pipeline.rejectPlanMemo(args.reason, "user");
      // Wipe the cached plan so a fresh muses_begin_chapter + muses_plan
      // cycle doesn't pick up a stale memo.
      delete session.cache.plan;
      return {
        title: `Plan memo rejected — ch.${chapter}`,
        output: [
          `Planner memo for chapter ${chapter} rejected.`,
          `**Reason**: ${args.reason}`,
          ``,
          `**Pipeline phase**: \`${session.pipeline.phase()}\`. The memo has been archived under \`.swarm/archive/rejected/chapter-proposal/plan-memo-${chapter}\`.`,
          ``,
          `**Next step**: choose how to retry —`,
          `- \`muses_begin_chapter\` then \`muses_plan\` to re-run the LLM Planner with adjusted args.`,
          `- \`muses_skip_planning\` to provide a hand-written memo and bypass the Planner entirely.`,
          ``,
          `Use \`muses_list_archives\` to inspect rejected memos later.`,
        ].join("\n"),
        metadata: {
          chapter,
          phase: session.pipeline.phase(),
          reason: args.reason,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_compose = tool({
    description:
      "Run the Composer (no LLM call — pure data assembly) to build the contextPackage and ruleStack for the Writer. Reuses the most recent muses_plan output. **Subproject E**: requires the user to have approved the planner memo via muses_approve_plan first (phase === awaiting_compose). **Subproject G**: when a style baseline is frozen, the composer also injects style-spec rules + few-shot anchors from recent committed chapters so the Writer keeps voice consistent across multi-model routing. After this returns, call muses_write next.",
    args: {
      recentChapterCount: tool.schema
        .number()
        .int()
        .positive()
        .optional()
        .describe("How many recent summaries to include (default 5)."),
      styleAnchorCount: tool.schema
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe(
          "How many recent committed chapters to use as few-shot style anchors (Subproject G-3). Default 2. Pass 0 to disable anchoring this call.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      if (!session.cache.plan) {
        throw new Error(
          "muses_compose: no cached planner output. Call muses_plan first.",
        );
      }
      const result = (await session.pipeline.compose({
        plan: session.cache.plan,
        runtimeState: session.pipeline.runtimeState(),
        ...(args.recentChapterCount !== undefined
          ? { recentChapterCount: args.recentChapterCount }
          : {}),
        ...(args.styleAnchorCount !== undefined
          ? { styleAnchorCount: args.styleAnchorCount }
          : {}),
      })) as ComposerOutput;
      session.cache.compose = result;

      const pkg = result.contextPackage;
      const styleSpecCount = result.ruleStack.styleSpec.length;
      const anchorCount = result.styleAnchors.length;
      const anchorChapters = result.styleAnchors
        .map((a) => `第 ${a.chapter} 章`)
        .join("、");
      return {
        title: `Composer — chapter ${session.pipeline.chapter()}`,
        output: [
          `**已选近期摘要**：${pkg.recentSummaries.length} 条`,
          `**相关伏笔**：${pkg.relevantHooks.length} 条 (${pkg.relevantHooks
            .map((h) => h.id)
            .join(", ") || "—"})`,
          `**相关角色**：${pkg.relevantCharacters
            .map((c) => c.name)
            .join("、") || "—"}`,
          ``,
          `**规则栈**：${result.ruleStack.hard.length} 硬护栏 / ${result.ruleStack.soft.length} 软约束 / ${result.ruleStack.diagnostic.length} 诊断规则`,
          `**风格约束**：${
            styleSpecCount > 0
              ? `${styleSpecCount} 条（来自 baseline）`
              : "未启用（baseline 尚未冻结）"
          }`,
          `**前文锚定**：${
            anchorCount > 0
              ? `${anchorCount} 段（${anchorChapters}）`
              : "未启用（无已提交章节）"
          }`,
          ``,
          `---`,
          `**Next step**: Call \`muses_write\` to draft the chapter prose.`,
        ].join("\n"),
        metadata: {
          summaryCount: pkg.recentSummaries.length,
          hookCount: pkg.relevantHooks.length,
          characterCount: pkg.relevantCharacters.length,
          styleSpecCount,
          styleAnchorCount: anchorCount,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_write = tool({
    description:
      "Run the Writer to draft the chapter prose. Returns the chapter title + word count + the first ~500 chars. **The Writer stops immediately after producing the draft — no automatic settler / observer / normalizer.** SHOW THE FULL DRAFT TO THE USER and wait for their decision before calling muses_extract.",
    args: {
      targetWords: tool.schema
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "Target chapter length in characters/words. Defaults to the plugin config's chapterWordCount.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      if (!session.cache.compose || !session.cache.plan) {
        throw new Error(
          "muses_write: missing compose or plan in cache. Run muses_compose first.",
        );
      }
      const targetWords = args.targetWords ?? config.chapterWordCount;
      const result = (await session.pipeline.write({
        context: session.cache.compose,
        memo: session.cache.plan.body,
        targetWords,
      })) as WriterOutput;
      session.cache.write = result;
      delete session.cache.extract;
      delete session.cache.proposal;
      delete session.cache.audit;
      delete session.cache.revise;

      const wordCount = result.chapterText.length; // zh char count
      const preview = result.chapterText.slice(0, 500);

      return {
        title: `Writer draft — ch.${session.pipeline.chapter()} "${result.chapterTitle}"`,
        output: [
          `**章节标题**：${result.chapterTitle}`,
          `**字数（zh chars）**：${wordCount} / 目标 ${targetWords}`,
          ``,
          `## 正文预览（前 500 字）`,
          ``,
          preview,
          wordCount > 500 ? `\n... [省略 ${wordCount - 500} 字] ...` : "",
          ``,
          `---`,
          `**Pipeline phase**: \`awaiting_review\`. Writer has stopped. NO state changes have been made yet.`,
          `**Next step**: Show the full draft to the user. Only if they explicitly approve, call \`muses_extract\` to begin state reconciliation. If they want changes, ask the user what to revise and re-call \`muses_write\` (or back up to muses_plan).`,
        ].join("\n"),
        metadata: {
          chapterTitle: result.chapterTitle,
          wordCount,
          chapter: session.pipeline.chapter(),
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Subproject C — muses_edit_draft (manual chapter text edit, no LLM call).
  // -------------------------------------------------------------------------

  const muses_edit_draft = tool({
    description:
      "Replace the current chapter draft with user-provided text. **No LLM call.** Use this when the user has manually rewritten a section themselves (or pasted in a fresh draft) and wants the pipeline to operate on that text from here on. Available at `awaiting_review` (i.e. after `muses_write` or `muses_import_chapter`). The edited text becomes the new draft; subsequent `muses_audit` / `muses_extract` / `muses_revise` operate on it. **Style baseline freeze is suppressed for user-edited chapters** to avoid polluting the AI-style fingerprint. Emits a `proposal.lifecycle:edited` event into the audit trail.",
    args: {
      newText: tool.schema
        .string()
        .min(1)
        .describe(
          "Full replacement chapter text. Must be non-empty (whitespace-only is rejected). The entire current draft is replaced — no diff merging.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      session.pipeline.editDraft({ newText: args.newText });

      // Keep the adapter cache in sync so downstream tools that read
      // `session.cache.write` see the edited text — exactly the same
      // invariant muses_revise maintains.
      const existing = session.cache.write;
      if (existing) {
        session.cache.write = { ...existing, chapterText: args.newText };
      } else {
        session.cache.write = {
          chapterTitle: `(user-edited) 第 ${session.pipeline.chapter()} 章`,
          chapterText: args.newText,
          rawResponse: args.newText,
        };
      }
      // Invalidate downstream cached artifacts — they were computed against
      // the old draft. The user must re-run extract/reconcile/audit.
      delete session.cache.extract;
      delete session.cache.proposal;
      delete session.cache.audit;
      delete session.cache.revise;

      const length = args.newText.length;
      return {
        title: `Draft replaced — chapter ${session.pipeline.chapter()}`,
        output: [
          `**User-edited draft saved** (${length} chars). No LLM was called.`,
          ``,
          `Pipeline phase remains \`awaiting_review\`. From here you can:`,
          `- \`muses_audit\` (or \`muses_audit_only\`) to QA the edit.`,
          `- \`muses_extract\` → \`muses_reconcile\` → \`muses_audit\` → \`muses_approve\` to fold it into state.`,
          ``,
          `*Style baseline freeze is suppressed for this chapter — the AI-style fingerprint won't be polluted by the manual prose.*`,
        ].join("\n"),
        metadata: {
          wordCount: length,
          chapter: session.pipeline.chapter(),
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_extract = tool({
    description:
      "Run the Extractor (LLM call) to over-extract candidate facts from the chapter prose. Output is consumed by muses_reconcile next. Read-only — does not mutate any state.",
    args: {},
    async execute() {
      const session = bookSession();
      if (!session.cache.write) {
        throw new Error("muses_extract: no cached writer output.");
      }
      const result = (await session.pipeline.extract({
        chapterNumber: session.pipeline.chapter(),
        chapterTitle: session.cache.write.chapterTitle,
        chapterText: session.cache.write.chapterText,
      })) as ExtractorOutput;
      session.cache.extract = result;

      return {
        title: `Extractor candidate pool — ch.${session.pipeline.chapter()}`,
        output: [
          `提取到的事实候选数：`,
          `- 角色行为：${result.characterActions.length}`,
          `- 位置变化：${result.locationChanges.length}`,
          `- 资源变化：${result.resourceChanges.length}`,
          `- 关系变化：${result.relationshipChanges.length}`,
          `- 情绪变化：${result.emotionChanges.length}`,
          `- 信息流动：${result.informationFlow.length}`,
          `- 剧情线索：${result.plotThreadActivity.length}`,
          `- 时间标记：${result.timeMarkers.length}`,
          `- 身体状态：${result.physicalState.length}`,
          ``,
          `---`,
          `**Next step**: Call \`muses_reconcile\` to fold these candidates into a state-patch proposal (still no state mutation).`,
        ].join("\n"),
        metadata: {
          chapter: result.chapter,
          candidateCount:
            result.characterActions.length +
            result.locationChanges.length +
            result.resourceChanges.length +
            result.relationshipChanges.length +
            result.emotionChanges.length +
            result.informationFlow.length +
            result.plotThreadActivity.length +
            result.timeMarkers.length +
            result.physicalState.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_reconcile = tool({
    description:
      "Run the Reconciler to produce a StatePatchProposal (JSON delta + diff view + rationale). **State is NOT applied yet** — this is the proposal pattern. After reviewing, the user can approve via muses_approve or reject via muses_reject. Show the diff view to the user before they decide.",
    args: {},
    async execute(_args, ctx) {
      const session = bookSession();
      if (!session.cache.extract) {
        throw new Error("muses_reconcile: no cached extractor output.");
      }
      const proposal: StatePatchProposal = await session.pipeline.reconcile({
        chapterNumber: session.pipeline.chapter(),
        candidates: session.cache.extract,
        currentTruth: session.pipeline.runtimeState(),
      });
      session.cache.proposal = proposal;

      ctx.metadata({
        title: `Proposal ${proposal.proposalId}`,
        metadata: {
          proposalId: proposal.proposalId,
          rationale: proposal.rationale,
        },
      });

      const warnings = proposal.crossVersionWarnings ?? [];
      const warningBlock =
        warnings.length > 0
          ? [
              ``,
              `## ⚠️ Cross-version prompt drift detected`,
              `These slices were generated by an older prompt version. Approving will overwrite them with output from a newer prompt — interpretations may diverge:`,
              ...warnings.map(
                (w) =>
                  `- \`${w.sliceKey}\`: existing **${w.existingAgent}@${w.existingPromptVersion}** → new **${w.newAgent}@${w.newPromptVersion}**`,
              ),
              ``,
            ].join("\n")
          : "";

      return {
        title: `State proposal — ch.${proposal.chapter} (${proposal.proposalId})`,
        output: [
          `**Proposal**：${proposal.proposalId}`,
          `**生成 agent**：${proposal.generatedBy.agent}@${proposal.generatedBy.agentVersion} via ${proposal.generatedBy.model}`,
          ``,
          `## Rationale`,
          ``,
          proposal.rationale,
          ``,
          `## Diff (line view)`,
          ``,
          "```diff",
          proposal.diffView.line,
          "```",
          warningBlock,
          `---`,
          `**State is NOT yet applied.** Show this diff to the user.`,
          warnings.length > 0
            ? `**⚠ Surface the cross-version warnings to the user before they approve.**`
            : ``,
          `- If they approve → call \`muses_audit\` next (audit runs on the draft, independent of state apply), then \`muses_approve\` to commit.`,
          `- If they reject → call \`muses_reject\` with their reason.`,
        ].join("\n"),
        metadata: {
          proposalId: proposal.proposalId,
          chapter: proposal.chapter,
          crossVersionWarningCount: warnings.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_audit = tool({
    description:
      "Run the Auditor to produce an AuditReport with three-tier severity (block / warn / info). Read-only — does not mutate state or prose. Block-level issues mean the chapter should be rewritten (re-call muses_write), NOT patched. **Subproject F**: audit is split into 4 modules (prose-surface / memo-compliance / continuity / structural); the optional `profile` arg controls which run. Auto-upgrades to `full` for opening/climax chapters regardless of profile.",
    args: {
      profile: tool.schema
        .enum([
          "prose-only",
          "memo-compliance",
          "continuity",
          "structural",
          "full",
          "quick",
        ])
        .optional()
        .describe(
          "Which auditor modules to run. `prose-only` = prose-surface module only. `memo-compliance` = + memo-compliance. `continuity` = + continuity. `structural` = structural module only (rare). `quick` = prose-surface + structural (fastest catch-all). `full` (default) = all 4 modules. Auto-upgraded to `full` when chapterTag is opening/climax.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      if (!session.cache.write || !session.cache.plan) {
        throw new Error(
          "muses_audit: missing writer / planner cache. Re-run those stages first.",
        );
      }
      const planFm = session.cache.plan.frontmatter;
      const chapterTag = planFm.chapterTag as ChapterTag | undefined;
      const requestedProfile = args.profile ?? "full";
      const report: AuditReport = await session.pipeline.audit({
        chapterNumber: session.pipeline.chapter(),
        chapterTitle: session.cache.write.chapterTitle,
        chapterText: session.cache.write.chapterText,
        memo: session.cache.plan.body,
        currentTruth: session.pipeline.runtimeState(),
        profile: requestedProfile,
        ...(chapterTag !== undefined ? { chapterTag } : {}),
      });
      session.cache.audit = report;

      const buckets = partitionIssues(report);
      const modulesRunSet = new Set(
        report.issues
          .map((i) => i.module)
          .filter((m): m is NonNullable<typeof m> => m !== undefined),
      );
      // The orchestrator stamps modules even on modules that produced 0 issues;
      // for those we recover the list from the summary line "modules run: ...".
      const modulesRunFromSummary =
        report.summary.match(/modules run: ([^()\n]+)/)?.[1]?.trim() ?? "";
      const autoUpgraded =
        chapterTag === "opening" || chapterTag === "climax"
          ? requestedProfile !== "full"
          : false;

      const lines: string[] = [];
      lines.push(
        `**Audit report ${report.reportId}** — passed=${report.passed}${
          report.overallScore !== undefined ? `, score=${report.overallScore}` : ""
        }`,
      );
      lines.push("");
      // Transparency: which modules ran + any auto-upgrade notice.
      lines.push(
        `**Modules ran**: ${modulesRunFromSummary || Array.from(modulesRunSet).join(", ") || "(none)"}`,
      );
      lines.push(`**Profile requested**: \`${requestedProfile}\``);
      if (autoUpgraded) {
        lines.push(
          `*chapterTag was '${chapterTag}' — upgraded profile from '${requestedProfile}' to 'full' (Golden Opening / climax gets every module).*`,
        );
      }
      lines.push("");
      lines.push(`Block (${buckets.block.length}) / Warn (${buckets.warn.length}) / Info (${buckets.info.length})`);
      lines.push("");
      lines.push(`## Summary`);
      lines.push(report.summary);
      lines.push("");
      if (buckets.block.length > 0) {
        lines.push(`## ❌ Block-level issues (require Writer re-emit)`);
        for (const issue of buckets.block) {
          const mTag = issue.module ? ` [${issue.module}]` : "";
          lines.push(`- **${issue.dimension}**${mTag}: ${issue.description}`);
          if (issue.suggestion) lines.push(`  - Suggestion: ${issue.suggestion}`);
        }
        lines.push("");
      }
      if (buckets.warn.length > 0) {
        lines.push(`## ⚠️ Warn-level issues (user picks which to send to Reviser)`);
        for (const issue of buckets.warn) {
          const mTag = issue.module ? ` [${issue.module}]` : "";
          lines.push(`- [\`${issue.id}\`] **${issue.dimension}**${mTag}: ${issue.description}`);
        }
        lines.push("");
      }
      if (buckets.info.length > 0) {
        lines.push(`## ℹ️ Info-level (logged only, not actionable now)`);
        for (const issue of buckets.info) {
          const mTag = issue.module ? ` [${issue.module}]` : "";
          lines.push(`- ${issue.dimension}${mTag}: ${issue.description}`);
        }
      }
      lines.push("");
      lines.push(`---`);
      if (buckets.block.length > 0) {
        lines.push(
          `**Block issues present.** Recommend the user rewrite the chapter (re-call muses_write). Do NOT call muses_approve until the rewrite passes audit.`,
        );
      } else {
        lines.push(
          `**No block issues.** If the user is satisfied, call \`muses_approve\` to apply the state proposal and commit a snapshot.`,
        );
      }

      return {
        title: `Auditor — ch.${session.pipeline.chapter()}`,
        output: lines.join("\n"),
        metadata: {
          reportId: report.reportId,
          passed: report.passed,
          profile: requestedProfile,
          autoUpgraded,
          modulesRun: modulesRunFromSummary,
          counts: {
            block: buckets.block.length,
            warn: buckets.warn.length,
            info: buckets.info.length,
          },
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_revise = tool({
    description:
      "Run the Reviser to apply a specific revision mode. **Two modes of operation**:\n" +
      "- **Audit-driven** (polish / rewrite / rework / anti-detect / spot-fix / auto): caller picks a mode AND the exact issue ids (from the most recent muses_audit) to fix. Requires a cached audit report.\n" +
      "- **Instruct (Subproject D)**: `mode='instruct'`. Caller passes a free-form `instruction` (and optionally a character-offset `scope`). No audit required — works directly after muses_write or muses_import_chapter. `issueIds` is ignored in this mode.\n\n" +
      "Triggers an OpenCode permission prompt (ctx.ask) because this replaces the chapter draft in cache. After this returns, extracted facts, proposal, and audit are invalidated; re-run muses_extract → muses_reconcile → muses_audit before muses_approve.",
    args: {
      mode: tool.schema
        .enum(REVISE_MODES)
        .describe(
          "REQUIRED. Caller must explicitly pick one of: polish (only表达 / 节奏), rewrite (problem-段落 rebuild), rework (rebuild scene flow), anti-detect (lower AI-tells), spot-fix (only the named sentences), auto (severity-based dispatch — opt-in, NOT a default), instruct (Subproject D: free-form user instruction, no audit required).",
        ),
      issueIds: tool.schema
        .array(tool.schema.string().min(1))
        .optional()
        .describe(
          "REQUIRED for audit-driven modes (must be non-empty). The exact issue ids (from the most recent muses_audit) the user wants the Reviser to fix. Anything not in this list MUST NOT be touched. **Ignored when mode='instruct'**.",
        ),
      instruction: tool.schema
        .string()
        .min(1)
        .optional()
        .describe(
          "REQUIRED for mode='instruct'. The user's free-form revision instruction (e.g. '把第三段写得更冷'、'删掉所有破折号'). Ignored for the other 6 modes.",
        ),
      scope: tool.schema
        .object({
          startIndex: tool.schema
            .number()
            .int()
            .nonnegative()
            .describe("Inclusive character offset into the current chapter text."),
          endIndex: tool.schema
            .number()
            .int()
            .positive()
            .describe(
              "Exclusive character offset (must be > startIndex and ≤ chapterText.length).",
            ),
        })
        .optional()
        .describe(
          "Optional. For mode='instruct' only. When set, the Reviser is bound to modifying ONLY characters in [startIndex, endIndex); everything outside must be preserved verbatim. Omitting it lets the Reviser apply the instruction holistically.",
        ),
    },
    async execute(args, ctx: ToolContext) {
      const session = bookSession();
      const write = session.cache.write;
      const plan = session.cache.plan;
      if (!write) {
        throw new Error(
          "muses_revise: no cached chapter draft. Run muses_write or muses_import_chapter first.",
        );
      }

      const isInstruct = args.mode === "instruct";

      // Mode-specific input validation.
      if (isInstruct) {
        if (!args.instruction || args.instruction.trim().length === 0) {
          throw new Error(
            "muses_revise (instruct): `instruction` is required and must be non-empty.",
          );
        }
        if (args.scope) {
          const { startIndex, endIndex } = args.scope;
          if (endIndex <= startIndex) {
            throw new Error(
              `muses_revise (instruct): scope.endIndex (${endIndex}) must be greater than startIndex (${startIndex}).`,
            );
          }
          if (endIndex > write.chapterText.length) {
            throw new Error(
              `muses_revise (instruct): scope.endIndex (${endIndex}) exceeds chapterText length (${write.chapterText.length}).`,
            );
          }
        }
      } else {
        // Audit-driven modes need the cached audit + plan + issueIds.
        if (!plan) {
          throw new Error(
            "muses_revise: missing cached planner output. Cannot revise audit-driven modes without the memo.",
          );
        }
        if (!args.issueIds || args.issueIds.length === 0) {
          throw new Error(
            `muses_revise (${args.mode}): \`issueIds\` is required and must be non-empty. (Use mode='instruct' for free-form edits without an audit.)`,
          );
        }
      }

      // Resolve the user-selected ids back to AuditIssue objects (audit modes only).
      let selected: ReadonlyArray<{ id: string; severity: string; description: string }> = [];
      if (!isInstruct) {
        const audit = session.cache.audit;
        if (!audit) {
          throw new Error(
            "muses_revise: no cached audit report. Run muses_audit first so the user has issues to pick from. (Use mode='instruct' to bypass audit.)",
          );
        }
        const byId = new Map(audit.issues.map((i) => [i.id, i] as const));
        selected = args.issueIds!.map((id) => {
          const issue = byId.get(id);
          if (!issue) {
            throw new Error(
              `muses_revise: issue id "${id}" not found in audit report ${audit.reportId}. Use muses_status to inspect current issues.`,
            );
          }
          return issue;
        });
      }

      // Permission gate — Reviser mutates the cached chapter draft. We treat
      // it the same as a state-mutation event so the user sees an explicit
      // approval prompt with mode + scope summary.
      const askMetadata: Record<string, unknown> = {
        mode: args.mode,
        chapter: session.pipeline.chapter(),
      };
      if (isInstruct) {
        askMetadata.instruction = args.instruction!.slice(0, 800);
        if (args.scope) {
          askMetadata.scope = args.scope;
        }
      } else {
        const issueSummary = selected
          .map((i) => `- [${i.severity}] ${i.id}: ${i.description}`)
          .join("\n");
        askMetadata.issueCount = selected.length;
        askMetadata.issueSummary = issueSummary.slice(0, 800);
      }
      await ctx.ask({
        permission: "muses.draft-mutation",
        patterns: [
          `book:${config.bookId}:chapter:${session.pipeline.chapter()}:revise:${args.mode}`,
        ],
        always: [],
        metadata: askMetadata,
      });

      // Build the ReviserInput. We construct two different shapes (TS will
      // pick the right union member at the call site).
      const memo = plan?.body;
      const reviseInput = isInstruct
        ? {
            mode: "instruct" as const,
            instruction: args.instruction!,
            ...(args.scope ? { scope: args.scope } : {}),
            chapterText: write.chapterText,
            chapterNumber: session.pipeline.chapter(),
            chapterTitle: write.chapterTitle,
            ...(memo !== undefined ? { chapterMemo: memo } : {}),
          }
        : {
            mode: args.mode,
            issues: selected,
            chapterText: write.chapterText,
            chapterNumber: session.pipeline.chapter(),
            chapterTitle: write.chapterTitle,
            ...(memo !== undefined ? { chapterMemo: memo } : {}),
          };

      const result = (await session.pipeline.revise(reviseInput)) as ReviserOutput;
      session.cache.revise = result;
      // Replace the cached writer draft and invalidate every derived artifact.
      // The user must re-run extract -> reconcile -> audit before approval so
      // truth cannot silently diverge from the revised prose.
      session.cache.write = {
        ...write,
        chapterText: result.revisedText,
      };
      delete session.cache.extract;
      delete session.cache.proposal;
      delete session.cache.audit;

      const deltaWords = result.revisedText.length - write.chapterText.length;
      const notesBlock =
        result.notes.length > 0
          ? `\n\n## Notes (Reviser flagged but did NOT touch)\n${result.notes.map((n) => `- ${n}`).join("\n")}`
          : "";

      const headerLines: string[] = [
        `**Mode**: ${result.mode}`,
      ];
      if (isInstruct) {
        headerLines.push(`**Instruction**: ${args.instruction}`);
        if (args.scope) {
          headerLines.push(
            `**Scope**: [${args.scope.startIndex}, ${args.scope.endIndex})`,
          );
        }
      } else {
        headerLines.push(
          `**Fixed issues**: ${result.fixedIssueIds.join(", ") || "(none claimed)"}`,
        );
      }
      headerLines.push(
        `**Length delta**: ${deltaWords > 0 ? "+" : ""}${deltaWords} chars`,
      );

      return {
        title: `Reviser (${args.mode}) — ch.${session.pipeline.chapter()}`,
        output: [
          ...headerLines,
          ``,
          `## Revised draft preview (first 500 chars)`,
          ``,
          result.revisedText.slice(0, 500),
          result.revisedText.length > 500
            ? `\n... [省略 ${result.revisedText.length - 500} 字] ...`
            : "",
          notesBlock,
          ``,
          `---`,
          `**Cached draft replaced.** Derived extraction/proposal/audit artifacts were invalidated. Next call \`muses_extract\`, then \`muses_reconcile\`, then \`muses_audit\` before \`muses_approve\`.`,
        ].join("\n"),
        metadata: {
          mode: result.mode,
          fixedCount: result.fixedIssueIds.length,
          revisedLength: result.revisedText.length,
          ...(isInstruct ? { instruction: args.instruction } : {}),
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_approve = tool({
    description:
      "Apply the pending StatePatchProposal and commit a chapter snapshot. **Triggers an OpenCode permission prompt (ctx.ask)** so the user must explicitly approve the state mutation. Only call this after the user has seen the diff view AND the audit report.",
    args: {
      note: tool.schema
        .string()
        .optional()
        .describe("Optional note recorded in the audit trail."),
    },
    async execute(args, ctx: ToolContext) {
      const session = bookSession();
      const proposal = session.cache.proposal;
      if (!proposal) {
        throw new Error(
          "muses_approve: no pending proposal. Run muses_reconcile first.",
        );
      }

      // OpenCode's native permission prompt. User must approve here.
      await ctx.ask({
        permission: "muses.state-mutation",
        patterns: [`book:${config.bookId}:chapter:${proposal.chapter}:apply`],
        always: [],
        metadata: {
          proposalId: proposal.proposalId,
          chapter: proposal.chapter,
          rationale: proposal.rationale,
          diffSummary: proposal.diffView.line.slice(0, 800),
        },
      });

      const newState = session.pipeline.approve(args.note ?? "user");

      // Clear the per-chapter cache; next chapter starts fresh.
      session.cache = {};

      return {
        title: `Applied chapter ${proposal.chapter}`,
        output: [
          `✓ Proposal ${proposal.proposalId} applied.`,
          `✓ Snapshot committed for chapter ${proposal.chapter}.`,
          ``,
          `New worldClock: chapter ${newState.worldClock.currentChapter}`,
          `Characters: ${newState.characters.length}, Hooks: ${newState.hooks.length}, Summaries: ${newState.summaries.length}`,
          ``,
          `Next: call \`muses_begin_chapter\` with the next chapter number.`,
        ].join("\n"),
        metadata: {
          chapter: proposal.chapter,
          characterCount: newState.characters.length,
          hookCount: newState.hooks.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_reject = tool({
    description:
      "Reject the pending StatePatchProposal. Does not commit a snapshot. The chapter cycle moves to `failed`; call muses_begin_chapter to start over.",
    args: {
      reason: tool.schema
        .string()
        .min(1)
        .describe("Why the user is rejecting (recorded in audit trail)."),
    },
    async execute(args) {
      const session = bookSession();
      if (!session.cache.proposal) {
        throw new Error("muses_reject: no pending proposal.");
      }
      const proposalId = session.cache.proposal.proposalId;
      session.pipeline.reject(args.reason, "user");
      session.cache = {};
      return `Proposal ${proposalId} rejected (${args.reason}). Pipeline phase: failed. Call muses_begin_chapter to start the next attempt.`;
    },
  });

  // -------------------------------------------------------------------------

  const muses_rewind = tool({
    description:
      "Drop every committed chapter strictly greater than `targetChapter` and restore the runtime state to the snapshot at that chapter. **Destructive — chapter folders (.swarm/chapters/NNNN) are deleted from disk.** Triggers a ctx.ask permission prompt. Useful when later chapters went off the rails and the user wants to re-plan from a known-good point.",
    args: {
      targetChapter: tool.schema
        .number()
        .int()
        .nonnegative()
        .describe(
          "Chapter to rewind to. Must have a committed snapshot. All chapters > target are dropped.",
        ),
      reason: tool.schema
        .string()
        .min(1)
        .describe(
          "Why the user is rewinding (recorded in the permission metadata).",
        ),
    },
    async execute(args, ctx: ToolContext) {
      const session = bookSession();
      const target = session.snapshotStore.get(args.targetChapter);
      if (!target) {
        throw new Error(
          `muses_rewind: no committed snapshot for chapter ${args.targetChapter}. Available: ${session.snapshotStore
            .list()
            .map((s) => s.chapter)
            .join(", ") || "(none)"}.`,
        );
      }
      const droppedChapters = session.snapshotStore
        .list()
        .map((s) => s.chapter)
        .filter((c) => c > args.targetChapter);

      await ctx.ask({
        permission: "muses.rewind",
        patterns: [
          `book:${config.bookId}:rewind-to:${args.targetChapter}`,
        ],
        always: [],
        metadata: {
          targetChapter: args.targetChapter,
          droppedChapters,
          reason: args.reason.slice(0, 500),
        },
      });

      session.pipeline.rewind(args.targetChapter);
      session.cache = {};
      return {
        title: `Rewound to chapter ${args.targetChapter}`,
        output: [
          `✓ Restored truth to the snapshot from chapter ${args.targetChapter}.`,
          `✓ Dropped chapters: ${droppedChapters.length > 0 ? droppedChapters.join(", ") : "(none above target)"}`,
          ``,
          `Pipeline phase: \`idle\`. Call \`muses_begin_chapter\` with the next chapter you want to plan.`,
        ].join("\n"),
        metadata: {
          targetChapter: args.targetChapter,
          droppedCount: droppedChapters.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_consolidate = tool({
    description:
      "Fold a range of chapter summaries into a single 'consolidated' entry to free up context budget for later chapters. **Proposal pattern** — produces a StatePatchProposal, the user MUST approve via muses_approve_consolidation before the source summaries actually collapse. Only allowed when no chapter is mid-flight (pipeline at `idle` or `completed`). Recommended trigger cadence: every ~20 chapters / end of volume.",
    args: {
      rangeStart: tool.schema
        .number()
        .int()
        .positive()
        .describe("First chapter in the range to consolidate (inclusive)."),
      rangeEnd: tool.schema
        .number()
        .int()
        .positive()
        .describe(
          "Last chapter in the range to consolidate (inclusive). Must be >= rangeStart and have a committed snapshot.",
        ),
      volumeTitle: tool.schema
        .string()
        .optional()
        .describe(
          "Optional human-supplied title for the consolidated entry (e.g. '卷一·杂役院'). The agent will generate one if omitted.",
        ),
    },
    async execute(args) {
      const session = bookSession();
      if (args.rangeEnd < args.rangeStart) {
        throw new Error(
          `muses_consolidate: rangeEnd (${args.rangeEnd}) must be >= rangeStart (${args.rangeStart}).`,
        );
      }
      // Phase check first — consolidation must not run mid-chapter. We
      // surface this as a clear error before we waste cycles building the
      // input.
      const phase = session.pipeline.phase();
      if (phase !== "idle" && phase !== "completed") {
        throw new Error(
          `muses_consolidate: only allowed at idle/completed phases, current phase is ${phase}. Approve or reject the active chapter first.`,
        );
      }
      const currentTruth = session.pipeline.runtimeState();
      const summaries: ChapterSummary[] = currentTruth.summaries.filter(
        (s) =>
          s.chapter >= args.rangeStart
          && s.chapter <= args.rangeEnd
          && s.kind === "chapter",
      );
      const present = new Set(summaries.map((s) => s.chapter));
      const missing: number[] = [];
      for (let c = args.rangeStart; c <= args.rangeEnd; c++) {
        if (!present.has(c)) missing.push(c);
      }
      if (missing.length > 0) {
        throw new Error(
          `muses_consolidate: missing chapter summaries for [${missing.join(", ")}]. Approve those chapters first (only kind="chapter" summaries are eligible).`,
        );
      }
      const proposal = await session.pipeline.consolidate({
        rangeStart: args.rangeStart,
        rangeEnd: args.rangeEnd,
        ...(args.volumeTitle ? { volumeTitle: args.volumeTitle } : {}),
        summaries,
        currentTruth,
      });
      session.cache.consolidation = proposal;

      const warnings = proposal.crossVersionWarnings ?? [];
      const warningBlock =
        warnings.length > 0
          ? [
              ``,
              `## ⚠️ Cross-version prompt drift`,
              ...warnings.map(
                (w) =>
                  `- \`${w.sliceKey}\`: existing **${w.existingAgent}@${w.existingPromptVersion}** → new **${w.newAgent}@${w.newPromptVersion}**`,
              ),
            ].join("\n")
          : "";

      return {
        title: `Consolidation proposal — ch.${args.rangeStart}-${args.rangeEnd}`,
        output: [
          `**Proposal**: ${proposal.proposalId}`,
          `**Range**: ${args.rangeStart} – ${args.rangeEnd} (${args.rangeEnd - args.rangeStart + 1} chapters)`,
          `**Generated by**: ${proposal.generatedBy.agent}@${proposal.generatedBy.agentVersion} via ${proposal.generatedBy.model}`,
          ``,
          `## Rationale`,
          ``,
          proposal.rationale,
          ``,
          `## Diff (line view)`,
          ``,
          "```diff",
          proposal.diffView.line,
          "```",
          warningBlock,
          ``,
          `---`,
          `**Source summaries are NOT yet collapsed.** Show this proposal to the user.`,
          `- Approve → call \`muses_approve_consolidation\`.`,
          `- Reject → call \`muses_reject_consolidation\` with a reason.`,
        ].join("\n"),
        metadata: {
          proposalId: proposal.proposalId,
          rangeStart: args.rangeStart,
          rangeEnd: args.rangeEnd,
          crossVersionWarningCount: warnings.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_approve_consolidation = tool({
    description:
      "Apply the pending consolidation proposal. **Triggers an OpenCode permission prompt (ctx.ask)** so the user must explicitly approve before the source summaries collapse into the consolidated entry. Per-chapter snapshots on disk are NOT affected — only the in-memory summaries array changes.",
    args: {
      note: tool.schema.string().optional().describe("Optional audit note."),
    },
    async execute(args, ctx: ToolContext) {
      const session = bookSession();
      const proposal = session.cache.consolidation;
      if (!proposal) {
        throw new Error(
          "muses_approve_consolidation: no pending consolidation. Run muses_consolidate first.",
        );
      }
      await ctx.ask({
        permission: "muses.state-mutation",
        patterns: [
          `book:${config.bookId}:consolidate:${proposal.chapter}`,
        ],
        always: [],
        metadata: {
          proposalId: proposal.proposalId,
          chapter: proposal.chapter,
          rationale: proposal.rationale,
          diffSummary: proposal.diffView.line.slice(0, 800),
        },
      });
      const newState = session.pipeline.approveConsolidation(args.note ?? "user");
      delete session.cache.consolidation;
      const consolidatedCount = newState.summaries.filter(
        (s) => s.kind === "consolidated",
      ).length;
      return {
        title: `Consolidation applied (${proposal.proposalId})`,
        output: [
          `✓ Proposal ${proposal.proposalId} applied.`,
          `✓ ${consolidatedCount} consolidated entr${consolidatedCount === 1 ? "y" : "ies"} in state.`,
          `✓ Original chapter snapshots on disk are unchanged (only summaries array collapsed).`,
        ].join("\n"),
        metadata: {
          proposalId: proposal.proposalId,
          consolidatedCount,
          summaryArrayLength: newState.summaries.length,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_reject_consolidation = tool({
    description:
      "Reject the pending consolidation. Source chapter summaries remain untouched. Useful when the agent's consolidation drifted or the user changed their mind about which range to fold.",
    args: {
      reason: tool.schema
        .string()
        .min(1)
        .describe("Why the user is rejecting (recorded in audit trail)."),
    },
    async execute(args) {
      const session = bookSession();
      const pending = session.cache.consolidation;
      if (!pending) {
        throw new Error(
          "muses_reject_consolidation: no pending consolidation.",
        );
      }
      const id = pending.proposalId;
      session.pipeline.rejectConsolidation(args.reason, "user");
      delete session.cache.consolidation;
      return `Consolidation ${id} rejected (${args.reason}). Source summaries preserved.`;
    },
  });

  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // SPIKE (task #26): muses_test_spawn — probe whether a plugin tool can
  // spawn a child session via the SDK client. This tool exists solely to
  // verify integration assumptions before designing SubagentClient (J).
  // **Remove or hide behind a debug flag once J lands**.
  // -------------------------------------------------------------------------

  const muses_test_spawn = tool({
    description:
      "[SPIKE / debug] Probe the OpenCode SDK by spawning a child session and sending one prompt. Verifies that plugin-spawned sessions render in the host UI, that per-call model/system/tools fields are honored, and that the response is parseable. Not part of the writing flow — for architecture validation only.",
    args: {
      providerID: tool.schema
        .string()
        .min(1)
        .describe("LLM provider id (e.g. 'anthropic', 'openai', 'kkaiapi')."),
      modelID: tool.schema
        .string()
        .min(1)
        .describe("Model id within the provider (e.g. 'claude-sonnet-4', 'gpt-4o-mini')."),
      systemPrompt: tool.schema
        .string()
        .min(1)
        .describe("System prompt for the child session. Will be visible in OmO/OpenCode UI."),
      userMessage: tool.schema
        .string()
        .min(1)
        .describe("User message body. The child session will respond to this."),
      title: tool.schema
        .string()
        .optional()
        .describe("Optional title for the child session (shown in UI)."),
    },
    async execute(args, ctx: ToolContext) {
      // Narrow with explicit type guard so the rest of the function sees
      // `client` as non-nullable.
      if (
        !opencodeClient
        || typeof (opencodeClient as { session?: { create?: unknown } })
          .session?.create !== "function"
        || typeof (opencodeClient as { session?: { prompt?: unknown } })
          .session?.prompt !== "function"
      ) {
        throw new Error(
          "muses_test_spawn: OpencodeClient not wired (or missing session.create/prompt). This tool requires running under a real OpenCode plugin runtime — not the test harness.",
        );
      }
      const client = opencodeClient;
      const start = Date.now();

      // 1. Create a child session under the current orchestrator's session.
      const createRes = await client.session.create({
        body: {
          parentID: ctx.sessionID,
          title: args.title ?? `muses-spike-${Date.now()}`,
        },
      });
      if (createRes.error || !createRes.data) {
        throw new Error(
          `muses_test_spawn: session.create failed — ${JSON.stringify(createRes.error ?? "(no data)")}`,
        );
      }
      const childSessionId = createRes.data.id;

      // 2. Send a prompt to the child with explicit model + system.
      const promptRes = await client.session.prompt({
        path: { id: childSessionId },
        body: {
          model: { providerID: args.providerID, modelID: args.modelID },
          system: args.systemPrompt,
          // No tools — child only produces text. This is what Muses worker
          // agents will want by default (they don't call other tools).
          tools: {},
          parts: [{ type: "text", text: args.userMessage }],
        },
      });
      if (promptRes.error || !promptRes.data) {
        throw new Error(
          `muses_test_spawn: session.prompt failed — ${JSON.stringify(promptRes.error ?? "(no data)")}`,
        );
      }

      // 3. Extract text content from the assistant's parts. SDK Part is a
      // discriminated union; we only care about TextPart for the spike.
      const responseParts: ReadonlyArray<unknown> = promptRes.data.parts ?? [];
      const text = responseParts
        .filter(
          (p): p is { type: "text"; text: string } =>
            typeof p === "object"
            && p !== null
            && (p as { type?: unknown }).type === "text"
            && typeof (p as { text?: unknown }).text === "string",
        )
        .map((p) => p.text)
        .join("\n");

      const info = promptRes.data.info;
      const tokens = info.tokens;
      const duration = Date.now() - start;

      return {
        title: `Spike spawn — ${args.providerID}/${args.modelID}`,
        output: [
          `**Child session**: \`${childSessionId}\``,
          `**Model**: ${info.providerID}/${info.modelID}`,
          `**Tokens**: input=${tokens.input} output=${tokens.output} reasoning=${tokens.reasoning} cache.read=${tokens.cache.read} cache.write=${tokens.cache.write}`,
          `**Cost**: $${info.cost.toFixed(4)}`,
          `**Duration**: ${duration}ms`,
          `**Finish reason**: ${info.finish ?? "(unknown)"}`,
          ``,
          `## Response`,
          ``,
          text || "(no text part in response)",
          ``,
          `---`,
          `**Spike verification checklist (manually inspect the OmO UI):**`,
          `- [ ] Child session appeared as a sub-panel / tree node under the parent`,
          `- [ ] System prompt is visible when expanding the child session`,
          `- [ ] User message is visible`,
          `- [ ] Assistant response streamed (vs appeared all at once)`,
          `- [ ] Per-call model selection was honored (vs overridden by host config)`,
          `- [ ] No host-injected tool calls happened (tools: {} was respected)`,
        ].join("\n"),
        metadata: {
          childSessionId,
          providerID: info.providerID,
          modelID: info.modelID,
          tokens,
          cost: info.cost,
          durationMs: duration,
        },
      };
    },
  });

  // -------------------------------------------------------------------------

  const muses_status = tool({
    description:
      "Inspect the current pipeline state, cached intermediate outputs, and recent event history. Read-only; safe to call any time.",
    args: {},
    async execute() {
      const session = bookSession();
      const phase = session.pipeline.phase();
      const chapter = session.pipeline.chapter();
      const recentEvents = session.eventBus.history().slice(-10);
      return {
        title: `Muses status — ${config.bookId}`,
        output: [
          `**Book**: ${config.bookId}`,
          `**Pipeline phase**: \`${phase}\``,
          `**Current chapter**: ${chapter}`,
          `**Cache**: ` +
            (Object.keys(session.cache).filter(
              (k) => session.cache[k as keyof typeof session.cache] !== undefined,
            ).join(", ") || "(empty)"),
          `**Snapshots committed**: ${session.snapshotStore.list().length}`,
          ``,
          `## Recent events`,
          recentEvents.length === 0
            ? "(none yet)"
            : recentEvents
                .map((e) => `- ${e.timestamp} [${e.type}]`)
                .join("\n"),
        ].join("\n"),
        metadata: { phase, chapter, cachedStages: Object.keys(session.cache) },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Archive read-only tools (Tasks 17 + 18) — surface the rejected/rewound
  // archives written by Pipeline.reject* / rewind so the user can inspect
  // past decisions without grepping the filesystem.
  // -------------------------------------------------------------------------

  const { muses_list_archives, muses_show_archive } = createArchiveTools({
    getPipeline: () => bookSession().pipeline,
  });

  return {
    muses_create_book,
    muses_approve_book_bible,
    muses_reject_book_bible,
    muses_begin_chapter,
    muses_skip_planning,
    muses_import_chapter,
    muses_audit_only,
    muses_plan,
    muses_approve_plan,
    muses_reject_plan,
    muses_compose,
    muses_write,
    muses_edit_draft,
    muses_extract,
    muses_reconcile,
    muses_audit,
    muses_revise,
    muses_approve,
    muses_reject,
    muses_rewind,
    muses_consolidate,
    muses_approve_consolidation,
    muses_reject_consolidation,
    muses_list_archives,
    muses_show_archive,
    muses_status,
    muses_test_spawn,
  };
}
