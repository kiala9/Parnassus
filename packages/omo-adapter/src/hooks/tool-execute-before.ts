/**
 * tool.execute.before hook — runs before every tool call in OpenCode.
 *
 * For Muses tools we:
 *   1. Tag the EventBus with a `muses.tool.invoked` proposal-lifecycle
 *      style annotation (so the trace shows which tool ran and when).
 *   2. Validate that destructive tools (muses_approve / muses_reject /
 *      muses_rewind) have their pre-conditions met — surfaces a clear
 *      error instead of letting Pipeline throw deep inside.
 *
 * Non-muses tools are passed through untouched.
 *
 * This is NOT the approval gate — `ctx.ask()` inside muses_approve
 * handles that. This hook is for tracing + guarding.
 */

import type { SessionStore } from "../session/session-store.js";
import type { MusesPluginConfig } from "../config/schema.js";

const MUSES_TOOL_PREFIX = "muses_";

export interface ToolExecuteBeforeHookDeps {
  readonly sessionStore: SessionStore;
  readonly config: MusesPluginConfig;
}

export function createToolExecuteBeforeHandler(
  deps: ToolExecuteBeforeHookDeps,
): (
  input: { tool: string; sessionID: string; callID: string },
  output: { args: unknown },
) => Promise<void> {
  return async (input, _output) => {
    if (!input.tool.startsWith(MUSES_TOOL_PREFIX)) return;

    const session = deps.sessionStore.get(deps.config.bookId);
    if (!session) {
      // First call in this OpenCode session — getOrCreate will run inside
      // the tool itself. Nothing to gate here.
      return;
    }

    // Pre-flight checks per tool. Each only adds a clearer error message;
    // the Pipeline already enforces these constraints.
    const cache = session.cache;
    const phase = session.pipeline.phase();
    switch (input.tool) {
      case "muses_skip_planning":
      case "muses_import_chapter":
        // Both require idle/completed/failed — same precondition as
        // beginChapter. Surface a clearer error than the Pipeline throw.
        if (phase !== "idle" && phase !== "completed" && phase !== "failed") {
          throw new Error(
            `${input.tool} precondition failed: only allowed at idle/completed/failed, current phase is ${phase}. Approve/reject the active chapter first.`,
          );
        }
        break;
      case "muses_audit_only":
        if (phase !== "awaiting_review") {
          throw new Error(
            `muses_audit_only precondition failed: only allowed at awaiting_review, current phase is ${phase}. Run muses_write or muses_import_chapter first.`,
          );
        }
        break;
      case "muses_edit_draft":
        // Subproject C: manual draft edit requires a draft to replace,
        // so the pipeline must be at awaiting_review. Surface the hard
        // requirement here so the user sees a clear message rather than
        // an opaque Pipeline.editDraft throw.
        if (phase !== "awaiting_review") {
          throw new Error(
            `muses_edit_draft precondition failed: only allowed at awaiting_review, current phase is ${phase}. Run muses_write or muses_import_chapter first to produce a draft to edit.`,
          );
        }
        if (!cache.write) {
          throw new Error(
            "muses_edit_draft precondition failed: no cached chapter draft. Run muses_write or muses_import_chapter first.",
          );
        }
        break;
      case "muses_compose":
        if (!cache.plan) {
          throw new Error(
            "muses_compose precondition failed: no cached planner output. Call muses_plan first.",
          );
        }
        // Subproject E: composer also refuses if the planner memo hasn't
        // been approved yet (phase still at awaiting_plan_review). Phase
        // check is the source of truth — cache.plan can exist via
        // muses_skip_planning (which doesn't need approval), so we only
        // enforce this when phase actually equals awaiting_plan_review.
        if (phase === "awaiting_plan_review") {
          throw new Error(
            "muses_compose precondition failed: planner memo has not been approved. Call muses_approve_plan first.",
          );
        }
        break;
      case "muses_approve_plan":
      case "muses_reject_plan":
        // Subproject E: both gates require the pipeline to be parked at
        // the planner-memo approval gate. cache.plan should also be set
        // (muses_plan populates it before transitioning), but we check
        // phase only — the Pipeline owns the pendingPlanMemo state, and
        // mismatches surface as a clearer Pipeline.* error.
        if (phase !== "awaiting_plan_review") {
          throw new Error(
            `${input.tool} precondition failed: phase is ${phase}, expected awaiting_plan_review. Run muses_plan first.`,
          );
        }
        break;
      case "muses_write":
        if (!cache.compose || !cache.plan) {
          throw new Error(
            "muses_write precondition failed: compose/plan must run first.",
          );
        }
        break;
      case "muses_extract":
        if (!cache.write) {
          throw new Error(
            "muses_extract precondition failed: writer must run first.",
          );
        }
        break;
      case "muses_reconcile":
        if (!cache.extract) {
          throw new Error(
            "muses_reconcile precondition failed: extractor must run first.",
          );
        }
        break;
      case "muses_audit":
        if (!cache.write || !cache.plan) {
          throw new Error(
            "muses_audit precondition failed: writer / planner must run first.",
          );
        }
        break;
      case "muses_revise":
        // Subproject D: `instruct` mode skips the audit + planner requirement.
        // The user only needs a draft (cache.write) — no audit, no memo.
        // Other 6 modes still need the full triple.
        {
          const mode = (_output.args as { mode?: unknown } | null | undefined)?.mode;
          const isInstruct = typeof mode === "string" && mode === "instruct";
          if (isInstruct) {
            if (!cache.write) {
              throw new Error(
                "muses_revise (instruct) precondition failed: no cached chapter draft. Run muses_write or muses_import_chapter first.",
              );
            }
          } else if (!cache.audit || !cache.write || !cache.plan) {
            throw new Error(
              "muses_revise precondition failed: audit / writer / planner must all be present. Run muses_audit first so the user has issues to pick from. (Use mode='instruct' to bypass audit.)",
            );
          }
        }
        break;
      case "muses_approve":
      case "muses_reject":
        if (!cache.proposal) {
          throw new Error(
            `${input.tool} precondition failed: no pending proposal. Run muses_reconcile first.`,
          );
        }
        break;
      case "muses_approve_consolidation":
      case "muses_reject_consolidation":
        if (!cache.consolidation) {
          throw new Error(
            `${input.tool} precondition failed: no pending consolidation. Run muses_consolidate first.`,
          );
        }
        break;
      case "muses_approve_book_bible":
      case "muses_reject_book_bible":
        if (!cache.bookBible) {
          throw new Error(
            `${input.tool} precondition failed: no pending book bible. Run muses_create_book first.`,
          );
        }
        break;
      default:
      // muses_begin_chapter, muses_plan, muses_consolidate, muses_create_book,
      // muses_rewind, muses_status, muses_list_archives, muses_show_archive,
      // muses_test_spawn — no preflight. Phase / state-blank gates are
      // enforced inside the Pipeline methods so errors carry full context.
    }
  };
}
