/**
 * PipelinePhase — the state machine that enforces Writer Stop-Immediately
 * and the proposal pattern.
 *
 * The key invariant (plan §3.1): Writer produces a draft and the machine
 * lands on `awaiting_review`. From there NO further LLM work happens
 * without an explicit user action (`approve`, `invoke(stage)`, or
 * `reject`).
 *
 * Phases ending in `ing` are transient; phases starting with `awaiting_`
 * are gates where the machine sits indefinitely. `completed` and
 * `failed` are terminal for a given chapter.
 */

import { z } from "zod";

export const PipelinePhaseSchema = z.enum([
  "idle",

  "awaiting_plan",
  "planning",

  // Subproject E: planner memo approval gate. After `planning` produces a
  // memo we halt here so the user can approve/reject before composer +
  // writer run.
  "awaiting_plan_review",

  "awaiting_compose",
  "composing",

  "awaiting_write",
  "writing",

  // The big gate. Writer just finished. Nothing else fires automatically.
  "awaiting_review",

  // The "invoke chain" — each one is an explicit user action.
  "awaiting_extract",
  "extracting",
  "awaiting_reconcile",
  "reconciling",
  "awaiting_audit",
  "auditing",

  // After audit, user reviews StatePatchProposal + AuditReport together.
  "awaiting_decisions",

  // p7-2-ad: blocking continuity gate. Entered when a scheduled continuity
  // audit is due and produced unsettled block/warn issues. The cycle cannot
  // proceed to `applying` until every block+warn issue is accepted/resolved
  // (or the run is rejected). Fail-closed: a due-but-failed audit also parks
  // here. See spec §7.
  "awaiting_continuity_acceptance",

  // Apply selected proposals + (optionally) dispatch Reviser for chosen
  // issues. Reviser is itself awaiting-then-invoking.
  "awaiting_revise",
  "revising",

  "applying",

  // Terminal states for a chapter cycle.
  "completed",
  "failed",
]);

export type PipelinePhase = z.infer<typeof PipelinePhaseSchema>;

export const TransitionTriggerSchema = z.enum([
  "user-invoke",
  "user-approve",
  "user-reject",
  "user-edit",
  "auto", // only used for the deterministic Composer step
]);

export type TransitionTrigger = z.infer<typeof TransitionTriggerSchema>;

/** A single allowed transition definition. */
export interface PhaseTransition {
  readonly from: PipelinePhase;
  readonly to: PipelinePhase;
  readonly trigger: TransitionTrigger;
}

/**
 * The full transition table. Exported so the state machine and tests
 * agree on what's legal. New phases must be added here AND to the enum.
 */
