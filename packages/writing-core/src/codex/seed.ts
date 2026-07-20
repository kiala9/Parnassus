import {
  CodexEntryInputSchema,
  CodexEntrySchema,
  RuntimeStateSchema,
  type Character,
  type CodexEntry,
  type CodexEntryInput,
  type Hook,
  type RuntimeState,
  type Secret,
} from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import { commitBookTransaction } from "./book-transaction.js";
import {
  buildMigratedRuleWritebackDesired,
  classifyRuleWritebackEntry,
} from "./rule-writeback-entry.js";

const WORLD_RULE_ID = "codex:world_rule:book-rules";
const SECRET_ID_PREFIX = "codex:secret:";

export type CodexSeedBlockerCode =
  | "orphan_secret"
  | "schema"
  | "collision"
  | "unknown";

export interface CodexSeedBlocker {
  readonly code: CodexSeedBlockerCode;
  readonly message: string;
  readonly entryId?: string;
}

export interface CodexSeedCounts {
  readonly candidates: number;
  readonly create: number;
  readonly patchMissing: number;
  readonly alreadyCovered: number;
  readonly preservedManual: number;
  readonly blockers: number;
}

/**
 * Pure seed plan: no store mutation. Drives seed-status UI and the atomic
 * commit path (#103118 / P9·SEED A–G).
 */
export interface CodexSeedPlan {
  readonly create: readonly CodexEntryInput[];
  /** Full upsert payloads that only fill missing shallow data fields. */
  readonly patchMissing: readonly CodexEntryInput[];
  /** Deterministic ids already present and fully covered (no write). */
  readonly alreadyCovered: readonly string[];
  /** Existing manual entries whose user-owned fields are preserved. */
  readonly preservedManual: readonly string[];
  readonly blockers: readonly CodexSeedBlocker[];
  /** Union of create + patchMissing + alreadyCovered ids. */
  readonly candidates: readonly string[];
  readonly counts: CodexSeedCounts;
}

function countsOf(
  create: readonly unknown[],
  patchMissing: readonly unknown[],
  alreadyCovered: readonly unknown[],
  preservedManual: readonly unknown[],
  blockers: readonly unknown[],
): CodexSeedCounts {
  return {
    candidates: create.length + patchMissing.length + alreadyCovered.length,
    create: create.length,
    patchMissing: patchMissing.length,
    alreadyCovered: alreadyCovered.length,
    preservedManual: preservedManual.length,
    blockers: blockers.length,
  };
}

/**
 * Pure plan from RuntimeState + current Codex entries.
 * Does not write. Blockers mean accept must no-op (zero writes).
 */
