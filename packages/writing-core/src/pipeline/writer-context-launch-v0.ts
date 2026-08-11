import {
  WriterContextLaunchTelemetryV0Schema,
  type CodexEntry,
  type PlanningCatalogSnapshotV0,
  type Sha256,
  type ValidationSupportRegistryEnvelopeV0,
  type WriterContextFormalCanaryPreflightTelemetryV0,
  type WriterContextFormalCanaryUniverseV0,
  type WriterContextLaunchModeV0,
  type WriterContextLaunchTelemetryStageV0,
  type WriterContextLaunchTelemetryV0,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "../context/canonical-json.js";

export const WRITER_CONTEXT_LAUNCH_MODE_DEFAULT_V0: WriterContextLaunchModeV0 = "LEGACY";

export interface WriterContextFormalCanaryEligibilityInputV0 {
  readonly codexEntries: readonly CodexEntry[];
  readonly outlineCodexEntryIds: readonly string[];
  readonly planningCatalog: PlanningCatalogSnapshotV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
}

export interface WriterContextFormalCanaryEligibilityV0 {
  readonly eligible: boolean;
  readonly universe: WriterContextFormalCanaryUniverseV0;
  readonly frozenInputHash: Sha256;
  readonly planningCatalogHash: Sha256;
  readonly validationSupportHash: Sha256;
  readonly scalarEntryId?: string;
  readonly blocker: { readonly code: string; readonly detail: string } | null;
}

function ineligible(
  input: WriterContextFormalCanaryEligibilityInputV0,
  code: string,
  detail: string,
): WriterContextFormalCanaryEligibilityV0 {
  return Object.freeze({
    eligible: false,
    universe: "INELIGIBLE",
    frozenInputHash: sha256CanonicalJson(input as unknown as JsonValue),
    planningCatalogHash: sha256CanonicalJson(input.planningCatalog as unknown as JsonValue),
    validationSupportHash: sha256CanonicalJson(input.validationSupportRegistry as unknown as JsonValue),
    blocker: Object.freeze({ code, detail }),
  });
}

function isClosedScalarCheatEntry(entry: CodexEntry): boolean {
  return entry.kind === "cheat"
    && entry.status === "active"
    && entry.revealChapter === undefined
    && entry.visibilityRange === undefined
    && entry.data.currentLevel === undefined
    && entry.data.progress === undefined
    && entry.data.abilities.length === 0
    && entry.data.usageConstraints.length === 0
    && (entry.data.sideEffects === undefined || entry.data.sideEffects.length === 0);
}

/**
 * Code-owned admission for the only two Writer-context universes implemented
 * by the current formal runtime. The function describes executable reality;
 * it does not infer support from host flags or caller prose.
 */
export function assessWriterContextFormalCanaryEligibilityV0(
  input: WriterContextFormalCanaryEligibilityInputV0,
): WriterContextFormalCanaryEligibilityV0 {
  const activeEntries = input.codexEntries
    .filter((entry) => entry.status === "active")
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  if (input.outlineCodexEntryIds.length !== 0) {
    return ineligible(input, "OUTLINE_CODEX_LINKS_UNSUPPORTED_V0", "Formal canary does not yet inject outline Codex links");
  }
  if (input.planningCatalog.openingContracts.length !== 0) {
    return ineligible(input, "OPENING_CONTRACT_UNSUPPORTED_V0", "Formal canary does not yet compile opening contracts");
  }
  if (input.validationSupportRegistry.payload.expectedStateDeltaSchemas.length !== 0) {
    return ineligible(input, "EXPECTED_DELTA_UNSUPPORTED_V0", "Formal canary advertises no expected-state delta capability");
  }

  if (activeEntries.length === 0) {
    if (input.planningCatalog.entities.length !== 0) {
      return ineligible(input, "PLANNING_CATALOG_OVERCLAIM_V0", "Empty canary universe requires an empty planning catalog");
    }
    return Object.freeze({
      eligible: true,
      universe: "EMPTY",
      frozenInputHash: sha256CanonicalJson(input as unknown as JsonValue),
      planningCatalogHash: sha256CanonicalJson(input.planningCatalog as unknown as JsonValue),
      validationSupportHash: sha256CanonicalJson(input.validationSupportRegistry as unknown as JsonValue),
      blocker: null,
    });
  }

  if (activeEntries.length !== 1 || !isClosedScalarCheatEntry(activeEntries[0]!)) {
    return ineligible(input, "UNSUPPORTED_CANON_UNIVERSE_V0", "Formal canary supports only one closed maxLevel cheat entry");
  }
  const entry = activeEntries[0]!;
  if (
    input.planningCatalog.entities.length !== 1
    || input.planningCatalog.entities[0]!.entityId !== entry.id
    || input.planningCatalog.entities[0]!.kind !== "cheat"
    || canonicalJsonStringify(input.planningCatalog.entities[0]!.supportedProfiles as unknown as JsonValue)
      !== canonicalJsonStringify(["CONSTRAIN"])
  ) {
    return ineligible(input, "PLANNING_CATALOG_OVERCLAIM_V0", "Scalar canary catalog must advertise only the exact cheat CONSTRAIN profile");
  }
  if (
    input.validationSupportRegistry.payload.claimSchemas.length !== 1
    || input.validationSupportRegistry.payload.claimMatchers.length !== 1
    || input.validationSupportRegistry.payload.claimSchemas[0]!.claimSchemaId !== "claim.m1.scalar.number"
    || input.validationSupportRegistry.payload.claimSchemas[0]!.claimSchemaVersion !== 0
    || input.validationSupportRegistry.payload.claimMatchers[0]!.claimSchemaId !== "claim.m1.scalar.number"
    || input.validationSupportRegistry.payload.claimMatchers[0]!.claimSchemaVersion !== 0
  ) {
    return ineligible(input, "VALIDATION_REGISTRY_OVERCLAIM_V0", "Scalar canary requires exactly the code-owned scalar claim and matcher");
  }
  return Object.freeze({
    eligible: true,
    universe: "SCALAR",
    frozenInputHash: sha256CanonicalJson(input as unknown as JsonValue),
    planningCatalogHash: sha256CanonicalJson(input.planningCatalog as unknown as JsonValue),
    validationSupportHash: sha256CanonicalJson(input.validationSupportRegistry as unknown as JsonValue),
    scalarEntryId: entry.id,
    blocker: null,
  });
}

type WriterContextLaunchTelemetryPayloadV0 =
  WriterContextLaunchTelemetryV0 extends infer RecordV0
    ? RecordV0 extends WriterContextLaunchTelemetryV0
      ? Omit<RecordV0, "recordHash">
      : never
    : never;

export function buildWriterContextLaunchTelemetryV0(
  input: WriterContextLaunchTelemetryPayloadV0,
): WriterContextLaunchTelemetryV0 {
  const payload = JSON.parse(canonicalJsonStringify(input as unknown as JsonValue)) as WriterContextLaunchTelemetryPayloadV0;
  return WriterContextLaunchTelemetryV0Schema.parse({
    ...payload,
    recordHash: sha256CanonicalJson(payload as unknown as JsonValue),
  });
}

export function verifyWriterContextLaunchTelemetryV0(
  input: unknown,
): WriterContextLaunchTelemetryV0 {
  const parsed = WriterContextLaunchTelemetryV0Schema.parse(input);
  const { recordHash, ...payload } = parsed;
  if (recordHash !== sha256CanonicalJson(payload as unknown as JsonValue)) {
    throw Object.assign(new Error("CONTEXT_HASH_MISMATCH: Writer-context launch telemetry hash is stale"), {
      code: "CONTEXT_HASH_MISMATCH" as const,
    });
  }
  return parsed;
}

export function writerContextLaunchTelemetryKeyV0(input: Readonly<{
  readonly runId: string;
  readonly chapter: number;
  readonly stage: WriterContextLaunchTelemetryStageV0;
}>): string {
  return canonicalJsonStringify([input.runId, input.chapter, input.stage]);
}

export class WriterContextLaunchTelemetryLedgerV0 {
  readonly #records = new Map<string, WriterContextLaunchTelemetryV0>();
  readonly #launchChapters = new Map<string, number>();

  accept(input: unknown): "APPLIED" | "IDEMPOTENT" {
    const record = verifyWriterContextLaunchTelemetryV0(input);
    const key = writerContextLaunchTelemetryKeyV0(record);
    if (record.stage === "LAUNCH") {
      const retainedChapter = this.#launchChapters.get(record.runId);
      if (retainedChapter !== undefined && retainedChapter !== record.chapter) {
        throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: one run cannot launch more than one chapter"), {
          code: "CONTRACT_EDGE_MISMATCH" as const,
        });
      }
    }
    const retained = this.#records.get(key);
    if (retained !== undefined) {
      if (retained.recordHash !== record.recordHash || canonicalJsonStringify(retained as unknown as JsonValue) !== canonicalJsonStringify(record as unknown as JsonValue)) {
        throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: Writer-context launch telemetry key conflicted"), {
          code: "CONTRACT_EDGE_MISMATCH" as const,
        });
      }
      return "IDEMPOTENT";
    }
    if (record.stage !== "LAUNCH") {
      const launch = this.#records.get(writerContextLaunchTelemetryKeyV0({
        runId: record.runId,
        chapter: record.chapter,
        stage: "LAUNCH",
      }));
      if (launch === undefined || launch.stage !== "LAUNCH" || launch.mode !== record.mode) {
        throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: stage telemetry requires the exact retained LAUNCH mode"), {
          code: "CONTRACT_EDGE_MISMATCH" as const,
        });
      }
    }
    this.#records.set(key, record);
    if (record.stage === "LAUNCH") this.#launchChapters.set(record.runId, record.chapter);
    return "APPLIED";
  }

  launchMode(runId: string, chapter: number): WriterContextLaunchModeV0 {
    const retained = this.#records.get(writerContextLaunchTelemetryKeyV0({ runId, chapter, stage: "LAUNCH" }));
    return retained?.stage === "LAUNCH" ? retained.mode : WRITER_CONTEXT_LAUNCH_MODE_DEFAULT_V0;
  }

  list(): readonly WriterContextLaunchTelemetryV0[] {
    return [...this.#records.values()].sort((left, right) =>
      writerContextLaunchTelemetryKeyV0(left).localeCompare(writerContextLaunchTelemetryKeyV0(right)));
  }
}

export function buildWriterContextFormalCanaryPreflightTelemetryV0(input: {
  readonly runId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly eligibility: WriterContextFormalCanaryEligibilityV0;
}): WriterContextFormalCanaryPreflightTelemetryV0 {
  return buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    stage: "CANARY_PREFLIGHT",
    mode: "FORMAL_CANARY",
    frozenInputHash: input.eligibility.frozenInputHash,
    universe: input.eligibility.universe,
    eligible: input.eligibility.eligible,
    planningCatalogHash: input.eligibility.planningCatalogHash,
    validationSupportHash: input.eligibility.validationSupportHash,
    blocker: input.eligibility.blocker,
  }) as WriterContextFormalCanaryPreflightTelemetryV0;
}
