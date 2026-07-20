/**
 * Pure legacy Codex migration planner (RETIRE-a).
 *
 * Zero IO, deterministic. Produces mutation intents + proposed meta + lossless
 * archive payload for a later transaction integration — does **not** persist.
 *
 * Fail-closed order: RuntimeState schema → entry integrity → readiness →
 * seed integrity (global secret winner) → fingerprint/archive → desired build
 * (V1 parse / alias ambiguity / mutation dry-plan) → complete shortcut OR ready.
 *
 * Priority: existing preserved → runtime structured fill-empty → V1 prose
 * fill-empty (V2 never parses V1 prose). Story Frame is never a Codex entry.
 * New creates always source=`migrated`. Ready plans emit meta.status=complete.
 */
import { createHash } from "node:crypto";
import {
  CodexEntrySchema,
  RuntimeStateSchema,
  type CodexEntry,
  type CodexEntryInput,
  type CodexKind,
  type CodexMutationIntent,
  type CodexReadinessBlocker,
  type RuntimeState,
  type Secret,
} from "@muses/writing-contracts";
import {
  ArchitectV1FinalizationError,
  buildArchitectV1DesiredEntries,
} from "./architect-finalization-v1.js";
import {
  CODEX_MIGRATION_META_SCHEMA_VERSION,
  type CodexMigrationMeta,
  type CodexMigrationMetaBlocker,
} from "./codex-migration-meta.js";
import {
  planCodexMutationBatch,
  type CodexMutationBatchPlan,
} from "./fs-codex-store.js";
import { normalizeCodexEntityName } from "./reconciler-target-resolver.js";
import { planCodexSeed } from "./seed.js";
import {
  buildMigratedRuleWritebackDesired,
  classifyRuleWritebackEntry,
  isRuleWritebackEntryId,
} from "./rule-writeback-entry.js";

const RULE_WRITEBACK_TARGET_PREFIX = "codex:world_rule:rule-writeback:";

/** The exact rule line a desired per-patch entry carries. */
function ruleWritebackLineFromDesired(entryInput: CodexEntryInput): string {
  const data = (entryInput as { data?: { raw?: unknown } }).data;
  return typeof data?.raw === "string" ? data.raw : "";
}

// ── public types ───────────────────────────────────────────────────────

/** Valid path: typed sections. Schema-fail path: forensic rawState only. */
export type LegacyCodexMigrationArchivePayload =
  | {
      readonly kind: "typed";
      readonly bookId: string;
      readonly foundationVersion: 1 | 2;
      readonly bookBible: RuntimeState["bookBible"];
      readonly characters: RuntimeState["characters"];
      readonly hooks: RuntimeState["hooks"];
      readonly secrets: RuntimeState["secrets"];
      /** Also a desired-entry source (rule-writeback backfill). */
      readonly ruleWritebackPatches: RuntimeState["ruleWritebackPatches"];
    }
  | {
      readonly kind: "forensic_raw";
      readonly bookId: string;
      readonly foundationVersion: 1 | 2;
      /** Full raw input.state — no field assumptions. */
      readonly rawState: unknown;
    };

export interface PlanLegacyCodexMigrationInput {
  readonly bookId: string;
  readonly foundationVersion: 1 | 2;
  readonly state: RuntimeState;
  readonly entries: readonly CodexEntry[];
  readonly readinessBlockers?: readonly CodexReadinessBlocker[];
  readonly currentMeta?: CodexMigrationMeta | null;
  readonly now?: string;
}

export type LegacyCodexMigrationOutcome =
  | "already_complete"
  | "needs_input"
  | "ready";

export interface PlanLegacyCodexMigrationResult {
  readonly outcome: LegacyCodexMigrationOutcome;
  readonly sourceFingerprint: string;
  readonly archiveRef: string;
  readonly archive: LegacyCodexMigrationArchivePayload;
  readonly meta: CodexMigrationMeta;
  readonly intents: readonly CodexMutationIntent[];
  readonly mutationPlan: CodexMutationBatchPlan | null;
  readonly blockers: readonly CodexMigrationMetaBlocker[];
}

const MIGRATION_EVIDENCE_NOTE = "legacy codex migration";
const WORLD_RULE_ID = "codex:world_rule:book-rules";

// ── JSON production boundary (forensic) ────────────────────────────────

export type JsonSafeEncodeResult =
  | { readonly ok: true; readonly value: unknown; readonly json: string }
  | { readonly ok: false; readonly reason: string };

/**
 * ECMAScript canonical array index string in range `[0, length)`.
 * Rejects leading zeros ("01"), non-integers, and indices ≥ length.
 */
function isCanonicalArrayIndexKey(key: string, length: number): boolean {
  if (key === "") return false;
  const n = Number(key);
  if (!Number.isInteger(n) || n < 0 || n >= 2 ** 32 - 1) return false;
  if (String(n) !== key) return false;
  return n < length;
}

/**
 * Encode `value` as production JSON: only null/bool/finite number/string/
 * dense arrays/plain objects. Rejects cycles, shared object identity,
 * sparse array holes, array non-index/symbol own props, BigInt, function,
 * symbol values/keys, undefined, Map/Set/Date/non-plain objects. Never throws
 * RangeError/DataCloneError; never silently drops fields. Own key
 * `"__proto__"` is preserved via null-prototype + defineProperty.
 */
