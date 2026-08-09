import {
  SurfaceProjectionAuthorityV0Schema,
  SurfaceProjectionRequestSetV0Schema,
  SurfaceProjectionResultV0Schema,
  Sha256Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
  aggregateEffectiveProjectionsV0,
  auditModelVisibleLeavesV0,
  type AgentConstraintProjection,
  type CanonicalAtomRef,
  type CharacterKnowledgeV0,
  type EffectiveSurfaceProjectionV0,
  type FactAtom,
  type JsonValue,
  type PredicateRegistryEntryMetadataV0,
  type ProjectedText,
  type ProjectionAudience,
  type RuleAtom,
  type Sha256,
  type SurfacePredicateSchemaIdV0,
  type SurfaceProjectionAuthorityV0,
  type SurfaceProjectionRegistrySnapshotV0,
  type SurfaceProjectionRequestSetV0,
  type SurfaceProjectionRequestV0,
  type SurfaceProjectionResultV0,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import { z } from "zod";

import { canonicalJsonStringify, sha256CanonicalJson } from "./canonical-json.js";

const MAX_NODES = 50_000;
const MAX_WIDTH = 10_000;
const MAX_STRING_BYTES = 16_384;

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

function isSafePlainData(input: unknown): boolean {
  type Frame = { value: unknown; exit?: object };
  const stack: Frame[] = [{ value: input }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.exit !== undefined) {
        active.delete(frame.exit);
        continue;
      }
      nodes += 1;
      if (nodes > MAX_NODES) return false;
      const value = frame.value;
      if (typeof value === "string") {
        if (Buffer.byteLength(value, "utf8") > MAX_STRING_BYTES) return false;
        continue;
      }
      if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return false;
      active.add(value);
      stack.push({ value, exit: value });
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_WIDTH || nodes + keys.length > MAX_NODES) return false;
      if (Array.isArray(value)) {
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (length === undefined || !("value" in length) || keys.length !== length.value + 1 || length.value > MAX_WIDTH) return false;
        for (let index = 0; index < length.value; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
          if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return false;
          stack.push({ value: descriptor.value });
        }
        if (keys.some((key) => key !== "length" && (typeof key !== "string" || String(Number(key)) !== key))) return false;
      } else {
        for (const key of keys) {
          if (typeof key !== "string" || Buffer.byteLength(key, "utf8") > MAX_STRING_BYTES) return false;
          const descriptor = Object.getOwnPropertyDescriptor(value, key);
          if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return false;
          stack.push({ value: descriptor.value });
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

function canonicalInput(input: unknown, label: string): string {
  if (!isSafePlainData(input)) fail("CONTEXT_WORK_LIMIT", `${label} exceeds bounded plain-data authority`);
  try {
    return canonicalJsonStringify(input as import("./canonical-json.js").JsonValue);
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must be canonical plain JSON`);
  }
}

function parseExact<T>(input: unknown, schema: z.ZodType<T>, label: string): T {
  const canonical = canonicalInput(input, label);
  const clone = JSON.parse(canonical) as unknown;
  const parsed = schema.safeParse(clone);
  if (!parsed.success || canonicalInput(parsed.data, `parsed ${label}`) !== canonical) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} does not match its exact schema`);
  }
  return parsed.data;
}

function hashJson(input: unknown): Sha256 {
  return sha256CanonicalJson(JSON.parse(canonicalInput(input, "hash input")) as import("./canonical-json.js").JsonValue);
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return canonicalInput(left, "left authority") === canonicalInput(right, "right authority");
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

type RenderContext = { labels: ReadonlyMap<string, string> };
type RegistryEntry = {
  metadata: PredicateRegistryEntryMetadataV0;
  parse(value: unknown): JsonValue;
  render(value: JsonValue, context: RenderContext): string;
  instruction(value: JsonValue, context: RenderContext): string;
  forbidden(value: JsonValue, context: RenderContext): string[];
  compare(left: JsonValue, right: JsonValue): number;
};

const metadata = (
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  semanticRole: PredicateRegistryEntryMetadataV0["semanticRole"],
  supportedProfiles: PredicateRegistryEntryMetadataV0["supportedProfiles"],
  supportedOperators: PredicateRegistryEntryMetadataV0["supportedOperators"],
): PredicateRegistryEntryMetadataV0 => ({
  predicateSchemaId,
  predicateSchemaVersion: 0,
  semanticRole,
  supportedProfiles,
  supportedOperators,
  rendererId: `renderer.${predicateSchemaId}.v0`,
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
  return JSON.parse(canonicalInput(parsed.data, label)) as JsonValue;
}

const NUMBER = z.number().finite();
const DURATION = z.object({ amount: z.number().finite().nonnegative(), unit: z.enum(["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"]) }).strict();
const STATUS = z.enum(["ACTIVE", "INACTIVE", "UNKNOWN"]);
const OWNERSHIP = z.object({ ownerEntityId: z.string().min(1) }).strict();
const ABILITY = z.object({
  abilityId: z.string().min(1),
  kind: z.enum(["MAX_USES", "COOLDOWN", "COST", "PROHIBITED"]),
  amount: z.number().finite().nonnegative().optional(),
  unit: z.enum(["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"]).optional(),
}).strict().superRefine((value, ctx) => {
  const amount = value.kind !== "PROHIBITED";
  const unit = value.kind === "COOLDOWN";
  if (amount !== (value.amount !== undefined)) ctx.addIssue({ code: "custom", message: "amount/kind mismatch", path: ["amount"] });
  if (unit !== (value.unit !== undefined)) ctx.addIssue({ code: "custom", message: "unit/kind mismatch", path: ["unit"] });
});

function scalarCompare(left: JsonValue, right: JsonValue): number {
  return canonicalJsonStringify(left) < canonicalJsonStringify(right) ? -1 : canonicalJsonStringify(left) > canonicalJsonStringify(right) ? 1 : 0;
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
    metadata: metadata("m1.scalar.number", "SCALAR_MEASURE", ["PARTICIPATE", "OPERATE", "CONSTRAIN", "REVEAL"], ["EQ", "NE", "RANGE", "EXISTS"]),
    parse: (value) => requireValue(value, NUMBER, "scalar number"),
    render: (value) => String(value),
    instruction: (value) => `Preserve the exact scalar constraint ${String(value)}.`,
    forbidden: (value) => [`Do not contradict scalar value ${String(value)}.`],
    compare: numberCompare,
  },
  {
    metadata: metadata("m1.duration", "DURATION", ["OPERATE", "CONSTRAIN", "REVEAL"], ["EQ", "NE", "RANGE", "EXISTS"]),
    parse: (value) => requireValue(value, DURATION, "duration"),
    render: (value) => `${(value as { amount: number }).amount} ${(value as { unit: string }).unit}`,
    instruction: (value) => `Preserve the exact duration ${(value as { amount: number }).amount} ${(value as { unit: string }).unit}; do not convert units.`,
    forbidden: (value) => [`Do not replace ${(value as { amount: number }).amount} ${(value as { unit: string }).unit} with another duration.`],
    compare: durationCompare,
  },
  {
    metadata: metadata("m1.enum.status", "STATUS", ["PARTICIPATE", "OPERATE", "CONSTRAIN", "REVEAL"], ["EQ", "NE", "IN", "EXISTS"]),
    parse: (value) => requireValue(value, STATUS, "status"),
    render: (value) => String(value),
    instruction: (value) => `Preserve current status ${String(value)}.`,
    forbidden: (value) => [`Do not assert a status that contradicts ${String(value)}.`],
    compare: scalarCompare,
  },
  {
    metadata: metadata("m1.ownership", "OWNERSHIP", ["MENTION", "PARTICIPATE", "CONSTRAIN", "FORESHADOW", "REVEAL"], ["EQ", "NE", "IN", "EXISTS"]),
    parse: (value) => requireValue(value, OWNERSHIP, "ownership"),
    render: (value, context) => context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable"),
    instruction: (value, context) => `Preserve ownership by ${context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable")}.`,
    forbidden: (value, context) => [`Do not assign ownership to anyone other than ${context.labels.get((value as { ownerEntityId: string }).ownerEntityId) ?? fail("UNRESOLVED_REF", "Ownership owner label is unavailable")}.`],
    compare: scalarCompare,
  },
  {
    metadata: metadata("m1.ability-limit", "ABILITY_LIMIT", ["OPERATE", "CONSTRAIN", "FORESHADOW", "REVEAL"], ["EQ", "NE", "EXISTS"]),
    parse: (value) => requireValue(value, ABILITY, "ability limit"),
    render: (value) => {
      const item = value as { abilityId: string; kind: string; amount?: number; unit?: string };
      return [item.abilityId, item.kind, item.amount, item.unit].filter((part) => part !== undefined).join(" ");
    },
    instruction: (value) => {
      const item = value as { abilityId: string; kind: string; amount?: number; unit?: string };
      return `Enforce ability limit ${[item.abilityId, item.kind, item.amount, item.unit].filter((part) => part !== undefined).join(" ")}.`;
    },
    forbidden: (value) => [`Do not bypass ability limit ${canonicalJsonStringify(value)}.`],
    compare: scalarCompare,
  },
] as const;

function registryPayload() {
  const entries = REGISTRY_TABLE.map((entry) => entry.metadata);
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

export function compareSurfacePredicateValuesV0(
  predicateSchemaId: SurfacePredicateSchemaIdV0,
  predicateSchemaVersion: 0,
  leftCandidate: unknown,
  rightCandidate: unknown,
): -1 | 0 | 1 {
  canonicalInput(leftCandidate, "left predicate value");
  canonicalInput(rightCandidate, "right predicate value");
  const entry = entryFor(predicateSchemaId, predicateSchemaVersion);
  const comparison = entry.compare(entry.parse(leftCandidate), entry.parse(rightCandidate));
  return comparison < 0 ? -1 : comparison > 0 ? 1 : 0;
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

function verifyAuthority(candidate: unknown, expectedAuthorityHashCandidate: unknown): SurfaceProjectionAuthorityV0 {
  const authority = parseExact(candidate, SurfaceProjectionAuthorityV0Schema, "surface projection authority");
  const expectedAuthorityHash = parseExact(expectedAuthorityHashCandidate, Sha256Schema, "expected surface projection authority hash");
  if (hashJson(authority) !== expectedAuthorityHash) fail("STALE_CONTEXT", "Surface projection authority is not the externally pinned authority");
  const expectedRegistry = surfaceProjectionRegistrySnapshotV0();
  const policyHash = hashJson(authority.projectionPolicy.payload);
  const sourceHash = hashJson(authority.sourceSpans.spans);
  const labelHash = hashJson(authority.entityLabels.labels);
  const eventHash = hashJson(authority.eventOrder.orderedEvents);
  const support = parseExact(authority.validationSupportRegistry, ValidationSupportRegistryEnvelopeV0Schema, "validation support registry");
  const pinsMatch =
    authority.expectedRegistryHash === expectedRegistry.registryHash &&
    sameCanonical(authority.registry, expectedRegistry) &&
    authority.projectionPolicy.policyHash === policyHash && policyHash === authority.expectedProjectionPolicyHash &&
    authority.sourceSpans.authorityHash === sourceHash && sourceHash === authority.expectedSourceSpanAuthorityHash &&
    authority.entityLabels.authorityHash === labelHash && labelHash === authority.expectedEntityLabelAuthorityHash &&
    authority.eventOrder.revision.contentHash === eventHash && sameCanonical(authority.eventOrder.revision, authority.expectedEventOrderRevision) &&
    support.registryHash === hashJson(support.payload) && support.registryHash === authority.expectedValidationSupportRegistryHash &&
    hashJson(authority.authorAccess) === authority.expectedAuthorAccessHash &&
    hashJson(authority.disclosurePolicies) === authority.expectedDisclosureAuthorityHash &&
    hashJson(authority.readerDisclosureStates) === authority.expectedReaderStateAuthorityHash &&
    hashJson(authority.characterKnowledge) === authority.expectedKnowledgeAuthorityHash &&
    hashJson(authority.safeHints) === authority.expectedSafeHintAuthorityHash &&
    hashJson(authority.ruleBindings) === authority.expectedRuleBindingAuthorityHash;
  if (!pinsMatch) fail("STALE_CONTEXT", "Surface projection authority does not match its external pins");
  if (authority.projectionPolicy.payload.audience === "AUDITOR" && authority.safeHints.length > 0) {
    fail("UNSUPPORTED_PROJECTION", "PROSE_GENERATOR SafeHints cannot authorize AUDITOR text");
  }
  return deepFreeze(authority) as SurfaceProjectionAuthorityV0;
}

function eventIndex(authority: SurfaceProjectionAuthorityV0): Map<string, number> {
  return new Map(authority.eventOrder.orderedEvents.map((event) => [event.eventId, event.index]));
}

function temporalCheck(atom: FactAtom | RuleAtom, request: SurfaceProjectionRequestV0, authority: SurfaceProjectionAuthorityV0): void {
  const order = eventIndex(authority);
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

function ruleEntry(request: SurfaceProjectionRequestV0, atom: RuleAtom, authority: SurfaceProjectionAuthorityV0): { entry: RegistryEntry; value: JsonValue; entityId: string; operator: "EQ" | "NE" | "IN" | "RANGE" | "EXISTS" } {
  if (atom.expression.kind !== "TEST") fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 supports RuleExpr TEST roots only");
  const test = atom.expression.test;
  const entry = entryFor(test.predicateSchemaId, test.predicateSchemaVersion);
  if (!entry.metadata.supportedOperators.includes(test.operator)) fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule operator is not executable for predicate family");
  if (test.operator === "EXISTS") {
    if (test.expected !== undefined) fail("UNSUPPORTED_CANON_CONSTRAINT", "EXISTS must not carry expected value");
  } else if (test.expected === undefined) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule comparison requires an expected value");
  }
  let value: JsonValue;
  if (test.expected === undefined) {
    value = null;
  } else if (test.operator === "IN") {
    if (!Array.isArray(test.expected) || test.expected.length === 0) fail("UNSUPPORTED_CANON_CONSTRAINT", "IN requires a nonempty array of typed values");
    value = test.expected.map((candidate) => entry.parse(candidate));
    if (new Set(value.map((candidate) => canonicalJsonStringify(candidate))).size !== value.length) fail("UNSUPPORTED_CANON_CONSTRAINT", "IN values must be unique");
  } else if (test.operator === "RANGE") {
    if (!Array.isArray(test.expected) || test.expected.length !== 2) fail("UNSUPPORTED_CANON_CONSTRAINT", "RANGE requires exactly two typed endpoints");
    value = [entry.parse(test.expected[0]), entry.parse(test.expected[1])];
    if (entry.metadata.predicateSchemaId === "m1.duration" && (value[0] as { unit: string }).unit !== (value[1] as { unit: string }).unit) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Duration RANGE endpoints must use the same unit; V0 does not convert units");
    }
    if (entry.compare(value[0]!, value[1]!) > 0) fail("UNSUPPORTED_CANON_CONSTRAINT", "RANGE endpoints must be in ascending order");
  } else {
    value = entry.parse(test.expected);
  }
  if (test.subject.kind === "ENTITY") return { entry, value, entityId: test.subject.entityId, operator: test.operator };
  const binding = exactOne(authority.ruleBindings.filter((candidate) =>
    candidate.ruleRef.ruleId === atom.ruleId && candidate.ruleRef.revision === atom.editorialRevision &&
    candidate.beatId === request.beatId && candidate.atStoryEventId === request.atStoryEventId &&
    sameCanonical(candidate.eventOrderSnapshotRevision, authority.eventOrder.revision)
  ), "UNSUPPORTED_CANON_CONSTRAINT", "ROLE rule requires one exact pinned binding");
  const support = authority.validationSupportRegistry.payload;
  if (!support.supportedRuleSubjectKinds?.includes("ROLE") ||
      !support.supportedBindingSchemaVersions?.includes(binding.bindingSchemaVersion) ||
      binding.bindingSchemaVersion !== "binding-v1" || !(test.subject.roleId in binding.roleBindings)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "ROLE binding is incomplete or unsupported");
  }
  return { entry, value, entityId: binding.roleBindings[test.subject.roleId]!, operator: test.operator };
}

function knowledgeFor(request: SurfaceProjectionRequestV0, fact: FactAtom, authority: SurfaceProjectionAuthorityV0): CharacterKnowledgeV0 | undefined {
  if (request.focalizerId === undefined) return undefined;
  return exactOne(authority.characterKnowledge.filter((item) =>
    item.focalizerId === request.focalizerId && item.factId === fact.factId && item.beatIds.includes(request.beatId)
  ), "POV_COVERAGE_UNAVAILABLE", "POV-sensitive projection requires one exact knowledge authority");
}

function buildProjection(request: SurfaceProjectionRequestV0, authority: SurfaceProjectionAuthorityV0): AgentConstraintProjection {
  const atom = request.atom.atom;
  if (request.atom.atomHash !== hashJson(atom)) fail("CONTEXT_HASH_MISMATCH", "Pinned atom hash is stale");
  temporalCheck(atom, request, authority);
  const ref = atomRef(atom);
  const access = exactOne(authority.authorAccess.grants.filter((grant) =>
    grant.principal === request.principal && sameCanonical(grant.atomRef, ref)
  ), "UNSUPPORTED_PROJECTION", "Author access coverage is missing or ambiguous");
  if (access.readLevel === "NONE") fail("UNSUPPORTED_PROJECTION", "Author principal cannot read this atom");

  const resolved = "factId" in atom
    ? { entry: entryFor(atom.predicateSchemaId, atom.predicateSchemaVersion), value: entryFor(atom.predicateSchemaId, atom.predicateSchemaVersion).parse(atom.value), entityId: atom.entityId, operator: undefined }
    : ruleEntry(request, atom, authority);
  const { entry, value, entityId, operator } = resolved;
  if (entry.metadata.semanticRole !== request.semanticRole || !entry.metadata.supportedProfiles.includes(request.profile)) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Requested profile lacks complete semantic-role registry support");
  }
  const support = authority.validationSupportRegistry.payload;
  if (!support.claimSchemas.some((item) => item.claimSchemaId === entry.metadata.claimSchemaId && item.claimSchemaVersion === 0) ||
      !support.claimMatchers.some((item) => item.claimSchemaId === entry.metadata.claimSchemaId && item.claimSchemaVersion === 0 && item.matcherVersion === entry.metadata.matcherVersion && item.matcherKinds.includes("TYPED_COMPARATOR"))) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover the executable predicate claim");
  }
  if (request.profile === "REVEAL" && !support.expectedStateDeltaSchemas.some((item) =>
    item.schemaId === entry.metadata.deltaSchemaId && item.schemaVersion === entry.metadata.deltaSchemaVersion
  )) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover the disclosure delta");
  }
  if ("ruleId" in atom && atom.expression.kind === "TEST" && atom.expression.test.subject.kind === "ENTITY" &&
      !support.supportedRuleSubjectKinds?.includes("ENTITY")) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Task11 support registry does not cover ENTITY rule subjects");
  }
  const label = exactOne(authority.entityLabels.labels.filter((item) => item.entityId === entityId), "UNRESOLVED_REF", "Entity label is unavailable");
  const atomSpan = atom.sourceSpanId;
  const knowledge = "factId" in atom ? knowledgeFor(request, atom, authority) : undefined;
  const provenanceValue = knowledge?.state === "BELIEVES_FALSE" ? knowledge.believedValue : value;
  const referencedLabels = entry.metadata.semanticRole === "OWNERSHIP"
    ? (Array.isArray(provenanceValue) ? provenanceValue : [provenanceValue]).map((candidate) =>
        exactOne(authority.entityLabels.labels.filter((item) =>
          candidate !== null && typeof candidate === "object" && !Array.isArray(candidate) && item.entityId === (candidate as { ownerEntityId?: unknown }).ownerEntityId
        ), "UNRESOLVED_REF", "Ownership value label is unavailable")
      )
    : [];
  const requiredSpans = [atomSpan, label.sourceSpanId, ...referencedLabels.map((item) => item.sourceSpanId)];
  if (requiredSpans.some((sourceSpanId) => !authority.sourceSpans.spans.some((span) => span.sourceSpanId === sourceSpanId))) {
    fail("PROJECTION_PERIMETER_VIOLATION", "Projection source span is not pinned");
  }
  const spans = [...new Set(requiredSpans)].sort() as [string, ...string[]];
  const policy = authority.projectionPolicy.policyHash;
  const audience = request.audience;
  if (audience !== authority.projectionPolicy.payload.audience || (request.principal === "AUDITOR") !== (audience === "AUDITOR")) {
    fail("POLICY_CONFLICT", "Principal, audience, and projection policy disagree");
  }
  const context = { labels: new Map(authority.entityLabels.labels.map((item) => [item.entityId, item.label])) };
  const policyEntry = "factId" in atom
    ? exactOne(authority.disclosurePolicies.filter((item) => item.factId === atom.factId), "DISCLOSURE_COVERAGE_UNAVAILABLE", "Disclosure policy is missing or ambiguous")
    : undefined;
  const reader = "factId" in atom
    ? exactOne(authority.readerDisclosureStates.filter((item) => item.factId === atom.factId), "DISCLOSURE_COVERAGE_UNAVAILABLE", "Reader state is missing or ambiguous")
    : undefined;
  const future = reader !== undefined && reader.state !== "EXPLICIT";
  const fact = "factId" in atom ? atom : undefined;
  const falseBelief = knowledge?.state === "BELIEVES_FALSE";
  const canonicalVisible = !future && (knowledge === undefined || knowledge.state === "KNOWS");
  let writerView: AgentConstraintProjection["writerView"] = access.readLevel === "FULL" ? "FULL_VALUE" : "OPERATIONAL_ONLY";
  let surface = request.surface;
  let surfaceEvidence: AgentConstraintProjection["surfaceEvidence"] = { kind: "NONE" };
  let valueText: ProjectedText | undefined;
  let instructionText: ProjectedText;
  let allowedHintIds: [string, ...string[]] | undefined;
  let forbiddenClaims: ProjectedText[] = [];
  const knowledgeByScope: AgentConstraintProjection["knowledgeByScope"] = [];

  if (access.readLevel === "OPERATIONAL") {
    if (request.usage === "MUST_SURFACE") fail("UNSUPPORTED_PROJECTION", "Operational author access cannot authorize an explicit claim");
    surface = "FORBIDDEN";
    instructionText = projected("Preserve the operational constraint without exposing its canonical value.", spans, policy, audience, entry.metadata.derivationId);
  } else if (falseBelief) {
    const believed = entry.parse(knowledge!.believedValue!);
    const believedText = projected(entry.render(believed, context), spans, policy, audience, entry.metadata.derivationId);
    valueText = believedText;
    instructionText = projected(`Preserve the focalizer's pinned false belief: ${entry.render(believed, context)}.`, spans, policy, audience, entry.metadata.derivationId);
    writerView = "FULL_VALUE";
    if (request.usage === "MUST_SURFACE") surfaceEvidence = { kind: "EXPLICIT_CLAIM", claimSchemaId: entry.metadata.claimSchemaId };
    knowledgeByScope.push({ focalizerId: knowledge.focalizerId, beatIds: [request.beatId], atStoryEventId: request.atStoryEventId, state: "BELIEVES_FALSE", believedValue: believedText });
  } else if (future || knowledge?.state === "UNKNOWN" || knowledge?.state === "SUSPECTS") {
    const approvedHints = policyEntry === undefined ? [] : authority.safeHints.filter((hint) =>
      fact !== undefined && hint.factId === fact.factId && hint.revision === fact.editorialRevision &&
      policyEntry.allowedHintRefs.some((refValue) => refValue.artifactId === hint.hintId && refValue.contentHash === hashJson(hint))
    );
    if (request.surface === "HINT_ONLY" && policyEntry?.preRevealModes.includes("HINT") && approvedHints.length > 0 && audience === "PROSE_GENERATOR") {
      if (approvedHints.some((hint) => hint.modelText.projectionPolicyHash !== policy || hint.modelText.targetAudience !== audience)) {
        fail("PROJECTION_PERIMETER_VIOLATION", "SafeHint policy or audience is stale");
      }
      allowedHintIds = approvedHints.map((hint) => hint.hintId).sort() as [string, ...string[]];
      surfaceEvidence = { kind: "APPROVED_HINT", allowedHintIds };
      instructionText = approvedHints[0]!.modelText;
      forbiddenClaims = approvedHints.flatMap((hint) => hint.forbiddenClaims);
      writerView = "OPAQUE_CONSTRAINT";
    } else if (request.usage !== "MUST_SURFACE" || request.surface === "FORBIDDEN") {
      surface = "FORBIDDEN";
      writerView = "OPAQUE_CONSTRAINT";
      instructionText = projected("Preserve the hidden constraint without naming, identifying, quantifying, or explaining it.", spans, policy, audience, entry.metadata.derivationId);
      forbiddenClaims = (policyEntry?.forbiddenAliases ?? []).map((claim) => projected(claim, spans, policy, audience, entry.metadata.derivationId));
    } else {
      fail(request.profile === "REVEAL" ? "DISCLOSURE_CONFLICT" : "UNSUPPORTED_PROJECTION", "Future or POV-hidden fact lacks an approved safe projection");
    }
  } else {
    const exists = operator === "EXISTS";
    const rendered = exists ? "exists" : operator === "IN" || operator === "RANGE" ? "" : entry.render(value, context);
    const ruleRendered = operator === "IN" || operator === "RANGE"
      ? (value as JsonValue[]).map((candidate) => entry.render(candidate, context)).join(operator === "IN" ? ", " : " through ")
      : rendered;
    const instruction = exists
      ? "Require the predicate to exist."
      : operator === undefined
        ? entry.instruction(value, context)
        : `Require the predicate to satisfy ${operator} ${ruleRendered}.`;
    instructionText = projected(instruction, spans, policy, audience, entry.metadata.derivationId);
    if (access.readLevel === "FULL" && canonicalVisible) valueText = projected(ruleRendered, spans, policy, audience, entry.metadata.derivationId);
    forbiddenClaims = (exists
      ? ["Do not omit the required predicate."]
      : operator === undefined
        ? entry.forbidden(value, context)
        : [`Do not violate the ${operator} predicate constraint.`])
      .map((claim) => projected(claim, spans, policy, audience, entry.metadata.derivationId));
    if (request.usage === "MUST_SURFACE") surfaceEvidence = { kind: "EXPLICIT_CLAIM", claimSchemaId: entry.metadata.claimSchemaId };
  }
  if (knowledge !== undefined && !falseBelief) {
    knowledgeByScope.push({ focalizerId: knowledge.focalizerId, beatIds: [request.beatId], atStoryEventId: request.atStoryEventId, state: knowledge.state });
  }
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
      entityLabel: projected(label.label, [label.sourceSpanId], policy, audience, entry.metadata.derivationId),
      predicate: projected(entry.metadata.semanticRole, [atomSpan], policy, audience, entry.metadata.derivationId),
      ...(valueText === undefined ? {} : { value: valueText }),
      instruction: instructionText,
    },
    ...(allowedHintIds === undefined ? {} : { allowedHintIds }),
    ...(forbiddenClaims.length === 0 ? {} : { forbiddenClaims }),
    ...(atom.enforcement === "CLOSED_WORLD" ? { closedWorld: true } : {}),
  };
  const audit = auditModelVisibleLeavesV0({
    modelPayload: projection.modelPayload,
    forbiddenClaims: projection.forbiddenClaims ?? [],
    believedValues: projection.knowledgeByScope.flatMap((item) => item.believedValue === undefined ? [] : [item.believedValue]),
  }, {
    targetAudience: audience,
    projectionPolicyHash: policy,
    registeredDerivationIds: [...new Set([entry.metadata.derivationId, ...authority.safeHints.flatMap((hint) => [hint.modelText.derivationId, ...hint.forbiddenClaims.map((claim) => claim.derivationId)])])],
    registeredSourceSpanIds: authority.sourceSpans.spans.map((span) => span.sourceSpanId),
    machineOnlyPaths: {},
  });
  if (!audit.valid) fail("PROJECTION_PERIMETER_VIOLATION", audit.issues[0]?.message ?? "Projection audit failed");
  return projection;
}

