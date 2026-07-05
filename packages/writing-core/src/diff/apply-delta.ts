/**
 * applyDelta — immutably apply a RuntimeStateDelta to a RuntimeState.
 *
 * The Reconciler produces deltas; this function is invoked AFTER user
 * approval to materialise the new RuntimeState. It never mutates the
 * input. mention-list hookIds are intentionally NOT touched — that's
 * the whole point of the mention bucket.
 */

import {
  deltaSliceKeys,
  type Hook,
  type RuntimeState,
  type RuntimeStateDelta,
  type SliceProvenance,
  type TemporalFact,
} from "@muses/writing-contracts";

import { classifyPredicateFamily } from "../narrative/predicate-family.js";
import { EXCLUSIVE_FAMILIES } from "../narrative/consistency-preflight.js";

/**
 * Ledger hygiene: an exclusive-family fact (location / alive_state /
 * relationship_stance) supersedes the subject's older open facts of the
 * same family — a character is only ever in one place. Closes them at
 * validUntil = newFact.validFrom, the same "live through the transition
 * chapter, not beyond" convention retract uses. Only strictly earlier
 * chapters are closed: within-chapter movement sequences share a
 * sourceChapter and stay open (array order carries narrative order).
 * Already-closed and dead-status (superseded/deprecated) rows are left
 * alone, so existing ledgers self-heal on the next approval per subject
 * without a migration.
 */
function supersedeOlderExclusiveFacts(facts: TemporalFact[], newFact: TemporalFact): void {
  const family = classifyPredicateFamily(newFact.predicate);
  if (family === undefined || !EXCLUSIVE_FAMILIES.has(family)) return;

  for (let i = 0; i < facts.length; i++) {
    const old = facts[i]!;
    if (old.id === newFact.id) continue;
    if (old.subject !== newFact.subject) continue;
    if (old.validUntil !== null) continue;
    if (old.status === "superseded" || old.status === "deprecated") continue;
    if (old.sourceChapter >= newFact.sourceChapter) continue;
    if (old.validFrom > newFact.validFrom) continue;
    if (classifyPredicateFamily(old.predicate) !== family) continue;
    if (family === "relationship_stance" && old.object !== newFact.object) continue;
    facts[i] = { ...old, validUntil: newFact.validFrom };
  }
}

export interface ApplyDeltaOptions {
  /** Provenance to stamp on every touched slice. Optional — older callers
   *  that don't track provenance can omit it, and existing provenance keys
   *  are preserved unmodified. */
  readonly generatedBy?: SliceProvenance;
}

