import { describe, expect, it } from "vitest";
import type {
  CodexEntry,
  PlanningCatalogSnapshotV0,
  ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "../context/canonical-json.js";
import { mintWriterContextLaunchIssuanceCapabilityV0 } from "./writer-context-launch-issuance-capability-v0.js";
import {
  WRITER_CONTEXT_CODE_OWNED_REGISTRY_VERSION_V0,
  WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_ID_V0,
  WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_VERSION_V0,
  WRITER_CONTEXT_SCALAR_MATCHER_KIND_V0,
  WRITER_CONTEXT_SCALAR_MATCHER_VERSION_V0,
  WriterContextLaunchTelemetryLedgerV0,
  assessWriterContextFormalCanaryEligibilityV0,
  buildWriterContextLaunchTelemetryV0,
  buildWriterContextRunGenesisAuthorityV0,
  resolveArchivedWriterContextLaunchModeV0,
  verifyWriterContextLaunchTelemetryV0,
} from "./writer-context-launch-v0.js";

const HASH = `sha256:${"1".repeat(64)}` as const;

function registry(scalar: boolean): ValidationSupportRegistryEnvelopeV0 {
  const payload = {
    registryVersion: WRITER_CONTEXT_CODE_OWNED_REGISTRY_VERSION_V0,
    claimSchemas: scalar
      ? [{
        claimSchemaId: WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_ID_V0,
        claimSchemaVersion: WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_VERSION_V0,
      }]
      : [],
    claimMatchers: scalar
      ? [{
        claimSchemaId: WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_ID_V0,
        claimSchemaVersion: WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_VERSION_V0,
        matcherVersion: WRITER_CONTEXT_SCALAR_MATCHER_VERSION_V0,
        matcherKinds: [WRITER_CONTEXT_SCALAR_MATCHER_KIND_V0],
      }]
      : [],
    expectedStateDeltaSchemas: [],
  } as unknown as ValidationSupportRegistryEnvelopeV0["payload"];
  return { payload, registryHash: sha256CanonicalJson(payload as unknown as JsonValue) };
}

function catalog(entities: PlanningCatalogSnapshotV0["entities"] = []): PlanningCatalogSnapshotV0 {
  return {
    planningCatalogSnapshotId: "catalog-1",
    normalizationPolicyVersion: "planning-catalog-normalization-v0",
    revision: { authority: "test", artifactId: "catalog", revision: "1", contentHash: HASH },
    entities,
    openingContracts: [],
  };
}

function cheat(): CodexEntry {
  return {
    id: "cheat-1",
    name: "等级上限",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    kind: "cheat",
    data: { cheatType: "system", maxLevel: 5, abilities: [], usageConstraints: [] },
  };
}

describe("Writer-context launch core", () => {
  it("admits only empty or exact one-cheat scalar executable universes", () => {
    expect(assessWriterContextFormalCanaryEligibilityV0({
      codexEntries: [], outlineCodexEntryIds: [], planningCatalog: catalog(), validationSupportRegistry: registry(false),
    }).universe).toBe("EMPTY");

    expect(assessWriterContextFormalCanaryEligibilityV0({
      codexEntries: [cheat()],
      outlineCodexEntryIds: [],
      planningCatalog: catalog([{ entityId: "cheat-1", canonicalName: "等级上限", aliases: [], kind: "cheat", supportedProfiles: ["CONSTRAIN"] }]),
      validationSupportRegistry: registry(true),
    }).universe).toBe("SCALAR");

    expect(assessWriterContextFormalCanaryEligibilityV0({
      codexEntries: [{ ...cheat(), data: { ...cheat().data, currentLevel: 1 } } as CodexEntry],
      outlineCodexEntryIds: [],
      planningCatalog: catalog([{ entityId: "cheat-1", canonicalName: "等级上限", aliases: [], kind: "cheat", supportedProfiles: ["CONSTRAIN"] }]),
      validationSupportRegistry: registry(true),
    })).toMatchObject({ eligible: false, universe: "INELIGIBLE", blocker: { code: "UNSUPPORTED_CANON_UNIVERSE_V0" } });
  });

  it("rejects outline links, opening contracts, catalog surface overclaims, and delta support", () => {
    const exactCatalog = catalog([{ entityId: "cheat-1", canonicalName: "等级上限", aliases: [], kind: "cheat", supportedProfiles: ["CONSTRAIN"] }]);
    const base = { codexEntries: [cheat()], outlineCodexEntryIds: [], planningCatalog: exactCatalog, validationSupportRegistry: registry(true) };
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, outlineCodexEntryIds: ["cheat-1"] }).blocker?.code).toBe("OUTLINE_CODEX_LINKS_UNSUPPORTED_V0");
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, planningCatalog: { ...exactCatalog, openingContracts: [{ openingContractId: "opening-1", revision: exactCatalog.revision }] } }).blocker?.code).toBe("OPENING_CONTRACT_UNSUPPORTED_V0");
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, planningCatalog: catalog([{ ...exactCatalog.entities[0]!, supportedProfiles: ["CONSTRAIN", "MENTION"] }]) }).blocker?.code).toBe("PLANNING_CATALOG_OVERCLAIM_V0");
    expect(assessWriterContextFormalCanaryEligibilityV0({
      ...base,
      validationSupportRegistry: { ...registry(true), registryHash: HASH },
    }).blocker?.code).toBe("CONTEXT_HASH_MISMATCH");
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, planningCatalog: catalog([{ ...exactCatalog.entities[0]!, canonicalName: "伪造名" }]) }).blocker?.code).toBe("PLANNING_CATALOG_OVERCLAIM_V0");
    const overclaimRegistry = registry(true);
    overclaimRegistry.payload.expectedStateDeltaSchemas.push({ schemaId: "delta", schemaVersion: 0 });
    overclaimRegistry.registryHash = sha256CanonicalJson(overclaimRegistry.payload as unknown as JsonValue);
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, validationSupportRegistry: overclaimRegistry }).blocker?.code).toBe("EXPECTED_DELTA_UNSUPPORTED_V0");
    const swappedMatcher = registry(true);
    swappedMatcher.payload.claimMatchers[0] = {
      ...swappedMatcher.payload.claimMatchers[0]!,
      matcherVersion: "forged-v0",
    };
    swappedMatcher.registryHash = sha256CanonicalJson(swappedMatcher.payload as unknown as JsonValue);
    expect(assessWriterContextFormalCanaryEligibilityV0({ ...base, validationSupportRegistry: swappedMatcher }).blocker?.code)
      .toBe("VALIDATION_REGISTRY_OVERCLAIM_V0");
  });

  it("self-hashes telemetry and exact-dedupes each run/chapter/stage key", () => {
    const launch = buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 1,
      stage: "LAUNCH",
      mode: "SHADOW",
      launchConfigHash: HASH,
    });
    expect(verifyWriterContextLaunchTelemetryV0(launch)).toEqual(launch);
    const ledger = new WriterContextLaunchTelemetryLedgerV0();
    expect(ledger.accept(launch)).toBe("APPLIED");
    expect(ledger.accept(structuredClone(launch))).toBe("IDEMPOTENT");
    const { recordHash: _recordHash, ...launchPayload } = launch;
    const conflict = buildWriterContextLaunchTelemetryV0({ ...launchPayload, mode: "LEGACY" });
    expect(() => ledger.accept(conflict)).toThrow(/conflicted/);
    expect(() => verifyWriterContextLaunchTelemetryV0({ ...launch, recordHash: HASH })).toThrow(/hash is stale/);

    const crossMode = buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 1,
      stage: "CANARY_PREFLIGHT",
      mode: "FORMAL_CANARY",
      frozenInputHash: HASH,
      universe: "EMPTY",
      eligible: true,
      planningCatalogHash: HASH,
      validationSupportHash: HASH,
      blocker: null,
    });
    expect(() => ledger.accept(crossMode)).toThrow(/exact retained LAUNCH mode/);
  });

  it("uses journal-attested genesis and migration stamps, not mutable meta markers", () => {
    const genesis = buildWriterContextRunGenesisAuthorityV0(
      {
        schemaVersion: "writer-context-run-genesis-v0",
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        mode: "FORMAL_CANARY",
      },
      mintWriterContextLaunchIssuanceCapabilityV0(),
    );
    expect(resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        runArchiveProtocol: "writer-context-launch-v0",
      },
      attestedGenesis: genesis,
      hasLegacyMigrationStamp: false,
      genesisSidecar: genesis,
    })).toBe("FORMAL_CANARY");

    expect(() => resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        runArchiveProtocol: "writer-context-launch-v0",
      },
      attestedGenesis: undefined,
      hasLegacyMigrationStamp: false,
    })).toThrow(/ABORTED_RESTART_REQUIRED/);

    // Mutable pre-launch marker alone is insufficient without a migration stamp.
    expect(() => resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        runArchiveProtocol: "pre-writer-context-launch-v0",
      },
      attestedGenesis: undefined,
      hasLegacyMigrationStamp: false,
    })).toThrow(/ABORTED_RESTART_REQUIRED/);

    expect(resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        runArchiveProtocol: "pre-writer-context-launch-v0",
      },
      attestedGenesis: undefined,
      hasLegacyMigrationStamp: true,
    })).toBe("LEGACY");

    const forgedTelemetry = buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-1",
      bookId: "book-1",
      chapter: 3,
      stage: "LAUNCH",
      mode: "FORMAL_CANARY",
      launchConfigHash: HASH,
    });
    expect(() => resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: "run-1",
        bookId: "book-1",
        chapter: 3,
        runArchiveProtocol: "writer-context-launch-v0",
      },
      attestedGenesis: forgedTelemetry,
      hasLegacyMigrationStamp: false,
      genesisSidecar: forgedTelemetry,
    })).toThrow();
  });
});
