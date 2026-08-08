import {
  CodexEntrySchema,
  Sha256Schema,
  type CodexEntry,
  type Sha256,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "../context/canonical-json.js";
import type {
  FrozenRequiredProjection,
  ProjectionRendererRegistry,
} from "../context/emergency-prompt-receipt.js";
import {
  frozenRequiredProjectionHash,
  phase1RequiredRefSetHash,
} from "../context/emergency-prompt-receipt.js";
import { isCodexRevealed } from "./codex-select.js";

export const PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION =
  "phase-1-required-codex-json-v1" as const;
export const PHASE1_REQUIRED_TOKEN_POLICY_VERSION =
  "phase-1-required-codex-char-2.5-v1" as const;
export const PHASE1_REQUIRED_CONTEXT_HASH_VERSION =
  "phase-1-required-context-set-v1" as const;

const TOKENS_PER_CHAR = 1 / 2.5;

export interface Phase1RequiredTokenStats {
  readonly policyVersion: typeof PHASE1_REQUIRED_TOKEN_POLICY_VERSION;
  readonly requiredTokens: number;
  readonly limitTokens: number;
}

export interface Phase1RequiredContext {
  readonly requiredProjections: ReadonlyArray<FrozenRequiredProjection>;
  readonly tokenStats: Phase1RequiredTokenStats;
  readonly requiredProjectionSetHash: Sha256;
}

export interface RequiredCodexBlocker {
  readonly code: Extract<
    WriterContextErrorCode,
    | "UNRESOLVED_REF"
    | "UNSUPPORTED_PROJECTION"
    | "EMERGENCY_SCOPE_BLOCKED"
    | "EMERGENCY_CORE_OVER_BUDGET"
  >;
  readonly reason: string;
  readonly refId?: string;
  readonly requiredTokens?: number;
  readonly limitTokens?: number;
  readonly resolvedRefIds?: readonly string[];
  readonly requiredRefSetHash?: Sha256;
}

export type CompileRequiredCodexContextResult =
  | ({
      readonly status: "READY";
      readonly phase1RequiredContext: Phase1RequiredContext;
    } & Phase1RequiredContext)
  | {
      readonly status: "BLOCKED";
      readonly blockers: readonly [RequiredCodexBlocker, ...RequiredCodexBlocker[]];
    };

export interface CompileRequiredCodexContextArgs {
  readonly entries: readonly CodexEntry[];
  readonly requiredEntryIds: readonly string[];
  readonly atChapter: number;
  readonly requiredCoreTokenCap: number;
  readonly projectionRendererVersion: typeof PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION;
}

function renderRequiredProjection(payload: JsonValue): string {
  return `【Codex 必需上下文】${canonicalJsonStringify(payload)}`;
}

export const PHASE1_REQUIRED_PROJECTION_RENDERERS: ProjectionRendererRegistry =
  Object.freeze({
    [PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION]: renderRequiredProjection,
  });

export type Phase1RequiredContextVerificationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

function blocked(
  blocker: RequiredCodexBlocker,
  resolved: ReadonlyArray<Pick<FrozenRequiredProjection, "refId" | "sourceRevision">> = [],
): CompileRequiredCodexContextResult {
  return deepFreeze({
    status: "BLOCKED",
    blockers: [{
      ...blocker,
      resolvedRefIds: resolved.map((projection) => projection.refId),
      requiredRefSetHash: phase1RequiredRefSetHash(resolved),
    }],
  });
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) {
      deepFreeze(Reflect.get(value, key));
    }
    Object.freeze(value);
  }
  return value;
}

function normalizeIds(ids: readonly string[]): string[] {
  const normalized = ids.map((id, index) => {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new TypeError(`requiredEntryIds[${index}] must be non-blank`);
    }
    return id.trim();
  });
  return [...new Set(normalized)].sort();
}

function exactIdOf(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const id = Reflect.get(value, "id");
  return typeof id === "string" ? id : undefined;
}

function compactStrings(values: readonly string[] | undefined): string[] | undefined {
  const compact = values?.map((value) => value.trim()).filter(Boolean);
  return compact && compact.length > 0 ? compact : undefined;
}

function projectVoice(
  voice: Extract<CodexEntry, { kind: "character" }>["data"]["voice"],
): JsonValue | undefined {
  if (!voice) return undefined;
  return {
    ...(compactStrings(voice.catchphrases)
      ? { catchphrases: compactStrings(voice.catchphrases)! }
      : {}),
    ...(compactStrings(voice.dialectHints)
      ? { dialectHints: compactStrings(voice.dialectHints)! }
      : {}),
    ...(compactStrings(voice.forbiddenWords)
      ? { forbiddenWords: compactStrings(voice.forbiddenWords)! }
      : {}),
    ...(voice.sentenceLength ? { sentenceLength: voice.sentenceLength } : {}),
    ...(voice.formalityLevel !== undefined ? { formalityLevel: voice.formalityLevel } : {}),
  };
}

