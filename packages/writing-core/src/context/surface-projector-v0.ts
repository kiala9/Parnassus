import {
  SurfaceProjectionAuthorityV0Schema,
  SurfaceProjectionRequestSetV0Schema,
  SurfaceProjectionResultV0Schema,
  Sha256Schema,
  AbilityLimitValueV0Schema,
  OwnershipValueV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
  aggregateEffectiveProjectionsV0,
  auditModelVisibleLeavesV0,
  createProjectionPerimeterWorkCounterV0,
  type AgentConstraintProjection,
  type CanonicalAtomRef,
  type CharacterKnowledgeV0,
  type EffectiveSurfaceProjectionV0,
  type FactAtom,
  type JsonValue,
  type PredicateRegistryEntryMetadataV0,
  type ProfileClosureComponentV0,
  type ProjectedText,
  type ProjectionAudience,
  type ProjectionPerimeterWorkCounterV0,
  type RuleAtom,
  type Sha256,
  type SurfacePredicateSchemaIdV0,
  type SurfaceProjectionAuthorityV0,
  type SurfaceProjectionRegistrySnapshotV0,
  type SurfaceProjectionRequestSetV0,
  type SurfaceProjectionRequestV0,
  type SurfaceProjectionResultV0,
  type UnboundDisclosureObligationV0,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import { z } from "zod";

import {
  CANONICAL_JSON_SERIALIZATION_VERSION_V0,
  canonicalJsonStringify,
  canonicalJsonStringifyMeasuredV0,
  measureCanonicalJsonUtf8V0,
  sha256Utf8,
} from "./canonical-json.js";
import { SURFACE_PROJECTOR_SOURCE_SET_DIGEST_V0 } from "./surface-projector-source-fingerprint-v0.js";

const MAX_NODES = 50_000;
const MAX_WIDTH = 10_000;
const MAX_STRING_BYTES = 16_384;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_WORK_UNITS = 10_000_000;

const PROFILE_REQUIREMENTS: Readonly<Record<SurfaceProjectionRequestV0["profile"], readonly ProfileClosureComponentV0[]>> = {
  MENTION: ["IDENTITY", "ALIASES"],
  PARTICIPATE: ["IDENTITY", "CURRENT_STATE", "LOCATION", "POV_RELATION", "BEHAVIOR", "VOICE"],
  OPERATE: ["PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY"],
  CONSTRAIN: ["CANON_RULE"],
  FORESHADOW: ["APPROVED_HINTS", "FORBIDDEN_NAMES", "CERTAINTY"],
  REVEAL: ["EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
};

export class SurfaceProjectorV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "SurfaceProjectorV0Error";
    this.code = code;
  }
}

export type SurfaceProjectionImmutable<T> =
  T extends string | number | boolean | null | undefined ? T
    : T extends ReadonlyArray<infer U> ? ReadonlyArray<SurfaceProjectionImmutable<U>>
      : T extends object ? { readonly [K in keyof T]: SurfaceProjectionImmutable<T[K]> }
        : T;

function fail(code: WriterContextErrorCode, message: string): never {
  throw new SurfaceProjectorV0Error(code, message);
}

function boundedPlainDataCost(inputs: readonly unknown[]): { bytes: number; nodes: number; workUnits: number } {
  let bytes = 0;
  let nodes = 0;
  try {
    for (const input of inputs) {
      const measured = measureCanonicalJsonUtf8V0(input, {
        maxBytes: MAX_TOTAL_BYTES - bytes,
        maxNodes: MAX_NODES - nodes,
        maxWidth: MAX_WIDTH,
        maxStringBytes: MAX_STRING_BYTES,
      });
      bytes += measured.bytes;
      nodes += measured.nodes;
    }
  } catch (error) {
    return fail("CONTEXT_WORK_LIMIT", "Surface projection input cannot be inspected safely");
  }
  return { bytes, nodes, workUnits: nodes + Math.ceil(bytes / 1_024) };
}

type CanonicalPassMeterV0 = {
  workUnits: number;
  canonical: { measurePasses: number; measureUnits: number; writePasses: number; writeUnits: number; hashPasses: number; hashUnits: number };
  comparisons: { predicate: number; sort: number };
  task8: { auditCalls: number; auditUnits: number; aggregateCalls: number; aggregateUnits: number };
  receiptConvergencePasses: number;
};

function newMeter(): CanonicalPassMeterV0 {
  return {
    workUnits: 0,
    canonical: { measurePasses: 0, measureUnits: 0, writePasses: 0, writeUnits: 0, hashPasses: 0, hashUnits: 0 },
    comparisons: { predicate: 0, sort: 0 },
    task8: { auditCalls: 0, auditUnits: 0, aggregateCalls: 0, aggregateUnits: 0 },
    receiptConvergencePasses: 0,
  };
}

function workLedgerSnapshot(
  meter: CanonicalPassMeterV0,
  authorityOperations: number,
  finalWriteUnits = 0,
  finalHashUnits = 0,
) {
  return {
    ledgerVersion: "surface-work-ledger-v0" as const,
    canonical: {
      ...meter.canonical,
      writePasses: meter.canonical.writePasses + (finalWriteUnits > 0 ? 1 : 0),
      writeUnits: meter.canonical.writeUnits + finalWriteUnits,
      hashPasses: meter.canonical.hashPasses + (finalHashUnits > 0 ? 1 : 0),
      hashUnits: meter.canonical.hashUnits + finalHashUnits,
    },
    comparisons: { ...meter.comparisons },
    task8: { ...meter.task8 },
    receiptConvergencePasses: meter.receiptConvergencePasses,
    authorityOperations,
  };
}

function ledgerWorkUnits(ledger: ReturnType<typeof workLedgerSnapshot>): number {
  return ledger.canonical.measureUnits + ledger.canonical.writeUnits + ledger.canonical.hashUnits +
    ledger.comparisons.predicate + ledger.comparisons.sort + ledger.task8.auditUnits + ledger.task8.aggregateUnits +
    ledger.receiptConvergencePasses + ledger.authorityOperations;
}

function chargeCanonicalWork(
  meter: CanonicalPassMeterV0,
  workUnits: number,
  label: string,
  bucket: "MEASURE" | "WRITE" | "HASH" | "PREDICATE" | "SORT" | "AUDIT" | "AGGREGATE" | "RECEIPT" = "MEASURE",
): void {
  meter.workUnits += workUnits;
  if (bucket === "MEASURE") { meter.canonical.measurePasses += 1; meter.canonical.measureUnits += workUnits; }
  if (bucket === "WRITE") { meter.canonical.writePasses += 1; meter.canonical.writeUnits += workUnits; }
  if (bucket === "HASH") { meter.canonical.hashPasses += 1; meter.canonical.hashUnits += workUnits; }
  if (bucket === "PREDICATE") meter.comparisons.predicate += workUnits;
  if (bucket === "SORT") meter.comparisons.sort += workUnits;
  if (bucket === "AUDIT") { meter.task8.auditCalls += 1; meter.task8.auditUnits += workUnits; }
  if (bucket === "AGGREGATE") { meter.task8.aggregateCalls += 1; meter.task8.aggregateUnits += workUnits; }
  if (bucket === "RECEIPT") meter.receiptConvergencePasses += workUnits;
  if (meter.workUnits > MAX_WORK_UNITS) fail("CONTEXT_WORK_LIMIT", `${label} exceeds the shared canonical work budget`);
}

function chargeSortComparison(meter: CanonicalPassMeterV0, comparison: number, label: string): number {
  chargeCanonicalWork(meter, 1, label, "SORT");
  return comparison;
}

