/**
 * Shared contract for rule-writeback → Codex world_rule entries.
 *
 * THREE producers must agree on this and must not drift:
 * - the live P5 apply path (source `reconciler`),
 * - the legacy migration backfill (source `migrated`),
 * - `planCodexSeed`, which is a separate first-migration entry point and is
 *   also called by the migration itself as an integrity gate
 *   (legacy-codex-migration.ts:1207).
 *
 * Everything identity- or shape-related lives here so those three cannot
 * disagree about what a correct entry looks like.
 */
import type { CodexEntry, RuleWritebackPatch } from "@muses/writing-contracts";

const RULE_WRITEBACK_ID_PREFIX = "codex:world_rule:rule-writeback:";

/** Same display name for every patch, deliberately — see resolution note below. */
export const RULE_WRITEBACK_ENTRY_NAME = "Rule Writeback";

/**
 * Canonical id for a patch's entry.
 *
 * These entries MUST be resolved by exact id only. The generic migration
 * resolver falls back to normalized-name matching, and because every
 * rule-writeback entry shares one display name, a second patch would resolve
 * onto the first patch's entry and never create its own id. That failure is
 * silent at exactly two applied patches (one name hit = "hit"); three or more
 * surface as "ambiguous". Keeping the name identical is intentional so tests
 * prove id-only resolution rather than accidental name uniqueness.
 */
export function ruleWritebackEntryId(patchId: string): string {
  return `${RULE_WRITEBACK_ID_PREFIX}${patchId}`;
}

export function isRuleWritebackEntryId(id: string): boolean {
  return id.startsWith(RULE_WRITEBACK_ID_PREFIX);
}

/**
 * The rule text. Byte-identical to the line the pre-P5 handler appended to
 * `bookBible.bookRules`, so the marker stays greppable and migrated books keep
 * the exact wording readers already saw.
 */
export function ruleWritebackRuleLine(
  patch: Pick<RuleWritebackPatch, "id" | "entityId" | "ruleFamily" | "rationale">,
): string {
  return `[rule-writeback:${patch.id}] ${patch.entityId}/${patch.ruleFamily}: ${patch.rationale}`;
}

/** Marker prefix alone — used to recognise a line as belonging to one patch. */
export function ruleWritebackMarker(patchId: string): string {
  return `[rule-writeback:${patchId}]`;
}

/** legacyKey recorded only on entries created by the migration backfill. */
export function ruleWritebackMigrationLegacyKey(patchId: string): string {
  return `bookBible/bookRules#rule-writeback:${patchId}`;
}

export type RuleWritebackProvenance = "migrated" | "reconciler";

export type RuleWritebackEntryClassification =
  | { readonly kind: "absent" }
  | { readonly kind: "canonical"; readonly provenance: RuleWritebackProvenance }
  | { readonly kind: "mismatch"; readonly reason: string };

function dataMatches(entry: CodexEntry, ruleLine: string): boolean {
  if (entry.kind !== "world_rule") return false;
  const data = entry.data;
  return (
    data.ruleType === "general"
    && data.scope === "universal"
    && data.constraints.length === 1
    && data.constraints[0] === ruleLine
    && data.raw === ruleLine
    // `forbiddenAbilities` is rendered by the planner and writer renderers, so
    // an entry carrying one is NOT the entry we would have written. Treating it
    // as recoverable truth would let a squatter's extra prohibitions ride along
    // under a patch we marked applied.
    && data.forbiddenAbilities === undefined
  );
}

/**
 * Fields both provenances must satisfy. `version` and the timestamps are
 * deliberately excluded — they move on legitimately.
 *
 * `revealChapter` / `visibilityRange` must be absent: an entry readers would
 * filter out, paired with a runtime patch marked `applied`, is precisely the
 * fork this whole package exists to prevent.
 */