export function planCodexSeed(
  state: RuntimeState,
  entries: readonly CodexEntry[],
): CodexSeedPlan {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const create: CodexEntryInput[] = [];
  const patchMissing: CodexEntryInput[] = [];
  const alreadyCovered: string[] = [];
  const preservedManual: string[] = [];
  const blockers: CodexSeedBlocker[] = [];
  const plannedIds = new Set<string>();
  const seenRuntimeCharacter = new Set<string>();
  const seenRuntimeHook = new Set<string>();
  const seenRuntimeSecret = new Set<string>();

  const claimPlanned = (id: string): boolean => {
    if (plannedIds.has(id)) {
      blockers.push({
        code: "collision",
        message: `duplicate planned seed id ${id}`,
        entryId: id,
      });
      return false;
    }
    plannedIds.add(id);
    return true;
  };

  for (const c of state.characters) {
    if (seenRuntimeCharacter.has(c.id)) {
      blockers.push({
        code: "collision",
        message: `duplicate runtime character id ${c.id}`,
        entryId: `codex:character:${c.id}`,
      });
      continue;
    }
    seenRuntimeCharacter.add(c.id);

    const id = `codex:character:${c.id}`;
    const existing = byId.get(id);
    if (!existing) {
      if (!claimPlanned(id)) continue;
      create.push(characterInput(c, id));
      continue;
    }
    if (existing.kind !== "character") {
      blockers.push({
        code: "collision",
        message: `seed id ${id} exists as ${existing.kind}, expected character`,
        entryId: id,
      });
      continue;
    }
    if (existing.source === "manual") preservedManual.push(id);
    const patched = patchCharacterInput(existing, c);
    if (patched) {
      if (!claimPlanned(id)) continue;
      patchMissing.push(patched);
    } else if (claimPlanned(id)) {
      alreadyCovered.push(id);
    }
  }

  const bookRules = state.bookBible.bookRules?.trim();
  if (bookRules) {
    const existing = byId.get(WORLD_RULE_ID);
    if (!existing) {
      if (claimPlanned(WORLD_RULE_ID)) {
        create.push({
          kind: "world_rule",
          id: WORLD_RULE_ID,
          name: "Book Rules",
          legacyKeys: ["bookBible/bookRules"],
          data: { ruleType: "general", scope: "universal", constraints: [], raw: bookRules },
        });
      }
    } else if (existing.kind !== "world_rule") {
      blockers.push({
        code: "collision",
        message: `seed id ${WORLD_RULE_ID} exists as ${existing.kind}, expected world_rule`,
        entryId: WORLD_RULE_ID,
      });
    } else {
      if (existing.source === "manual") preservedManual.push(WORLD_RULE_ID);
      if (claimPlanned(WORLD_RULE_ID)) alreadyCovered.push(WORLD_RULE_ID);
    }
  }

  // Rule-writeback backfill. This is a SEPARATE first-migration entry point
  // from the migration's desired-build (and the migration also calls this
  // function as an integrity gate), so it must plan the same entries or a
  // direct seed would leave applied patches without their structured entry.
  // Shape and classification come from the shared helper so the two producers
  // cannot drift.
  for (const patch of state.ruleWritebackPatches ?? []) {
    if (patch.status !== "applied") continue;
    const desired = buildMigratedRuleWritebackDesired(patch);
    const existing = byId.get(desired.id);
    const classification = classifyRuleWritebackEntry(
      existing,
      patch.id,
      desired.data.raw,
    );
    if (classification.kind === "absent") {
      if (claimPlanned(desired.id)) {
        create.push({
          kind: "world_rule",
          id: desired.id,
          name: desired.name,
          // Required by the migrated envelope — without it a direct first seed
          // writes an entry the classifier then rejects on every later run.
          sourceChapter: desired.sourceChapter,
          legacyKeys: [...desired.legacyKeys],
          data: {
            ruleType: desired.data.ruleType,
            scope: desired.data.scope,
            constraints: [...desired.data.constraints],
            raw: desired.data.raw,
          },
        });
      }
      continue;
    }
    if (classification.kind === "canonical") {
      // Either provenance is legitimate here: `migrated` is our own idempotent
      // re-run, `reconciler` is an entry the live P5 path already wrote. Zero
      // writes either way.
      if (claimPlanned(desired.id)) alreadyCovered.push(desired.id);
      continue;
    }
    blockers.push({
      code: existing && existing.kind !== "world_rule" ? "collision" : "schema",
      message: `rule-writeback entry ${desired.id} is not canonical: ${classification.reason}`,
      entryId: desired.id,
    });
  }

  for (const h of state.hooks) {
    if (seenRuntimeHook.has(h.id)) {
      blockers.push({
        code: "collision",
        message: `duplicate runtime hook id ${h.id}`,
        entryId: `codex:hook:${h.id}`,
      });
      continue;
    }
    seenRuntimeHook.add(h.id);

    const id = `codex:hook:${h.id}`;
    const existing = byId.get(id);
    if (!existing) {
      if (!claimPlanned(id)) continue;
      create.push(hookInput(h, id));
      continue;
    }
    if (existing.kind !== "hook") {
      blockers.push({
        code: "collision",
        message: `seed id ${id} exists as ${existing.kind}, expected hook`,
        entryId: id,
      });
      continue;
    }
    if (existing.source === "manual") preservedManual.push(id);
    const patched = patchHookInput(existing, h);
    if (patched) {
      if (!claimPlanned(id)) continue;
      patchMissing.push(patched);
    } else if (claimPlanned(id)) {
      alreadyCovered.push(id);
    }
  }

  for (const secret of state.secrets) {
    if (seenRuntimeSecret.has(secret.id)) {
      blockers.push({
        code: "collision",
        message: `duplicate runtime secret id ${secret.id}`,
        entryId: `codex:secret:${secret.id}`,
      });
      continue;
    }
    seenRuntimeSecret.add(secret.id);

    const id = `codex:secret:${secret.id}`;
    const existing = byId.get(id);
    if (!existing) {
      if (!claimPlanned(id)) continue;
      create.push(secretInput(secret, id));
      continue;
    }
    if (existing.kind !== "secret") {
      blockers.push({
        code: "collision",
        message: `seed id ${id} exists as ${existing.kind}, expected secret`,
        entryId: id,
      });
      continue;
    }
    if (existing.source === "manual") preservedManual.push(id);
    const patched = patchSecretInput(existing, secret);
    // source present but no revealChapter → leave as-is (alreadyCovered), do NOT
    // block whole seed / second seed (#104257).
    if (patched) {
      if (!claimPlanned(id)) continue;
      patchMissing.push(patched);
    } else if (claimPlanned(id)) {
      alreadyCovered.push(id);
    }
  }

  // True orphan only: missing revealChapter AND no RuntimeState source at all.
  for (const existing of entries) {
    if (existing.kind !== "secret") continue;
    if (existing.data.revealChapter !== undefined) continue;
    const runtimeId = legacyRuntimeId(existing, "secrets/");
    const source = state.secrets.find((s) => s.id === runtimeId);
    if (!source) {
      if (!blockers.some((b) => b.entryId === existing.id && b.code === "orphan_secret")) {
        blockers.push({
          code: "orphan_secret",
          message: `seedCodexFromRuntime: secret ${existing.id} missing revealChapter, no RuntimeState source`,
          entryId: existing.id,
        });
      }
    }
  }

  const preservedManualDeduped = [...new Set(preservedManual)];
  const candidates = [
    ...create.map((e) => String(e.id)),
    ...patchMissing.map((e) => String(e.id)),
    ...alreadyCovered,
  ];

  return {
    create,
    patchMissing,
    alreadyCovered,
    preservedManual: preservedManualDeduped,
    blockers,
    candidates,
    counts: countsOf(
      create,
      patchMissing,
      alreadyCovered,
      preservedManualDeduped,
      blockers,
    ),
  };
}