export function encodeJsonSafeForensic(value: unknown): JsonSafeEncodeResult {
  /** All objects already visited (detect shared identity). */
  const seen = new WeakSet<object>();
  /** Current DFS ancestor chain (detect true cycles). */
  const ancestors = new WeakSet<object>();

  const walk = (v: unknown, path: string): unknown => {
    if (v === null) return null;
    const t = typeof v;
    if (t === "string" || t === "boolean") return v;
    if (t === "number") {
      if (!Number.isFinite(v)) {
        throw new Error(`non-finite number at ${path}`);
      }
      // JSON cannot distinguish -0 from +0; normalize for stable .json landing.
      return Object.is(v, -0) ? 0 : v;
    }
    if (t === "bigint") throw new Error(`bigint at ${path}`);
    if (t === "function") throw new Error(`function at ${path}`);
    if (t === "symbol") throw new Error(`symbol at ${path}`);
    if (t === "undefined") throw new Error(`undefined at ${path}`);
    if (t !== "object") throw new Error(`unsupported type ${t} at ${path}`);

    const obj = v as object;
    if (ancestors.has(obj)) throw new Error(`cycle at ${path}`);
    if (seen.has(obj)) {
      // Shared non-cyclic reference: JSON has no object identity.
      throw new Error(`shared object identity at ${path}`);
    }

    if (Array.isArray(v)) {
      // Own symbol props are invisible to Object.keys / dense index walk.
      if (Object.getOwnPropertySymbols(v).length > 0) {
        throw new Error(`array own symbol key at ${path}`);
      }
      // Reject sparse holes: Array(1)/map would encode holes as null and lose
      // the hole vs explicit null distinction; also never invent nulls.
      for (let index = 0; index < v.length; index += 1) {
        if (!Object.prototype.hasOwnProperty.call(v, index)) {
          throw new Error(`sparse array hole at ${path}[${index}]`);
        }
      }
      // Reject non-canonical / non-enumerable / accessor own string props.
      for (const key of Object.getOwnPropertyNames(v)) {
        if (key === "length") continue; // non-enumerable by spec; not data payload
        const desc = Object.getOwnPropertyDescriptor(v, key);
        if (desc === undefined) continue;
        if (desc.get !== undefined || desc.set !== undefined) {
          throw new Error(`array accessor own property at ${path}.${key}`);
        }
        if (!isCanonicalArrayIndexKey(key, v.length)) {
          throw new Error(`array non-index own property at ${path}.${key}`);
        }
        if (!desc.enumerable) {
          throw new Error(`array non-enumerable index at ${path}[${key}]`);
        }
      }

      seen.add(obj);
      ancestors.add(obj);
      try {
        const out: unknown[] = [];
        for (let index = 0; index < v.length; index += 1) {
          const item = v[index];
          // Explicit undefined at a dense index is not JSON-safe (becomes null).
          if (item === undefined) {
            throw new Error(`undefined at ${path}[${index}]`);
          }
          out.push(walk(item, `${path}[${index}]`));
        }
        return out;
      } finally {
        ancestors.delete(obj);
      }
    }

    if (v instanceof Date) throw new Error(`Date at ${path}`);
    if (v instanceof Map) throw new Error(`Map at ${path}`);
    if (v instanceof Set) throw new Error(`Set at ${path}`);
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      throw new Error(`binary data at ${path}`);
    }

    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`non-plain object at ${path}`);
    }

    const record = v as Record<string | symbol, unknown>;
    // Object.keys ignores symbol keys — fail closed so we never pretend safe.
    const symbolKeys = Object.getOwnPropertySymbols(record);
    if (symbolKeys.length > 0) {
      throw new Error(`own symbol key at ${path}`);
    }

    // Object.keys only sees enumerable string props. Non-enumerable own props
    // would otherwise make distinct raw states collide as {}.
    // Accessors are non-deterministic data (getters can throw / change).
    const ownNames = Object.getOwnPropertyNames(record);
    for (const key of ownNames) {
      const desc = Object.getOwnPropertyDescriptor(record, key);
      if (desc === undefined) continue;
      if (desc.get !== undefined || desc.set !== undefined) {
        throw new Error(`accessor own property at ${path}.${key}`);
      }
      if (!desc.enumerable) {
        throw new Error(`non-enumerable own property at ${path}.${key}`);
      }
    }

    seen.add(obj);
    ancestors.add(obj);
    try {
      // null prototype avoids `__proto__` assignment mutating Object.prototype.
      const out = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(record).sort()) {
        const child = record[key];
        // JSON.stringify drops undefined object values — treat as silent loss.
        if (child === undefined) {
          throw new Error(`undefined at ${path}.${key}`);
        }
        const encodedChild = walk(child, `${path}.${key}`);
        Object.defineProperty(out, key, {
          value: encodedChild,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return out;
    } finally {
      ancestors.delete(obj);
    }
  };

  try {
    const encoded = walk(value, "$");
    const json = JSON.stringify(encoded);
    if (typeof json !== "string") {
      return { ok: false, reason: "JSON.stringify returned non-string" };
    }
    // Round-trip proves the payload can land in a .json file losslessly.
    const reparsed: unknown = JSON.parse(json);
    if (stableJsonStringify(reparsed) !== stableJsonStringify(encoded)) {
      return { ok: false, reason: "JSON round-trip mismatch" };
    }
    return { ok: true, value: encoded, json };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

// ── fingerprint ────────────────────────────────────────────────────────

export function stableJsonStringify(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = sortKeysDeep(obj[key]);
  }
  return out;
}

/** Typed valid-state fingerprint (bookBible + structured collections). */
export function fingerprintLegacyCodexSource(input: {
  readonly bookId: string;
  readonly foundationVersion: 1 | 2;
  readonly state: RuntimeState;
}): string {
  const bible = input.state.bookBible;
  const corpus = {
    bookId: input.bookId,
    foundationVersion: input.foundationVersion,
    bookBible: {
      storyFrame: bible.storyFrame,
      volumeMap: bible.volumeMap,
      roles: bible.roles,
      bookRules: bible.bookRules,
      rawPendingHooks: bible.rawPendingHooks,
    },
    characters: input.state.characters,
    hooks: input.state.hooks,
    secrets: input.state.secrets,
    // Also a desired-entry source, so it must feed the staleness signal. Note
    // this alone does NOT rescue a book whose meta was written by an older
    // version — that fingerprint already covered the same patches — which is
    // why the complete-shortcut additionally refuses to skip pending
    // rule-writeback backfill.
    ruleWritebackPatches: input.state.ruleWritebackPatches ?? [],
  };
  return createHash("sha256")
    .update(stableJsonStringify(corpus), "utf8")
    .digest("hex");
}

/**
 * Malformed-path fingerprint over a **JSON-safe** encoding of the full raw
 * state blob. Caller must pre-validate with {@link encodeJsonSafeForensic}.
 */
export function fingerprintLegacyCodexRawState(input: {
  readonly bookId: string;
  readonly foundationVersion: 1 | 2;
  readonly rawState: unknown;
}): string {
  const encoded = encodeJsonSafeForensic({
    bookId: input.bookId,
    foundationVersion: input.foundationVersion,
    state: input.rawState,
  });
  if (!encoded.ok) {
    throw new Error(
      `fingerprintLegacyCodexRawState: state is not JSON-safe: ${encoded.reason}`,
    );
  }
  return createHash("sha256").update(encoded.json, "utf8").digest("hex");
}

/** Stable fingerprint when raw state cannot be JSON-encoded. */
export function fingerprintLegacyCodexNonJsonState(input: {
  readonly bookId: string;
  readonly foundationVersion: 1 | 2;
  readonly reason: string;
}): string {
  return createHash("sha256")
    .update(
      stableJsonStringify({
        bookId: input.bookId,
        foundationVersion: input.foundationVersion,
        nonJsonForensic: true,
        reason: input.reason,
      }),
      "utf8",
    )
    .digest("hex");
}

export function codexMigrationArchiveRef(fingerprint: string): string {
  return `.swarm/archive/codex-migration/${fingerprint}.json`;
}

// ── name resolution ────────────────────────────────────────────────────

/** @deprecated alias — prefer normalizeCodexEntityName */
export function normalizeCodexCanonicalName(name: string): string {
  return normalizeCodexEntityName(name);
}

type ResolveHit =
  | { readonly kind: "hit"; readonly entry: CodexEntry }
  | { readonly kind: "miss" }
  | { readonly kind: "ambiguous"; readonly message: string };

/**
 * Id-only resolution, for desired families that deliberately share a display
 * name. No name or alias fallback — a miss means "create your own id".
 */
export function resolveExactIdMigrationTarget(
  desired: { readonly id: string; readonly kind: CodexKind },
  current: readonly CodexEntry[],
): ResolveHit {
  const byId = current.find((e) => e.id === desired.id);
  if (!byId) return { kind: "miss" };
  if (byId.kind !== desired.kind) {
    return {
      kind: "ambiguous",
      message: `id ${desired.id} exists as ${byId.kind}, expected ${desired.kind}`,
    };
  }
  return { kind: "hit", entry: byId };
}

export function resolveMigrationTarget(
  desired: {
    readonly id: string;
    readonly kind: CodexKind;
    readonly name: string;
  },
  current: readonly CodexEntry[],
): ResolveHit {
  const byId = current.find((e) => e.id === desired.id);
  if (byId) {
    if (byId.kind !== desired.kind) {
      return {
        kind: "ambiguous",
        message: `id ${desired.id} exists as ${byId.kind}, expected ${desired.kind}`,
      };
    }
    return { kind: "hit", entry: byId };
  }

  const wantName = normalizeCodexEntityName(desired.name);
  if (wantName.length === 0) return { kind: "miss" };

  const nameHits = current.filter(
    (e) =>
      e.kind === desired.kind
      && normalizeCodexEntityName(e.name) === wantName,
  );
  if (nameHits.length === 1) return { kind: "hit", entry: nameHits[0]! };
  if (nameHits.length > 1) {
    return {
      kind: "ambiguous",
      message: `multiple ${desired.kind} entries share normalized name ${JSON.stringify(desired.name)}`,
    };
  }

  const aliasHits = current.filter(
    (e) =>
      e.kind === desired.kind
      && e.aliases.some(
        (alias) => normalizeCodexEntityName(alias) === wantName,
      ),
  );
  if (aliasHits.length === 1) return { kind: "hit", entry: aliasHits[0]! };
  if (aliasHits.length > 1) {
    return {
      kind: "ambiguous",
      message: `multiple ${desired.kind} aliases match ${JSON.stringify(desired.name)}`,
    };
  }
  return { kind: "miss" };
}

// ── emptiness ──────────────────────────────────────────────────────────

function isMissingOrEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

// ── desired targets ────────────────────────────────────────────────────

interface DesiredTarget {
  readonly id: string;
  readonly kind: CodexKind;
  readonly name: string;
  readonly entryInput: CodexEntryInput;
  readonly origin: "runtime" | "v1_prose";
  /**
   * `exact-id` disables the normalized name/alias fallback in
   * `resolveMigrationTarget`. Required for families where every entry shares one
   * display name — rule-writeback entries are all named "Rule Writeback", so
   * name matching would resolve a second patch onto the first patch's entry and
   * silently skip creating its own id (silent at exactly two patches; three or
   * more surface as `alias_ambiguity`).
   */
  readonly resolution?: "exact-id";
}

function runtimeDesiredTargets(state: RuntimeState): DesiredTarget[] {
  const out: DesiredTarget[] = [];

  for (const c of state.characters) {
    const id = `codex:character:${c.id}`;
    out.push({
      id,
      kind: "character",
      name: c.name,
      entryInput: {
        kind: "character",
        id,
        name: c.name,
        aliases: c.aliases,
        tags: c.tags,
        source: "migrated",
        sourceChapter: 0,
        legacyKeys: [`characters/${c.id}`],
        data: {
          role: c.role,
          contrastDetail: c.contrastDetail,
          currentLocation: c.currentLocation,
          currentState: c.currentState,
          knownInfo: c.knownInfo,
          unknownInfo: c.unknownInfo,
        },
      },
      origin: "runtime",
    });
  }

  const bookRules = state.bookBible.bookRules?.trim() ?? "";
  if (bookRules.length > 0) {
    out.push({
      id: WORLD_RULE_ID,
      kind: "world_rule",
      name: "Book Rules",
      entryInput: {
        kind: "world_rule",
        id: WORLD_RULE_ID,
        name: "Book Rules",
        source: "migrated",
        sourceChapter: 0,
        legacyKeys: ["bookBible/bookRules"],
        data: {
          ruleType: "general",
          scope: "universal",
          constraints: [],
          raw: bookRules,
        },
      },
      origin: "runtime",
    });
  }

  // Historical rule-writeback backfill.
  //
  // A book that migrated once has a non-empty aggregate `raw`, and the
  // existing-vs-desired reconcile only FILLS raw when it is missing/empty. So a
  // marker appended to bookBible.bookRules by the pre-P5 handler after that
  // first migration never reaches Codex, while the migration still reports
  // complete — the applied rule becomes invisible to every Codex reader. These
  // per-patch entries are what make those rules visible again, and they give
  // structured readers a parity they never had.
  for (const patch of state.ruleWritebackPatches ?? []) {
    if (patch.status !== "applied") continue;
    const desiredEntry = buildMigratedRuleWritebackDesired(patch);
    out.push({
      id: desiredEntry.id,
      kind: "world_rule",
      name: desiredEntry.name,
      // Every rule-writeback entry shares one display name on purpose.
      resolution: "exact-id",
      entryInput: {
        kind: "world_rule",
        id: desiredEntry.id,
        name: desiredEntry.name,
        source: desiredEntry.source,
        sourceChapter: desiredEntry.sourceChapter,
        legacyKeys: [...desiredEntry.legacyKeys],
        data: {
          ruleType: desiredEntry.data.ruleType,
          scope: desiredEntry.data.scope,
          constraints: [...desiredEntry.data.constraints],
          raw: desiredEntry.data.raw,
        },
      },
      origin: "runtime",
    });
  }

  for (const h of state.hooks) {
    const id = `codex:hook:${h.id}`;
    out.push({
      id,
      kind: "hook",
      name: h.description.slice(0, 40) || h.id,
      entryInput: {
        kind: "hook",
        id,
        name: h.description.slice(0, 40) || h.id,
        source: "migrated",
        sourceChapter: 0,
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
      },
      origin: "runtime",
    });
  }

  for (const secret of state.secrets) {
    const id = `codex:secret:${secret.id}`;
    out.push({
      id,
      kind: "secret",
      name: secret.text.slice(0, 40) || secret.id,
      entryInput: {
        kind: "secret",
        id,
        name: secret.text.slice(0, 40) || secret.id,
        source: "migrated",
        sourceChapter: 0,
        legacyKeys: [`secrets/${secret.id}`],
        data: {
          text: secret.text,
          secretKind: secret.kind ?? "other",
          status: secret.status,
          revealChapter: secret.revealChapter,
          clues: secret.clues,
        },
      },
      origin: "runtime",
    });
  }

  return out;
}

function v1ProseDesiredTargets(state: RuntimeState): DesiredTarget[] {
  const draft = {
    storyFrame: state.bookBible.storyFrame,
    volumeMap: state.bookBible.volumeMap,
    roles: state.bookBible.roles,
    bookRules: state.bookBible.bookRules,
    pendingHooks: state.bookBible.rawPendingHooks,
  };
  const built = buildArchitectV1DesiredEntries(draft);
  return built.map((input) => ({
    id: String(input.id),
    kind: input.kind,
    name: input.name,
    entryInput: {
      ...input,
      source: "migrated" as const,
      sourceChapter: 0,
    },
    origin: "v1_prose" as const,
  }));
}

// ── patch builders ─────────────────────────────────────────────────────

type FieldOp = {
  op: "set" | "appendUnique" | "unset";
  field: string;
  value?: unknown;
};

function appendLegacyKeyOps(
  existing: CodexEntry,
  keys: readonly string[] | undefined,
): FieldOp[] {
  const ops: FieldOp[] = [];
  for (const key of keys ?? []) {
    if (!existing.legacyKeys.includes(key)) {
      ops.push({ op: "appendUnique", field: "legacyKeys", value: key });
    }
  }
  return ops;
}

/** Fill-empty only for aliases/tags: never append onto non-empty existing lists. */
function fillEmptyStringListOps(
  existingList: readonly string[],
  desiredList: readonly string[] | undefined,
  field: string,
): FieldOp[] {
  if (!isMissingOrEmpty(existingList)) return [];
  if (!desiredList || desiredList.length === 0) return [];
  return [{ op: "set", field, value: [...desiredList] }];
}

function buildFillEmptyOps(
  existing: CodexEntry,
  desired: CodexEntryInput,
): FieldOp[] {
  const ops: FieldOp[] = [];
  ops.push(...appendLegacyKeyOps(existing, desired.legacyKeys));
  ops.push(
    ...fillEmptyStringListOps(existing.aliases, desired.aliases, "aliases"),
  );
  ops.push(...fillEmptyStringListOps(existing.tags, desired.tags, "tags"));

  if (existing.kind === "character" && desired.kind === "character") {
    const d = desired.data;
    const e = existing.data;
    if (
      isMissingOrEmpty(e.legacyRoleContent)
      && !isMissingOrEmpty(d.legacyRoleContent)
    ) {
      ops.push({
        op: "set",
        field: "data.legacyRoleContent",
        value: d.legacyRoleContent,
      });
    }
    if (
      isMissingOrEmpty(e.behavioralConstraints)
      && !isMissingOrEmpty(d.behavioralConstraints)
    ) {
      ops.push({
        op: "set",
        field: "data.behavioralConstraints",
        value: d.behavioralConstraints,
      });
    }
    if (isMissingOrEmpty(e.role) && !isMissingOrEmpty(d.role)) {
      ops.push({ op: "set", field: "data.role", value: d.role });
    }
    if (
      isMissingOrEmpty(e.contrastDetail)
      && !isMissingOrEmpty(d.contrastDetail)
    ) {
      ops.push({
        op: "set",
        field: "data.contrastDetail",
        value: d.contrastDetail,
      });
    }
    if (
      isMissingOrEmpty(e.currentLocation)
      && !isMissingOrEmpty(d.currentLocation)
    ) {
      ops.push({
        op: "set",
        field: "data.currentLocation",
        value: d.currentLocation,
      });
    }
    if (
      isMissingOrEmpty(e.currentState) && !isMissingOrEmpty(d.currentState)
    ) {
      ops.push({
        op: "set",
        field: "data.currentState",
        value: d.currentState,
      });
    }
    if (isMissingOrEmpty(e.knownInfo) && !isMissingOrEmpty(d.knownInfo)) {
      ops.push({ op: "set", field: "data.knownInfo", value: d.knownInfo });
    }
    if (isMissingOrEmpty(e.unknownInfo) && !isMissingOrEmpty(d.unknownInfo)) {
      ops.push({ op: "set", field: "data.unknownInfo", value: d.unknownInfo });
    }
    return ops;
  }

  if (existing.kind === "world_rule" && desired.kind === "world_rule") {
    const d = desired.data;
    const e = existing.data;
    if (isMissingOrEmpty(e.raw) && !isMissingOrEmpty(d.raw)) {
      ops.push({ op: "set", field: "data.raw", value: d.raw });
    }
    if (isMissingOrEmpty(e.constraints) && !isMissingOrEmpty(d.constraints)) {
      ops.push({ op: "set", field: "data.constraints", value: d.constraints });
    }
    if (isMissingOrEmpty(e.ruleType) && !isMissingOrEmpty(d.ruleType)) {
      ops.push({ op: "set", field: "data.ruleType", value: d.ruleType });
    }
    if (isMissingOrEmpty(e.scope) && !isMissingOrEmpty(d.scope)) {
      ops.push({ op: "set", field: "data.scope", value: d.scope });
    }
    return ops;
  }

  if (existing.kind === "hook" && desired.kind === "hook") {
    const d = desired.data;
    const e = existing.data;
    if (isMissingOrEmpty(e.description) && !isMissingOrEmpty(d.description)) {
      ops.push({ op: "set", field: "data.description", value: d.description });
    }
    if (isMissingOrEmpty(e.type) && !isMissingOrEmpty(d.type)) {
      ops.push({ op: "set", field: "data.type", value: d.type });
    }
    if (e.startChapter === undefined && d.startChapter !== undefined) {
      ops.push({ op: "set", field: "data.startChapter", value: d.startChapter });
    }
    if (
      isMissingOrEmpty(e.expectedPayoff)
      && !isMissingOrEmpty(d.expectedPayoff)
    ) {
      ops.push({
        op: "set",
        field: "data.expectedPayoff",
        value: d.expectedPayoff,
      });
    }
    if (
      isMissingOrEmpty(e.payoffTiming) && !isMissingOrEmpty(d.payoffTiming)
    ) {
      ops.push({
        op: "set",
        field: "data.payoffTiming",
        value: d.payoffTiming,
      });
    }
    if (e.promoted === undefined && d.promoted !== undefined) {
      ops.push({ op: "set", field: "data.promoted", value: d.promoted });
    }
    if (e.coreHook === undefined && d.coreHook !== undefined) {
      ops.push({ op: "set", field: "data.coreHook", value: d.coreHook });
    }
    if (isMissingOrEmpty(e.dependsOn) && !isMissingOrEmpty(d.dependsOn)) {
      ops.push({ op: "set", field: "data.dependsOn", value: d.dependsOn });
    }
    if (isMissingOrEmpty(e.hookStatus) && !isMissingOrEmpty(d.hookStatus)) {
      ops.push({ op: "set", field: "data.hookStatus", value: d.hookStatus });
    }
    if (
      e.lastAdvancedChapter === undefined
      && d.lastAdvancedChapter !== undefined
    ) {
      ops.push({
        op: "set",
        field: "data.lastAdvancedChapter",
        value: d.lastAdvancedChapter,
      });
    }
    if (isMissingOrEmpty(e.notes) && !isMissingOrEmpty(d.notes)) {
      ops.push({ op: "set", field: "data.notes", value: d.notes });
    }
    return ops;
  }

  if (existing.kind === "secret" && desired.kind === "secret") {
    const d = desired.data;
    const e = existing.data;
    if (isMissingOrEmpty(e.text) && !isMissingOrEmpty(d.text)) {
      ops.push({ op: "set", field: "data.text", value: d.text });
    }
    if (e.revealChapter === undefined && d.revealChapter !== undefined) {
      ops.push({
        op: "set",
        field: "data.revealChapter",
        value: d.revealChapter,
      });
    }
    if (isMissingOrEmpty(e.clues) && !isMissingOrEmpty(d.clues)) {
      ops.push({ op: "set", field: "data.clues", value: d.clues });
    }
    return ops;
  }

  return ops;
}

function applyOpsToWorking(
  entry: CodexEntry,
  ops: readonly FieldOp[],
): CodexEntry {
  const next = structuredClone(entry) as CodexEntry & Record<string, unknown>;
  for (const op of ops) {
    if (op.op === "appendUnique") {
      if (op.field === "legacyKeys" && !next.legacyKeys.includes(op.value as string)) {
        next.legacyKeys = [...next.legacyKeys, op.value as string];
      }
      continue;
    }
    if (op.op !== "set") continue;
    if (op.field.startsWith("data.")) {
      (next.data as Record<string, unknown>)[op.field.slice(5)] = op.value;
    } else if (op.field === "aliases") {
      next.aliases = op.value as string[];
    } else if (op.field === "tags") {
      next.tags = op.value as string[];
    } else if (op.field === "legacyKeys") {
      next.legacyKeys = op.value as string[];
    }
  }
  return next;
}

function mergeFieldOps(
  prev: readonly FieldOp[],
  next: readonly FieldOp[],
): FieldOp[] {
  const out: FieldOp[] = [...prev];
  for (const op of next) {
    if (op.op === "set") {
      const idx = out.findIndex((p) => p.op === "set" && p.field === op.field);
      if (idx >= 0) out[idx] = op;
      else out.push(op);
    } else if (op.op === "appendUnique") {
      const dup = out.some(
        (p) =>
          p.op === "appendUnique"
          && p.field === op.field
          && p.value === op.value,
      );
      if (!dup) out.push(op);
    } else {
      out.push(op);
    }
  }
  return out;
}

function evidence(fingerprint: string) {
  return {
    note: MIGRATION_EVIDENCE_NOTE,
    refs: [`migration:${fingerprint}`],
  };
}

function createIntent(
  entry: CodexEntryInput,
  fingerprint: string,
): CodexMutationIntent {
  return {
    action: "create",
    entry: { ...entry, source: "migrated" },
    expectedVersion: null,
    evidence: evidence(fingerprint),
    sourceChapter: 0,
  };
}

function placeholderEntry(target: DesiredTarget, now: string): CodexEntry {
  return {
    id: target.id,
    kind: target.kind,
    name: target.name,
    aliases: target.entryInput.aliases ?? [],
    tags: target.entryInput.tags ?? [],
    status: "active",
    source: "migrated",
    version: 1,
    createdAt: now,
    updatedAt: now,
    legacyKeys: [...(target.entryInput.legacyKeys ?? [])],
    links: [],
    data: structuredClone(target.entryInput.data) as CodexEntry["data"],
  } as CodexEntry;
}

function mergeCreateInputs(
  base: CodexEntryInput,
  extra: CodexEntryInput,
): CodexEntryInput {
  const legacyKeys = [...(base.legacyKeys ?? [])];
  for (const key of extra.legacyKeys ?? []) {
    if (!legacyKeys.includes(key)) legacyKeys.push(key);
  }
  // aliases/tags: fill-empty only on create merge too
  const aliases =
    isMissingOrEmpty(base.aliases) && !isMissingOrEmpty(extra.aliases)
      ? [...(extra.aliases ?? [])]
      : [...(base.aliases ?? [])];
  const tags =
    isMissingOrEmpty(base.tags) && !isMissingOrEmpty(extra.tags)
      ? [...(extra.tags ?? [])]
      : [...(base.tags ?? [])];
  const data = { ...(base.data as Record<string, unknown>) };
  const extraData = extra.data as Record<string, unknown>;
  for (const [key, value] of Object.entries(extraData)) {
    if (key === "ruleType") {
      if (data[key] === "general" && value === "genre_contract") {
        data[key] = value;
        continue;
      }
    }
    if (isMissingOrEmpty(data[key]) && !isMissingOrEmpty(value)) {
      data[key] = value;
    }
  }
  return {
    ...base,
    source: "migrated",
    aliases,
    tags,
    legacyKeys,
    data,
  } as CodexEntryInput;
}

function updateIntent(
  existing: CodexEntry,
  ops: FieldOp[],
  fingerprint: string,
): CodexMutationIntent {
  return {
    action: "update",
    id: existing.id,
    kind: existing.kind,
    expectedVersion: existing.version,
    baseVersion: existing.version,
    patch: {
      kind: existing.kind,
      ops: ops as never,
    },
    evidence: evidence(fingerprint),
    sourceChapter: 0,
  };
}

// ── global secret winner (orphan suppress) ─────────────────────────────

/**
 * For each runtime secret, pick at most one durable secret entry winner:
 * exact-id → unique same-kind normalized name → unique alias.
 * Returns entryId → runtime secret that can supply revealChapter.
 * Conflicting claims (two secrets → same entry) drop that entry from winners.
 */
export function buildSecretMigrationWinners(
  entries: readonly CodexEntry[],
  secrets: readonly Secret[],
): ReadonlyMap<string, Secret> {
  const secretEntries = entries.filter((e) => e.kind === "secret");
  const provisional = new Map<string, Secret>();
  const conflicts = new Set<string>();

  const claim = (entryId: string, secret: Secret): void => {
    if (secret.revealChapter === undefined) return;
    const prev = provisional.get(entryId);
    if (prev !== undefined && prev.id !== secret.id) {
      conflicts.add(entryId);
      provisional.delete(entryId);
      return;
    }
    if (!conflicts.has(entryId)) provisional.set(entryId, secret);
  };

  for (const s of secrets) {
    const exactId = `codex:secret:${s.id}`;
    const byId = secretEntries.find(
      (e) =>
        e.id === exactId || e.legacyKeys.includes(`secrets/${s.id}`),
    );
    if (byId) {
      claim(byId.id, s);
      continue;
    }

    const wantName = normalizeCodexEntityName(s.text.slice(0, 40) || s.id);
    if (wantName.length === 0) continue;

    const nameHits = secretEntries.filter(
      (e) => normalizeCodexEntityName(e.name) === wantName,
    );
    if (nameHits.length === 1) {
      claim(nameHits[0]!.id, s);
      continue;
    }
    if (nameHits.length > 1) continue;

    const aliasHits = secretEntries.filter((e) =>
      e.aliases.some((a) => normalizeCodexEntityName(a) === wantName),
    );
    if (aliasHits.length === 1) {
      claim(aliasHits[0]!.id, s);
    }
  }

  return provisional;
}

// ── planner helpers ────────────────────────────────────────────────────

function typedArchive(
  bookId: string,
  foundationVersion: 1 | 2,
  state: RuntimeState,
): LegacyCodexMigrationArchivePayload {
  return {
    kind: "typed",
    bookId,
    foundationVersion,
    bookBible: structuredClone(state.bookBible),
    characters: structuredClone(state.characters),
    hooks: structuredClone(state.hooks),
    secrets: structuredClone(state.secrets),
    // Consumed as a desired-entry source (the rule-writeback backfill), so it
    // belongs in the archive too — an archive that omits a migration input is
    // not a complete record of what the migration was planned from.
    ruleWritebackPatches: structuredClone(state.ruleWritebackPatches ?? []),
  };
}

/**
 * Forensic archive holding a JSON-safe clone of raw state (or a non-JSON
 * rejection record). Never uses structuredClone on untrusted input.
 */
function forensicArchive(
  bookId: string,
  foundationVersion: 1 | 2,
  rawState: unknown,
): LegacyCodexMigrationArchivePayload {
  return {
    kind: "forensic_raw",
    bookId,
    foundationVersion,
    rawState,
  };
}

function needsInputResult(
  fingerprint: string,
  archive: LegacyCodexMigrationArchivePayload,
  archiveRef: string,
  blockers: CodexMigrationMetaBlocker[],
  legacyStoryFrameAdapter: boolean,
  now: string,
): PlanLegacyCodexMigrationResult {
  const meta: CodexMigrationMeta = {
    schemaVersion: CODEX_MIGRATION_META_SCHEMA_VERSION,
    status: "needs_input",
    sourceFingerprint: fingerprint,
    archiveRef,
    blockers,
    report: {
      summary: blockers.map((b) => b.message).join("; ").slice(0, 500),
      updatedAt: now,
    },
    legacyStoryFrameAdapter,
  };
  return {
    outcome: "needs_input",
    sourceFingerprint: fingerprint,
    archiveRef,
    archive,
    meta,
    intents: [],
    mutationPlan: null,
    blockers,
  };
}

/**
 * Pure legacy → Codex migration plan.
 * Deterministic for fixed `now` + inputs. Zero filesystem IO.
 */
export function planLegacyCodexMigration(
  input: PlanLegacyCodexMigrationInput,
): PlanLegacyCodexMigrationResult {
  const now = input.now ?? "1970-01-01T00:00:00.000Z";
  const readinessBlockers = input.readinessBlockers ?? [];
  const legacyStoryFrameAdapter = input.foundationVersion === 1;
  const blockers: CodexMigrationMetaBlocker[] = [];

  // ── 1) RuntimeState schema FIRST ─────────────────────────────────────
  const stateParsed = RuntimeStateSchema.safeParse(input.state);
  if (!stateParsed.success) {
    blockers.push({
      code: "schema",
      message: `RuntimeState schema: ${stateParsed.error.message}`,
    });

    // Production JSON boundary: only JSON-safe rawState may be fingerprinted
    // / archived losslessly. Non-JSON values fail closed without throwing.
    const jsonSafe = encodeJsonSafeForensic(input.state);
    if (!jsonSafe.ok) {
      blockers.push({
        code: "non_json_state",
        message: `raw state is not JSON-serializable for forensic archive: ${jsonSafe.reason}`,
        detail: jsonSafe.reason,
      });
      const fingerprint = fingerprintLegacyCodexNonJsonState({
        bookId: input.bookId,
        foundationVersion: input.foundationVersion,
        reason: jsonSafe.reason,
      });
      return needsInputResult(
        fingerprint,
        forensicArchive(input.bookId, input.foundationVersion, {
          __forensicNonJson: true,
          reason: jsonSafe.reason,
        }),
        codexMigrationArchiveRef(fingerprint),
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }

    const fingerprint = fingerprintLegacyCodexRawState({
      bookId: input.bookId,
      foundationVersion: input.foundationVersion,
      rawState: jsonSafe.value,
    });
    return needsInputResult(
      fingerprint,
      forensicArchive(input.bookId, input.foundationVersion, jsonSafe.value),
      codexMigrationArchiveRef(fingerprint),
      blockers,
      legacyStoryFrameAdapter,
      now,
    );
  }
  const state = stateParsed.data;

  // ── 2) Entry schema + duplicate ids ──────────────────────────────────
  const seenIds = new Set<string>();
  for (const entry of input.entries) {
    const parsed = CodexEntrySchema.safeParse(entry);
    if (!parsed.success) {
      const fingerprint = fingerprintLegacyCodexSource({
        bookId: input.bookId,
        foundationVersion: input.foundationVersion,
        state,
      });
      blockers.push({
        code: "schema",
        message: `entry schema: ${parsed.error.message}`,
        detail:
          typeof entry === "object" && entry && "id" in entry
            ? String((entry as { id: unknown }).id)
            : undefined,
      });
      return needsInputResult(
        fingerprint,
        typedArchive(input.bookId, input.foundationVersion, state),
        codexMigrationArchiveRef(fingerprint),
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }
    if (seenIds.has(parsed.data.id)) {
      const fingerprint = fingerprintLegacyCodexSource({
        bookId: input.bookId,
        foundationVersion: input.foundationVersion,
        state,
      });
      blockers.push({
        code: "duplicate_id",
        message: `duplicate current entry id: ${parsed.data.id}`,
        detail: parsed.data.id,
      });
      return needsInputResult(
        fingerprint,
        typedArchive(input.bookId, input.foundationVersion, state),
        codexMigrationArchiveRef(fingerprint),
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }
    seenIds.add(parsed.data.id);
  }

  // ── 3) fingerprint + typed archive ───────────────────────────────────
  const fingerprint = fingerprintLegacyCodexSource({
    bookId: input.bookId,
    foundationVersion: input.foundationVersion,
    state,
  });
  const archiveRef = codexMigrationArchiveRef(fingerprint);
  const archive = typedArchive(input.bookId, input.foundationVersion, state);

  // ── 4) readiness ─────────────────────────────────────────────────────
  for (const rb of readinessBlockers) {
    blockers.push({
      code: rb.code,
      message: rb.message,
      detail: rb.entryId ?? rb.forensicPath,
    });
  }
  if (blockers.length > 0) {
    return needsInputResult(
      fingerprint,
      archive,
      archiveRef,
      blockers,
      legacyStoryFrameAdapter,
      now,
    );
  }

  // ── 5) seed integrity + global secret winners ────────────────────────
  const secretWinners = buildSecretMigrationWinners(input.entries, state.secrets);
  const seedPlan = planCodexSeed(state, input.entries);
  for (const sb of seedPlan.blockers) {
    if (sb.code === "orphan_secret" && sb.entryId) {
      // Suppress only if this entry is the global winner for a source that
      // can fill revealChapter — not merely "matches if pool is [entry]".
      if (secretWinners.has(sb.entryId)) continue;
    }
    blockers.push({
      code: sb.code,
      message: sb.message,
      detail: sb.entryId,
    });
  }
  if (blockers.length > 0) {
    return needsInputResult(
      fingerprint,
      archive,
      archiveRef,
      blockers,
      legacyStoryFrameAdapter,
      now,
    );
  }

  // ── 6) full pure plan (V1 / ambiguity / mutation) BEFORE complete ─────
  // Complete shortcut must not bypass malformed V1 or alias ambiguity.
  const desired: DesiredTarget[] = [...runtimeDesiredTargets(state)];
  if (input.foundationVersion === 1) {
    try {
      desired.push(...v1ProseDesiredTargets(state));
    } catch (error) {
      const code =
        error instanceof ArchitectV1FinalizationError
          ? error.code
          : "v1_parse";
      blockers.push({
        code,
        message: error instanceof Error ? error.message : String(error),
      });
      return needsInputResult(
        fingerprint,
        archive,
        archiveRef,
        blockers,
        true,
        now,
      );
    }
  }

  const originalById = new Map(input.entries.map((e) => [e.id, e]));
  const working: CodexEntry[] = input.entries.map((e) => structuredClone(e));
  const createIntents: CodexMutationIntent[] = [];
  const updateAccum = new Map<
    string,
    { readonly original: CodexEntry; ops: FieldOp[] }
  >();

  for (const target of desired) {
    const resolved = target.resolution === "exact-id"
      ? resolveExactIdMigrationTarget(target, working)
      : resolveMigrationTarget(target, working);
    if (resolved.kind === "ambiguous") {
      blockers.push({
        code: "alias_ambiguity",
        message: resolved.message,
        detail: target.id,
      });
      return needsInputResult(
        fingerprint,
        archive,
        archiveRef,
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }

    if (resolved.kind === "miss") {
      if (working.some((e) => e.id === target.id)) {
        blockers.push({
          code: "collision",
          message: `duplicate planned create id ${target.id}`,
          detail: target.id,
        });
        return needsInputResult(
          fingerprint,
          archive,
          archiveRef,
          blockers,
          legacyStoryFrameAdapter,
          now,
        );
      }
      createIntents.push(createIntent(target.entryInput, fingerprint));
      working.push(placeholderEntry(target, now));
      continue;
    }

    if (!originalById.has(resolved.entry.id)) {
      const idx = createIntents.findIndex(
        (intent) =>
          intent.action === "create"
          && String(intent.entry.id) === resolved.entry.id,
      );
      if (idx >= 0 && createIntents[idx]!.action === "create") {
        const merged = mergeCreateInputs(
          createIntents[idx]!.entry,
          target.entryInput,
        );
        createIntents[idx] = createIntent(merged, fingerprint);
        const wIdx = working.findIndex((e) => e.id === resolved.entry.id);
        if (wIdx >= 0) {
          working[wIdx] = placeholderEntry(
            {
              id: resolved.entry.id,
              kind: resolved.entry.kind,
              name: merged.name,
              entryInput: merged,
              origin: target.origin,
            },
            now,
          );
        }
      }
      continue;
    }

    const wIdx = working.findIndex((e) => e.id === resolved.entry.id);
    const workingEntry = wIdx >= 0 ? working[wIdx]! : resolved.entry;

    // Rule-writeback entries never take the generic fill-empty path. Its first
    // step appends missing legacyKeys, which on a LIVE reconciler entry would
    // graft the migration key onto it — polluting live truth and then making
    // the canonical classifier call its own handiwork a mismatch. The shared
    // classifier decides instead: either provenance is canonical → zero ops;
    // anything else → fail closed.
    if (target.resolution === "exact-id" && isRuleWritebackEntryId(target.id)) {
      const patchId = target.id.slice(RULE_WRITEBACK_TARGET_PREFIX.length);
      const expectedLine = ruleWritebackLineFromDesired(target.entryInput);
      const verdict = classifyRuleWritebackEntry(workingEntry, patchId, expectedLine);
      if (verdict.kind === "canonical") continue;
      blockers.push({
        code: "collision",
        message:
          `rule-writeback entry ${target.id} is not canonical: `
          + (verdict.kind === "mismatch" ? verdict.reason : "unexpected absence"),
        detail: target.id,
      });
      return needsInputResult(
        fingerprint,
        archive,
        archiveRef,
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }

    const ops = buildFillEmptyOps(workingEntry, target.entryInput);
    if (ops.length === 0) continue;

    const original = originalById.get(resolved.entry.id)!;
    const prev = updateAccum.get(resolved.entry.id);
    if (prev) {
      prev.ops = mergeFieldOps(prev.ops, ops);
    } else {
      updateAccum.set(resolved.entry.id, { original, ops: [...ops] });
    }
    if (wIdx >= 0) {
      working[wIdx] = applyOpsToWorking(workingEntry, ops);
    }
  }

  const intents: CodexMutationIntent[] = [
    ...createIntents,
    ...[...updateAccum.values()].map((u) =>
      updateIntent(u.original, u.ops, fingerprint),
    ),
  ];
  intents.sort((a, b) => {
    const idA = a.action === "create" ? String(a.entry.id) : a.id;
    const idB = b.action === "create" ? String(b.entry.id) : b.id;
    return idA < idB ? -1 : idA > idB ? 1 : 0;
  });

  let mutationPlan: CodexMutationBatchPlan | null = null;
  if (intents.length > 0) {
    mutationPlan = planCodexMutationBatch(
      input.entries,
      intents,
      "migrated",
      now,
    );
    if (!mutationPlan.ok) {
      blockers.push({
        code: mutationPlan.error.code,
        message: mutationPlan.error.message,
        detail: mutationPlan.error.id,
      });
      return needsInputResult(
        fingerprint,
        archive,
        archiveRef,
        blockers,
        legacyStoryFrameAdapter,
        now,
      );
    }
  }

  // ── 7) complete shortcut only after full pure plan succeeded ─────────
  //
  // A book migrated by an OLDER version has meta.status=complete for a
  // fingerprint that ALREADY includes its applied rule-writeback markers, so
  // the fingerprint can never go stale and the shortcut would discard the newly
  // planned per-patch backfill forever — leaving those applied rules with no
  // Codex entry on every future run.
  //
  // Scoped to rule-writeback creates rather than `intents.length === 0`: the
  // shortcut is a deliberate "trust meta, skip re-planning" path and is
  // legitimately reached with a non-empty plan (e.g. complete meta over an
  // empty Codex). Widening it would change that contract; this only refuses to
  // skip work the older version could not have done.
  const pendingRuleWritebackBackfill = intents.some(
    (intent) =>
      intent.action === "create" && isRuleWritebackEntryId(String(intent.entry.id)),
  );
  if (
    input.currentMeta
    && input.currentMeta.status === "complete"
    && input.currentMeta.sourceFingerprint === fingerprint
    && !pendingRuleWritebackBackfill
  ) {
    return {
      outcome: "already_complete",
      sourceFingerprint: fingerprint,
      archiveRef,
      archive,
      meta: structuredClone(input.currentMeta),
      intents: [],
      mutationPlan: null,
      blockers: [],
    };
  }

  // ── 8) ready (meta complete for same-tx persist) ─────────────────────
  const meta: CodexMigrationMeta = {
    schemaVersion: CODEX_MIGRATION_META_SCHEMA_VERSION,
    status: "complete",
    sourceFingerprint: fingerprint,
    archiveRef,
    blockers: [],
    report: {
      summary:
        intents.length === 0
          ? "no migration work"
          : `${intents.length} migration intent(s)`,
      updatedAt: now,
    },
    legacyStoryFrameAdapter,
  };

  return {
    outcome: "ready",
    sourceFingerprint: fingerprint,
    archiveRef,
    archive,
    meta,
    intents,
    mutationPlan,
    blockers: [],
  };
}