function projectEntry(entry: CodexEntry): JsonValue {
  const common = {
    kind: entry.kind,
    name: entry.name,
    ...(entry.description?.trim() ? { description: entry.description.trim() } : {}),
  };

  switch (entry.kind) {
    case "character": {
      const data = entry.data;
      return {
        ...common,
        role: data.role,
        ...(data.contrastDetail?.trim()
          ? { contrastDetail: data.contrastDetail.trim() }
          : {}),
        ...(data.motivation?.surface.trim()
          ? { surfaceMotivation: data.motivation.surface.trim() }
          : {}),
        ...(compactStrings(data.weaknesses) ? { weaknesses: compactStrings(data.weaknesses)! } : {}),
        ...(compactStrings(data.blindSpots) ? { blindSpots: compactStrings(data.blindSpots)! } : {}),
        ...(compactStrings(data.quirkAllowlist)
          ? { quirkAllowlist: compactStrings(data.quirkAllowlist)! }
          : {}),
        ...(compactStrings(data.signatureTics)
          ? { signatureTics: compactStrings(data.signatureTics)! }
          : {}),
        ...(data.voice ? { voice: projectVoice(data.voice)! } : {}),
        ...(compactStrings(data.behavioralConstraints)
          ? { behavioralConstraints: compactStrings(data.behavioralConstraints)! }
          : {}),
        ...(data.currentLocation?.trim()
          ? { currentLocation: data.currentLocation.trim() }
          : {}),
        ...(data.currentState?.trim() ? { currentState: data.currentState.trim() } : {}),
        ...(compactStrings(data.knownInfo) ? { knownInfo: compactStrings(data.knownInfo)! } : {}),
      };
    }
    case "hook": {
      const data = entry.data;
      return {
        ...common,
        description: data.description,
        type: data.type,
        startChapter: data.startChapter,
        ...(data.hookStatus ? { hookStatus: data.hookStatus } : {}),
        ...(data.lastAdvancedChapter !== undefined
          ? { lastAdvancedChapter: data.lastAdvancedChapter }
          : {}),
        ...(data.promoted !== undefined ? { promoted: data.promoted } : {}),
        ...(data.coreHook !== undefined ? { coreHook: data.coreHook } : {}),
      };
    }
    case "world_rule": {
      const data = entry.data;
      return {
        ...common,
        ruleType: data.ruleType,
        scope: data.scope,
        constraints: data.constraints,
        ...(data.forbiddenAbilities ? { forbiddenAbilities: data.forbiddenAbilities } : {}),
      };
    }
    case "cheat": {
      const data = entry.data;
      return {
        ...common,
        cheatType: data.cheatType,
        maxLevel: data.maxLevel,
        ...(data.currentLevel !== undefined ? { currentLevel: data.currentLevel } : {}),
        ...(data.progress?.trim() ? { progress: data.progress.trim() } : {}),
        abilities: data.abilities,
        usageConstraints: data.usageConstraints,
        ...(data.sideEffects ? { sideEffects: data.sideEffects } : {}),
      };
    }
    case "glossary":
      return { ...common, fields: dataWithSortedFields(entry.data.fields) };
    case "secret":
      return {
        ...common,
        secretKind: entry.data.secretKind,
        status: entry.data.status,
        text: entry.data.text,
      };
  }
}

function dataWithSortedFields(fields: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    ),
  );
}

function scopeBlocker(entry: CodexEntry, atChapter: number): RequiredCodexBlocker | undefined {
  if (!isCodexRevealed(entry, atChapter)) {
    return {
      code: "EMERGENCY_SCOPE_BLOCKED",
      refId: entry.id,
      reason: `required Codex ref ${entry.id} is outside the chapter ${atChapter} reveal envelope`,
    };
  }
  if (entry.kind === "secret") {
    const revealed =
      entry.data.status === "revealed"
      && (entry.data.revealChapter === undefined || entry.data.revealChapter <= atChapter);
    if (!revealed) {
      return {
        code: "EMERGENCY_SCOPE_BLOCKED",
        refId: entry.id,
        reason: `required Codex secret ${entry.id} is not already revealed at chapter ${atChapter}`,
      };
    }
  }
  return undefined;
}