export type CodexSeedStatusKind = "eligible" | "not-needed" | "blocked";

export interface CodexSeedStatusResult {
  readonly status: CodexSeedStatusKind;
  readonly counts: CodexSeedCounts;
  readonly blockers: readonly CodexSeedBlocker[];
  /** True when accept should flip codexSeeded even if create===0. */
  readonly shouldMarkSeeded: boolean;
}

/**
 * Derive seed-status for IPC (never BookSummary).
 */
export function deriveCodexSeedStatus(
  state: RuntimeState,
  entries: readonly CodexEntry[],
): CodexSeedStatusResult {
  const plan = planCodexSeed(state, entries);
  if (plan.blockers.length > 0) {
    return {
      status: "blocked",
      counts: plan.counts,
      blockers: plan.blockers,
      shouldMarkSeeded: false,
    };
  }
  if (state.codexSeeded) {
    return {
      status: "not-needed",
      counts: plan.counts,
      blockers: [],
      shouldMarkSeeded: false,
    };
  }
  if (plan.counts.candidates === 0) {
    return {
      status: "not-needed",
      counts: plan.counts,
      blockers: [],
      shouldMarkSeeded: false,
    };
  }
  return {
    status: "eligible",
    counts: plan.counts,
    blockers: [],
    shouldMarkSeeded: true,
  };
}