function canonicalInput(input: unknown, label: string, meter?: CanonicalPassMeterV0): string {
  const cost = boundedPlainDataCost([input]);
  if (meter !== undefined) {
    chargeCanonicalWork(meter, cost.workUnits, label, "MEASURE");
  }
  try {
    const serialized = canonicalJsonStringifyMeasuredV0(input as import("./canonical-json.js").JsonValue);
    if (meter !== undefined) chargeCanonicalWork(meter, serialized.nodes + Math.ceil(serialized.bytes / 1_024), label, "WRITE");
    return serialized.json;
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must be canonical plain JSON`);
  }
}

function parseExact<T>(input: unknown, schema: z.ZodType<T>, label: string, meter?: CanonicalPassMeterV0): T {
  const canonical = canonicalInput(input, label, meter);
  const clone = JSON.parse(canonical) as unknown;
  const parsed = schema.safeParse(clone);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const issuePath = issue?.path.join(".") ?? "<root>";
    fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} does not match its exact schema at ${issuePath}: ${issue?.message ?? "unknown schema violation"}`);
  }
  if (canonicalInput(parsed.data, `parsed ${label}`, meter) !== canonical) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} does not match its exact schema`);
  }
  return parsed.data;
}

function hashJson(input: unknown, meter?: CanonicalPassMeterV0): Sha256 {
  const canonical = canonicalInput(input, "hash input", meter);
  if (meter !== undefined) chargeCanonicalWork(meter, Math.ceil(Buffer.byteLength(canonical, "utf8") / 1_024), "hash input", "HASH");
  return sha256Utf8(canonical);
}

function sameCanonical(left: unknown, right: unknown, meter?: CanonicalPassMeterV0): boolean {
  return canonicalInput(left, "left authority", meter) === canonicalInput(right, "right authority", meter);
}

function deepFreeze<T>(value: T): SurfaceProjectionImmutable<T> {
  const stack: object[] = value !== null && typeof value === "object" ? [value] : [];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const key of Reflect.ownKeys(current)) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (descriptor !== undefined && "value" in descriptor && descriptor.value !== null && typeof descriptor.value === "object") {
        stack.push(descriptor.value);
      }
    }
    Object.freeze(current);
  }
  return value as SurfaceProjectionImmutable<T>;
}

type RenderContext = { labels: ReadonlyMap<string, string>; meter?: CanonicalPassMeterV0 };
type BehaviorCoverageManifest = {
  coverageVersion: "surface-behavior-coverage-v0";
  finiteBranches: readonly string[];
  openDomainVectors: readonly string[];
};
type RegistryEntry = {
  metadata: Omit<PredicateRegistryEntryMetadataV0, "behaviorCoverageHash" | "behaviorManifestHash">;
  coverageManifest: BehaviorCoverageManifest;
  parse(value: unknown): JsonValue;
  render(value: JsonValue, context: RenderContext): string;
  instruction(value: JsonValue, context: RenderContext): string;
  forbidden(value: JsonValue, context: RenderContext): string[];
  compare(left: JsonValue, right: JsonValue, meter?: CanonicalPassMeterV0, leftKey?: string, rightKey?: string): number;
};

const metadata = (
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  semanticRole: PredicateRegistryEntryMetadataV0["semanticRole"],
  supportedOperators: PredicateRegistryEntryMetadataV0["supportedOperators"],
  supportedClosureComponents: PredicateRegistryEntryMetadataV0["supportedClosureComponents"],
): Omit<PredicateRegistryEntryMetadataV0, "behaviorCoverageHash" | "behaviorManifestHash"> => ({
  predicateSchemaId,
  predicateSchemaVersion: 0,
  semanticRole,
  supportedProfiles: [],
  supportedClosureComponents,
  supportedOperators,
  rendererId: `renderer.${predicateSchemaId}.v0`,
  parserVersion: `parser.${predicateSchemaId}.v0`,
  rendererVersion: `renderer.${predicateSchemaId}.v0`,
  forbiddenVersion: `forbidden.${predicateSchemaId}.v0`,
  comparatorVersion: `comparator.${predicateSchemaId}.v0`,
  derivationId: `derivation.${predicateSchemaId}.v0`,
  claimSchemaId: `claim.${predicateSchemaId}`,
  claimSchemaVersion: 0,
  deltaSchemaId: `delta.${predicateSchemaId}`,
  deltaSchemaVersion: 0,
  matcherVersion: `matcher.${predicateSchemaId}.v0`,
  matcherKind: "TYPED_COMPARATOR",
});

function requireValue(value: unknown, schema: z.ZodType<unknown>, label: string): JsonValue {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail("UNSUPPORTED_CANON_CONSTRAINT", `Invalid ${label} canonical value`);
  return parsed.data as JsonValue;
}

const NUMBER = z.number().finite();
const DURATION = z.object({ amount: z.number().finite().nonnegative(), unit: z.enum(["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"]) }).strict();
const STATUS = z.enum(["ACTIVE", "INACTIVE", "UNKNOWN"]);

function scalarCompare(left: JsonValue, right: JsonValue, meter?: CanonicalPassMeterV0, leftKey?: string, rightKey?: string): number {
  if (meter !== undefined) chargeCanonicalWork(meter, 1, "predicate comparison", "PREDICATE");
  const canonicalLeft = leftKey ?? canonicalInput(left, "left scalar comparator value", meter);
  const canonicalRight = rightKey ?? canonicalInput(right, "right scalar comparator value", meter);
  return canonicalLeft < canonicalRight ? -1 : canonicalLeft > canonicalRight ? 1 : 0;
}

function numberCompare(left: JsonValue, right: JsonValue): number {
  return (left as number) < (right as number) ? -1 : (left as number) > (right as number) ? 1 : 0;
}

function durationCompare(left: JsonValue, right: JsonValue): number {
  const leftDuration = left as { amount: number; unit: string };
  const rightDuration = right as { amount: number; unit: string };
  const byUnit = leftDuration.unit < rightDuration.unit ? -1 : leftDuration.unit > rightDuration.unit ? 1 : 0;
  return byUnit === 0 ? numberCompare(leftDuration.amount, rightDuration.amount) : byUnit;
}

/** The only executable registry truth. Metadata, coverage, renderers and matchers derive from this table. */
const REGISTRY_TABLE: readonly RegistryEntry[] = [
  {
    metadata: metadata("m1.scalar.number", "SCALAR_MEASURE", ["EQ", "NE", "RANGE", "EXISTS"], ["CURRENT_STATE", "COST", "EFFECT", "CANON_RULE", "CERTAINTY", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"]),
    coverageManifest: { coverageVersion: "surface-behavior-coverage-v0", finiteBranches: ["operator:EQ", "operator:EXISTS", "operator:NE", "operator:RANGE"], openDomainVectors: ["negative", "zero", "fraction", "large"] },
    parse: (value) => requireValue(value, NUMBER, "scalar number"),
    render: (value) => String(value),
    instruction: (value) => `Preserve the exact scalar constraint ${String(value)}.`,
    forbidden: (value) => [`Do not contradict scalar value ${String(value)}.`],
    compare: numberCompare,
  },
  {
    metadata: metadata("m1.duration", "DURATION", ["EQ", "NE", "RANGE", "EXISTS"], ["CURRENT_STATE", "DURATION", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"]),
    coverageManifest: { coverageVersion: "surface-behavior-coverage-v0", finiteBranches: ["operator:EQ", "operator:EXISTS", "operator:NE", "operator:RANGE", "unit:DAY", "unit:HOUR", "unit:MINUTE", "unit:MONTH", "unit:SECOND", "unit:WEEK", "unit:YEAR"], openDomainVectors: ["amount:zero", "amount:positive", "amount:fraction"] },
    parse: (value) => requireValue(value, DURATION, "duration"),
    render: (value) => `${(value as { amount: number }).amount} ${(value as { unit: string }).unit}`,
    instruction: (value) => `Preserve the exact duration ${(value as { amount: number }).amount} ${(value as { unit: string }).unit}; do not convert units.`,
    forbidden: (value) => [`Do not replace ${(value as { amount: number }).amount} ${(value as { unit: string }).unit} with another duration.`],
    compare: durationCompare,
  },
  {
    metadata: metadata("m1.enum.status", "STATUS", ["EQ", "NE", "IN", "EXISTS"], ["CURRENT_STATE", "CURRENT_AVAILABILITY", "CANON_RULE", "CERTAINTY", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"]),
    coverageManifest: { coverageVersion: "surface-behavior-coverage-v0", finiteBranches: ["operator:EQ", "operator:EXISTS", "operator:IN", "operator:NE", "status:ACTIVE", "status:INACTIVE", "status:UNKNOWN"], openDomainVectors: [] },
    parse: (value) => requireValue(value, STATUS, "status"),
    render: (value) => String(value),
    instruction: (value) => `Preserve current status ${String(value)}.`,
    forbidden: (value) => [`Do not assert a status that contradicts ${String(value)}.`],
    compare: scalarCompare,
  },
  {
    metadata: metadata("m1.ownership", "OWNERSHIP", ["EQ", "NE", "IN", "EXISTS"], ["IDENTITY", "ALIASES", "POV_RELATION", "CANON_RULE", "APPROVED_HINTS", "FORBIDDEN_NAMES", "CERTAINTY", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"]),
    coverageManifest: { coverageVersion: "surface-behavior-coverage-v0", finiteBranches: ["operator:EQ", "operator:EXISTS", "operator:IN", "operator:NE"], openDomainVectors: ["owner:ascii", "owner:unicode", "owner:punctuation"] },
    parse: (value) => requireValue(value, OwnershipValueV0Schema, "ownership"),
    render: (value, context) => context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable"),
    instruction: (value, context) => `Preserve ownership by ${context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable")}.`,
    forbidden: (value, context) => [`Do not assign ownership to anyone other than ${context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable")}.`],
    compare: scalarCompare,
  },
  {
    metadata: metadata("m1.ability-limit", "ABILITY_LIMIT", ["EQ", "NE", "EXISTS"], ["BEHAVIOR", "PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"]),
    coverageManifest: { coverageVersion: "surface-behavior-coverage-v0", finiteBranches: ["ability-kind:COOLDOWN", "ability-kind:COST", "ability-kind:MAX_USES", "ability-kind:PROHIBITED", "operator:EQ", "operator:EXISTS", "operator:NE", "unit:DAY", "unit:HOUR", "unit:MINUTE", "unit:MONTH", "unit:SECOND", "unit:WEEK", "unit:YEAR"], openDomainVectors: ["ability:ascii", "ability:unicode", "amount:zero", "amount:fraction", "amount:positive"] },
    parse: (value) => requireValue(value, AbilityLimitValueV0Schema, "ability limit"),
    render: (value) => {
      const item = value as { abilityId: string; kind: string; amount?: number; unit?: string };
      return [item.abilityId, item.kind, item.amount, item.unit].filter((part) => part !== undefined).join(" ");
    },
    instruction: (value) => {
      const item = value as { abilityId: string; kind: string; amount?: number; unit?: string };
      return `Enforce ability limit ${[item.abilityId, item.kind, item.amount, item.unit].filter((part) => part !== undefined).join(" ")}.`;
    },
    forbidden: (value, context) => [`Do not bypass ability limit ${canonicalInput(value, "ability-limit forbidden value", context.meter)}.`],
    compare: scalarCompare,
  },
] as const;

function expectedCoverageManifest(entry: RegistryEntry): BehaviorCoverageManifest {
  const finiteBranches = [
    ...entry.metadata.supportedOperators.map((operator) => `operator:${operator}`),
    ...(entry.metadata.predicateSchemaId === "m1.duration" || entry.metadata.predicateSchemaId === "m1.ability-limit"
      ? ["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"].map((unit) => `unit:${unit}`)
      : []),
    ...(entry.metadata.predicateSchemaId === "m1.enum.status" ? ["ACTIVE", "INACTIVE", "UNKNOWN"].map((status) => `status:${status}`) : []),
    ...(entry.metadata.predicateSchemaId === "m1.ability-limit" ? ["MAX_USES", "COOLDOWN", "COST", "PROHIBITED"].map((kind) => `ability-kind:${kind}`) : []),
  ].sort();
  const openDomainVectors = ({
    "m1.scalar.number": ["negative", "zero", "fraction", "large"],
    "m1.duration": ["amount:zero", "amount:positive", "amount:fraction"],
    "m1.enum.status": [],
    "m1.ownership": ["owner:ascii", "owner:unicode", "owner:punctuation"],
    "m1.ability-limit": ["ability:ascii", "ability:unicode", "amount:zero", "amount:fraction", "amount:positive"],
  } as const)[entry.metadata.predicateSchemaId];
  return { coverageVersion: "surface-behavior-coverage-v0", finiteBranches, openDomainVectors };
}

for (const entry of REGISTRY_TABLE) {
  if (!sameCanonical(entry.coverageManifest, expectedCoverageManifest(entry))) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", `Executable behavior coverage is incomplete for ${entry.metadata.predicateSchemaId}`);
  }
}
deepFreeze(REGISTRY_TABLE);

export type SurfaceProjectionBehaviorOverrideV0 = Partial<Pick<RegistryEntry, "parse" | "render" | "instruction" | "forbidden" | "compare">> & {
  runtimeArtifacts?: Partial<{
    canonicalSerializer: Function;
    plainDataValidator: Function;
    canonicalInput: Function;
    schemaDslIdentity: unknown;
  }>;
};

const SCHEMA_DSL_IDENTITY = deepFreeze({
  "m1.scalar.number": { type: "finite-number" },
  "m1.duration": { amount: "finite-nonnegative", unit: ["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"] },
  "m1.enum.status": ["ACTIVE", "INACTIVE", "UNKNOWN"],
  "m1.ownership": { ownerEntityId: "bounded-nonblank-token" },
  "m1.ability-limit": {
    abilityId: "bounded-nonblank-token",
    kinds: {
      MAX_USES: { amount: "required", unit: "forbidden" },
      COOLDOWN: { amount: "required", unit: "required-duration-unit" },
      COST: { amount: "required", unit: "forbidden" },
      PROHIBITED: { amount: "forbidden", unit: "forbidden" },
    },
  },
});

function emittedImplementationSource(implementation: Function): string {
  // Exact emitted bytes are intentional: whitespace inside a literal or generated
  // runtime body can be output-significant and must therefore change the root.
  return Function.prototype.toString.call(implementation);
}