export function estimatePhase1RequiredProjectionTokens(rendered: string): number {
  if (typeof rendered !== "string") throw new TypeError("rendered projection must be a string");
  return rendered.length === 0 ? 0 : Math.max(1, Math.ceil(rendered.length * TOKENS_PER_CHAR));
}

function normalizedProjectionSet(
  projections: ReadonlyArray<FrozenRequiredProjection>,
): ReadonlyArray<{ readonly refId: string; readonly frozenProjectionHash: Sha256 }> {
  if (!Array.isArray(projections)) throw new TypeError("requiredProjections must be an array");
  const seen = new Set<string>();
  const normalized = projections.map((projection, index) => {
    if (projection === null || typeof projection !== "object") {
      throw new TypeError(`requiredProjections[${index}] must be an object`);
    }
    const refId = projection.refId.trim();
    if (refId.length === 0) throw new TypeError(`requiredProjections[${index}].refId must be non-blank`);
    if (seen.has(refId)) throw new TypeError(`duplicate required projection refId: ${refId}`);
    seen.add(refId);
    const pinned = Sha256Schema.parse(projection.frozenProjectionHash);
    const expected = frozenRequiredProjectionHash({
      refId,
      sourceRevision: projection.sourceRevision,
      projectionPayload: projection.projectionPayload,
      projectionRendererVersion: projection.projectionRendererVersion,
    });
    if (pinned !== expected) {
      throw new TypeError(`frozen required projection integrity mismatch: ${refId}`);
    }
    return { refId, frozenProjectionHash: pinned };
  });
  return normalized.sort((left, right) =>
    left.refId < right.refId ? -1 : left.refId > right.refId ? 1 : 0
  );
}

function normalizedTokenStats(
  stats: Phase1RequiredTokenStats,
  projections: ReadonlyArray<FrozenRequiredProjection>,
): Phase1RequiredTokenStats {
  if (stats === null || typeof stats !== "object") {
    throw new TypeError("phase1 required tokenStats must be an object");
  }
  if (stats.policyVersion !== PHASE1_REQUIRED_TOKEN_POLICY_VERSION) {
    throw new TypeError(`unsupported Phase -1 token policy: ${String(stats.policyVersion)}`);
  }
  if (!Number.isInteger(stats.requiredTokens) || stats.requiredTokens < 0) {
    throw new TypeError("phase1 requiredTokens must be a non-negative integer");
  }
  if (!Number.isInteger(stats.limitTokens) || stats.limitTokens < 0) {
    throw new TypeError("phase1 limitTokens must be a non-negative integer");
  }
  const actualRequiredTokens = projections.reduce((total, projection) => {
    const renderer = PHASE1_REQUIRED_PROJECTION_RENDERERS[projection.projectionRendererVersion];
    if (typeof renderer !== "function") {
      throw new TypeError(`missing Phase -1 projection renderer: ${projection.projectionRendererVersion}`);
    }
    return total + estimatePhase1RequiredProjectionTokens(renderer(projection.projectionPayload));
  }, 0);
  if (stats.requiredTokens !== actualRequiredTokens) {
    throw new TypeError(
      `phase1 requiredTokens mismatch: ${stats.requiredTokens} != ${actualRequiredTokens}`,
    );
  }
  if (stats.requiredTokens > stats.limitTokens) {
    throw new TypeError("phase1 required context exceeds its pinned token limit");
  }
  return {
    policyVersion: PHASE1_REQUIRED_TOKEN_POLICY_VERSION,
    requiredTokens: stats.requiredTokens,
    limitTokens: stats.limitTokens,
  };
}

export function phase1RequiredContextHash(
  projections: ReadonlyArray<FrozenRequiredProjection>,
  tokenStats: Phase1RequiredTokenStats,
): Sha256 {
  const requiredProjectionSet = normalizedProjectionSet(projections);
  const normalizedStats = normalizedTokenStats(tokenStats, projections);
  return sha256CanonicalJson({
    contextHashVersion: PHASE1_REQUIRED_CONTEXT_HASH_VERSION,
    requiredProjectionSet,
    tokenStats: {
      policyVersion: normalizedStats.policyVersion,
      requiredTokens: normalizedStats.requiredTokens,
      limitTokens: normalizedStats.limitTokens,
    },
  });
}

export function verifyPhase1RequiredContext(
  context: Phase1RequiredContext,
): Phase1RequiredContextVerificationResult {
  try {
    const pinned = Sha256Schema.parse(context.requiredProjectionSetHash);
    const expected = phase1RequiredContextHash(
      context.requiredProjections,
      context.tokenStats,
    );
    return pinned === expected
      ? { ok: true }
      : { ok: false, reason: "phase1 required projection set hash mismatch" };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "phase1 required context invalid",
    };
  }
}