export function applyDelta(
  current: RuntimeState,
  delta: RuntimeStateDelta,
  options: ApplyDeltaOptions = {},
): RuntimeState {
  const next: RuntimeState = {
    worldClock: { ...current.worldClock },
    bookBible: { ...current.bookBible },
    characters: [...current.characters],
    hooks: [...current.hooks],
    summaries: [...current.summaries],
    particleLedger: { ...current.particleLedger },
    subplotBoard: { ...current.subplotBoard },
    emotionalArcs: { ...current.emotionalArcs },
    provenance: { ...current.provenance },
    // `?? []` tolerates pre-PM-1 truth.json loaded via FileSystemSnapshotStore
    // .hydrate()'s raw `JSON.parse() as RuntimeState` cast (no Zod default), so
    // upgrading an existing book never throws "not iterable" on first approve.
    temporalFacts: [...(current.temporalFacts ?? [])],
    // `?? {}` mirrors the temporalFacts guard: pre-PM-2 truth.json hydrated via
    // FileSystemSnapshotStore.hydrate()'s raw `JSON.parse() as RuntimeState`
    // has no factUsageStats, so spreading undefined would crash. (Same raw-cast
    // landmine class flagged in the PM-1 review.)
    factUsageStats: { ...(current.factUsageStats ?? {}) },
    // `?? []` tolerates pre-PM-5a truth.json hydrated via the raw `JSON.parse()
    // as RuntimeState` cast (no Zod default) — same landmine class as
    // temporalFacts/factUsageStats above.
    decisions: [...(current.decisions ?? [])],
    tasteRules: [...(current.tasteRules ?? [])],
    secrets: [...(current.secrets ?? [])],
    stagedOutlines: [...(current.stagedOutlines ?? [])],
    // p7-2-ad: carry continuity audit buckets forward. `?? []` tolerates
    // pre-p7-2-ad raw-cast hydrate (no Zod default). The apply logic for the
    // new continuityAudit* ops lands in Ship 3; Ship 1 only preserves values.
    continuityAuditReviews: [...(current.continuityAuditReviews ?? [])],
    continuityAuditCache: [...(current.continuityAuditCache ?? [])],
    predicateKeywordProposals: [...(current.predicateKeywordProposals ?? [])],
    lastValidContinuityAuditChapter: current.lastValidContinuityAuditChapter,
    consecutiveContinuityPasses: current.consecutiveContinuityPasses ?? 0,
    continuityIntervalOverride: current.continuityIntervalOverride,
    continuityIntervalSuggestions: [...(current.continuityIntervalSuggestions ?? [])],
    forceContinuityAuditNextChapter: current.forceContinuityAuditNextChapter ?? false,
    // p7-3: carry CPF suppression masks + rule writeback patches forward.
    // `?? []` tolerates pre-p7-3 raw-cast hydrate (no Zod default).
    cpfSuppressionMasks: [...(current.cpfSuppressionMasks ?? [])],
    ruleWritebackPatches: [...(current.ruleWritebackPatches ?? [])],
    // P8-2: carry codex projection fields forward. `?? []` / `?? false`
    // tolerate pre-P8-2 raw-cast hydrate (no Zod default).
    cheatProgress: [...(current.cheatProgress ?? [])],
    codexSeeded: current.codexSeeded ?? false,
  };

  // BookBible patch: shallow merge. Architect uses this on first build; later
  // re-architect / manual edits can patch a single section. Only present
  // fields update; absent fields preserve their prior value. We filter
  // `undefined` so a partial patch never accidentally clears a section.
  if (delta.bookBiblePatch) {
    const patch = delta.bookBiblePatch;
    if (patch.storyFrame !== undefined) next.bookBible.storyFrame = patch.storyFrame;
    if (patch.volumeMap !== undefined) next.bookBible.volumeMap = patch.volumeMap;
    if (patch.roles !== undefined) next.bookBible.roles = patch.roles;
    if (patch.bookRules !== undefined) next.bookBible.bookRules = patch.bookRules;
    if (patch.rawPendingHooks !== undefined) {
      next.bookBible.rawPendingHooks = patch.rawPendingHooks;
    }
    if (patch.createdAt !== undefined) next.bookBible.createdAt = patch.createdAt;
  }

  if (delta.worldClockPatch) {
    if (delta.worldClockPatch.currentChapter !== undefined) {
      next.worldClock.currentChapter = delta.worldClockPatch.currentChapter;
    }
    if (delta.worldClockPatch.storyTime !== undefined) {
      next.worldClock.storyTime = delta.worldClockPatch.storyTime;
    }
  }

  if (delta.characterOps) {
    for (const c of delta.characterOps.upsert) {
      const idx = next.characters.findIndex((x) => x.id === c.id);
      if (idx >= 0) next.characters[idx] = c;
      else next.characters.push(c);
    }
    for (const id of delta.characterOps.remove) {
      const idx = next.characters.findIndex((x) => x.id === id);
      if (idx >= 0) next.characters.splice(idx, 1);
    }
  }

  if (delta.hookOps) {
    for (const h of delta.hookOps.upsert) {
      const idx = next.hooks.findIndex((x) => x.id === h.id);
      if (idx >= 0) next.hooks[idx] = h;
      else next.hooks.push(h);
    }
    for (const id of delta.hookOps.resolve) {
      const idx = next.hooks.findIndex((x) => x.id === id);
      if (idx >= 0) {
        const existing = next.hooks[idx] as Hook;
        next.hooks[idx] = { ...existing, status: "resolved" };
      }
    }
    for (const id of delta.hookOps.defer) {
      const idx = next.hooks.findIndex((x) => x.id === id);
      if (idx >= 0) {
        const existing = next.hooks[idx] as Hook;
        next.hooks[idx] = { ...existing, status: "deferred" };
      }
    }
    // mention is intentionally a no-op on hook state.
  }

  for (const summary of delta.summaryAppends ?? []) {
    const idx = next.summaries.findIndex((s) => s.chapter === summary.chapter);
    if (idx >= 0) next.summaries[idx] = summary;
    else next.summaries.push(summary);
  }

  // Apply consolidations: drop the named chapter summaries, append the
  // consolidated entry. Keeping the array sorted by chapter is not
  // required for correctness — anyone who renders this can sort lazily.
  // `?? []` tolerates older delta literals that predate this op.
  for (const c of delta.summaryConsolidations ?? []) {
    const drop = new Set(c.removeChapters);
    next.summaries = next.summaries.filter((s) => !drop.has(s.chapter));
    next.summaries.push(c.appendSummary);
  }

  if (delta.temporalFactOps) {
    for (const f of delta.temporalFactOps.upsert) {
      const idx = next.temporalFacts.findIndex((x) => x.id === f.id);
      if (idx >= 0) next.temporalFacts[idx] = f;
      else next.temporalFacts.push(f);
      supersedeOlderExclusiveFacts(next.temporalFacts, f);
    }
    for (const id of delta.temporalFactOps.retract) {
      const idx = next.temporalFacts.findIndex((x) => x.id === id);
      if (idx >= 0) {
        next.temporalFacts[idx] = { ...next.temporalFacts[idx]!, validUntil: delta.chapter };
      }
    }
    for (const e of delta.temporalFactOps.expire) {
      const idx = next.temporalFacts.findIndex((x) => x.id === e.id);
      if (idx >= 0) {
        next.temporalFacts[idx] = { ...next.temporalFacts[idx]!, validUntil: e.until };
      }
    }
  }

  if (delta.factUsageStatsOps) {
    for (const [factId, stats] of Object.entries(delta.factUsageStatsOps.upsert)) {
      next.factUsageStats[factId] = stats;
    }
  }

  if (delta.decisionOps) {
    for (const d of delta.decisionOps.upsert) {
      const idx = next.decisions.findIndex((x) => x.id === d.id);
      if (idx >= 0) next.decisions[idx] = d;
      else next.decisions.push(d);
    }
    for (const s of delta.decisionOps.setStatus) {
      const idx = next.decisions.findIndex((x) => x.id === s.id);
      if (idx >= 0) next.decisions[idx] = { ...next.decisions[idx]!, status: s.status };
    }
  }

  if (delta.tasteRuleOps) {
    for (const t of delta.tasteRuleOps.upsert) {
      const idx = next.tasteRules.findIndex((x) => x.id === t.id);
      if (idx >= 0) next.tasteRules[idx] = t;
      else next.tasteRules.push(t);
    }
    for (const s of delta.tasteRuleOps.setStatus) {
      const idx = next.tasteRules.findIndex((x) => x.id === s.id);
      if (idx >= 0) next.tasteRules[idx] = { ...next.tasteRules[idx]!, status: s.status };
    }
  }

  if (delta.secretOps) {
    for (const s of delta.secretOps.upsert) {
      const idx = next.secrets.findIndex((x) => x.id === s.id);
      if (idx >= 0) next.secrets[idx] = s;
      else next.secrets.push(s);
    }
    for (const st of delta.secretOps.setStatus) {
      const idx = next.secrets.findIndex((x) => x.id === st.id);
      if (idx >= 0) next.secrets[idx] = { ...next.secrets[idx]!, status: st.status };
    }
  }

  if (delta.stagedOutlineOps) {
    for (const o of delta.stagedOutlineOps.upsert) {
      const idx = next.stagedOutlines.findIndex((x) => x.chapter === o.chapter);
      if (idx >= 0) next.stagedOutlines[idx] = o;
      else next.stagedOutlines.push(o);
    }
    for (const s of delta.stagedOutlineOps.setStatus) {
      const idx = next.stagedOutlines.findIndex((x) => x.chapter === s.chapter);
      if (idx >= 0) next.stagedOutlines[idx] = { ...next.stagedOutlines[idx]!, status: s.status };
    }
  }

  // p7-2-ad: continuity audit reviews. upsert-by-reviewId + append acceptances.
  // Kept symmetric with deltaSliceKeys so provenance is never stamped for a
  // review that wasn't actually written (the dual-review MAJOR).
  if (delta.continuityAuditReviewOps) {
    for (const r of delta.continuityAuditReviewOps.upsert) {
      const idx = next.continuityAuditReviews.findIndex((x) => x.reviewId === r.reviewId);
      if (idx >= 0) next.continuityAuditReviews[idx] = r;
      else next.continuityAuditReviews.push(r);
    }
    for (const a of delta.continuityAuditReviewOps.addAcceptance) {
      const idx = next.continuityAuditReviews.findIndex((x) => x.reviewId === a.reviewId);
      if (idx >= 0) {
        const review = next.continuityAuditReviews[idx]!;
        next.continuityAuditReviews[idx] = {
          ...review,
          acceptances: [...review.acceptances, a.acceptance],
        };
      }
    }
  }

  // p7-2-ad: continuity audit cache (durable audit trail). upsert-by-cacheId +
  // curator status patch. Marker advancement (lastValidContinuityAuditChapter)
  // is intentionally NOT done here — that policy lands with the gate in Ship 3.
  if (delta.continuityAuditCacheOps) {
    for (const c of delta.continuityAuditCacheOps.upsert) {
      const idx = next.continuityAuditCache.findIndex((x) => x.cacheId === c.cacheId);
      if (idx >= 0) next.continuityAuditCache[idx] = c;
      else next.continuityAuditCache.push(c);
    }
    for (const s of delta.continuityAuditCacheOps.setCuratorStatus) {
      const idx = next.continuityAuditCache.findIndex((x) => x.cacheId === s.cacheId);
      if (idx >= 0) {
        next.continuityAuditCache[idx] = {
          ...next.continuityAuditCache[idx]!,
          curatorParseStatus: s.status,
          ...(s.proposalIds !== undefined ? { proposalIds: s.proposalIds } : {}),
        };
      }
    }
  }

  if (delta.predicateKeywordProposalOps) {
    for (const p of delta.predicateKeywordProposalOps.upsert) {
      const idx = next.predicateKeywordProposals.findIndex((x) => x.id === p.id);
      if (idx >= 0) {
        const existing = next.predicateKeywordProposals[idx]!;
        if (existing.status === "proposed") {
          next.predicateKeywordProposals[idx] = p;
        }
      } else {
        next.predicateKeywordProposals.push(p);
      }
    }
    for (const s of delta.predicateKeywordProposalOps.setStatus) {
      const idx = next.predicateKeywordProposals.findIndex((x) => x.id === s.id);
      if (idx >= 0) {
        next.predicateKeywordProposals[idx] = {
          ...next.predicateKeywordProposals[idx]!,
          status: s.status,
        };
      }
    }
  }

  if (delta.cpfSuppressionMaskOps) {
    for (const m of delta.cpfSuppressionMaskOps.upsert) {
      const idx = next.cpfSuppressionMasks.findIndex((x) => x.maskId === m.maskId);
      if (idx >= 0) next.cpfSuppressionMasks[idx] = m;
      else next.cpfSuppressionMasks.push(m);
    }
    for (const s of delta.cpfSuppressionMaskOps.setStatus) {
      const idx = next.cpfSuppressionMasks.findIndex((x) => x.maskId === s.maskId);
      if (idx >= 0) {
        next.cpfSuppressionMasks[idx] = {
          ...next.cpfSuppressionMasks[idx]!,
          status: s.status,
        };
      }
    }
  }

  if (delta.ruleWritebackPatchOps) {
    for (const p of delta.ruleWritebackPatchOps.upsert) {
      const idx = next.ruleWritebackPatches.findIndex((x) => x.id === p.id);
      if (idx >= 0) next.ruleWritebackPatches[idx] = p;
      else next.ruleWritebackPatches.push(p);
    }
    for (const s of delta.ruleWritebackPatchOps.setStatus) {
      const idx = next.ruleWritebackPatches.findIndex((x) => x.id === s.id);
      if (idx >= 0) {
        next.ruleWritebackPatches[idx] = {
          ...next.ruleWritebackPatches[idx]!,
          status: s.status,
        };
      }
    }
  }

  // Stamp provenance for every slice this delta touched.
  if (options.generatedBy) {
    for (const key of deltaSliceKeys(delta)) {
      next.provenance[key] = options.generatedBy;
    }
  }

  return next;
}

