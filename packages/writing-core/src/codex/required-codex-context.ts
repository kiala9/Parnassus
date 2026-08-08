import {
  CodexEntrySchema,
  type CodexEntry,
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
import { frozenRequiredProjectionHash } from "../context/emergency-prompt-receipt.js";
import { isCodexRevealed } from "./codex-select.js";

export const PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION =
  "phase-1-required-codex-json-v1" as const;
export const PHASE1_REQUIRED_TOKEN_POLICY_VERSION =
  "phase-1-required-codex-char-2.5-v1" as const;

const TOKENS_PER_CHAR = 1 / 2.5;

export interface Phase1RequiredTokenStats {
  readonly policyVersion: typeof PHASE1_REQUIRED_TOKEN_POLICY_VERSION;
  readonly requiredTokens: number;
  readonly limitTokens: number;
}

export interface Phase1RequiredContext {
  readonly requiredProjections: ReadonlyArray<FrozenRequiredProjection>;
  readonly tokenStats: Phase1RequiredTokenStats;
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
}

export type CompileRequiredCodexContextResult =
  | ({ readonly status: "READY" } & Phase1RequiredContext)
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

function blocked(blocker: RequiredCodexBlocker): CompileRequiredCodexContextResult {
  return deepFreeze({ status: "BLOCKED", blockers: [blocker] });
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
  let requiredTokens = 0;

  for (const refId of requiredIds) {
    const matches = (args.entries as readonly unknown[]).filter((entry) => exactIdOf(entry) === refId);
    if (matches.length === 0) {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} does not resolve to a canonical entry`,
      });
    }
    if (matches.length !== 1) {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} has ambiguous revision or identity (${matches.length} entries)`,
      });
    }

    const parsed = CodexEntrySchema.safeParse(matches[0]);
    if (!parsed.success) {
      return blocked({
        code: "UNSUPPORTED_PROJECTION",
        refId,
        reason: `required Codex ref ${refId} has an unsupported canonical entry shape`,
      });
    }
    const entry = parsed.data;
    if (entry.status === "archived") {
      return blocked({
        code: "UNRESOLVED_REF",
        refId,
        reason: `required Codex ref ${refId} is archived`,
      });
    }
    const unsafe = scopeBlocker(entry, args.atChapter);
    if (unsafe) return blocked(unsafe);

    const projectionPayload = projectEntry(entry);
    const rendered = renderRequiredProjection(projectionPayload);
    if (rendered.length === 0) {
      return blocked({
        code: "UNSUPPORTED_PROJECTION",
        refId,
        reason: `required Codex ref ${refId} rendered an empty projection`,
      });
    }
    requiredTokens += estimatePhase1RequiredProjectionTokens(rendered);
    const unpinnedProjection = {
      refId,
      sourceRevision: {
        authority: "CODEX",
        artifactId: entry.id,
        revision: String(entry.version),
        contentHash: sha256CanonicalJson(entry as unknown as JsonValue),
      },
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
    });
  }
  return deepFreeze({ status: "READY", requiredProjections: projections, tokenStats });
}