export function surfaceProjectionBehaviorFingerprintV0(
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  override: SurfaceProjectionBehaviorOverrideV0 = {},
): Sha256 {
  const entry = entryFor(predicateSchemaId, 0);
  const { runtimeArtifacts = {}, ...behaviorOverride } = override;
  const overrideCanary = Object.keys(behaviorOverride).length === 0 && Object.keys(runtimeArtifacts).length === 0
    ? null
    : {
        behavior: Object.fromEntries(Object.entries(behaviorOverride).map(([key, implementation]) => [key, emittedImplementationSource(implementation as Function)])),
        runtime: {
          ...(runtimeArtifacts.canonicalSerializer === undefined ? {} : { canonicalSerializer: emittedImplementationSource(runtimeArtifacts.canonicalSerializer) }),
          ...(runtimeArtifacts.plainDataValidator === undefined ? {} : { plainDataValidator: emittedImplementationSource(runtimeArtifacts.plainDataValidator) }),
          ...(runtimeArtifacts.canonicalInput === undefined ? {} : { canonicalInput: emittedImplementationSource(runtimeArtifacts.canonicalInput) }),
          ...(runtimeArtifacts.schemaDslIdentity === undefined ? {} : { schemaDslIdentity: runtimeArtifacts.schemaDslIdentity }),
        },
      };
  return hashJson({
    predicateSchemaId,
    registryEntryMetadata: entry.metadata,
    coverage: entry.coverageManifest,
    canonicalSerializationVersion: CANONICAL_JSON_SERIALIZATION_VERSION_V0,
    sourceSetDigest: SURFACE_PROJECTOR_SOURCE_SET_DIGEST_V0,
    executionLimits: {
      maxNodes: MAX_NODES,
      maxWidth: MAX_WIDTH,
      maxStringBytes: MAX_STRING_BYTES,
      maxTotalBytes: MAX_TOTAL_BYTES,
      maxWorkUnits: MAX_WORK_UNITS,
    },
    schemaDslIdentity: runtimeArtifacts.schemaDslIdentity ?? SCHEMA_DSL_IDENTITY[predicateSchemaId],
    overrideCanary,
  });
}

function registryPayload() {
  const entries = REGISTRY_TABLE.map((entry) => ({
    ...entry.metadata,
    behaviorCoverageHash: hashJson(entry.coverageManifest),
    behaviorManifestHash: surfaceProjectionBehaviorFingerprintV0(entry.metadata.predicateSchemaId),
  }));
  return {
    registryVersion: "surface-registry-v0" as const,
    entries,
    validationCoverage: {
      supportedPredicateSchemas: entries.map((entry) => `${entry.predicateSchemaId}@0`).sort(),
      supportedRuleOperators: [...new Set(entries.flatMap((entry) => entry.supportedOperators))].sort(),
      supportedRuleSubjectKinds: ["ENTITY", "ROLE"] as const,
      supportedBindingSchemaVersions: ["binding-v1"],
      supportedClaimTypes: entries.map((entry) => `${entry.claimSchemaId}@0`).sort(),
      validatorSetVersion: "surface-validator-v0",
    },
  };
}

export function surfaceProjectionRegistrySnapshotV0(): SurfaceProjectionImmutable<SurfaceProjectionRegistrySnapshotV0> {
  const payload = registryPayload();
  return deepFreeze(JSON.parse(canonicalInput({ ...payload, registryHash: hashJson(payload) }, "registry snapshot")) as SurfaceProjectionRegistrySnapshotV0);
}

function parseKeyedRegistryValue(entry: RegistryEntry, candidate: unknown, label: string, meter: CanonicalPassMeterV0): { value: JsonValue; key: string } {
  const value = entry.parse(candidate);
  return { value, key: canonicalInput(value, label, meter) };
}

export function compareSurfacePredicateValuesV0(
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  predicateSchemaVersion: 0,
  leftCandidate: unknown,
  rightCandidate: unknown,
): -1 | 0 | 1 {
  const meter = newMeter();
  canonicalInput(leftCandidate, "left predicate value", meter);
  canonicalInput(rightCandidate, "right predicate value", meter);
  const entry = entryFor(predicateSchemaId, predicateSchemaVersion);
  const left = parseKeyedRegistryValue(entry, leftCandidate, "parsed left predicate value", meter);
  const right = parseKeyedRegistryValue(entry, rightCandidate, "parsed right predicate value", meter);
  const comparison = entry.compare(left.value, right.value, meter, left.key, right.key);
  return comparison < 0 ? -1 : comparison > 0 ? 1 : 0;
}

function canonicalizeSurfaceRuleOperandWithMeterV0(
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  predicateSchemaVersion: 0,
  operator: "EQ" | "NE" | "IN" | "RANGE" | "EXISTS",
  expectedCandidate?: unknown,
  meter: CanonicalPassMeterV0 = newMeter(),
): SurfaceProjectionImmutable<JsonValue> {
  const entry = entryFor(predicateSchemaId, predicateSchemaVersion);
  if (!entry.metadata.supportedOperators.includes(operator)) fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule operator is not executable for predicate family");
  if (operator === "EXISTS") {
    if (expectedCandidate !== undefined) fail("UNSUPPORTED_CANON_CONSTRAINT", "EXISTS must not carry an expected value");
    return null;
  }
  if (expectedCandidate === undefined) fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule comparison requires an expected value");
  if (operator === "IN") {
    if (!Array.isArray(expectedCandidate) || expectedCandidate.length === 0) fail("UNSUPPORTED_CANON_CONSTRAINT", "IN requires a nonempty array of typed values");
    const keyedValues = expectedCandidate.map((candidate) => parseKeyedRegistryValue(entry, candidate, "parsed IN operand", meter));
    if (new Set(keyedValues.map((candidate) => candidate.key)).size !== keyedValues.length) fail("UNSUPPORTED_CANON_CONSTRAINT", "IN values must be unique");
    keyedValues.sort((left, right) => {
      return chargeSortComparison(meter, entry.compare(left.value, right.value, meter, left.key, right.key) || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0), "IN operand sort comparison");
    });
    return deepFreeze(keyedValues.map(({ value }) => value));
  }
  if (operator === "RANGE") {
    if (!Array.isArray(expectedCandidate) || expectedCandidate.length !== 2) fail("UNSUPPORTED_CANON_CONSTRAINT", "RANGE requires exactly two typed endpoints");
    const keyedValues = [
      parseKeyedRegistryValue(entry, expectedCandidate[0], "parsed RANGE lower endpoint", meter),
      parseKeyedRegistryValue(entry, expectedCandidate[1], "parsed RANGE upper endpoint", meter),
    ];
    const values = keyedValues.map(({ value }) => value) as JsonValue[];
    if (predicateSchemaId === "m1.duration" && (values[0] as { unit: string }).unit !== (values[1] as { unit: string }).unit) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Duration RANGE endpoints must use the same unit; V0 does not convert units");
    }
    if (entry.compare(values[0]!, values[1]!, meter, keyedValues[0]!.key, keyedValues[1]!.key) > 0) fail("UNSUPPORTED_CANON_CONSTRAINT", "RANGE endpoints must be in ascending order");
    return deepFreeze(values);
  }
  return deepFreeze(parseKeyedRegistryValue(entry, expectedCandidate, "parsed rule operand", meter).value);
}

export function canonicalizeSurfaceRuleOperandV0(
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  predicateSchemaVersion: 0,
  operator: "EQ" | "NE" | "IN" | "RANGE" | "EXISTS",
  expectedCandidate?: unknown,
): SurfaceProjectionImmutable<JsonValue> {
  const meter = newMeter();
  if (expectedCandidate !== undefined) canonicalInput(expectedCandidate, "rule operand", meter);
  return canonicalizeSurfaceRuleOperandWithMeterV0(predicateSchemaId, predicateSchemaVersion, operator, expectedCandidate, meter);
}

function entryFor(id: string, version: number): RegistryEntry {
  const entry = REGISTRY_TABLE.find((candidate) => candidate.metadata.predicateSchemaId === id && version === 0);
  return entry ?? fail("UNSUPPORTED_CANON_CONSTRAINT", `Unsupported predicate ${id}@${version}`);
}

function atomRef(atom: FactAtom | RuleAtom): CanonicalAtomRef {
  return "factId" in atom
    ? { kind: "FACT", factId: atom.factId, revision: atom.editorialRevision }
    : { kind: "RULE", ruleId: atom.ruleId, revision: atom.editorialRevision };
}

function projected(text: string, spans: [string, ...string[]], policy: Sha256, audience: ProjectionAudience, derivationId: string): ProjectedText {
  return { text, sourceSpanIds: spans, projectionPolicyHash: policy, targetAudience: audience, derivationId };
}

function verifyAuthority(candidate: unknown, expectedAuthorityHashCandidate: unknown, meter: CanonicalPassMeterV0): SurfaceProjectionAuthorityV0 {
  const authorityCanonical = canonicalInput(candidate, "surface projection authority", meter);
  const authorityClone = JSON.parse(authorityCanonical) as unknown;
  const authorityResult = SurfaceProjectionAuthorityV0Schema.safeParse(authorityClone);
  if (!authorityResult.success) {
    if (authorityResult.error.issues.some((issue) => issue.path[0] === "safeHints")) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "SafeHint authority has malformed canonical structure");
    }
    fail("INCOMPLETE_CONTEXT_CONTRACT", "surface projection authority does not match its exact schema");
  }
  if (canonicalInput(authorityResult.data, "parsed surface projection authority", meter) !== authorityCanonical) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", "surface projection authority does not match its exact schema");
  }
  const authority = authorityResult.data;
  const expectedAuthorityHash = parseExact(expectedAuthorityHashCandidate, Sha256Schema, "expected surface projection authority hash", meter);
  if (hashJson(authority, meter) !== expectedAuthorityHash) fail("STALE_CONTEXT", "Surface projection authority is not the externally pinned authority");
  const expectedRegistry = surfaceProjectionRegistrySnapshotV0();
  const policyHash = hashJson(authority.projectionPolicy.payload, meter);
  const sourceHash = hashJson(authority.sourceSpans.spans, meter);
  const labelHash = hashJson(authority.entityLabels.labels, meter);
  const eventHash = hashJson(authority.eventOrder.orderedEvents, meter);
  const support = parseExact(authority.validationSupportRegistry, ValidationSupportRegistryEnvelopeV0Schema, "validation support registry", meter);
  const pinsMatch =
    authority.expectedRegistryHash === expectedRegistry.registryHash &&
    sameCanonical(authority.registry, expectedRegistry, meter) &&
    authority.projectionPolicy.policyHash === policyHash && policyHash === authority.expectedProjectionPolicyHash &&
    authority.sourceSpans.authorityHash === sourceHash && sourceHash === authority.expectedSourceSpanAuthorityHash &&
    authority.entityLabels.authorityHash === labelHash && labelHash === authority.expectedEntityLabelAuthorityHash &&
    authority.eventOrder.revision.contentHash === eventHash && sameCanonical(authority.eventOrder.revision, authority.expectedEventOrderRevision, meter) &&
    support.registryHash === hashJson(support.payload, meter) && support.registryHash === authority.expectedValidationSupportRegistryHash &&
    hashJson(authority.authorAccess, meter) === authority.expectedAuthorAccessHash &&
    hashJson(authority.disclosurePolicies, meter) === authority.expectedDisclosureAuthorityHash &&
    hashJson(authority.readerDisclosureStates, meter) === authority.expectedReaderStateAuthorityHash &&
    hashJson(authority.characterKnowledge, meter) === authority.expectedKnowledgeAuthorityHash &&
    hashJson(authority.beliefEvidence, meter) === authority.expectedBeliefEvidenceAuthorityHash &&
    hashJson(authority.safeHints, meter) === authority.expectedSafeHintAuthorityHash &&
    authority.safeHintDerivations.authorityHash === hashJson({ registryVersion: authority.safeHintDerivations.registryVersion, derivationIds: authority.safeHintDerivations.derivationIds }, meter) &&
    authority.safeHintDerivations.authorityHash === authority.expectedSafeHintDerivationAuthorityHash &&
    hashJson(authority.ruleBindings, meter) === authority.expectedRuleBindingAuthorityHash &&
    hashJson(authority.profileClosures, meter) === authority.expectedProfileClosureAuthorityHash;
  if (!pinsMatch) fail("STALE_CONTEXT", "Surface projection authority does not match its external pins");
  if (authority.readerDisclosureStates.some((state) => state.readerStateRevision.contentHash !== hashJson(state.payload, meter))) {
    fail("STALE_CONTEXT", "Pinned reader-state revision does not bind its payload");
  }
  if (authority.profileClosures.some((proof) => proof.closureHash !== hashJson(proof.payload, meter))) {
    fail("STALE_CONTEXT", "Profile closure proof hash does not bind its payload");
  }
  if (authority.beliefEvidence.some((evidence) => evidence.revisionRef.contentHash !== hashJson(evidence.payload, meter))) {
    fail("STALE_CONTEXT", "Pinned belief-evidence revision does not bind its payload");
  }
  if (authority.projectionPolicy.payload.audience === "AUDITOR" && authority.safeHints.length > 0) {
    fail("UNSUPPORTED_PROJECTION", "PROSE_GENERATOR SafeHints cannot authorize AUDITOR text");
  }
  return deepFreeze(authority) as SurfaceProjectionAuthorityV0;
}

