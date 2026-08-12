import {
  WriterContextLaunchTelemetryV0Schema,
  WriterContextRunGenesisAuthorityV0Schema,
  type CodexEntry,
  type PlanningCatalogSnapshotV0,
  type Sha256,
  type ValidationSupportRegistryEnvelopeV0,
  type WriterContextFormalCanaryPreflightTelemetryV0,
  type WriterContextFormalCanaryUniverseV0,
  type WriterContextLaunchModeV0,
  type WriterContextLaunchTelemetryStageV0,
  type WriterContextLaunchTelemetryV0,
  type WriterContextRunGenesisAuthorityV0,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "../context/canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "../context/surface-projector-v0.js";
import {
  assertWriterContextLaunchIssuanceCapabilityV0,
  type WriterContextLaunchIssuanceCapabilityV0,
} from "./writer-context-launch-issuance-capability-v0.js";

export const WRITER_CONTEXT_LAUNCH_MODE_DEFAULT_V0: WriterContextLaunchModeV0 = "LEGACY";

function codeOwnedScalarClaimMatcherV0(): {
  readonly registryVersion: string;
  readonly claimSchemaId: string;
  readonly claimSchemaVersion: number;
  readonly matcherVersion: string;
  readonly matcherKinds: readonly ["TYPED_COMPARATOR"];
} {
  const snapshot = surfaceProjectionRegistrySnapshotV0();
  const entry = snapshot.entries.find((candidate) =>
    candidate.predicateSchemaId === "m1.scalar.number"
    && candidate.predicateSchemaVersion === 0
  );
  if (entry === undefined) {
    throw Object.assign(
      new Error("INCOMPLETE_CONTEXT_CONTRACT: code-owned scalar claim matcher is unavailable"),
      { code: "INCOMPLETE_CONTEXT_CONTRACT" as const },
    );
  }
  return Object.freeze({
    registryVersion: snapshot.registryVersion,
    claimSchemaId: entry.claimSchemaId,
    claimSchemaVersion: entry.claimSchemaVersion,
    matcherVersion: entry.matcherVersion,
    matcherKinds: Object.freeze(["TYPED_COMPARATOR"] as const),
  });
}

const CODE_OWNED_SCALAR_CLAIM_MATCHER_V0 = codeOwnedScalarClaimMatcherV0();

export const WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_ID_V0 = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0.claimSchemaId;
export const WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_VERSION_V0 = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0.claimSchemaVersion;
export const WRITER_CONTEXT_SCALAR_MATCHER_VERSION_V0 = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0.matcherVersion;
export const WRITER_CONTEXT_SCALAR_MATCHER_KIND_V0 = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0.matcherKinds[0];
export const WRITER_CONTEXT_CODE_OWNED_REGISTRY_VERSION_V0 = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0.registryVersion;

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
  readonly planningCatalog: PlanningCatalogSnapshotV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly scalarEntryId?: string;
  readonly blocker: { readonly code: string; readonly detail: string } | null;
}