function commonEnvelopeMismatch(
  entry: CodexEntry,
  expectedId: string,
  ruleLine: string,
): string | null {
  if (entry.id !== expectedId) return `id ${entry.id} !== ${expectedId}`;
  if (entry.kind !== "world_rule") return `kind ${entry.kind} !== world_rule`;
  if (entry.name !== RULE_WRITEBACK_ENTRY_NAME) return `name ${entry.name}`;
  if (entry.status !== "active") return `status ${entry.status}`;
  if (entry.aliases.length > 0) return "aliases not empty";
  if (entry.tags.length > 0) return "tags not empty";
  if (entry.links.length > 0) return "links not empty";
  if (entry.description !== undefined) return "description present";
  if (entry.notes !== undefined) return "notes present";
  if (entry.revealChapter !== undefined) return "revealChapter present";
  if (entry.visibilityRange !== undefined) return "visibilityRange present";
  if (!dataMatches(entry, ruleLine)) return "data does not match the exact rule line";
  return null;
}

/**
 * Classify an existing entry at a patch's canonical id.
 *
 * Two provenances are legitimate and they carry DIFFERENT provenance fields, so
 * a single expected object cannot describe both: a migration-backfilled entry
 * legitimately has the migration legacyKey and sourceChapter 0, while a
 * live-applied entry legitimately has no legacyKeys at all and whatever
 * decision chapter it was applied at. Comparing one against the other's
 * expectation would false-block a perfectly correct entry.
 *
 * `sourceChapter` is intentionally NOT constrained for the reconciler
 * projection: chapter 0 is a legal live apply, and the field that actually
 * distinguishes provenance is the legacyKey.
 */
export function classifyRuleWritebackEntry(
  entry: CodexEntry | undefined,
  patchId: string,
  ruleLine: string,
): RuleWritebackEntryClassification {
  if (!entry) return { kind: "absent" };

  const expectedId = ruleWritebackEntryId(patchId);
  const common = commonEnvelopeMismatch(entry, expectedId, ruleLine);
  if (common !== null) return { kind: "mismatch", reason: common };

  if (entry.source === "migrated") {
    const expectedKey = ruleWritebackMigrationLegacyKey(patchId);
    if (entry.legacyKeys.length !== 1 || entry.legacyKeys[0] !== expectedKey) {
      return { kind: "mismatch", reason: "migrated entry lacks its exact migration legacyKey" };
    }
    if (entry.sourceChapter !== 0) {
      return { kind: "mismatch", reason: `migrated entry sourceChapter ${String(entry.sourceChapter)} !== 0` };
    }
    return { kind: "canonical", provenance: "migrated" };
  }

  if (entry.source === "reconciler") {
    // Exactly empty, not merely "free of a migration key".
    if (entry.legacyKeys.length !== 0) {
      return { kind: "mismatch", reason: "reconciler entry has legacyKeys" };
    }
    // Must carry a real decision chapter. The VALUE is unconstrained (chapter 0
    // is a legal live apply), but a missing one means the entry was not written
    // by the live path and must not be treated as recoverable truth.
    if (typeof entry.sourceChapter !== "number") {
      return { kind: "mismatch", reason: "reconciler entry has no sourceChapter" };
    }
    return { kind: "canonical", provenance: "reconciler" };
  }

  return { kind: "mismatch", reason: `source ${entry.source} is neither migrated nor reconciler` };
}

/** Desired-entry input for the migration/seed backfill (source `migrated`). */
export function buildMigratedRuleWritebackDesired(
  patch: Pick<RuleWritebackPatch, "id" | "entityId" | "ruleFamily" | "rationale">,
): {
  readonly id: string;
  readonly kind: "world_rule";
  readonly name: string;
  readonly source: "migrated";
  readonly sourceChapter: 0;
  readonly legacyKeys: readonly string[];
  readonly data: {
    readonly ruleType: "general";
    readonly scope: "universal";
    readonly constraints: readonly string[];
    readonly raw: string;
  };
} {
  const ruleLine = ruleWritebackRuleLine(patch);
  return {
    id: ruleWritebackEntryId(patch.id),
    kind: "world_rule",
    name: RULE_WRITEBACK_ENTRY_NAME,
    source: "migrated",
    sourceChapter: 0,
    legacyKeys: [ruleWritebackMigrationLegacyKey(patch.id)],
    data: {
      ruleType: "general",
      scope: "universal",
      constraints: [ruleLine],
      raw: ruleLine,
    },
  };
}