function temporalCheck(atom: FactAtom | RuleAtom, request: SurfaceProjectionRequestV0, order: ReadonlyMap<string, number>): void {
  const at = order.get(request.atStoryEventId);
  const from = atom.validFromEventId === undefined ? undefined : order.get(atom.validFromEventId);
  const to = atom.validToEventId === undefined ? undefined : order.get(atom.validToEventId);
  if (at === undefined || (atom.validFromEventId !== undefined && from === undefined) || (atom.validToEventId !== undefined && to === undefined) || (from !== undefined && to !== undefined && from > to) || (from !== undefined && at < from) || (to !== undefined && at > to)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Atom is outside the pinned event-order window");
  }
}

function exactOne<T>(items: readonly T[], code: WriterContextErrorCode, message: string): T {
  if (items.length !== 1) fail(code, message);
  return items[0]!;
}

function refKey(ref: CanonicalAtomRef): string {
  return ref.kind === "FACT" ? `FACT\u0000${ref.factId}\u0000${ref.revision}` : `RULE\u0000${ref.ruleId}\u0000${ref.revision}`;
}

type AuthorityIndexV0 = {
  grants: Map<string, SurfaceProjectionAuthorityV0["authorAccess"]["grants"]>;
  labels: Map<string, SurfaceProjectionAuthorityV0["entityLabels"]["labels"]>;
  labelText: Map<string, string>;
  spans: Set<string>;
  policies: Map<string, SurfaceProjectionAuthorityV0["disclosurePolicies"]>;
  readers: Map<string, SurfaceProjectionAuthorityV0["readerDisclosureStates"]>;
  knowledge: Map<string, SurfaceProjectionAuthorityV0["characterKnowledge"]>;
  beliefEvidence: Map<string, SurfaceProjectionAuthorityV0["beliefEvidence"]>;
  approvedHints: Map<string, SurfaceProjectionAuthorityV0["safeHints"]>;
  allowedHintRefs: Map<string, Set<string>>;
  bindings: Map<string, SurfaceProjectionAuthorityV0["ruleBindings"]>;
  closures: Map<string, SurfaceProjectionAuthorityV0["profileClosures"]>;
  atoms: Map<string, SurfaceProjectionRequestV0["atom"][]>;
  atomRequests: Map<string, SurfaceProjectionRequestV0[]>;
  events: Map<string, number>;
  claimSchemas: Set<string>;
  claimMatchers: Set<string>;
  deltaSchemas: Set<string>;
  bindingVersions: Set<string>;
  subjectKinds: Set<string>;
  safeHintDerivations: Set<string>;
  perimeterWork: ProjectionPerimeterWorkCounterV0;
  meter: CanonicalPassMeterV0;
  operations: number;
};

function addToIndex<T>(map: Map<string, T[]>, key: string, value: T): void {
  const items = map.get(key) ?? [];
  items.push(value);
  map.set(key, items);
}

function buildAuthorityIndex(authority: SurfaceProjectionAuthorityV0, requests: readonly SurfaceProjectionRequestV0[], meter: CanonicalPassMeterV0): AuthorityIndexV0 {
  const index: AuthorityIndexV0 = {
    grants: new Map(), labels: new Map(), labelText: new Map(), spans: new Set(), policies: new Map(), readers: new Map(),
    knowledge: new Map(), beliefEvidence: new Map(), approvedHints: new Map(), allowedHintRefs: new Map(), bindings: new Map(), closures: new Map(), atoms: new Map(), atomRequests: new Map(),
    events: new Map(), claimSchemas: new Set(), claimMatchers: new Set(), deltaSchemas: new Set(), bindingVersions: new Set(), subjectKinds: new Set(), safeHintDerivations: new Set(), perimeterWork: createProjectionPerimeterWorkCounterV0(MAX_WORK_UNITS), meter, operations: 0,
  };
  const tick = (count = 1) => {
    index.operations += count;
    if (index.operations + index.meter.workUnits > MAX_WORK_UNITS) fail("CONTEXT_WORK_LIMIT", "Surface projection authority indexing exceeds the deterministic work budget");
  };
  for (const item of authority.authorAccess.grants) { tick(); addToIndex(index.grants, `${refKey(item.atomRef)}\u0000${item.principal}`, item); }
  for (const item of authority.entityLabels.labels) { tick(); addToIndex(index.labels, item.entityId, item); index.labelText.set(item.entityId, item.label); }
  for (const item of authority.sourceSpans.spans) { tick(); index.spans.add(item.sourceSpanId); }
  for (const item of authority.disclosurePolicies) {
    tick(1 + item.allowedHintRefs.length);
    addToIndex(index.policies, item.factId, item);
    index.allowedHintRefs.set(item.factId, new Set(item.allowedHintRefs.map((ref) => canonicalInput(ref, "allowed SafeHint revision", meter))));
  }
  for (const item of authority.readerDisclosureStates) { tick(); addToIndex(index.readers, item.payload.factId, item); }
  for (const item of authority.characterKnowledge) {
    tick(item.beatIds.length);
    for (const beatId of item.beatIds) addToIndex(index.knowledge, `${item.focalizerId}\u0000${item.factId}\u0000${beatId}`, item);
  }
  for (const item of authority.beliefEvidence) {
    tick(1 + item.payload.modelText.sourceSpanIds.length);
    const entry = entryFor(item.payload.predicateSchemaId, item.payload.predicateSchemaVersion);
    const modelText = item.payload.modelText;
    if (modelText.targetAudience !== authority.projectionPolicy.payload.audience ||
        modelText.projectionPolicyHash !== authority.projectionPolicy.policyHash ||
        modelText.derivationId !== entry.metadata.derivationId ||
        modelText.sourceSpanIds.some((sourceSpanId) => !index.spans.has(sourceSpanId))) {
      fail("PROJECTION_PERIMETER_VIOLATION", "Belief evidence is outside the pinned projection perimeter");
    }
    addToIndex(index.beliefEvidence, `${item.payload.focalizerId}\u0000${item.payload.factId}\u0000${item.payload.beatId}\u0000${item.payload.atStoryEventId}`, item);
  }
  for (const derivationId of authority.safeHintDerivations.derivationIds) { tick(); index.safeHintDerivations.add(derivationId); }
  for (const item of authority.safeHints) {
    tick(2 + item.payload.forbiddenClaims.length);
    const hintLeaves = [item.payload.modelText, ...item.payload.forbiddenClaims];
    if (hintLeaves.some((leaf) => !index.safeHintDerivations.has(leaf.derivationId))) {
      fail("PROJECTION_PERIMETER_VIOLATION", "SafeHint text uses an unregistered derivation");
    }
    if (hintLeaves.some((leaf) => leaf.sourceSpanIds.some((sourceSpanId) => !index.spans.has(sourceSpanId)))) {
      fail("PROJECTION_PERIMETER_VIOLATION", "SafeHint text references an unpinned source span");
    }
    if (item.revisionRef.contentHash === hashJson(item.payload, meter) && index.allowedHintRefs.get(item.payload.factId)?.has(canonicalInput(item.revisionRef, "SafeHint revision", meter)) === true) {
      addToIndex(index.approvedHints, `${item.payload.factId}\u0000${item.payload.revision}`, item);
    }
  }
  for (const item of authority.ruleBindings) { tick(); addToIndex(index.bindings, `${item.ruleRef.ruleId}\u0000${item.ruleRef.revision}\u0000${item.beatId}\u0000${item.atStoryEventId}`, item); }
  for (const item of authority.profileClosures) { tick(1 + item.payload.coverage.reduce((sum, coverage) => sum + coverage.atomRefs.length, 0)); addToIndex(index.closures, `${refKey(item.payload.targetAtomRef)}\u0000${item.payload.profile}`, item); }
  for (const request of requests) {
    tick();
    if (request.atom.atomHash !== hashJson(request.atom.atom, meter)) fail("CONTEXT_HASH_MISMATCH", "Pinned profile-closure atom hash is stale");
    const key = refKey(atomRef(request.atom.atom));
    addToIndex(index.atomRequests, key, request);
    const current = index.atoms.get(key);
    if (current === undefined) index.atoms.set(key, [request.atom]);
    else if (!sameCanonical(current[0], request.atom, meter)) fail("AMBIGUOUS_FACT", "One atom revision resolves to conflicting pinned envelopes");
  }
  for (const item of authority.eventOrder.orderedEvents) { tick(); index.events.set(item.eventId, item.index); }
  for (const item of authority.validationSupportRegistry.payload.claimSchemas) { tick(); index.claimSchemas.add(`${item.claimSchemaId}\u0000${item.claimSchemaVersion}`); }
  for (const item of authority.validationSupportRegistry.payload.claimMatchers) {
    tick(1 + item.matcherKinds.length);
    for (const kind of item.matcherKinds) index.claimMatchers.add(`${item.claimSchemaId}\u0000${item.claimSchemaVersion}\u0000${item.matcherVersion}\u0000${kind}`);
  }
  for (const item of authority.validationSupportRegistry.payload.expectedStateDeltaSchemas) { tick(); index.deltaSchemas.add(`${item.schemaId}\u0000${item.schemaVersion}`); }
  for (const item of authority.validationSupportRegistry.payload.supportedBindingSchemaVersions ?? []) { tick(); index.bindingVersions.add(item); }
  for (const item of authority.validationSupportRegistry.payload.supportedRuleSubjectKinds ?? []) { tick(); index.subjectKinds.add(item); }
  return index;
}

function indexTick(index: AuthorityIndexV0, count = 1): void {
  index.operations += count;
  if (index.operations + index.meter.workUnits > MAX_WORK_UNITS) fail("CONTEXT_WORK_LIMIT", "Surface projection requests exceed the deterministic work budget");
}