export const ALLOWED_TRANSITIONS: ReadonlyArray<PhaseTransition> = [
  // Plan: user-invoke
  { from: "idle", to: "awaiting_plan", trigger: "user-invoke" },
  { from: "awaiting_plan", to: "planning", trigger: "user-invoke" },
  // Subproject E: planner halts at awaiting_plan_review for explicit memo
  // approval before composer/writer can run. The legacy direct edge from
  // planning → awaiting_compose was removed.
  { from: "planning", to: "awaiting_plan_review", trigger: "auto" },
  { from: "awaiting_plan_review", to: "awaiting_compose", trigger: "user-approve" },
  { from: "awaiting_plan_review", to: "failed", trigger: "user-reject" },
  // Allow re-planning: user can ask for a fresh memo without leaving the
  // chapter cycle. Mirrors the awaiting_review → awaiting_write re-roll edge.
  { from: "awaiting_plan_review", to: "awaiting_plan", trigger: "user-invoke" },

  // Compose: deterministic, auto-advances
  { from: "awaiting_compose", to: "composing", trigger: "auto" },
  { from: "composing", to: "awaiting_write", trigger: "auto" },

  // Write: user-invoke (so user can adjust before kicking it off)
  { from: "awaiting_write", to: "writing", trigger: "user-invoke" },
  { from: "writing", to: "awaiting_review", trigger: "auto" },
  // A formal Writer whose runtime-owned finalization BLOCKS may retry the
  // exact frozen issuance without escaping the validated write boundary.
  { from: "writing", to: "awaiting_write", trigger: "auto" },
  { from: "awaiting_review", to: "awaiting_write", trigger: "user-invoke" },

  // Review gate — user explicitly invokes next phase
  { from: "awaiting_review", to: "awaiting_extract", trigger: "user-invoke" },
  { from: "awaiting_extract", to: "extracting", trigger: "user-invoke" },
  { from: "extracting", to: "awaiting_reconcile", trigger: "auto" },
  { from: "awaiting_reconcile", to: "reconciling", trigger: "user-invoke" },
  { from: "reconciling", to: "awaiting_audit", trigger: "auto" },
  { from: "awaiting_audit", to: "auditing", trigger: "user-invoke" },
  { from: "auditing", to: "awaiting_decisions", trigger: "auto" },
  // Formal Auditor failures return to the immutable Writer review point; an
  // exact retry reuses the durable AUDITOR_INTENT and never falls back.
  { from: "auditing", to: "awaiting_review", trigger: "auto" },

  // Decisions: user can approve / reject / edit. Approval moves to apply.
  { from: "awaiting_decisions", to: "applying", trigger: "user-approve" },
  { from: "awaiting_decisions", to: "awaiting_revise", trigger: "user-invoke" },

  // p7-2-ad continuity gate edges. When a scheduled continuity audit is due
  // and blocks, the cycle parks at awaiting_continuity_acceptance instead of
  // applying. Settled → apply. Bulk-accept / retry stay on the gate. Reject
  // → failed.
  { from: "awaiting_decisions", to: "awaiting_continuity_acceptance", trigger: "auto" },
  { from: "awaiting_continuity_acceptance", to: "applying", trigger: "user-approve" },
  { from: "awaiting_continuity_acceptance", to: "awaiting_continuity_acceptance", trigger: "user-invoke" },
  { from: "awaiting_continuity_acceptance", to: "failed", trigger: "user-reject" },
  { from: "awaiting_revise", to: "revising", trigger: "user-invoke" },
  { from: "revising", to: "awaiting_review", trigger: "auto" },
  // Formal Reviser failures retain the exact durable issue/task/result intent.
  // Return to the decision point so an exact retry cannot be phase-locked out.
  { from: "revising", to: "awaiting_decisions", trigger: "auto" },

  // Apply: deterministic, then back to idle for next chapter
  { from: "applying", to: "completed", trigger: "auto" },
  { from: "completed", to: "idle", trigger: "user-invoke" },

  // Rejection paths: user-reject from awaiting_review or awaiting_decisions
  { from: "awaiting_review", to: "failed", trigger: "user-reject" },
  { from: "awaiting_decisions", to: "failed", trigger: "user-reject" },
  { from: "failed", to: "idle", trigger: "user-invoke" },

  // Block-severity audit issues route back to writer for re-emit
  { from: "awaiting_decisions", to: "awaiting_write", trigger: "user-invoke" },

  // === New alternate-entry transitions (Subproject B) ===
  // Skip-planning: user provides memo, skip LLM Planner
  { from: "idle", to: "awaiting_compose", trigger: "user-invoke" },
  // Import-chapter: user provides full prose, skip plan + compose + write
  { from: "idle", to: "awaiting_review", trigger: "user-invoke" },
  // Audit-first (Audit Token Economy v1, formerly the QA-only "audit-only"
  // edge): the canonical post-write step. Audit runs straight after the
  // draft; extract/reconcile moved to the approve path.
  { from: "awaiting_review", to: "awaiting_audit", trigger: "user-invoke" },

  // === Audit Token Economy v1: approve-path extract/reconcile ===
  // The accept decision starts apply prep: extract → reconcile run ONCE on
  // the final text (state writes happen on the audited final draft).
  { from: "awaiting_decisions", to: "awaiting_extract", trigger: "user-invoke" },
  // Approve-path reconcile returns to the decision point with the proposal
  // in hand, so the CA sidecar/release gate and approve() preconditions run
  // exactly as before.
  { from: "awaiting_audit", to: "awaiting_decisions", trigger: "auto" },

  // === Subproject D: instruct-mode revise from awaiting_review ===
  // The instruct Reviser mode does NOT require a pendingAudit, so the
  // caller may invoke `revise()` directly after `write()` or
  // `importChapter()`. We open the awaiting_review → awaiting_revise
  // edge to support this. The reverse path (revising → awaiting_review)
  // is already legal for the regular audit-driven flow.
  { from: "awaiting_review", to: "awaiting_revise", trigger: "user-invoke" },
];

/** Returns true iff (from, to, trigger) appears in ALLOWED_TRANSITIONS. */
export function isAllowedTransition(
  from: PipelinePhase,
  to: PipelinePhase,
  trigger: TransitionTrigger,
): boolean {
  return ALLOWED_TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.trigger === trigger,
  );
}

/** A snapshot of the pipeline state, kept lean for events / persistence. */
export const PipelineStateSnapshotSchema = z.object({
  phase: PipelinePhaseSchema,
  chapter: z.number().int().nonnegative(),
  bookId: z.string(),
  enteredAt: z.string(), // ISO timestamp when the current phase was entered
});

export type PipelineStateSnapshot = z.infer<typeof PipelineStateSnapshotSchema>;
