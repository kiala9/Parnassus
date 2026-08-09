/**
 * P9·RECON-EMIT slice R — pure name normalize + reconciler Codex target resolve.
 * Exact normalized canonical name wins over alias; never guess on ambiguity.
 */
import {
  normalizePlanningCatalogSurfaceV0,
  type CodexEntry,
  type CodexKind,
} from "@muses/writing-contracts";

export type ReconcilerCodexTargetResolved = {
  readonly status: "resolved";
  readonly entryId: string;
};

export type ReconcilerCodexTargetAmbiguous = {
  readonly status: "ambiguous";
  readonly candidateIds: readonly string[];
};

export type ReconcilerCodexTargetMissing = {
  readonly status: "missing";
};

export type ReconcilerCodexTargetResolution =
  | ReconcilerCodexTargetResolved
  | ReconcilerCodexTargetAmbiguous
  | ReconcilerCodexTargetMissing;

export interface ResolveReconcilerCodexTargetQuery {
  readonly kind: CodexKind;
  readonly name: string;
}

/**
 * Unicode NFKC → trim → collapse consecutive whitespace → case-fold.
 */
export function normalizeCodexEntityName(raw: string): string {
  return normalizePlanningCatalogSurfaceV0(raw);
}

/**
 * Resolve a reconciler-facing name against Codex entries.
 * Only non-archived entries of the requested kind participate.
 * Canonical-name exact (normalized) is tried first; aliases only if zero
 * canonical hits. Exactly one hit → resolved; multiple → ambiguous (ids
 * sorted); otherwise missing. Never picks arbitrarily.
 */
export function resolveReconcilerCodexTarget(
  entries: readonly CodexEntry[],
  query: ResolveReconcilerCodexTargetQuery,
): ReconcilerCodexTargetResolution {
  const needle = normalizeCodexEntityName(query.name);
  if (needle.length === 0) {
    return { status: "missing" };
  }

  const pool = entries.filter(
    (e) => e.kind === query.kind && e.status !== "archived",
  );

  const byCanonical = pool.filter(
    (e) => normalizeCodexEntityName(e.name) === needle,
  );
  if (byCanonical.length === 1) {
    return { status: "resolved", entryId: byCanonical[0]!.id };
  }
  if (byCanonical.length > 1) {
    return {
      status: "ambiguous",
      candidateIds: sortIds(byCanonical.map((e) => e.id)),
    };
  }

  const byAlias = pool.filter((e) =>
    e.aliases.some((alias) => normalizeCodexEntityName(alias) === needle),
  );
  if (byAlias.length === 1) {
    return { status: "resolved", entryId: byAlias[0]!.id };
  }
  if (byAlias.length > 1) {
    return {
      status: "ambiguous",
      candidateIds: sortIds(byAlias.map((e) => e.id)),
    };
  }

  return { status: "missing" };
}

function sortIds(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => a.localeCompare(b));
}