function ruleEntry(request: SurfaceProjectionRequestV0, atom: RuleAtom, authority: SurfaceProjectionAuthorityV0, index: AuthorityIndexV0): { entry: RegistryEntry; value?: JsonValue; entityId: string; operator: "EQ" | "NE" | "IN" | "RANGE" | "EXISTS" } {
  if (atom.expression.kind !== "TEST") fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 supports RuleExpr TEST roots only");
  const test = atom.expression.test;
  const entry = entryFor(test.predicateSchemaId, test.predicateSchemaVersion);
  const value = test.operator === "EXISTS"
    ? undefined
    : canonicalizeSurfaceRuleOperandWithMeterV0(test.predicateSchemaId as SurfacePredicateSchemaIdV0, 0, test.operator, test.expected, index.meter) as JsonValue;
  if (test.operator !== "EXISTS") fail("UNSUPPORTED_PROJECTION", "V0 has no disclosure/POV authority for RuleAtom expected values");
  if (test.subject.kind === "ENTITY") return { entry, ...(value === undefined ? {} : { value }), entityId: test.subject.entityId, operator: test.operator };
  const binding = exactOne(index.bindings.get(`${atom.ruleId}\u0000${atom.editorialRevision}\u0000${request.beatId}\u0000${request.atStoryEventId}`) ?? [], "UNSUPPORTED_CANON_CONSTRAINT", "ROLE rule requires one exact pinned binding");
  if (!sameCanonical(binding.eventOrderSnapshotRevision, authority.eventOrder.revision, index.meter)) fail("UNSUPPORTED_CANON_CONSTRAINT", "ROLE binding event order is stale");
  if (!index.subjectKinds.has("ROLE") ||
      !index.bindingVersions.has(binding.bindingSchemaVersion) ||
      binding.bindingSchemaVersion !== "binding-v1" || !(test.subject.roleId in binding.roleBindings)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "ROLE binding is incomplete or unsupported");
  }
  return { entry, ...(value === undefined ? {} : { value }), entityId: binding.roleBindings[test.subject.roleId]!, operator: test.operator };
}

function knowledgeFor(request: SurfaceProjectionRequestV0, fact: FactAtom, index: AuthorityIndexV0): CharacterKnowledgeV0 | undefined {
  if (request.focalizerId === undefined) return undefined;
  const matches = index.knowledge.get(`${request.focalizerId}\u0000${fact.factId}\u0000${request.beatId}`) ?? [];
  if (matches.length === 0) fail("POV_COVERAGE_UNAVAILABLE", "POV-sensitive projection requires one exact knowledge authority");
  if (matches.length > 1) fail("AMBIGUOUS_KNOWLEDGE", "Overlapping POV knowledge authorities are ambiguous");
  return matches[0]!;
}

function revealTimingIsSatisfied(
  request: SurfaceProjectionRequestV0,
  policy: SurfaceProjectionAuthorityV0["disclosurePolicies"][number],
  order: ReadonlyMap<string, number>,
): boolean {
  const earliest = policy.earliestExplicitAt;
  if (earliest === undefined) return true;
  if (earliest.kind === "CHAPTER") {
    return request.chapterNumber !== undefined && request.chapterNumber >= earliest.chapterNumber;
  }
  const at = order.get(request.atStoryEventId);
  const threshold = order.get(earliest.eventId);
  if (at === undefined || threshold === undefined) fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Disclosure timing event is absent from the pinned event order");
  return at >= threshold;
}

type ProjectionBuildV0 = {
  projection: AgentConstraintProjection;
  disclosureObligation?: UnboundDisclosureObligationV0;
};

function verifyProfileClosure(
  request: SurfaceProjectionRequestV0,
  targetRef: CanonicalAtomRef,
  targetAtom: FactAtom | RuleAtom,
  targetEntityId: string,
  index: AuthorityIndexV0,
): void {
  const proof = exactOne(index.closures.get(`${refKey(targetRef)}\u0000${request.profile}`) ?? [], "UNSUPPORTED_CANON_CONSTRAINT", "Requested profile lacks an externally pinned complete closure proof");
  const requiredComponents = [...PROFILE_REQUIREMENTS[request.profile]].sort((left, right) => chargeSortComparison(index.meter, left < right ? -1 : left > right ? 1 : 0, "required profile component comparison"));
  const actualComponents = proof.payload.coverage.map((coverage) => coverage.component).sort((left, right) => chargeSortComparison(index.meter, left < right ? -1 : left > right ? 1 : 0, "profile evidence component comparison"));
  if (!sameCanonical(actualComponents, requiredComponents, index.meter)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Profile closure proof is partial or contains unsupported components");
  }
  const evidenceUses = new Map<string, { predicateSchemaId: string; components: ProfileClosureComponentV0[] }>();
  for (const coverage of proof.payload.coverage) {
    for (const coverageRef of coverage.atomRefs) {
      const pinned = exactOne(index.atoms.get(refKey(coverageRef)) ?? [], "UNSUPPORTED_CANON_CONSTRAINT", "Profile closure component does not resolve to one exact pinned atom revision");
      const atom = pinned.atom;
      if (coverage.component === "EXPLICIT_TRUTH" || coverage.component === "DISCLOSURE_DELTA") {
        if (targetRef.kind !== "FACT" || coverageRef.kind !== "FACT" || refKey(coverageRef) !== refKey(targetRef) || !("factId" in atom)) {
          fail("UNSUPPORTED_CANON_CONSTRAINT", `${coverage.component} requires the exact target FactAtom revision`);
        }
        if ((index.policies.get(targetRef.factId)?.length ?? 0) !== 1 || (index.readers.get(targetRef.factId)?.length ?? 0) !== 1) {
          fail("UNSUPPORTED_CANON_CONSTRAINT", `${coverage.component} lacks exact disclosure policy/state authority`);
        }
      }
      const predicateSchemaId = "factId" in atom
        ? atom.predicateSchemaId
        : atom.expression.kind === "TEST" ? atom.expression.test.predicateSchemaId : fail("UNSUPPORTED_CANON_CONSTRAINT", "Composite RuleAtom cannot provide profile closure coverage");
      const predicateSchemaVersion = "factId" in atom
        ? atom.predicateSchemaVersion
        : atom.expression.kind === "TEST" ? atom.expression.test.predicateSchemaVersion : 0;
      const entry = entryFor(predicateSchemaId, predicateSchemaVersion);
      if (coverage.component === "DISCLOSURE_DELTA" && !index.deltaSchemas.has(`${entry.metadata.deltaSchemaId}\u0000${entry.metadata.deltaSchemaVersion}`)) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", "DISCLOSURE_DELTA lacks executable delta authority");
      }
      const useKey = refKey(coverageRef);
      const use = evidenceUses.get(useKey) ?? { predicateSchemaId, components: [] };
      use.components.push(coverage.component);
      evidenceUses.set(useKey, use);
      if (!entry.metadata.supportedClosureComponents.includes(coverage.component)) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", `Predicate ${predicateSchemaId}@${predicateSchemaVersion} cannot cover ${coverage.component}`);
      }
      if (predicateSchemaId === "m1.ability-limit") {
        if (!("factId" in atom)) fail("UNSUPPORTED_CANON_CONSTRAINT", "RuleAtom ability predicates cannot prove fact-profile components");
        const ability = AbilityLimitValueV0Schema.safeParse(atom.value);
        const componentsByKind = {
          MAX_USES: ["CURRENT_AVAILABILITY", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
          COOLDOWN: ["DURATION", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
          COST: ["COST", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
          PROHIBITED: ["PRECONDITIONS", "CANON_RULE", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
        } as const;
        if (!ability.success || !(componentsByKind[ability.data.kind] as readonly ProfileClosureComponentV0[]).includes(coverage.component)) {
          fail("UNSUPPORTED_CANON_CONSTRAINT", `Ability-limit kind cannot prove ${coverage.component}`);
        }
      }
      const evidenceEntityId = refKey(coverageRef) === refKey(targetRef)
        ? targetEntityId
        : "factId" in atom
          ? atom.entityId
          : atom.expression.kind === "TEST" && atom.expression.test.subject.kind === "ENTITY"
            ? atom.expression.test.subject.entityId
            : fail("UNSUPPORTED_CANON_CONSTRAINT", "ROLE evidence cannot prove another atom's profile closure");
      if (evidenceEntityId !== targetEntityId) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", `Profile closure ${coverage.component} evidence targets an unrelated entity`);
      }
      const scopeBound = new Set<ProfileClosureComponentV0>([
        "CURRENT_STATE", "LOCATION", "POV_RELATION", "BEHAVIOR", "PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY",
      ]).has(coverage.component);
      if (scopeBound && !(index.atomRequests.get(refKey(coverageRef)) ?? []).some((evidenceRequest) =>
        evidenceRequest.beatId === request.beatId && evidenceRequest.atStoryEventId === request.atStoryEventId && evidenceRequest.focalizerId === request.focalizerId
      )) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", `Profile closure ${coverage.component} evidence is outside the exact beat/event/focalizer scope`);
      }
      if ("factId" in targetAtom && targetAtom.predicateSchemaId === "m1.ability-limit") {
        const targetAbility = AbilityLimitValueV0Schema.safeParse(targetAtom.value);
        const evidenceAbility = "factId" in atom && atom.predicateSchemaId === "m1.ability-limit" ? AbilityLimitValueV0Schema.safeParse(atom.value) : undefined;
        if (!targetAbility.success || evidenceAbility === undefined || !evidenceAbility.success || evidenceAbility.data.abilityId !== targetAbility.data.abilityId) {
          fail("UNSUPPORTED_CANON_CONSTRAINT", `Profile closure ${coverage.component} does not bind the target abilityId`);
        }
      }
      if ("factId" in targetAtom && targetAtom.predicateSchemaId === "m1.ownership") {
        const targetOwner = OwnershipValueV0Schema.safeParse(targetAtom.value);
        const evidenceOwner = "factId" in atom && atom.predicateSchemaId === "m1.ownership"
          ? OwnershipValueV0Schema.safeParse(atom.value)
          : undefined;
        if (!targetOwner.success || evidenceOwner === undefined || !evidenceOwner.success || evidenceOwner.data.ownerEntityId !== targetOwner.data.ownerEntityId) {
          fail("UNSUPPORTED_CANON_CONSTRAINT", `Profile closure ${coverage.component} does not bind the target ownership relation`);
        }
      }
    }
  }
  for (const [evidenceRefKey, use] of evidenceUses) {
    const components = [...new Set(use.components)].sort((left, right) => chargeSortComparison(index.meter, left < right ? -1 : left > right ? 1 : 0, "multi-component proof comparison"));
    if (components.length < 2) continue;
    const factId = targetRef.kind === "FACT" ? targetRef.factId : undefined;
    const explicitlyExecutable =
      (request.profile === "REVEAL" && sameCanonical(components, ["DISCLOSURE_DELTA", "EXPLICIT_TRUTH"], index.meter) && factId !== undefined && (index.policies.get(factId)?.length === 1) && (index.readers.get(factId)?.length === 1)) ||
      (request.profile === "MENTION" && use.predicateSchemaId === "m1.ownership" && sameCanonical(components, ["ALIASES", "IDENTITY"], index.meter) && index.labels.has(targetEntityId)) ||
      (request.profile === "FORESHADOW" && use.predicateSchemaId === "m1.ownership" && sameCanonical(components, ["APPROVED_HINTS", "CERTAINTY", "FORBIDDEN_NAMES"], index.meter));
    if (!explicitlyExecutable) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", `Atom evidence ${evidenceRefKey} is reused without an executable multi-component proof`);
    }
  }
}

