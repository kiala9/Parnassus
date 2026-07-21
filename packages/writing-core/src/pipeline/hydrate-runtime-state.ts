import type {
  Hook,
  RuntimeState,
  RuntimeStateDelta,
  SliceProvenance,
} from "@muses/writing-contracts";
import {
  isBlankBook,
  RuntimeStateSchema,
} from "@muses/writing-contracts";
import { parsePendingHooksTable } from "../architect/pending-hooks-parser.js";
import { applyDelta } from "../diff/apply-delta.js";

export interface RuntimeBookBibleDraft {
  readonly storyFrame: string;
  readonly volumeMap: string;
  readonly roles: string;
  readonly bookRules: string;
  readonly pendingHooks: string;
}

export interface HydrateRuntimeStateInput {
  readonly truth: unknown;
  readonly chapter: number;
  readonly bookBibleDraft?: RuntimeBookBibleDraft;
  /** Durable draft-envelope timestamp used for a deterministic projection. */
  readonly bookBibleCreatedAt?: string;
  /**
   * Foundation version of the book. RETIRE-b/P7: a V2 book's canonical sources
   * are the typed story frame + Codex, so hydration must NOT project the legacy
   * roles/bookRules/rawPendingHooks prose or seed runtime hooks from
   * pendingHooks — and must CLEAR any stale pre-P7 mirror already on disk.
   * Absent → V1 (contract default for unversioned books).
   */
  readonly foundationVersion?: 1 | 2;
  /** Error prefix for a caller-facing boundary such as Pipeline refresh. */
  readonly context?: string;
}

function bookBibleDraftMatchesTruth(
  draft: RuntimeBookBibleDraft,
  truth: RuntimeState,
  isV2: boolean,
): boolean {
  const bible = truth.bookBible;
  if (bible.storyFrame !== draft.storyFrame || bible.volumeMap !== draft.volumeMap) {
    return false;
  }
  if (isV2) {
    // V2 canonical: story frame + Codex only. A matching V2 truth has the legacy
    // mirror already CLEARED — so a pre-P7 snapshot that still carries prose is
    // a mismatch and gets re-projected (cleared) below.
    return (
      bible.roles === "" && bible.bookRules === "" && bible.rawPendingHooks === ""
    );
  }
  return (
    bible.roles === draft.roles
    && bible.bookRules === draft.bookRules
    && bible.rawPendingHooks === draft.pendingHooks
  );
}

function hookMatches(left: Hook, right: Hook): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function seedHooksMatchTruth(
  seedHooks: readonly Hook[],
  truth: RuntimeState,
): boolean {
  return seedHooks.every((seed) => {
    const existing = truth.hooks.find((hook) => hook.id === seed.id);
    return existing !== undefined && hookMatches(existing, seed);
  });
}

/**
 * Pure disk-hydration projection shared by BookManager migration planning and
 * Pipeline cache refresh. It parses/normalizes snapshot truth before reading
 * any legacy fields and applies an optional final BookBible draft without
 * mutating a Pipeline or emitting lifecycle events.
 */