export function createEmptyPhase1RequiredContext(): Phase1RequiredContext {
  const requiredProjections: FrozenRequiredProjection[] = [];
  const tokenStats: Phase1RequiredTokenStats = {
    policyVersion: PHASE1_REQUIRED_TOKEN_POLICY_VERSION,
    requiredTokens: 0,
    limitTokens: 0,
  };
  return deepFreeze({
    requiredProjections,
    tokenStats,
    requiredProjectionSetHash: phase1RequiredContextHash(requiredProjections, tokenStats),
  });
}

export function compileRequiredCodexContext(
  args: CompileRequiredCodexContextArgs,
): CompileRequiredCodexContextResult {
  if (!Number.isInteger(args.atChapter) || args.atChapter < 0) {
    throw new TypeError("atChapter must be a non-negative integer");
  }
  if (!Number.isInteger(args.requiredCoreTokenCap) || args.requiredCoreTokenCap < 0) {
    throw new TypeError("requiredCoreTokenCap must be a non-negative integer");
  }
  if (args.projectionRendererVersion !== PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION) {
    throw new TypeError(`unsupported Phase -1 projection renderer: ${args.projectionRendererVersion}`);
  }

  const requiredIds = normalizeIds(args.requiredEntryIds);
  const projections: FrozenRequiredProjection[] = [];
  const resolvedRefs: Array<Pick<FrozenRequiredProjection, "refId" | "sourceRevision">> = [];
  let requiredTokens = 0;

  for (const refId of requiredIds) {
    const matches = (args.entries as readonly unknown[]).filter((entry) => exactIdOf(entry) === refId);
    if (matches.length === 0) {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} does not resolve to a canonical entry`,
      }, resolvedRefs);
    }
    if (matches.length !== 1) {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} has ambiguous revision or identity (${matches.length} entries)`,
      }, resolvedRefs);
    }

    const parsed = CodexEntrySchema.safeParse(matches[0]);
    if (!parsed.success) {
      return blocked({
        code: "UNSUPPORTED_PROJECTION",
        refId,
        reason: `required Codex ref ${refId} has an unsupported canonical entry shape`,
      }, resolvedRefs);
    }
    const entry = parsed.data;
    if (entry.status === "archived") {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} is archived`,
      }, resolvedRefs);
    }
    const sourceRevision = {
      authority: "CODEX",
      artifactId: entry.id,
      revision: String(entry.version),
      contentHash: sha256CanonicalJson(entry as unknown as JsonValue),
    } as const;
    resolvedRefs.push({ refId, sourceRevision });
    const unsafe = scopeBlocker(entry, args.atChapter);
    if (unsafe) return blocked(unsafe, resolvedRefs);

    const projectionPayload = projectEntry(entry);
    const rendered = renderRequiredProjection(projectionPayload);
    if (rendered.length === 0) {
      return blocked({
        code: "UNSUPPORTED_PROJECTION",
        refId,
        reason: `required Codex ref ${refId} rendered an empty projection`,
      }, resolvedRefs);
    }
    requiredTokens += estimatePhase1RequiredProjectionTokens(rendered);
    const unpinnedProjection = {
      refId,
      sourceRevision,
      projectionPayload,
      projectionRendererVersion: args.projectionRendererVersion,
    } satisfies Omit<FrozenRequiredProjection, "frozenProjectionHash">;
    projections.push(deepFreeze({
      ...unpinnedProjection,
      frozenProjectionHash: frozenRequiredProjectionHash(unpinnedProjection),
    }));
  }

  const tokenStats: Phase1RequiredTokenStats = {
    policyVersion: PHASE1_REQUIRED_TOKEN_POLICY_VERSION,
    requiredTokens,
    limitTokens: args.requiredCoreTokenCap,
  };
  if (requiredTokens > args.requiredCoreTokenCap) {
    return blocked({
      code: "EMERGENCY_CORE_OVER_BUDGET",
      reason: `required Codex core needs ${requiredTokens} tokens but the limit is ${args.requiredCoreTokenCap}`,
      requiredTokens,
      limitTokens: args.requiredCoreTokenCap,
    }, resolvedRefs);
  }
  const phase1RequiredContext = deepFreeze({
    requiredProjections: projections,
    tokenStats,
    requiredProjectionSetHash: phase1RequiredContextHash(projections, tokenStats),
  });
  return deepFreeze({
    status: "READY",
    phase1RequiredContext,
    ...phase1RequiredContext,
  });
}