function buildProjection(request: SurfaceProjectionRequestV0, authority: SurfaceProjectionAuthorityV0, index: AuthorityIndexV0): ProjectionBuildV0 {
  indexTick(index, 12);
  const atom = request.atom.atom;
  if (request.atom.atomHash !== hashJson(atom, index.meter)) fail("CONTEXT_HASH_MISMATCH", "Pinned atom hash is stale");
  temporalCheck(atom, request, index.events);
  const ref = atomRef(atom);
  const access = exactOne(index.grants.get(`${refKey(ref)}\u0000${request.principal}`) ?? [], "UNSUPPORTED_PROJECTION", "Author access coverage is missing or ambiguous");
  if (access.readLevel === "NONE") fail("UNSUPPORTED_PROJECTION", "Author principal cannot read this atom");

  const resolved = "factId" in atom
    ? (() => {
        const entry = entryFor(atom.predicateSchemaId, atom.predicateSchemaVersion);
        return { entry, value: parseKeyedRegistryValue(entry, atom.value, "parsed FactAtom value", index.meter).value, entityId: atom.entityId, operator: undefined };
      })()
    : ruleEntry(request, atom, authority, index);
  const { entry, value, entityId, operator } = resolved;
  if (entry.metadata.semanticRole !== request.semanticRole) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Requested semantic role does not match the executable predicate");
  }
  verifyProfileClosure(request, ref, atom, entityId, index);
  if (!index.claimSchemas.has(`${entry.metadata.claimSchemaId}\u00000`) ||
      !index.claimMatchers.has(`${entry.metadata.claimSchemaId}\u00000\u0000${entry.metadata.matcherVersion}\u0000TYPED_COMPARATOR`)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover the executable predicate claim");
  }
  if (request.profile === "REVEAL" && !index.deltaSchemas.has(`${entry.metadata.deltaSchemaId}\u0000${entry.metadata.deltaSchemaVersion}`)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover the disclosure delta");
  }
  if (request.profile === "REVEAL" && "ruleId" in atom) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "REVEAL requires a FactAtom-backed disclosure authority");
  }
  if ("ruleId" in atom && atom.expression.kind === "TEST" && atom.expression.test.subject.kind === "ENTITY" &&
      !index.subjectKinds.has("ENTITY")) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover ENTITY rule subjects");
  }
  const label = exactOne(index.labels.get(entityId) ?? [], "UNRESOLVED_REF", "Entity label is unavailable");
  const atomSpan = atom.sourceSpanId;
  const knowledge = "factId" in atom ? knowledgeFor(request, atom, index) : undefined;
  const provenanceValue = knowledge?.state === "BELIEVES_FALSE" ? knowledge.believedValue : value;
  const referencedLabels = entry.metadata.semanticRole === "OWNERSHIP"
    ? (provenanceValue === undefined ? [] : Array.isArray(provenanceValue) ? provenanceValue : [provenanceValue]).map((candidate) =>
        exactOne(candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)
          ? index.labels.get(String((candidate as { ownerEntityId?: unknown }).ownerEntityId)) ?? []
          : [], "UNRESOLVED_REF", "Ownership value label is unavailable")
      )
    : [];
  const requiredSpans = [atomSpan, label.sourceSpanId, ...referencedLabels.map((item) => item.sourceSpanId)];
  if (requiredSpans.some((sourceSpanId) => !index.spans.has(sourceSpanId))) {
    fail("PROJECTION_PERIMETER_VIOLATION", "Projection source span is not pinned");
  }
  const spans = [...new Set(requiredSpans)].sort((left, right) => chargeSortComparison(index.meter, left < right ? -1 : left > right ? 1 : 0, "source-span comparison")) as [string, ...string[]];
  const policy = authority.projectionPolicy.policyHash;
  const audience = request.audience;
  if (audience !== authority.projectionPolicy.payload.audience || (request.principal === "AUDITOR") !== (audience === "AUDITOR")) {
    fail("POLICY_CONFLICT", "Principal, audience, and projection policy disagree");
  }
  const context = { labels: index.labelText, meter: index.meter };
  const policyCandidates = "factId" in atom ? index.policies.get(atom.factId) ?? [] : [];
  const readerCandidates = "factId" in atom ? index.readers.get(atom.factId) ?? [] : [];
  const disclosureAuthorityRequired = "factId" in atom;
  const policyEntry = "factId" in atom && disclosureAuthorityRequired
    ? exactOne(policyCandidates, "DISCLOSURE_COVERAGE_UNAVAILABLE", "Disclosure policy is missing or ambiguous")
    : undefined;
  const readerPinned = "factId" in atom && disclosureAuthorityRequired
    ? exactOne(readerCandidates, "DISCLOSURE_COVERAGE_UNAVAILABLE", "Reader state is missing or ambiguous")
    : undefined;
  const reader = readerPinned?.payload;
  const fact = "factId" in atom ? atom : undefined;
  const revealRequested = request.profile === "REVEAL";
  const scalarExplicitRequested = request.profile === "CONSTRAIN" && request.usage === "MUST_CONSTRAIN" &&
    request.surface === "EXPLICIT_ALLOWED" && entry.metadata.semanticRole === "SCALAR_MEASURE";
  const revealAuthorized = (revealRequested || scalarExplicitRequested) && policyEntry !== undefined &&
    revealTimingIsSatisfied(request, policyEntry, index.events);
  if (revealRequested && !revealAuthorized) fail("DISCLOSURE_CONFLICT", "REVEAL is earlier than the pinned disclosure policy permits");
  if (scalarExplicitRequested && !revealAuthorized) {
    fail("DISCLOSURE_CONFLICT", "Explicit scalar constraint is earlier than the pinned disclosure policy permits");
  }
  if (scalarExplicitRequested && knowledge !== undefined && knowledge.state !== "KNOWS") {
    fail("POV_COVERAGE_UNAVAILABLE", "Explicit scalar constraint is unavailable to the pinned focalizer");
  }
  const future = reader !== undefined && reader.state !== "EXPLICIT" && !revealAuthorized;
  const falseBelief = knowledge?.state === "BELIEVES_FALSE";
  const canonicalVisible = !future && (knowledge === undefined || knowledge.state === "KNOWS");
  let writerView: AgentConstraintProjection["writerView"] = access.readLevel === "FULL" ? "FULL_VALUE" : "OPERATIONAL_ONLY";
  let surface = request.surface;
  let surfaceEvidence: AgentConstraintProjection["surfaceEvidence"] = { kind: "NONE" };
  let valueText: ProjectedText | undefined;
  let instructionText: ProjectedText;
  let allowedHintIds: [string, ...string[]] | undefined;
  let forbiddenClaims: ProjectedText[] = [];
  let authorizedHintDerivationIds: string[] = [];
  let beliefEvidenceSpans: [string, ...string[]] | undefined;
  const knowledgeByScope: AgentConstraintProjection["knowledgeByScope"] = [];

  if (falseBelief) {
    if (value === undefined) fail("POV_COVERAGE_UNAVAILABLE", "False belief has no canonical fact value to contradict");
    const believed = parseKeyedRegistryValue(entry, knowledge!.believedValue!, "parsed believed value", index.meter);
    const canonicalKey = canonicalInput(value, "parsed canonical fact value", index.meter);
    const believedRendered = entry.render(believed.value, context);
    const canonicalRendered = entry.render(value, context);
    if (entry.compare(believed.value, value, index.meter, believed.key, canonicalKey) === 0) {
      fail("POV_COVERAGE_UNAVAILABLE", "Pinned false belief is semantically equal to the canonical fact value");
    }
    if (Buffer.compare(Buffer.from(believedRendered, "utf8"), Buffer.from(canonicalRendered, "utf8")) === 0) {
      fail("POV_COVERAGE_UNAVAILABLE", "Pinned false belief is not render-distinguishable from the hidden canonical fact value");
    }
    const evidence = exactOne(
      index.beliefEvidence.get(`${knowledge!.focalizerId}\u0000${fact!.factId}\u0000${request.beatId}\u0000${request.atStoryEventId}`) ?? [],
      "POV_COVERAGE_UNAVAILABLE",
      "False belief lacks one exact pinned belief-evidence projection",
    );
    const canonicalSpans = new Set([atomSpan, label.sourceSpanId, ...referencedLabels.map((item) => item.sourceSpanId)]);
    if (evidence.payload.predicateSchemaId !== fact!.predicateSchemaId ||
        evidence.payload.predicateSchemaVersion !== fact!.predicateSchemaVersion ||
        evidence.payload.believedValueHash !== hashJson(knowledge!.believedValue, index.meter) ||
        evidence.payload.modelText.text !== believedRendered ||
        evidence.payload.modelText.targetAudience !== audience ||
        evidence.payload.modelText.projectionPolicyHash !== policy ||
        evidence.payload.modelText.derivationId !== entry.metadata.derivationId ||
        evidence.payload.modelText.sourceSpanIds.some((sourceSpanId) => canonicalSpans.has(sourceSpanId))) {
      fail("POV_COVERAGE_UNAVAILABLE", "Pinned belief evidence does not match the exact false-belief projection");
    }
    const believedText = evidence.payload.modelText;
    const beliefSpans = believedText.sourceSpanIds as [string, ...string[]];
    beliefEvidenceSpans = beliefSpans;
    valueText = believedText;
    instructionText = projected(`Preserve the focalizer's pinned false belief: ${believedRendered}.`, beliefSpans, policy, audience, entry.metadata.derivationId);
    writerView = access.readLevel === "FULL" ? "FULL_VALUE" : "OPERATIONAL_ONLY";
    if (request.usage === "MUST_SURFACE") surfaceEvidence = { kind: "EXPLICIT_CLAIM", claimSchemaId: entry.metadata.claimSchemaId };
    knowledgeByScope.push({ focalizerId: knowledge.focalizerId, beatIds: [request.beatId], atStoryEventId: request.atStoryEventId, state: "BELIEVES_FALSE", believedValue: believedText });
  } else if (future || knowledge?.state === "UNKNOWN" || knowledge?.state === "SUSPECTS") {
    const approvedHintPins = policyEntry === undefined || fact === undefined ? [] : [...(index.approvedHints.get(`${fact.factId}\u0000${fact.editorialRevision}`) ?? [])]
      .map((pin) => ({ pin, key: canonicalInput([pin.revisionRef, pin.payload.hintId], "SafeHint order key", index.meter) }))
      .sort((left, right) => chargeSortComparison(index.meter, Buffer.compare(Buffer.from(left.key), Buffer.from(right.key)), "SafeHint order comparison"))
      .map(({ pin }) => pin);
    const approvedHints = approvedHintPins.map((hint) => hint.payload);
    if (request.surface === "HINT_ONLY" && policyEntry?.preRevealModes.includes("HINT") && approvedHints.length > 0 && audience === "PROSE_GENERATOR") {
      if (approvedHints.some((hint) => hint.modelText.projectionPolicyHash !== policy || hint.modelText.targetAudience !== audience)) {
        fail("PROJECTION_PERIMETER_VIOLATION", "SafeHint policy or audience is stale");
      }
      allowedHintIds = approvedHints.map((hint) => hint.hintId)
        .sort((left, right) => chargeSortComparison(index.meter, Buffer.compare(Buffer.from(left), Buffer.from(right)), "SafeHint identifier comparison")) as [string, ...string[]];
      surfaceEvidence = { kind: "APPROVED_HINT", allowedHintIds };
      instructionText = approvedHints[0]!.modelText;
      forbiddenClaims = approvedHintPins.flatMap((hint) => hint.payload.forbiddenClaims)
        .map((claim) => ({ claim, key: canonicalInput(claim, "SafeHint forbidden claim", index.meter) }))
        .sort((left, right) => chargeSortComparison(index.meter, Buffer.compare(Buffer.from(left.key), Buffer.from(right.key)), "SafeHint forbidden-claim comparison"))
        .map(({ claim }) => claim);
      authorizedHintDerivationIds = approvedHintPins.flatMap((hint) => [hint.payload.modelText.derivationId, ...hint.payload.forbiddenClaims.map((claim) => claim.derivationId)]);
      writerView = "OPAQUE_CONSTRAINT";
    } else if (request.usage !== "MUST_SURFACE" || request.surface === "FORBIDDEN") {
      surface = "FORBIDDEN";
      writerView = "OPAQUE_CONSTRAINT";
      instructionText = projected("Preserve the hidden constraint without naming, identifying, quantifying, or explaining it.", spans, policy, audience, entry.metadata.derivationId);
      forbiddenClaims = [projected("Do not name or identify the hidden canonical fact.", spans, policy, audience, entry.metadata.derivationId)];
    } else {
      fail(request.profile === "REVEAL" ? "DISCLOSURE_CONFLICT" : "UNSUPPORTED_PROJECTION", "Future or POV-hidden fact lacks an approved safe projection");
    }
  } else if (access.readLevel === "OPERATIONAL") {
    if (request.usage === "MUST_SURFACE" || request.surface === "HINT_ONLY") {
      fail("UNSUPPORTED_PROJECTION", "Operational author access cannot satisfy the requested visible surface");
    }
    if (operator === "EXISTS") {
      instructionText = projected(`Require the ${entry.metadata.semanticRole} predicate to exist for the restricted subject.`, spans, policy, audience, entry.metadata.derivationId);
    } else {
      if (value === undefined) fail("UNSUPPORTED_PROJECTION", "Operational predicate value is unavailable");
      const operationalValue = entry.render(value, context);
      instructionText = projected(entry.instruction(value, context), spans, policy, audience, entry.metadata.derivationId);
      valueText = projected(operationalValue, spans, policy, audience, entry.metadata.derivationId);
    }
  } else {
    const exists = operator === "EXISTS";
    const rendered = exists ? "exists" : operator === "IN" || operator === "RANGE" ? "" : entry.render(value ?? fail("UNSUPPORTED_PROJECTION", "Predicate value is unavailable"), context);
    const ruleRendered = operator === "IN" || operator === "RANGE"
      ? (value as JsonValue[] | undefined ?? fail("UNSUPPORTED_PROJECTION", "Predicate collection operand is unavailable")).map((candidate) => entry.render(candidate, context)).join(operator === "IN" ? ", " : " through ")
      : rendered;
    const instruction = exists
      ? "Require the predicate to exist."
      : operator === undefined
        ? entry.instruction(value ?? fail("UNSUPPORTED_PROJECTION", "Fact predicate value is unavailable"), context)
        : `Require the predicate to satisfy ${operator} ${ruleRendered}.`;
    instructionText = projected(instruction, spans, policy, audience, entry.metadata.derivationId);
    if (access.readLevel === "FULL" && canonicalVisible) valueText = projected(ruleRendered, spans, policy, audience, entry.metadata.derivationId);
    forbiddenClaims = (exists
      ? ["Do not omit the required predicate."]
      : operator === undefined
        ? entry.forbidden(value ?? fail("UNSUPPORTED_PROJECTION", "Fact predicate value is unavailable"), context)
        : [`Do not violate the ${operator} predicate constraint.`])
      .map((claim) => projected(claim, spans, policy, audience, entry.metadata.derivationId));
    if (request.usage === "MUST_SURFACE") surfaceEvidence = { kind: "EXPLICIT_CLAIM", claimSchemaId: entry.metadata.claimSchemaId };
  }
  if (knowledge !== undefined && !falseBelief) {
    knowledgeByScope.push({ focalizerId: knowledge.focalizerId, beatIds: [request.beatId], atStoryEventId: request.atStoryEventId, state: knowledge.state });
  }
  const exposeCanonicalLabel = fact !== undefined && access.readLevel === "FULL" && canonicalVisible && !falseBelief;
  const structuralSpans = beliefEvidenceSpans ?? [atomSpan] as [string, ...string[]];
  const projection: AgentConstraintProjection = {
    atomRef: ref,
    entityId,
    projectionAudience: audience,
    usage: request.usage,
    writerView,
    surface,
    surfaceEvidence,
    knowledgeByScope,
    modelPayload: {
      entityLabel: exposeCanonicalLabel
        ? projected(label.label, [label.sourceSpanId], policy, audience, entry.metadata.derivationId)
        : projected("Restricted entity", structuralSpans, policy, audience, entry.metadata.derivationId),
      predicate: projected(entry.metadata.semanticRole, structuralSpans, policy, audience, entry.metadata.derivationId),
      ...(valueText === undefined ? {} : { value: valueText }),
      instruction: instructionText,
    },
    ...(allowedHintIds === undefined ? {} : { allowedHintIds }),
    ...(forbiddenClaims.length === 0 ? {} : { forbiddenClaims }),
    ...(atom.enforcement === "CLOSED_WORLD" ? { closedWorld: true } : {}),
  };
  const auditPayload = {
    modelPayload: projection.modelPayload,
    forbiddenClaims: projection.forbiddenClaims ?? [],
    believedValues: projection.knowledgeByScope.flatMap((item) => item.believedValue === undefined ? [] : [item.believedValue]),
  };
  const auditPass = boundedPlainDataCost([auditPayload]);
  chargeCanonicalWork(index.meter, auditPass.workUnits, "projection audit input", "MEASURE");
  const auditUnitsBefore = index.perimeterWork.auditUnits;
  const audit = auditModelVisibleLeavesV0(auditPayload, {
    targetAudience: audience,
    projectionPolicyHash: policy,
    registeredDerivationIds: [...new Set([
      ...REGISTRY_TABLE.map((registered) => registered.metadata.derivationId),
      ...authorizedHintDerivationIds.filter((derivationId) => index.safeHintDerivations.has(derivationId)),
    ])],
    registeredSourceSpanIds: authority.sourceSpans.spans.map((span) => span.sourceSpanId),
    machineOnlyPaths: {},
  }, index.perimeterWork);
  const auditResultCost = boundedPlainDataCost([audit]);
  chargeCanonicalWork(index.meter, auditResultCost.workUnits, "projection audit result", "MEASURE");
  chargeCanonicalWork(index.meter, index.perimeterWork.auditUnits - auditUnitsBefore, "Task8 projection audit", "AUDIT");
  if (!audit.valid) fail(audit.issues[0]?.code ?? "PROJECTION_PERIMETER_VIOLATION", audit.issues[0]?.message ?? "Projection audit failed");
  const disclosureObligation = revealAuthorized && canonicalVisible && fact !== undefined && reader !== undefined ? {
    obligationId: `disclosure:${fact.factId}@${fact.editorialRevision}:${request.atStoryEventId}`,
    atomRef: { kind: "FACT" as const, factId: fact.factId, revision: fact.editorialRevision },
    factId: fact.factId,
    effectiveAtStoryEventId: request.atStoryEventId,
    eligibleScopes: [{
      beatId: request.beatId,
      atStoryEventId: request.atStoryEventId,
      ...(request.chapterNumber === undefined ? {} : { chapterNumber: request.chapterNumber }),
    }],
    mode: "EXPLICIT" as const,
    nextState: "EXPLICIT" as const,
    baseReaderStateRevision: readerPinned!.readerStateRevision,
    manuscriptSnapshotRevision: reader.manuscriptSnapshotRevision,
    disclosurePolicyAuthorityRevision: policyEntry!.authorityRevision,
    timingBasis: policyEntry!.earliestExplicitAt ?? { kind: "IMMEDIATE" as const },
    deltaSchemaId: entry.metadata.deltaSchemaId,
    deltaSchemaVersion: 0 as const,
  } : undefined;
  return { projection, ...(disclosureObligation === undefined ? {} : { disclosureObligation }) };
}