/**
 * Returns slice keys where the existing provenance has a different
 * major.minor than the proposed `generatedBy.promptVersion`. The patch
 * version is intentionally not considered (those bumps are
 * compatible-by-convention). Slices with no recorded provenance are
 * skipped — first-touch is never a drift event.
 *
 * Plan §8: "如果用新版本 prompt 改这个 truth → UI 显式提示『这条 state
 * 由旧版 prompt 生成，新版改可能漂移』并要求 user approve"。
 */
export function detectCrossVersionDrift(
  current: RuntimeState,
  delta: RuntimeStateDelta,
  generatedBy: SliceProvenance,
): ReadonlyArray<{ sliceKey: string; existing: SliceProvenance }> {
  const conflicts: { sliceKey: string; existing: SliceProvenance }[] = [];
  const newMajorMinor = majorMinor(generatedBy.promptVersion);
  for (const key of deltaSliceKeys(delta)) {
    const existing = current.provenance[key];
    if (!existing) continue;
    if (majorMinor(existing.promptVersion) !== newMajorMinor) {
      conflicts.push({ sliceKey: key, existing });
    }
  }
  return conflicts;
}

function majorMinor(semver: string): string {
  const parts = semver.split(".");
  return `${parts[0] ?? "0"}.${parts[1] ?? "0"}`;
}