export interface CodexSeedCommitResult {
  readonly ok: boolean;
  readonly seeded: number;
  readonly patched: number;
  readonly markedSeeded: boolean;
  /** Actual entry ids written by the seed kernel (excludes semantic no-ops). */
  readonly changedIds: readonly string[];
  readonly error?: string;
  readonly code?: string;
  readonly plan: CodexSeedPlan;
}

/**
 * Schema-gate RuntimeState + entries + planned inputs before any write (D).
 */
function schemaGate(
  state: RuntimeState,
  entries: readonly CodexEntry[],
  plan: CodexSeedPlan,
): CodexSeedBlocker | null {
  const stateParsed = RuntimeStateSchema.safeParse(state);
  if (!stateParsed.success) {
    return {
      code: "schema",
      message: `RuntimeState schema: ${stateParsed.error.message}`,
    };
  }
  for (const entry of entries) {
    const r = CodexEntrySchema.safeParse(entry);
    if (!r.success) {
      const entryId =
        typeof entry === "object" && entry && "id" in entry
          ? String((entry as { id: unknown }).id)
          : undefined;
      return {
        code: "schema",
        message: `existing entry schema: ${r.error.message}`,
        ...(entryId !== undefined ? { entryId } : {}),
      };
    }
  }
  for (const input of [...plan.create, ...plan.patchMissing]) {
    const r = CodexEntryInputSchema.safeParse(input);
    if (!r.success) {
      const entryId = input.id !== undefined ? String(input.id) : undefined;
      return {
        code: "schema",
        message: `planned input schema: ${r.error.message}`,
        ...(entryId !== undefined ? { entryId } : {}),
      };
    }
  }
  return null;
}

/**
 * Accept-time re-plan from live store, full validate, batch commit with
 * rollback. Mark runtime only after batch success; markedSeeded only if
 * callback completes (E / G).
 */