function mergeKnowledgeScopes(
  candidates: Array<{ provenanceIds: [string, ...string[]]; projection: AgentConstraintProjection }>,
  meter: CanonicalPassMeterV0,
): void {
  const groups = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const key = canonicalInput([candidate.projection.atomRef, candidate.projection.projectionAudience], "knowledge projection key", meter);
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const effectiveByBeat = new Map<string, string>();
    const groupedScopes = new Map<string, AgentConstraintProjection["knowledgeByScope"][number]>();
    for (const candidate of group) {
      for (const scope of candidate.projection.knowledgeByScope) {
        const stateSignature = canonicalInput({ state: scope.state, believedValue: scope.believedValue ?? null }, "knowledge state signature", meter);
        for (const beatId of scope.beatIds) {
          const beatKey = canonicalInput([scope.focalizerId, beatId], "knowledge beat key", meter);
          const prior = effectiveByBeat.get(beatKey);
          if (prior !== undefined && prior !== stateSignature) fail("AMBIGUOUS_KNOWLEDGE", "One focalizer/fact/beat has conflicting effective knowledge");
          effectiveByBeat.set(beatKey, stateSignature);
        }
        const scopeKey = canonicalInput([scope.focalizerId, scope.atStoryEventId, stateSignature], "knowledge scope key", meter);
        const current = groupedScopes.get(scopeKey);
        if (current === undefined) {
          groupedScopes.set(scopeKey, { ...scope, beatIds: [...scope.beatIds] as [string, ...string[]] });
        } else {
          current.beatIds = [...new Set([...current.beatIds, ...scope.beatIds])].sort((left, right) => chargeSortComparison(meter, left < right ? -1 : left > right ? 1 : 0, "knowledge beat comparison")) as [string, ...string[]];
        }
      }
    }
    const merged = [...groupedScopes.entries()]
      .sort(([left], [right]) => chargeSortComparison(meter, left < right ? -1 : left > right ? 1 : 0, "knowledge scope comparison"))
      .map(([, scope]) => scope);
    for (const candidate of group) candidate.projection.knowledgeByScope = JSON.parse(canonicalInput(merged, "merged knowledge scopes", meter)) as AgentConstraintProjection["knowledgeByScope"];
  }
}