export function hydrateRuntimeState(
  input: HydrateRuntimeStateInput,
): RuntimeState {
  const context = input.context ?? "hydrateRuntimeState";
  const chapter = input.chapter;
  if (!Number.isSafeInteger(chapter) || chapter < 0) {
    throw new Error(
      `${context}: chapter must be a non-negative safe integer, got ${String(chapter)}`,
    );
  }

  const parsed = RuntimeStateSchema.safeParse(input.truth);
  if (!parsed.success) {
    throw new Error(`${context}: truth failed RuntimeStateSchema: ${parsed.error.message}`);
  }
  const base = parsed.data;
  const draft = input.bookBibleDraft;
  if (draft === undefined) {
    // RETIRE-b/P7: BookManager may hydrate/cache-refresh a V2 book with no final
    // draft. Without a draft there is nothing to re-project, but a stale pre-P7
    // roles/bookRules/rawPendingHooks mirror must still be CLEARED so it cannot
    // survive a reopen. Pure in-memory projection — never an unsolicited persist;
    // idempotent (only rebuilds when the mirror is actually non-empty).
    //
    // Scope is the three prose-mirror fields ONLY — the runtime hook cache is
    // deliberately NOT purged (bozo P7 data-layer ruling: DEFER). For V2 books
    // the runtime hook array is a derived Codex-projection cache, not canonical
    // generation truth: Pipeline.compose overwrites the Composer readModel with
    // the Codex projection and buildNarrativeReadModel rebuilds hooks from Codex,
    // so a blind array delete here would risk dropping valid Codex-projected rows
    // before the next projection (legacy vs projected rows are structurally
    // indistinguishable on reopen). Hydration only stops seeding new rows.
    if (input.foundationVersion === 2) {
      const b = base.bookBible;
      if (b.roles !== "" || b.bookRules !== "" || b.rawPendingHooks !== "") {
        return {
          ...base,
          bookBible: { ...b, roles: "", bookRules: "", rawPendingHooks: "" },
        };
      }
    }
    return base;
  }

  for (const key of [
    "storyFrame",
    "volumeMap",
    "roles",
    "bookRules",
    "pendingHooks",
  ] as const) {
    if (typeof draft[key] !== "string") {
      throw new Error(`${context}: bookBibleDraft.${key} must be a string`);
    }
  }
  if (
    typeof input.bookBibleCreatedAt !== "string"
    || input.bookBibleCreatedAt.length === 0
  ) {
    throw new Error(
      `${context}: bookBibleCreatedAt must be a non-empty string when bookBibleDraft is provided`,
    );
  }

  if (isBlankBook(base) && chapter > 0) {
    throw new Error(
      `${context}: cannot hydrate blank-book bible draft at chapter ${chapter} `
        + "(bookBible locked after chapter 1)",
    );
  }

  const isV2 = input.foundationVersion === 2;
  // V2 never seeds runtime hooks from pendingHooks — hooks are Codex-owned.
  const seedHooks = isV2 || draft.pendingHooks.trim().length === 0
    ? []
    : parsePendingHooksTable(draft.pendingHooks);
  const canonicalCreatedAt =
    typeof base.bookBible.createdAt === "string"
      && base.bookBible.createdAt.length > 0
      ? base.bookBible.createdAt
      : input.bookBibleCreatedAt;
  if (
    bookBibleDraftMatchesTruth(draft, base, isV2)
    && canonicalCreatedAt === base.bookBible.createdAt
    && seedHooksMatchTruth(seedHooks, base)
  ) {
    return base;
  }
  const delta: RuntimeStateDelta = {
    chapter: 0,
    // V2: story frame + Codex are canonical. Project storyFrame/volumeMap only,
    // and CLEAR the legacy prose (roles/bookRules/rawPendingHooks) — the empty
    // overwrite is what removes a stale pre-P7 mirror from a reopened V2 book.
    // V1 keeps the full legacy projection (its migration ingress reads it).
    bookBiblePatch: {
      storyFrame: draft.storyFrame,
      volumeMap: draft.volumeMap,
      roles: isV2 ? "" : draft.roles,
      bookRules: isV2 ? "" : draft.bookRules,
      rawPendingHooks: isV2 ? "" : draft.pendingHooks,
      createdAt: canonicalCreatedAt,
    },
    hookOps: {
      upsert: seedHooks,
      mention: [],
      resolve: [],
      defer: [],
    },
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  };
  const provenance: SliceProvenance = {
    agent: "architect",
    promptVersion: "0.0.1",
    model: "system-hydrate",
    chapter: 0,
  };
  const hydrated = applyDelta(base, delta, { generatedBy: provenance });
  const reparsed = RuntimeStateSchema.safeParse(hydrated);
  if (!reparsed.success) {
    throw new Error(
      `${context}: hydrated truth failed RuntimeStateSchema: ${reparsed.error.message}`,
    );
  }
  return reparsed.data;
}