export function commitCodexSeedFromRuntime(
  state: RuntimeState,
  store: CodexStore,
  options?: { markCodexSeeded?: () => void },
): CodexSeedCommitResult {
  const emptyPlan: CodexSeedPlan = {
    create: [],
    patchMissing: [],
    alreadyCovered: [],
    preservedManual: [],
    blockers: [],
    candidates: [],
    counts: countsOf([], [], [], [], []),
  };
  const emptyFail = (
    error: string,
    code: string,
    plan: CodexSeedPlan = emptyPlan,
  ): CodexSeedCommitResult => ({
    ok: false,
    seeded: 0,
    patched: 0,
    markedSeeded: false,
    changedIds: [],
    error,
    code,
    plan,
  });

  // D: schema-parse RuntimeState BEFORE plan (invalid state must not throw)
  const stateParsed = RuntimeStateSchema.safeParse(state);
  if (!stateParsed.success) {
    return emptyFail(`RuntimeState schema: ${stateParsed.error.message}`, "schema");
  }
  const safeState = stateParsed.data;

  // G: always re-plan from current store at accept time
  const plan = planCodexSeed(safeState, store.list());

  const schemaBlocker = schemaGate(safeState, store.list(), plan);
  if (schemaBlocker) {
    return emptyFail(schemaBlocker.message, schemaBlocker.code, plan);
  }

  if (plan.blockers.length > 0) {
    const first = plan.blockers[0]!;
    return emptyFail(first.message, first.code, plan);
  }

  const txn = commitBookTransaction({
    validate: () => {
      // Re-check blockers + schema (idempotent, zero mutation)
      const replan = planCodexSeed(safeState, store.list());
      if (replan.blockers.length > 0) {
        const first = replan.blockers[0]!;
        return { ok: false as const, error: first.message, code: first.code };
      }
      const gate = schemaGate(safeState, store.list(), replan);
      if (gate) {
        return { ok: false as const, error: gate.message, code: gate.code };
      }
      return { ok: true as const };
    },
    apply: () => {
      // Use latest plan inside apply (store may have changed between validate calls)
      const livePlan = planCodexSeed(safeState, store.list());
      if (livePlan.blockers.length > 0) {
        throw new Error(livePlan.blockers[0]!.message);
      }
      const gate = schemaGate(safeState, store.list(), livePlan);
      if (gate) throw new Error(gate.message);

      const ops: Array<{
        input: CodexEntryInput;
        expectedVersion: number | null;
        source?: "migrated" | "manual" | "extracted";
      }> = [
        ...livePlan.create.map((input) => ({
          input,
          expectedVersion: null as number | null,
          source: "migrated" as const,
        })),
        ...livePlan.patchMissing.map((input) => {
          const id = input.id;
          if (!id) {
            throw new Error("patchMissing entry missing id");
          }
          const cur = store.get(id);
          if (!cur) {
            throw new Error(`patchMissing target missing: ${id}`);
          }
          return {
            input,
            expectedVersion: cur.version,
            source: (input.source ?? "migrated") as "migrated" | "manual" | "extracted",
          };
        }),
      ];

      // E: batch with disk/memory rollback seam; undo if mark throws (#104257)
      const batch = store.applyBatchForSeed(ops);

      let markedSeeded = false;
      const shouldMark =
        !safeState.codexSeeded
        && livePlan.blockers.length === 0
        && livePlan.counts.candidates > 0;
      if (shouldMark && options?.markCodexSeeded) {
        try {
          options.markCodexSeeded();
          markedSeeded = true;
        } catch (markErr) {
          // Codex must not stay committed if flag flip fails
          try {
            batch.undo();
          } catch (undoErr) {
            throw new AggregateError(
              [
                markErr instanceof Error ? markErr : new Error(String(markErr)),
                undoErr instanceof Error ? undoErr : new Error(String(undoErr)),
              ],
              "markCodexSeeded failed and batch undo also failed",
            );
          }
          throw markErr;
        }
      }

      return {
        seeded: livePlan.create.length,
        patched: livePlan.patchMissing.length,
        markedSeeded,
        plan: livePlan,
        /** Actual ids written (excludes semantic no-ops). */
        changedIds: batch.changedIds,
      };
    },
  });

  if (!txn.ok) {
    return {
      ok: false,
      seeded: 0,
      patched: 0,
      markedSeeded: false,
      changedIds: [] as string[],
      error: txn.error,
      ...(txn.code !== undefined ? { code: txn.code } : {}),
      plan,
    };
  }
  return {
    ok: true,
    seeded: txn.value.seeded,
    patched: txn.value.patched,
    markedSeeded: txn.value.markedSeeded,
    plan: txn.value.plan,
    changedIds: txn.value.changedIds,
  };
}

/**
 * First-open migration wrapper. Throws on blockers (legacy fail-loud tests).
 */
export function seedCodexFromRuntime(
  state: RuntimeState,
  store: CodexStore,
): { seeded: number } {
  const result = commitCodexSeedFromRuntime(state, store);
  if (!result.ok) {
    throw new Error(result.error ?? "seedCodexFromRuntime failed");
  }
  return { seeded: result.seeded };
}

// ── builders / pure patch helpers ─────────────────────────────────────

function characterInput(c: Character, id: string): CodexEntryInput {
  return {
    kind: "character",
    id,
    name: c.name,
    aliases: c.aliases,
    tags: c.tags,
    legacyKeys: [`characters/${c.id}`],
    data: {
      role: c.role,
      contrastDetail: c.contrastDetail,
      currentLocation: c.currentLocation,
      currentState: c.currentState,
      knownInfo: c.knownInfo,
      unknownInfo: c.unknownInfo,
    },
  };
}

function hookInput(h: Hook, id: string): CodexEntryInput {
  return {
    kind: "hook",
    id,
    name: h.description.slice(0, 40) || h.id,
    legacyKeys: [`hooks/${h.id}`],
    data: {
      description: h.description,
      type: h.type,
      startChapter: h.startChapter,
      expectedPayoff: h.expectedPayoff,
      payoffTiming: h.payoffTiming,
      promoted: h.promoted,
      coreHook: h.coreHook,
      dependsOn: h.dependsOn,
      hookStatus: h.status,
      lastAdvancedChapter: h.lastAdvancedChapter,
      notes: h.notes,
    },
  };
}