function buildExpected(requestCandidate: unknown, authorityCandidate: unknown, expectedAuthorityHashCandidate: unknown): SurfaceProjectionResultV0 {
  const inputCost = boundedPlainDataCost([{
    requestSet: requestCandidate,
    authority: authorityCandidate,
    expectedAuthorityHash: expectedAuthorityHashCandidate,
  }]);
  if (inputCost.workUnits > MAX_WORK_UNITS) fail("CONTEXT_WORK_LIMIT", "Surface projection input exceeds the cumulative canonicalization budget");
  const meter = newMeter();
  chargeCanonicalWork(meter, inputCost.workUnits, "surface projection input", "MEASURE");
  const requestSet = parseExact(requestCandidate, SurfaceProjectionRequestSetV0Schema, "surface projection request set", meter);
  const authority = verifyAuthority(authorityCandidate, expectedAuthorityHashCandidate, meter);
  const keyedRequests = requestSet.requests.map((request) => ({ request, key: canonicalInput(request, "request", meter) }));
  const sortedRequests = keyedRequests
    .sort((left, right) => chargeSortComparison(meter, Buffer.compare(Buffer.from(left.key), Buffer.from(right.key)), "request comparison"))
    .map(({ request }) => request);
  const authorityIndex = buildAuthorityIndex(authority, sortedRequests, meter);
  indexTick(authorityIndex, keyedRequests.reduce((sum, item) => sum + Math.ceil(Buffer.byteLength(item.key, "utf8") / 128), 0));
  indexTick(authorityIndex, Math.ceil(sortedRequests.length * Math.log2(Math.max(2, sortedRequests.length))));
  const requestSetHash = hashJson({ ...requestSet, requests: sortedRequests }, meter);
  if (requestSetHash !== authority.expectedRequestSetHash) fail("STALE_CONTEXT", "Surface projection request set is not pinned by the authority");
  const builds: Array<{ request: SurfaceProjectionRequestV0; build: ProjectionBuildV0 }> = [];
  let generatedBytes = 0;
  for (const request of sortedRequests) {
    const build = buildProjection(request, authority, authorityIndex);
    const buildCost = boundedPlainDataCost([build]);
    generatedBytes += buildCost.bytes;
    if (generatedBytes > MAX_TOTAL_BYTES) fail("CONTEXT_WORK_LIMIT", "Surface projection output exceeds the cumulative UTF-8 byte budget");
    chargeCanonicalWork(meter, buildCost.workUnits, "projection build", "MEASURE");
    builds.push({ request, build });
  }
  const candidates = builds.map(({ request, build }) => ({ provenanceIds: request.provenanceIds as [string, ...string[]], projection: build.projection }));
  mergeKnowledgeScopes(candidates, meter);
  const aggregatePass = boundedPlainDataCost([candidates]);
  chargeCanonicalWork(meter, aggregatePass.workUnits, "Task8 aggregation input", "MEASURE");
  const aggregateUnitsBefore = authorityIndex.perimeterWork.aggregateUnits;
  const aggregated = aggregateEffectiveProjectionsV0(candidates, authorityIndex.perimeterWork);
  const aggregateResultCost = boundedPlainDataCost([aggregated]);
  chargeCanonicalWork(meter, aggregateResultCost.workUnits, "Task8 aggregation result", "MEASURE");
  chargeCanonicalWork(meter, authorityIndex.perimeterWork.aggregateUnits - aggregateUnitsBefore, "Task8 projection aggregation", "AGGREGATE");
  if (!aggregated.valid) fail(aggregated.issues[0]?.code ?? "PROJECTION_PERIMETER_VIOLATION", aggregated.issues[0]?.message ?? "Projection aggregation failed");
  const projections = aggregated.projections as EffectiveSurfaceProjectionV0[];
  indexTick(authorityIndex, candidates.length + projections.length);
  const disclosureByFact = new Map<string, UnboundDisclosureObligationV0>();
  for (const obligation of builds.flatMap(({ build }) => build.disclosureObligation === undefined ? [] : [build.disclosureObligation])) {
    const key = `${obligation.factId}\u0000${obligation.atomRef.revision}`;
    const prior = disclosureByFact.get(key);
    if (prior === undefined) {
      disclosureByFact.set(key, obligation);
      continue;
    }
    const invariant = (item: UnboundDisclosureObligationV0) => ({
      atomRef: item.atomRef,
      factId: item.factId,
      mode: item.mode,
      nextState: item.nextState,
      baseReaderStateRevision: item.baseReaderStateRevision,
      manuscriptSnapshotRevision: item.manuscriptSnapshotRevision,
      disclosurePolicyAuthorityRevision: item.disclosurePolicyAuthorityRevision,
      timingBasis: item.timingBasis,
      deltaSchemaId: item.deltaSchemaId,
      deltaSchemaVersion: item.deltaSchemaVersion,
    });
    if (!sameCanonical(invariant(prior), invariant(obligation), meter)) fail("POLICY_CONFLICT", "Divergent REVEAL authorities target one fact revision");
    const keyedScopes = [...prior.eligibleScopes, ...obligation.eligibleScopes]
      .map((scope) => ({ scope, key: canonicalInput(scope, "eligible disclosure scope", meter) }));
    const eligibleScopes = [...new Map(keyedScopes.map(({ scope, key }) => [key, scope])).entries()]
      .sort(([left], [right]) => chargeSortComparison(meter, left < right ? -1 : left > right ? 1 : 0, "eligible disclosure scope comparison"))
      .map(([, scope]) => scope);
    const effectiveAtStoryEventId = [prior.effectiveAtStoryEventId, obligation.effectiveAtStoryEventId]
      .sort((left, right) => chargeSortComparison(meter, (authorityIndex.events.get(left) ?? Number.MAX_SAFE_INTEGER) - (authorityIndex.events.get(right) ?? Number.MAX_SAFE_INTEGER) || (left < right ? -1 : left > right ? 1 : 0), "disclosure event comparison"))[0]!;
    disclosureByFact.set(key, {
      ...prior,
      obligationId: `disclosure:${prior.factId}@${prior.atomRef.revision}:${effectiveAtStoryEventId}`,
      effectiveAtStoryEventId,
      eligibleScopes,
    });
  }
  const disclosureObligations = [...disclosureByFact.values()]
    .map((obligation) => ({ obligation, key: canonicalInput(obligation, "disclosure obligation", meter) }))
    .sort((left, right) => chargeSortComparison(meter, left.key < right.key ? -1 : left.key > right.key ? 1 : 0, "disclosure obligation comparison"))
    .map(({ obligation }) => obligation);
  const projectionEnvelope = { projections, disclosureObligations };
  const projectionCost = boundedPlainDataCost([projectionEnvelope]);
  chargeCanonicalWork(meter, projectionCost.workUnits, "projection envelope", "MEASURE");
  const outputHash = hashJson(projectionEnvelope, meter);
  const receipt = {
    accountingVersion: "surface-accounting-v1" as const,
    outputByteExclusions: ["resultHash", "payload.receipt.outputBytes", "payload.receipt.workUnits", "payload.receipt.workLedger"] as [
      "resultHash",
      "payload.receipt.outputBytes",
      "payload.receipt.workUnits",
      "payload.receipt.workLedger",
    ],
    requestSetHash,
    authorityHash: hashJson(authority, meter),
    registryHash: authority.expectedRegistryHash,
    projectionPolicyHash: authority.expectedProjectionPolicyHash,
    sourceSpanAuthorityHash: authority.expectedSourceSpanAuthorityHash,
    entityLabelAuthorityHash: authority.expectedEntityLabelAuthorityHash,
    eventOrderAuthorityHash: hashJson(authority.eventOrder, meter),
    validationSupportRegistryHash: authority.expectedValidationSupportRegistryHash,
    authorAccessHash: authority.expectedAuthorAccessHash,
    disclosureAuthorityHash: authority.expectedDisclosureAuthorityHash,
    readerStateAuthorityHash: authority.expectedReaderStateAuthorityHash,
    knowledgeAuthorityHash: authority.expectedKnowledgeAuthorityHash,
    beliefEvidenceAuthorityHash: authority.expectedBeliefEvidenceAuthorityHash,
    safeHintAuthorityHash: authority.expectedSafeHintAuthorityHash,
    safeHintDerivationAuthorityHash: authority.expectedSafeHintDerivationAuthorityHash,
    ruleBindingAuthorityHash: authority.expectedRuleBindingAuthorityHash,
    profileClosureAuthorityHash: authority.expectedProfileClosureAuthorityHash,
    inputBytes: inputCost.bytes,
    outputBytes: 0,
    workUnits: 0,
    workLedger: workLedgerSnapshot(meter, authorityIndex.operations),
    outputHash,
  };
  const accountedEnvelope = () => {
    const { outputBytes: _outputBytes, workUnits: _workUnits, workLedger: _workLedger, ...accountedReceipt } = receipt;
    return { payload: { projections, disclosureObligations, receipt: accountedReceipt } };
  };
  const accountedEnvelopeCost = boundedPlainDataCost([accountedEnvelope()]);
  chargeCanonicalWork(meter, accountedEnvelopeCost.workUnits, "surface projection output byte measurement");
  receipt.outputBytes = accountedEnvelopeCost.bytes;
  const payload = { projections, disclosureObligations, receipt };
  chargeCanonicalWork(meter, 2, "surface projection receipt convergence", "RECEIPT");
  let plannedWriteUnits = 0;
  let plannedHashUnits = 0;
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const convergenceCost = boundedPlainDataCost([payload]);
    chargeCanonicalWork(meter, convergenceCost.workUnits, "surface projection receipt convergence", "MEASURE");
    plannedWriteUnits = convergenceCost.workUnits;
    plannedHashUnits = Math.ceil(convergenceCost.bytes / 1_024);
    receipt.workLedger = workLedgerSnapshot(meter, authorityIndex.operations, plannedWriteUnits, plannedHashUnits);
    receipt.workUnits = ledgerWorkUnits(receipt.workLedger);
  }
  if (receipt.workUnits > MAX_WORK_UNITS) fail("CONTEXT_WORK_LIMIT", "Surface projection result hashing exceeds the shared work budget");
  const serializedPayload = canonicalJsonStringifyMeasuredV0(payload as unknown as import("./canonical-json.js").JsonValue);
  const actualWriteUnits = serializedPayload.nodes + Math.ceil(serializedPayload.bytes / 1_024);
  const actualHashUnits = Math.ceil(serializedPayload.bytes / 1_024);
  if (actualWriteUnits !== plannedWriteUnits || actualHashUnits !== plannedHashUnits) {
    return fail("CONTEXT_WORK_LIMIT", "Surface projection receipt work accounting did not converge");
  }
  return { resultHash: sha256Utf8(serializedPayload.json), payload };
}

export function surfaceProjectorV0(
  requestCandidate: unknown,
  authorityCandidate: unknown,
  expectedAuthorityHashCandidate: unknown,
): SurfaceProjectionImmutable<SurfaceProjectionResultV0> {
  const result = buildExpected(requestCandidate, authorityCandidate, expectedAuthorityHashCandidate);
  const boundaryMeter = newMeter();
  return deepFreeze(parseExact(result, SurfaceProjectionResultV0Schema, "surface projection result", boundaryMeter));
}

export function verifySurfaceProjectionResultV0(
  candidate: unknown,
  requestCandidate: unknown,
  authorityCandidate: unknown,
  expectedAuthorityHashCandidate: unknown,
): SurfaceProjectionImmutable<SurfaceProjectionResultV0> {
  const candidateCost = boundedPlainDataCost([candidate]);
  const verificationMeter = newMeter();
  chargeCanonicalWork(verificationMeter, candidateCost.workUnits, "surface projection result candidate", "MEASURE");
  const actual = parseExact(candidate, SurfaceProjectionResultV0Schema, "surface projection result", verificationMeter);
  const expected = buildExpected(requestCandidate, authorityCandidate, expectedAuthorityHashCandidate);
  if (!sameCanonical(actual, expected, verificationMeter)) fail("CONTEXT_HASH_MISMATCH", "Surface projection result or receipt is stale");
  return deepFreeze(actual);
}
