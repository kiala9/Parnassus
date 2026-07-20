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
  /** Error prefix for a caller-facing boundary such as Pipeline refresh. */
  readonly context?: string;
}

function bookBibleDraftMatchesTruth(
  draft: RuntimeBookBibleDraft,
  truth: RuntimeState,
): boolean {
  const bible = truth.bookBible;
  return (
    bible.storyFrame === draft.storyFrame
    && bible.volumeMap === draft.volumeMap
    && bible.roles === draft.roles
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
  if (draft === undefined) return base;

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

  const seedHooks = draft.pendingHooks.trim().length === 0
    ? []
    : parsePendingHooksTable(draft.pendingHooks);
  const canonicalCreatedAt =
    typeof base.bookBible.createdAt === "string"
      && base.bookBible.createdAt.length > 0
      ? base.bookBible.createdAt
      : input.bookBibleCreatedAt;
  if (
    bookBibleDraftMatchesTruth(draft, base)
    && canonicalCreatedAt === base.bookBible.createdAt
    && seedHooksMatchTruth(seedHooks, base)
  ) {
    return base;
  }
  const delta: RuntimeStateDelta = {
    chapter: 0,
    bookBiblePatch: {
      storyFrame: draft.storyFrame,
      volumeMap: draft.volumeMap,
      roles: draft.roles,
      bookRules: draft.bookRules,
      rawPendingHooks: draft.pendingHooks,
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