function secretInput(secret: Secret, id: string): CodexEntryInput {
  return {
    kind: "secret",
    id,
    name: secret.text.slice(0, 40) || secret.id,
    legacyKeys: [`secrets/${secret.id}`],
    data: {
      text: secret.text,
      secretKind: secret.kind ?? "other",
      status: secret.status,
      revealChapter: secret.revealChapter,
      clues: secret.clues,
    },
  };
}

/** A: preserve full base envelope; only fill missing data fields. */
function preserveEnvelope(
  entry: CodexEntry,
  data: CodexEntry["data"],
): CodexEntryInput {
  return {
    kind: entry.kind,
    id: entry.id,
    name: entry.name,
    aliases: entry.aliases,
    tags: entry.tags,
    status: entry.status,
    source: entry.source,
    legacyKeys: entry.legacyKeys,
    links: entry.links,
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
    ...(entry.revealChapter !== undefined ? { revealChapter: entry.revealChapter } : {}),
    ...(entry.visibilityRange !== undefined
      ? { visibilityRange: entry.visibilityRange }
      : {}),
    ...(entry.sourceChapter !== undefined ? { sourceChapter: entry.sourceChapter } : {}),
    data,
  } as CodexEntryInput;
}

function patchCharacterInput(
  entry: Extract<CodexEntry, { kind: "character" }>,
  source: Character,
): CodexEntryInput | null {
  const nextData = { ...entry.data };
  let changed = false;
  if (nextData.currentLocation === undefined && source.currentLocation !== undefined) {
    nextData.currentLocation = source.currentLocation;
    changed = true;
  }
  if (nextData.currentState === undefined && source.currentState !== undefined) {
    nextData.currentState = source.currentState;
    changed = true;
  }
  if (nextData.knownInfo.length === 0 && source.knownInfo.length > 0) {
    nextData.knownInfo = source.knownInfo;
    changed = true;
  }
  if (nextData.unknownInfo.length === 0 && source.unknownInfo.length > 0) {
    nextData.unknownInfo = source.unknownInfo;
    changed = true;
  }
  if (!changed) return null;
  return preserveEnvelope(entry, nextData);
}

function patchHookInput(
  entry: Extract<CodexEntry, { kind: "hook" }>,
  source: Hook,
): CodexEntryInput | null {
  const nextData = { ...entry.data };
  let changed = false;
  if (nextData.hookStatus === undefined) {
    nextData.hookStatus = source.status;
    changed = true;
  }
  if (nextData.lastAdvancedChapter === undefined) {
    nextData.lastAdvancedChapter = source.lastAdvancedChapter;
    changed = true;
  }
  if (nextData.notes === undefined && source.notes !== undefined) {
    nextData.notes = source.notes;
    changed = true;
  }
  if (!changed) return null;
  return preserveEnvelope(entry, nextData);
}

/**
 * Patch missing revealChapter only when runtime source has one.
 * Source present / no reveal → null (already covered; never blocks second seed).
 */
function patchSecretInput(
  entry: Extract<CodexEntry, { kind: "secret" }>,
  source: Secret,
): CodexEntryInput | null {
  if (entry.data.revealChapter !== undefined) return null;
  if (source.revealChapter === undefined) return null;
  return preserveEnvelope(entry, {
    ...entry.data,
    revealChapter: source.revealChapter,
  });
}

/**
 * B: prefer legacyKeys; when absent for secrets, strip `codex:secret:` prefix.
 */
export function legacyRuntimeId(entry: CodexEntry, prefix: string): string {
  const key = entry.legacyKeys.find((legacyKey) => legacyKey.startsWith(prefix));
  if (key) return key.slice(prefix.length);
  if (prefix === "secrets/" && entry.id.startsWith(SECRET_ID_PREFIX)) {
    return entry.id.slice(SECRET_ID_PREFIX.length);
  }
  return entry.id;
}