export interface WriterContextFormalCanaryAdmittedInstallV0 {
  readonly planningCatalog: PlanningCatalogSnapshotV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly planningCatalogHash: Sha256;
  readonly validationSupportHash: Sha256;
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
    planningCatalog: input.planningCatalog,
    validationSupportRegistry: input.validationSupportRegistry,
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

function assertRegistryEnvelopeHash(
  input: WriterContextFormalCanaryEligibilityInputV0,
): WriterContextFormalCanaryEligibilityV0 | null {
  const recomputed = sha256CanonicalJson(
    input.validationSupportRegistry.payload as unknown as JsonValue,
  );
  if (recomputed !== input.validationSupportRegistry.registryHash) {
    return ineligible(
      input,
      "CONTEXT_HASH_MISMATCH",
      "Formal canary validation registry envelope hash must equal the payload digest",
    );
  }
  return null;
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
  const hashMismatch = assertRegistryEnvelopeHash(input);
  if (hashMismatch !== null) return hashMismatch;

  const planningCatalogHash = sha256CanonicalJson(input.planningCatalog as unknown as JsonValue);
  const validationSupportHash = sha256CanonicalJson(
    input.validationSupportRegistry as unknown as JsonValue,
  );

  const codeOwned = CODE_OWNED_SCALAR_CLAIM_MATCHER_V0;
  if (input.validationSupportRegistry.payload.registryVersion !== codeOwned.registryVersion) {
    return ineligible(
      input,
      "VALIDATION_REGISTRY_OVERCLAIM_V0",
      "Formal canary validation registryVersion must equal the code-owned surface registry",
    );
  }

  if (activeEntries.length === 0) {
    if (input.planningCatalog.entities.length !== 0) {
      return ineligible(input, "PLANNING_CATALOG_OVERCLAIM_V0", "Empty canary universe requires an empty planning catalog");
    }
    if (
      input.validationSupportRegistry.payload.claimSchemas.length !== 0
      || input.validationSupportRegistry.payload.claimMatchers.length !== 0
    ) {
      return ineligible(
        input,
        "VALIDATION_REGISTRY_OVERCLAIM_V0",
        "Empty canary universe requires an empty claim/matcher registry",
      );
    }
    return Object.freeze({
      eligible: true,
      universe: "EMPTY",
      frozenInputHash: sha256CanonicalJson(input as unknown as JsonValue),
      planningCatalogHash,
      validationSupportHash,
      planningCatalog: input.planningCatalog,
      validationSupportRegistry: input.validationSupportRegistry,
      blocker: null,
    });
  }

  if (activeEntries.length !== 1 || !isClosedScalarCheatEntry(activeEntries[0]!)) {
    return ineligible(input, "UNSUPPORTED_CANON_UNIVERSE_V0", "Formal canary supports only one closed maxLevel cheat entry");
  }
  const entry = activeEntries[0]!;
  const catalogEntity = input.planningCatalog.entities[0];
  if (
    input.planningCatalog.entities.length !== 1
    || catalogEntity === undefined
    || catalogEntity.entityId !== entry.id
    || catalogEntity.kind !== "cheat"
    || catalogEntity.canonicalName !== entry.name
    || canonicalJsonStringify(catalogEntity.aliases as unknown as JsonValue)
      !== canonicalJsonStringify(entry.aliases as unknown as JsonValue)
    || canonicalJsonStringify(catalogEntity.supportedProfiles as unknown as JsonValue)
      !== canonicalJsonStringify(["CONSTRAIN"])
  ) {
    return ineligible(
      input,
      "PLANNING_CATALOG_OVERCLAIM_V0",
      "Scalar canary catalog must advertise the exact cheat name/aliases/CONSTRAIN profile",
    );
  }
  const claim = input.validationSupportRegistry.payload.claimSchemas[0];
  const matcher = input.validationSupportRegistry.payload.claimMatchers[0];
  if (
    input.validationSupportRegistry.payload.claimSchemas.length !== 1
    || input.validationSupportRegistry.payload.claimMatchers.length !== 1
    || claim === undefined
    || matcher === undefined
    || claim.claimSchemaId !== codeOwned.claimSchemaId
    || claim.claimSchemaVersion !== codeOwned.claimSchemaVersion
    || matcher.claimSchemaId !== codeOwned.claimSchemaId
    || matcher.claimSchemaVersion !== codeOwned.claimSchemaVersion
    || matcher.matcherVersion !== codeOwned.matcherVersion
    || canonicalJsonStringify(matcher.matcherKinds as unknown as JsonValue)
      !== canonicalJsonStringify(codeOwned.matcherKinds as unknown as JsonValue)
  ) {
    return ineligible(
      input,
      "VALIDATION_REGISTRY_OVERCLAIM_V0",
      "Scalar canary requires exactly the code-owned scalar claim and TYPED_COMPARATOR matcher",
    );
  }
  return Object.freeze({
    eligible: true,
    universe: "SCALAR",
    frozenInputHash: sha256CanonicalJson(input as unknown as JsonValue),
    planningCatalogHash,
    validationSupportHash,
    planningCatalog: input.planningCatalog,
    validationSupportRegistry: input.validationSupportRegistry,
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

type WriterContextRunGenesisPayloadV0 = Omit<WriterContextRunGenesisAuthorityV0, "authorityHash">;

export function buildWriterContextRunGenesisAuthorityV0(
  input: WriterContextRunGenesisPayloadV0,
  issuanceCapability: WriterContextLaunchIssuanceCapabilityV0,
): WriterContextRunGenesisAuthorityV0 {
  assertWriterContextLaunchIssuanceCapabilityV0(issuanceCapability);
  const payload = JSON.parse(
    canonicalJsonStringify(input as unknown as JsonValue),
  ) as WriterContextRunGenesisPayloadV0;
  return WriterContextRunGenesisAuthorityV0Schema.parse({
    ...payload,
    authorityHash: sha256CanonicalJson(payload as unknown as JsonValue),
  });
}

export function verifyWriterContextRunGenesisAuthorityV0(
  input: unknown,
): WriterContextRunGenesisAuthorityV0 {
  const parsed = WriterContextRunGenesisAuthorityV0Schema.parse(input);
  const { authorityHash, ...payload } = parsed;
  if (authorityHash !== sha256CanonicalJson(payload as unknown as JsonValue)) {
    throw Object.assign(new Error("CONTEXT_HASH_MISMATCH: Writer-context run genesis authority hash is stale"), {
      code: "CONTEXT_HASH_MISMATCH" as const,
    });
  }
  return parsed;
}

/**
 * Resolve the archived launch mode from Pipeline-attested journal authority.
 * Genesis sidecar / mutable meta markers alone cannot mint or downgrade mode.
 */
export function resolveArchivedWriterContextLaunchModeV0(input: {
  readonly meta: {
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
    readonly writerContextLaunchMode?: WriterContextLaunchModeV0;
    readonly runArchiveProtocol?: "pre-writer-context-launch-v0" | "writer-context-launch-v0";
  };
  readonly attestedGenesis: unknown | undefined;
  readonly hasLegacyMigrationStamp: boolean;
  readonly genesisSidecar?: unknown;
}): WriterContextLaunchModeV0 {
  if (input.attestedGenesis !== undefined) {
    const genesis = verifyWriterContextRunGenesisAuthorityV0(input.attestedGenesis);
    if (
      genesis.runId !== input.meta.runId
      || genesis.bookId !== input.meta.bookId
      || genesis.chapter !== input.meta.chapter
    ) {
      throw Object.assign(
        new Error("ABORTED_RESTART_REQUIRED: Writer-context run genesis does not match RunMeta identity"),
        { code: "ABORTED_RESTART_REQUIRED" as const },
      );
    }
    if (
      input.meta.writerContextLaunchMode !== undefined
      && input.meta.writerContextLaunchMode !== genesis.mode
    ) {
      throw Object.assign(
        new Error("ABORTED_RESTART_REQUIRED: RunMeta launch mode conflicts with write-once genesis"),
        { code: "ABORTED_RESTART_REQUIRED" as const },
      );
    }
    if (input.genesisSidecar !== undefined) {
      const sidecar = verifyWriterContextRunGenesisAuthorityV0(input.genesisSidecar);
      if (
        sidecar.authorityHash !== genesis.authorityHash
        || sidecar.mode !== genesis.mode
        || sidecar.runId !== genesis.runId
        || sidecar.bookId !== genesis.bookId
        || sidecar.chapter !== genesis.chapter
      ) {
        throw Object.assign(
          new Error("ABORTED_RESTART_REQUIRED: launch genesis sidecar diverges from journal attestation"),
          { code: "ABORTED_RESTART_REQUIRED" as const },
        );
      }
    } else {
      throw Object.assign(
        new Error("ABORTED_RESTART_REQUIRED: attested launch genesis sidecar is missing"),
        { code: "ABORTED_RESTART_REQUIRED" as const },
      );
    }
    return genesis.mode;
  }

  if (input.hasLegacyMigrationStamp) {
    if (
      input.meta.writerContextLaunchMode !== undefined
      && input.meta.writerContextLaunchMode !== "LEGACY"
    ) {
      throw Object.assign(
        new Error("ABORTED_RESTART_REQUIRED: legacy migration stamp conflicts with RunMeta mode"),
        { code: "ABORTED_RESTART_REQUIRED" as const },
      );
    }
    return "LEGACY";
  }

  throw Object.assign(
    new Error(
      "ABORTED_RESTART_REQUIRED: archived Writer-context launch mode requires journal-attested genesis or migration stamp",
    ),
    { code: "ABORTED_RESTART_REQUIRED" as const },
  );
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

  /** The retained record for one stage, so a child record can bind to it. */
  retainedRecord(
    runId: string,
    chapter: number,
    stage: WriterContextLaunchTelemetryStageV0,
  ): WriterContextLaunchTelemetryV0 | undefined {
    return this.#records.get(writerContextLaunchTelemetryKeyV0({ runId, chapter, stage }));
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