function buildExpected(requestCandidate: unknown, authorityCandidate: unknown, expectedAuthorityHashCandidate: unknown): SurfaceProjectionResultV0 {
  const requestSet = parseExact(requestCandidate, SurfaceProjectionRequestSetV0Schema, "surface projection request set");
  const authority = verifyAuthority(authorityCandidate, expectedAuthorityHashCandidate);
  const sortedRequests = [...requestSet.requests]
    .sort((left, right) => Buffer.compare(Buffer.from(canonicalInput(left, "request")), Buffer.from(canonicalInput(right, "request"))));
  const requestSetHash = hashJson({ ...requestSet, requests: sortedRequests });
  if (requestSetHash !== authority.expectedRequestSetHash) fail("STALE_CONTEXT", "Surface projection request set is not pinned by the authority");
  const candidates = sortedRequests
    .map((request) => ({ provenanceIds: request.provenanceIds as [string, ...string[]], projection: buildProjection(request, authority) }));
  const aggregated = aggregateEffectiveProjectionsV0(candidates);
  if (!aggregated.valid) fail(aggregated.issues[0]?.code ?? "PROJECTION_PERIMETER_VIOLATION", aggregated.issues[0]?.message ?? "Projection aggregation failed");
  const projections = aggregated.projections as EffectiveSurfaceProjectionV0[];
  const outputHash = hashJson(projections);
  const receipt = {
    requestSetHash,
    authorityHash: hashJson(authority),
    registryHash: authority.expectedRegistryHash,
    projectionPolicyHash: authority.expectedProjectionPolicyHash,
    sourceSpanAuthorityHash: authority.expectedSourceSpanAuthorityHash,
    entityLabelAuthorityHash: authority.expectedEntityLabelAuthorityHash,
    eventOrderAuthorityHash: hashJson(authority.eventOrder),
    validationSupportRegistryHash: authority.expectedValidationSupportRegistryHash,
    authorAccessHash: authority.expectedAuthorAccessHash,
    disclosureAuthorityHash: authority.expectedDisclosureAuthorityHash,
    readerStateAuthorityHash: authority.expectedReaderStateAuthorityHash,
    knowledgeAuthorityHash: authority.expectedKnowledgeAuthorityHash,
    safeHintAuthorityHash: authority.expectedSafeHintAuthorityHash,
    ruleBindingAuthorityHash: authority.expectedRuleBindingAuthorityHash,
    outputHash,
  };
  const payload = { projections, receipt };
  return { resultHash: hashJson(payload), payload };
}

export function surfaceProjectorV0(
  requestCandidate: unknown,
  authorityCandidate: unknown,
  expectedAuthorityHashCandidate: unknown,
): SurfaceProjectionImmutable<SurfaceProjectionResultV0> {
  return deepFreeze(parseExact(buildExpected(requestCandidate, authorityCandidate, expectedAuthorityHashCandidate), SurfaceProjectionResultV0Schema, "surface projection result"));
}

export function verifySurfaceProjectionResultV0(
  candidate: unknown,
  requestCandidate: unknown,
  authorityCandidate: unknown,
  expectedAuthorityHashCandidate: unknown,
): SurfaceProjectionImmutable<SurfaceProjectionResultV0> {
  const actual = parseExact(candidate, SurfaceProjectionResultV0Schema, "surface projection result");
  const expected = buildExpected(requestCandidate, authorityCandidate, expectedAuthorityHashCandidate);
  if (!sameCanonical(actual, expected)) fail("CONTEXT_HASH_MISMATCH", "Surface projection result or receipt is stale");
  return deepFreeze(actual);
}
