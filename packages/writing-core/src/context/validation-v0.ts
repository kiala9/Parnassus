import {
  BoundDraftIdentitySchema,
  DisclosureCandidateFactSetEnvelopeV0Schema,
  DisclosureCandidateFactSetPayloadV0Schema,
  DisclosureDeltaAttestationV0Schema,
  DisclosureDeltaSetEnvelopeV0Schema,
  DisclosureDeltaSetPayloadV0Schema,
  DisclosureEvidenceSetEnvelopeV0Schema,
  DisclosureEvidenceSetPayloadV0Schema,
  EventOrderAuthorityV0Schema,
  ValidationAttestationSchema,
  ValidationContextEnvelopeV0Schema,
  ValidationContextPayloadSchema,
  ValidationPlanEnvelopeSchema,
  ValidationPlanPayloadSchema,
  ValidationSupportRegistryEnvelopeV0Schema,
  ValidatorCompletionSchema,
  ValidatorResultEnvelopeV0Schema,
  ValidatorResultPayloadV0Schema,
  type BoundDraftIdentity,
  type DisclosureCandidateFactSetEnvelopeV0,
  type DisclosureCandidateFactSetPayloadV0,
  type DisclosureDeltaAttestationV0,
  type DisclosureDeltaSetEnvelopeV0,
  type DisclosureDeltaSetPayloadV0,
  type DisclosureEvidenceSetEnvelopeV0,
  type DisclosureEvidenceSetPayloadV0,
  type EventOrderAuthorityV0,
  type RevisionRef,
  type Sha256,
  type ValidationAttestation,
  type ValidationContextEnvelopeV0,
  type ValidationContextPayload,
  type ValidationPlanEnvelope,
  type ValidationPlanPayload,
  type ValidationSupportRegistryEnvelopeV0,
  type ValidatorCompletion,
  type ValidatorResultEnvelopeV0,
  type ValidatorResultPayloadV0,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import type { z } from "zod";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { countLength } from "../pipeline/length-contract.js";

const MAX_CANONICAL_NODES = 50_000;
const MAX_CONTAINER_WIDTH = 10_000;
const MAX_STRING_UTF8_BYTES = 16_384;

export class ValidationV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "ValidationV0Error";
    this.code = code;
  }
}

export type ValidationImmutable<T> =
  T extends string | number | boolean | null | undefined
    ? T
    : T extends ReadonlyArray<infer U>
      ? ReadonlyArray<ValidationImmutable<U>>
      : T extends object
        ? { readonly [K in keyof T]: ValidationImmutable<T[K]> }
        : T;

function fail(code: WriterContextErrorCode, message: string): never {
  throw new ValidationV0Error(code, message);
}

function isSafePlainData(input: unknown): boolean {
  type Frame = { value: unknown; exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.exit) {
        active.delete(frame.value as object);
        continue;
      }
      nodes += 1;
      if (nodes > MAX_CANONICAL_NODES) return false;
      const value = frame.value;
      if (
        value === null ||
        (typeof value === "string" && Buffer.byteLength(value, "utf8") <= MAX_STRING_UTF8_BYTES) ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
      ) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      active.add(value);
      stack.push({ value, exit: true });

      const prototype = Object.getPrototypeOf(value);
      if (Array.isArray(value)) {
        if (prototype !== Array.prototype) return false;
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (
          length === undefined ||
          !("value" in length) ||
          !Number.isInteger(length.value) ||
          length.value < 0 ||
          length.value > MAX_CONTAINER_WIDTH
        ) return false;
        const keys = Reflect.ownKeys(value);
        if (keys.length !== length.value + 1 || nodes + length.value > MAX_CANONICAL_NODES) {
          return false;
        }
        for (let index = 0; index < length.value; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
          if (
            descriptor === undefined ||
            !("value" in descriptor) ||
            !descriptor.enumerable
          ) return false;
          stack.push({ value: descriptor.value, exit: false });
        }
        if (
          keys.some((key) => {
            if (key === "length") return false;
            if (typeof key !== "string") return true;
            const index = Number(key);
            return !Number.isInteger(index) || index < 0 || index >= length.value || String(index) !== key;
          })
        ) return false;
        continue;
      }

      if (prototype !== Object.prototype && prototype !== null) return false;
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_CONTAINER_WIDTH || nodes + keys.length > MAX_CANONICAL_NODES) {
        return false;
      }
      for (const key of keys) {
        if (typeof key !== "string") return false;
        if (Buffer.byteLength(key, "utf8") > MAX_STRING_UTF8_BYTES) return false;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (
          descriptor === undefined ||
          !("value" in descriptor) ||
          !descriptor.enumerable
        ) return false;
        stack.push({ value: descriptor.value, exit: false });
      }
    }
    return true;
  } catch {
    return false;
  }
}

function canonicalInput(input: unknown, label: string): string {
  if (!isSafePlainData(input)) {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be finite, bounded, acyclic plain JSON data`,
    );
  }
  try {
    return canonicalJsonStringify(input as JsonValue);
  } catch {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be canonical JSON data`,
    );
  }
}

function parseExact<T>(input: unknown, schema: z.ZodType<T>, label: string): T {
  const canonical = canonicalInput(input, label);
  let cloned: unknown;
  try {
    cloned = JSON.parse(canonical) as unknown;
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} could not be cloned`);
  }
  let parsed: ReturnType<typeof schema.safeParse>;
  try {
    parsed = schema.safeParse(cloned);
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} could not be safely parsed`);
  }
  if (!parsed.success) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} does not match its strict schema`);
  }
  if (canonicalInput(parsed.data, `parsed ${label}`) !== canonical) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must not require schema repair`);
  }
  return parsed.data;
}

function deepFreeze<T>(value: T): ValidationImmutable<T> {
  const stack: object[] = [];
  if (value !== null && typeof value === "object") stack.push(value);
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const key of Reflect.ownKeys(current)) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (descriptor !== undefined && "value" in descriptor) {
        const child = descriptor.value;
        if (child !== null && typeof child === "object") stack.push(child);
      }
    }
    Object.freeze(current);
  }
  return value as ValidationImmutable<T>;
}

function hashJson(input: unknown): Sha256 {
  return sha256CanonicalJson(JSON.parse(canonicalInput(input, "hash input")) as JsonValue);
}

function canonicalUtf8Sort<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, bytes: Buffer.from(canonicalInput(item, "set item"), "utf8") }))
    .sort((left, right) => Buffer.compare(left.bytes, right.bytes))
    .map(({ item }) => item);
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return canonicalInput(left, "left identity") === canonicalInput(right, "right identity");
}

function refKey(ref: RevisionRef): string {
  return canonicalInput(ref, "revision reference");
}

function atomKey(atom: ValidationContextPayload["canonicalAtoms"][number]): string {
  return "factId" in atom
    ? JSON.stringify(["FACT", atom.factId, atom.editorialRevision])
    : JSON.stringify(["RULE", atom.ruleId, atom.editorialRevision]);
}

function atomRefKey(ref: { kind: "FACT"; factId: string; revision: number } | {
  kind: "RULE";
  ruleId: string;
  revision: number;
}): string {
  return ref.kind === "FACT"
    ? JSON.stringify(["FACT", ref.factId, ref.revision])
    : JSON.stringify(["RULE", ref.ruleId, ref.revision]);
}

export interface ImmutableValidatorDescriptorV0 {
  readonly validatorId: string;
  readonly validatorVersion: string;
}

export interface ImmutableValidatorExecutionV0 {
  readonly valid: boolean;
  readonly blockingViolations: readonly {
    readonly code: string;
    readonly evidenceSpans: readonly string[];
    readonly overridePolicy: "NEVER";
  }[];
}

function scalarValidationImmutablePayloadV0(context: ValidationImmutable<ValidationContextPayload>) {
  return {
    beats: context.beats,
    canonicalAtoms: context.canonicalAtoms,
    effectiveProseConstraints: context.effectiveProseConstraints,
    claimValidationObligations: context.claimValidationObligations,
    claimMatcherRegistry: context.claimMatcherRegistry,
    beatProofValidationObligations: context.beatProofValidationObligations,
  };
}

function scalarValidationBindingV0(context: ValidationImmutable<ValidationContextPayload>) {
  if (
    context.beats.length !== 1
    || context.canonicalAtoms.length !== 1
    || context.effectiveProseConstraints.length !== 1
    || context.claimValidationObligations.length !== 1
    || context.beatProofValidationObligations.length !== 1
  ) fail("UNSUPPORTED_CANON_CONSTRAINT", "Scalar validation requires exactly one beat, atom, projection, and claim obligation");
  const beat = context.beats[0]!;
  if (
    !beat.required
    || beat.proofCriteria.length !== 1
    || beat.dependency.kind !== "BOUND"
    || beat.dependency.codexUseIds.length !== 1
  ) {
    fail("UNSUPPORTED_CANON_CONSTRAINT", "Scalar validation requires exactly one structurally bound CodexUse");
  }
  const atom = context.canonicalAtoms[0]!;
  if (
    !("factId" in atom)
    || atom.predicateSchemaId !== "m1.scalar.number"
    || atom.predicateSchemaVersion !== 0
    || typeof atom.value !== "number"
    || !Number.isFinite(atom.value)
  ) fail("UNSUPPORTED_CANON_CONSTRAINT", "Scalar validation requires one finite m1.scalar.number FactAtom");
  const atomRef = { kind: "FACT" as const, factId: atom.factId, revision: atom.editorialRevision };
  const refIdentity = atomRefKey(atomRef);
  const projection = context.effectiveProseConstraints[0]!;
  const claim = context.claimValidationObligations[0]!;
  if (
    atomRefKey(projection.atomRef) !== refIdentity
    || claim.atomRef === undefined
    || atomRefKey(claim.atomRef) !== refIdentity
    || projection.entityId !== atom.entityId
    || projection.usage !== "MUST_CONSTRAIN"
    || projection.surface !== "EXPLICIT_ALLOWED"
    || claim.usage !== "MUST_CONSTRAIN"
    || claim.surface !== "EXPLICIT_ALLOWED"
    || projection.modelPayload.entityLabel.text.length === 0
  ) fail("UNSUPPORTED_CANON_CONSTRAINT", "Scalar projection is not the exact entity-bound CONSTRAIN+EXPLICIT authority");
  const registryEntry = surfaceProjectionRegistrySnapshotV0().entries.find((entry) =>
    entry.predicateSchemaId === atom.predicateSchemaId
    && entry.predicateSchemaVersion === atom.predicateSchemaVersion);
  if (registryEntry === undefined) fail("UNSUPPORTED_CANON_CONSTRAINT", "Scalar registry entry is unavailable");
  const expectedMatcher = {
    claimSchemaId: registryEntry.claimSchemaId,
    claimSchemaVersion: registryEntry.claimSchemaVersion,
    matcherVersion: registryEntry.matcherVersion,
    matcherKind: "TYPED_COMPARATOR" as const,
    matcherPayload: {
      predicateSchemaId: registryEntry.predicateSchemaId,
      predicateSchemaVersion: registryEntry.predicateSchemaVersion,
      comparatorVersion: registryEntry.comparatorVersion,
      behaviorManifestHash: registryEntry.behaviorManifestHash,
    },
  };
  if (
    context.claimMatcherRegistry.length !== 1
    || !sameCanonical(context.claimMatcherRegistry[0], expectedMatcher)
    || claim.claimMatcherRefs.length !== 1
    || !sameCanonical(claim.claimMatcherRefs[0], {
      claimSchemaId: expectedMatcher.claimSchemaId,
      claimSchemaVersion: expectedMatcher.claimSchemaVersion,
      matcherVersion: expectedMatcher.matcherVersion,
    })
  ) fail("UNVALIDATED_HARD_CLAIM", "Scalar matcher authority differs from the code-owned registry");
  for (const obligation of context.beatProofValidationObligations) {
    const criterion = beat.proofCriteria[0]!;
    if (
      obligation.beatId !== beat.beatId
      || obligation.criterionId !== criterion.criterionId
      || atomRefKey(obligation.atomRef) !== refIdentity
      || criterion.claimSchemaId !== expectedMatcher.claimSchemaId
      || criterion.claimSchemaVersion !== expectedMatcher.claimSchemaVersion
      || !sameCanonical(criterion.expected, atom.value)
      || obligation.claimMatcherRef.claimSchemaId !== expectedMatcher.claimSchemaId
      || obligation.claimMatcherRef.claimSchemaVersion !== expectedMatcher.claimSchemaVersion
      || obligation.claimMatcherRef.matcherVersion !== expectedMatcher.matcherVersion
      || !sameCanonical(obligation.expected, atom.value)
    ) fail("UNVALIDATED_HARD_CLAIM", "Beat proof is not structurally bound to the exact scalar atom and matcher");
  }
  return { atom: { ...atom, value: atom.value as number }, atomRef, beat, projection, claim };
}

export function validationImmutableInputHashV0(
  validator: ImmutableValidatorDescriptorV0,
  context: ValidationImmutable<ValidationContextPayload>,
): Sha256 {
  if (validator.validatorVersion !== "v0") fail("VALIDATION_PLAN_INCOMPLETE", "Unknown immutable validator version");
  switch (validator.validatorId) {
    case "length": return hashJson(context.lengthContract);
    case "beat-proof":
    case "required-surface":
    case "scalar-canon":
      scalarValidationBindingV0(context);
      return hashJson(scalarValidationImmutablePayloadV0(context));
    default: return fail("VALIDATION_PLAN_INCOMPLETE", "Unknown immutable validator identity");
  }
}

const SCALAR_BINDING_WINDOW_CODE_UNITS_V0 = 128;
const SCALAR_MAX_LEVEL_CLAIM_PHRASE_V0 = "的最高等级是";
const SCALAR_DRAFT_MAX_CODE_UNITS_V0 = 4 * 1024 * 1024;
const SCALAR_DRAFT_MAX_UTF8_BYTES_V0 = 8 * 1024 * 1024;

function isScalarClaimLeftBoundaryV0(value: string): boolean {
  return value === "" || /[\s，,。！？!?；;：:“”"'（）()\[\]{}]/u.test(value);
}

function isScalarClaimTerminatorV0(value: string): boolean {
  return value === "" || /[\s，,。！？!?；;：:“”"'（）()\[\]{}]/u.test(value);
}

export interface ScalarDraftClaimEvidenceV0 {
  readonly startCodeUnit: number;
  readonly endCodeUnit: number;
  readonly startUtf8Byte: number;
  readonly endUtf8Byte: number;
  readonly textHash: Sha256;
}

export interface ScalarDraftEvidenceEvaluationV0 {
  readonly expectedFound: boolean;
  readonly contradictoryFound: boolean;
  readonly claim?: ScalarDraftClaimEvidenceV0;
}

export function evaluateBoundScalarDraftEvidenceV0(draft: string, entityLabel: string, expected: number): ScalarDraftEvidenceEvaluationV0 {
  if (draft.length > SCALAR_DRAFT_MAX_CODE_UNITS_V0) fail("CONTEXT_WORK_LIMIT", "Scalar draft exceeds the bounded claim-matcher work limit");
  const canonical = String(expected);
  const prefix = `${entityLabel}${SCALAR_MAX_LEVEL_CLAIM_PHRASE_V0}`;
  let boundClaims = 0;
  let canonicalClaims = 0;
  let conflictingClaims = 0;
  let accepted: ScalarDraftClaimEvidenceV0 | undefined;
  let cursor = 0;
  let utf8Cursor = 0;
  let utf8Bytes = 0;
  const advanceUtf8 = (target: number): number => {
    while (utf8Cursor < target) {
      const first = draft.charCodeAt(utf8Cursor);
      if (first <= 0x7f) utf8Bytes += 1;
      else if (first <= 0x7ff) utf8Bytes += 2;
      else if (first >= 0xd800 && first <= 0xdbff && utf8Cursor + 1 < draft.length) {
        const second = draft.charCodeAt(utf8Cursor + 1);
        if (second >= 0xdc00 && second <= 0xdfff) { utf8Bytes += 4; utf8Cursor += 1; }
        else utf8Bytes += 3;
      } else utf8Bytes += 3;
      utf8Cursor += 1;
      if (utf8Bytes > SCALAR_DRAFT_MAX_UTF8_BYTES_V0) fail("CONTEXT_WORK_LIMIT", "Scalar draft exceeds the bounded UTF-8 claim-matcher work limit");
    }
    return utf8Bytes;
  };
  while (cursor <= draft.length - prefix.length) {
    const index = draft.indexOf(prefix, cursor);
    if (index < 0) break;
    const left = index === 0 ? "" : draft[index - 1]!;
    if (isScalarClaimLeftBoundaryV0(left)) {
      const clauseEnd = Math.min(draft.length, index + SCALAR_BINDING_WINDOW_CODE_UNITS_V0);
      if (index + prefix.length < clauseEnd) {
        const valueStart = index + prefix.length;
        let valueEnd = valueStart;
        while (valueEnd < clauseEnd && !isScalarClaimTerminatorV0(draft[valueEnd]!)) valueEnd += 1;
        const terminated = valueEnd < clauseEnd || valueEnd === draft.length;
        const token = terminated ? draft.slice(valueStart, valueEnd) : "";
        boundClaims += 1;
        if (/^-?(?:0|[1-9]\d*)$/u.test(token) && token === canonical) {
          canonicalClaims += 1;
          const claimEnd = valueEnd;
          const startUtf8Byte = advanceUtf8(index);
          const endUtf8Byte = advanceUtf8(claimEnd);
          accepted = {
            startCodeUnit: index,
            endCodeUnit: claimEnd,
            startUtf8Byte,
            endUtf8Byte,
            textHash: sha256Utf8(draft.slice(index, claimEnd)),
          };
        }
        else conflictingClaims += 1;
      }
    }
    cursor = index + Math.max(1, prefix.length);
  }
  advanceUtf8(draft.length);
  return {
    expectedFound: boundClaims === 1 && canonicalClaims === 1 && conflictingClaims === 0,
    contradictoryFound: conflictingClaims !== 0 || boundClaims > 1,
    ...(boundClaims === 1 && canonicalClaims === 1 && conflictingClaims === 0 && accepted !== undefined ? { claim: accepted } : {}),
  };
}

export function evaluateScalarDraftEvidenceV0(
  context: ValidationImmutable<ValidationContextPayload>,
  draft: string,
): ScalarDraftEvidenceEvaluationV0 {
  const binding = scalarValidationBindingV0(context);
  return deepFreeze(evaluateBoundScalarDraftEvidenceV0(draft, binding.projection.modelPayload.entityLabel.text, binding.atom.value));
}

export function extractScalarDraftClaimEvidenceV0(
  context: ValidationImmutable<ValidationContextPayload>,
  draft: string,
  precomputed?: ScalarDraftEvidenceEvaluationV0,
): ScalarDraftClaimEvidenceV0 {
  const evidence = precomputed ?? evaluateScalarDraftEvidenceV0(context, draft);
  if (!evidence.expectedFound || evidence.claim === undefined) fail("BEAT_MISSING", "Draft lacks one exact scalar disclosure claim");
  return deepFreeze(evidence.claim);
}

export function executeImmutableValidatorV0(
  validator: ImmutableValidatorDescriptorV0,
  context: ValidationImmutable<ValidationContextPayload>,
  draft: string,
  precomputedScalarEvidence?: ScalarDraftEvidenceEvaluationV0,
): ImmutableValidatorExecutionV0 {
  if (validator.validatorVersion !== "v0") fail("VALIDATION_PLAN_INCOMPLETE", "Unknown immutable validator version");
  let valid: boolean;
  let code: string;
  if (validator.validatorId === "length") {
    valid = countLength(draft, context.lengthContract) >= context.lengthContract.minAcceptable;
    code = "LENGTH_FAIL";
  } else {
    scalarValidationBindingV0(context);
    const evidence = precomputedScalarEvidence ?? evaluateScalarDraftEvidenceV0(context, draft);
    if (validator.validatorId === "scalar-canon") {
      valid = !evidence.contradictoryFound;
      code = "CANON_CONFLICT";
    } else if (validator.validatorId === "required-surface" || validator.validatorId === "beat-proof") {
      valid = evidence.expectedFound;
      code = "BEAT_MISSING";
    } else {
      return fail("VALIDATION_PLAN_INCOMPLETE", "Unknown immutable validator identity");
    }
  }
  return {
    valid,
    blockingViolations: valid ? [] : [{ code, evidenceSpans: [], overridePolicy: "NEVER" }],
  };
}

function ruleSubjects(expression: unknown): Array<
  { kind: "ENTITY"; entityId: string } | { kind: "ROLE"; roleId: string }
> {
  const subjects: Array<{ kind: "ENTITY"; entityId: string } | { kind: "ROLE"; roleId: string }> = [];
  const stack: unknown[] = [expression];
  while (stack.length > 0) {
    const node = stack.pop() as Record<string, unknown>;
    if (node.kind === "TEST") {
      const test = node.test as { subject: { kind: "ENTITY"; entityId: string } | { kind: "ROLE"; roleId: string } };
      subjects.push(test.subject);
    } else if (node.kind === "ALL" || node.kind === "ANY") {
      stack.push(...node.items as unknown[]);
    } else if (node.kind === "NOT") {
      stack.push(node.item);
    } else if (node.kind === "IMPLIES") {
      stack.push(node.if, node.then);
    }
  }
  return subjects;
}

function assertUnique(values: readonly string[], code: WriterContextErrorCode, label: string): void {
  if (new Set(values).size !== values.length) fail(code, `${label} must be unique`);
}

function verifySupportRegistry(
  candidate: unknown,
  expectedRegistryHash: Sha256,
): ValidationImmutable<ValidationSupportRegistryEnvelopeV0> {
  const registry = parseExact(
    candidate,
    ValidationSupportRegistryEnvelopeV0Schema,
    "validation support registry",
  );
  const derivedHash = hashJson(registry.payload);
  if (registry.registryHash !== derivedHash || registry.registryHash !== expectedRegistryHash) {
    fail("STALE_CONTEXT", "Validation support registry is not the externally pinned registry");
  }
  assertUnique(
    registry.payload.claimSchemas.map((item) =>
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion]),
    ),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "claim schema support entries",
  );
  assertUnique(
    registry.payload.claimMatchers.map((item) =>
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion, item.matcherVersion]),
    ),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "claim matcher support entries",
  );
  for (const matcher of registry.payload.claimMatchers) {
    assertUnique(
      matcher.matcherKinds,
      "INCOMPLETE_CONTEXT_CONTRACT",
      "matcher kind support entries",
    );
  }
  assertUnique(
    registry.payload.expectedStateDeltaSchemas.map((item) =>
      JSON.stringify([item.schemaId, item.schemaVersion]),
    ),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "expected-state delta support entries",
  );
  return deepFreeze(registry);
}

function validateContextCompleteness(
  context: ValidationContextPayload,
  registry: ValidationImmutable<ValidationSupportRegistryEnvelopeV0>,
  eventOrderAuthority: ValidationImmutable<EventOrderAuthorityV0>,
): void {
  assertUnique(context.beats.map((beat) => beat.beatId), "INCOMPLETE_CONTEXT_CONTRACT", "beat IDs");
  assertUnique(
    context.expectedStateDeltas.map((delta) => delta.deltaId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "expected-state delta IDs",
  );
  assertUnique(
    context.claimValidationObligations.map((item) => item.obligationId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "claim obligation IDs",
  );
  assertUnique(
    context.surfaceEvidence.map((item) => item.requirementId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "surface evidence requirement IDs",
  );
  assertUnique(
    context.safeHints.map((item) => item.hintId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "SafeHint IDs",
  );
  assertUnique(
    context.disclosurePolicies.map((item) => item.factId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "disclosure policy fact IDs",
  );
  assertUnique(
    context.readerDisclosureStates.map((item) => item.factId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "reader-disclosure state fact IDs",
  );
  const knowledgeKeys = context.characterKnowledgeInputs.flatMap((item) =>
    item.beatIds.map((beatId) => JSON.stringify([item.focalizerId, item.factId, beatId])),
  );
  assertUnique(
    knowledgeKeys,
    "AMBIGUOUS_KNOWLEDGE",
    "character knowledge focalizer/fact/beat coverage",
  );
  const matcherKeys = context.claimMatcherRegistry.map((item) =>
    JSON.stringify([item.claimSchemaId, item.claimSchemaVersion, item.matcherVersion]),
  );
  assertUnique(matcherKeys, "INCOMPLETE_CONTEXT_CONTRACT", "claim matcher identities");

  const factKeys = context.canonicalAtoms.map((atom) =>
    atomKey(atom),
  );
  assertUnique(factKeys, "INCOMPLETE_CONTEXT_CONTRACT", "canonical atom identities");
  const canonicalAtomKeys = new Set(factKeys);
  const factAtoms = context.canonicalAtoms.filter((atom) => "factId" in atom);
  const factIds = new Set(factAtoms.map((atom) => atom.factId));
  const entityIds = new Set(factAtoms.map((atom) => atom.entityId));
  const beatIds = new Set(context.beats.map((beat) => beat.beatId));

  const declaredDeltaIds = new Set(context.expectedStateDeltas.map((delta) => delta.deltaId));
  const referencedDeltaIds = context.beats.flatMap((beat) => beat.expectedStateDeltaIds);
  const referencedDeltaIdSet = new Set(referencedDeltaIds);
  if (
    referencedDeltaIdSet.size !== declaredDeltaIds.size ||
    [...referencedDeltaIdSet].some((id) => !declaredDeltaIds.has(id))
  ) {
    fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      "Beat expected-state delta references must exactly cover the typed delta set",
    );
  }

  const supportedDeltas = new Set(
    registry.payload.expectedStateDeltaSchemas.map((item) =>
      JSON.stringify([item.schemaId, item.schemaVersion]),
    ),
  );
  for (const delta of context.expectedStateDeltas) {
    if (!supportedDeltas.has(JSON.stringify([delta.schemaId, delta.schemaVersion]))) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Unknown expected-state delta schema");
    }
  }

  const supportedClaims = new Set(
    registry.payload.claimSchemas.map((item) =>
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion]),
    ),
  );
  const supportedMatchers = new Map(
    registry.payload.claimMatchers.map((item) => [
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion, item.matcherVersion]),
      new Set(item.matcherKinds),
    ]),
  );
  const matcherByKey = new Map(
    context.claimMatcherRegistry.map((item) => [
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion, item.matcherVersion]),
      item,
    ]),
  );
  for (const matcher of context.claimMatcherRegistry) {
    const claimKey = JSON.stringify([matcher.claimSchemaId, matcher.claimSchemaVersion]);
    const matcherKey = JSON.stringify([
      matcher.claimSchemaId,
      matcher.claimSchemaVersion,
      matcher.matcherVersion,
    ]);
    if (!supportedClaims.has(claimKey)) {
      fail("UNVALIDATED_HARD_CLAIM", "Unknown claim schema in frozen matcher registry");
    }
    if (!supportedMatchers.get(matcherKey)?.has(matcher.matcherKind)) {
      fail("UNVALIDATED_HARD_CLAIM", "Unknown matcher identity or kind");
    }
  }
  const obligationMatcherKeys = new Set(
    context.claimValidationObligations.flatMap((obligation) =>
      obligation.claimMatcherRefs.map((ref) =>
        JSON.stringify([ref.claimSchemaId, ref.claimSchemaVersion, ref.matcherVersion]),
      )
    ),
  );
  const beatProofByCriterion = new Map(
    context.beatProofValidationObligations.map((obligation) => [
      JSON.stringify([obligation.beatId, obligation.criterionId]),
      obligation,
    ]),
  );
  for (const beat of context.beats) {
    for (const dependencyId of beat.orderAfter) {
      if (!beatIds.has(dependencyId)) fail("UNRESOLVED_REF", "Beat order references an unknown beat");
    }
    for (const criterion of beat.proofCriteria) {
      const claimKey = JSON.stringify([criterion.claimSchemaId, criterion.claimSchemaVersion]);
      const executableMatcherKeys = [...matcherByKey.keys()].filter((key) => {
        const parsed = JSON.parse(key) as [string, number, string];
        return parsed[0] === criterion.claimSchemaId && parsed[1] === criterion.claimSchemaVersion;
      });
      const proofObligation = beatProofByCriterion.get(JSON.stringify([beat.beatId, criterion.criterionId]));
      const proofMatcherKey = proofObligation === undefined ? undefined : JSON.stringify([
        proofObligation.claimMatcherRef.claimSchemaId,
        proofObligation.claimMatcherRef.claimSchemaVersion,
        proofObligation.claimMatcherRef.matcherVersion,
      ]);
      if (
        !supportedClaims.has(claimKey) ||
        executableMatcherKeys.length === 0 ||
        !executableMatcherKeys.some((key) => obligationMatcherKeys.has(key)) ||
        proofObligation === undefined ||
        proofObligation.claimMatcherRef.claimSchemaId !== criterion.claimSchemaId ||
        proofObligation.claimMatcherRef.claimSchemaVersion !== criterion.claimSchemaVersion ||
        !sameCanonical(proofObligation.expected, criterion.expected) ||
        proofMatcherKey === undefined ||
        !executableMatcherKeys.includes(proofMatcherKey)
      ) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", "Beat proof criterion lacks pinned executable matcher/obligation support");
      }
    }
  }
  const safeHintIds = new Set(context.safeHints.map((hint) => hint.hintId));
  for (const obligation of context.claimValidationObligations) {
    if (obligation.atomRef !== undefined && !canonicalAtomKeys.has(atomRefKey(obligation.atomRef))) {
      fail("UNRESOLVED_REF", "Claim obligation references an unknown canonical atom");
    }
    for (const hintId of obligation.allowedHintIds) {
      if (!safeHintIds.has(hintId)) {
        fail("UNRESOLVED_REF", "Claim obligation references an unknown SafeHint");
      }
    }
    for (const ref of obligation.claimMatcherRefs) {
      const key = JSON.stringify([ref.claimSchemaId, ref.claimSchemaVersion, ref.matcherVersion]);
      if (!matcherByKey.has(key)) {
        fail("UNVALIDATED_HARD_CLAIM", "Claim obligation references an unknown matcher");
      }
    }
  }
  for (const projection of context.effectiveProseConstraints) {
    if (!canonicalAtomKeys.has(atomRefKey(projection.atomRef))) {
      fail("UNRESOLVED_REF", "Effective prose constraint references an unknown canonical atom");
    }
  }
  for (const hint of context.safeHints) {
    if (!canonicalAtomKeys.has(JSON.stringify(["FACT", hint.factId, hint.revision]))) {
      fail("UNRESOLVED_REF", "SafeHint references an unknown canonical fact revision");
    }
  }
  const obligationsById = new Map(
    context.claimValidationObligations.map((item) => [item.obligationId, item]),
  );
  const hintsById = new Map(context.safeHints.map((hint) => [hint.hintId, hint]));
  for (const evidence of context.surfaceEvidence) {
    const obligation = obligationsById.get(evidence.requirementId);
    if (
      !canonicalAtomKeys.has(atomRefKey(evidence.atomRef)) ||
      obligation === undefined ||
      obligation.atomRef === undefined ||
      atomRefKey(obligation.atomRef) !== atomRefKey(evidence.atomRef)
    ) {
      fail("UNRESOLVED_REF", "Surface evidence references an unknown atom or obligation");
    }
    if (evidence.requirement.kind === "APPROVED_HINT") {
      const expectedIds = obligation.allowedHintIds;
      if (
        obligation.surface !== "HINT_ONLY" ||
        evidence.requirement.allowedHintIds.length !== expectedIds.length ||
        evidence.requirement.allowedHintIds.some((id) => !expectedIds.includes(id)) ||
        evidence.requirement.allowedHintIds.some((id) => {
          const hint = hintsById.get(id);
          return hint === undefined ||
            evidence.atomRef.kind !== "FACT" ||
            hint.factId !== evidence.atomRef.factId ||
            hint.revision !== evidence.atomRef.revision;
        })
      ) {
        fail("UNRESOLVED_REF", "APPROVED_HINT evidence does not match exact obligation SafeHints");
      }
    } else if (evidence.requirement.kind === "EXPLICIT_CLAIM") {
      const claimSchemaId = evidence.requirement.claimSchemaId;
      const matchingRefs = obligation.claimMatcherRefs.filter(
        (ref) => ref.claimSchemaId === claimSchemaId,
      );
      if (
        obligation.surface !== "EXPLICIT_ALLOWED" ||
        matchingRefs.length === 0 ||
        matchingRefs.some((ref) => !matcherByKey.has(JSON.stringify([
          ref.claimSchemaId,
          ref.claimSchemaVersion,
          ref.matcherVersion,
        ])))
      ) {
        fail("UNSUPPORTED_CANON_CONSTRAINT", "EXPLICIT_CLAIM evidence lacks linked executable matcher support");
      }
    } else if (obligation.usage === "MUST_SURFACE") {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "NONE evidence cannot satisfy a MUST_SURFACE obligation");
    }
  }
  for (const obligation of context.claimValidationObligations) {
    if (obligation.usage !== "MUST_SURFACE") continue;
    if (obligation.atomRef === undefined) {
      fail("UNVALIDATED_HARD_CLAIM", "MUST_SURFACE obligation requires an exact atom-bound evidence binding");
    }
    const atomRef = obligation.atomRef;
    const matchingEvidence = context.surfaceEvidence.filter((evidence) =>
      evidence.requirementId === obligation.obligationId &&
      atomRefKey(evidence.atomRef) === atomRefKey(atomRef)
    );
    if (matchingEvidence.length !== 1 || matchingEvidence[0]!.requirement.kind === "NONE") {
      fail("UNVALIDATED_HARD_CLAIM", "MUST_SURFACE obligation must have exactly one executable evidence binding");
    }
  }
  for (const knowledge of context.characterKnowledgeInputs) {
    if (!factIds.has(knowledge.factId) || knowledge.beatIds.some((beatId) => !beatIds.has(beatId))) {
      fail("UNRESOLVED_REF", "Character knowledge references an unknown fact or beat");
    }
  }
  for (const policy of context.disclosurePolicies) {
    if (!factIds.has(policy.factId)) fail("UNRESOLVED_REF", "Disclosure policy references an unknown fact");
    for (const hintRef of policy.allowedHintRefs) {
      const hint = context.safeHints.find((item) => item.hintId === hintRef.artifactId);
      if (hint === undefined || hintRef.contentHash !== hashJson(hint)) {
        fail("UNRESOLVED_REF", "Disclosure policy references an unknown or stale SafeHint");
      }
    }
  }
  for (const state of context.readerDisclosureStates) {
    if (!factIds.has(state.factId)) fail("UNRESOLVED_REF", "Reader disclosure state references an unknown fact");
  }
  const supportedBindingVersions = new Set(registry.payload.supportedBindingSchemaVersions ?? []);
  const supportedSubjectKinds = new Set(registry.payload.supportedRuleSubjectKinds ?? []);
  const eventIndexById = new Map(
    eventOrderAuthority.orderedEvents.map((event) => [event.eventId, event.index]),
  );
  const ruleWindows = new Map<string, { from?: number; to?: number }>();
  for (const atom of context.canonicalAtoms) {
    if (!("ruleId" in atom)) continue;
    const from = atom.validFromEventId === undefined
      ? undefined
      : eventIndexById.get(atom.validFromEventId);
    const to = atom.validToEventId === undefined
      ? undefined
      : eventIndexById.get(atom.validToEventId);
    if (
      (atom.validFromEventId !== undefined && from === undefined) ||
      (atom.validToEventId !== undefined && to === undefined) ||
      (from !== undefined && to !== undefined && from > to)
    ) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule validity window is not covered by frozen event order");
    }
    ruleWindows.set(atomKey(atom), { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) });
  }
  for (const binding of context.ruleEvaluationBindings) {
    if (!sameCanonical(binding.eventOrderSnapshotRevision, context.eventOrderSnapshotRevision)) {
      fail("STALE_CONTEXT", "Rule binding uses a different event-order revision");
    }
    const rule = context.canonicalAtoms.find((atom) =>
      "ruleId" in atom && atomKey(atom) === atomRefKey(binding.ruleRef)
    );
    if (rule === undefined || !("ruleId" in rule) || !beatIds.has(binding.beatId)) {
      fail("UNRESOLVED_REF", "Rule binding references an unknown rule revision or beat");
    }
    const at = eventIndexById.get(binding.atStoryEventId);
    const window = ruleWindows.get(atomKey(rule));
    if (
      at === undefined ||
      window === undefined ||
      (window.from !== undefined && at < window.from) ||
      (window.to !== undefined && at > window.to)
    ) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule binding event is outside its frozen validity window");
    }
    if (!supportedBindingVersions.has(binding.bindingSchemaVersion)) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule binding schema version is not supported");
    }
    const subjects = ruleSubjects(rule.expression);
    if (subjects.some((subject) => !supportedSubjectKinds.has(subject.kind))) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Rule subject kind is not supported");
    }
    const requiredRoles = new Set(
      subjects.filter((subject) => subject.kind === "ROLE").map((subject) => subject.roleId),
    );
    const boundRoles = Object.keys(binding.roleBindings);
    if (
      boundRoles.length !== requiredRoles.size ||
      boundRoles.some((roleId) => !requiredRoles.has(roleId)) ||
      Object.values(binding.roleBindings).some((entityId) => !entityIds.has(entityId)) ||
      subjects.some((subject) => subject.kind === "ENTITY" && !entityIds.has(subject.entityId))
    ) {
      fail("UNRESOLVED_REF", "Rule role bindings do not exactly cover resolvable subjects");
    }
  }
}

function verifyEventOrderAuthority(
  candidate: unknown,
  expectedRevision: RevisionRef,
): ValidationImmutable<EventOrderAuthorityV0> {
  const authority = parseExact(candidate, EventOrderAuthorityV0Schema, "event-order authority");
  if (
    !sameCanonical(authority.revision, expectedRevision) ||
    authority.revision.contentHash !== hashJson(authority.orderedEvents)
  ) {
    fail("STALE_CONTEXT", "Event-order authority is not the externally pinned revision");
  }
  return deepFreeze(authority);
}

export function buildValidationSupportRegistryEnvelopeV0(
  payloadCandidate: unknown,
): ValidationImmutable<ValidationSupportRegistryEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    ValidationSupportRegistryEnvelopeV0Schema.shape.payload,
    "validation support registry payload",
  );
  const envelope = { registryHash: hashJson(payload), payload };
  return verifySupportRegistry(envelope, envelope.registryHash);
}

export function buildValidationContextEnvelopeV0(
  payloadCandidate: unknown,
  registryCandidate: unknown,
  expectedRegistryHash: Sha256,
  eventOrderAuthorityCandidate: unknown,
  expectedEventOrderRevision: RevisionRef,
): ValidationImmutable<ValidationContextEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    ValidationContextPayloadSchema,
    "validation context payload",
  );
  const envelope = { validationSubjectHash: hashJson(payload), payload };
  return verifyValidationContextEnvelopeV0(
    envelope,
    registryCandidate,
    expectedRegistryHash,
    eventOrderAuthorityCandidate,
    expectedEventOrderRevision,
  );
}

export function verifyValidationContextEnvelopeV0(
  candidate: unknown,
  registryCandidate: unknown,
  expectedRegistryHash: Sha256,
  eventOrderAuthorityCandidate: unknown,
  expectedEventOrderRevision: RevisionRef,
): ValidationImmutable<ValidationContextEnvelopeV0> {
  const registry = verifySupportRegistry(registryCandidate, expectedRegistryHash);
  const eventOrderAuthority = verifyEventOrderAuthority(
    eventOrderAuthorityCandidate,
    expectedEventOrderRevision,
  );
  const envelope = parseExact(
    candidate,
    ValidationContextEnvelopeV0Schema,
    "validation context envelope",
  );
  if (envelope.validationSubjectHash !== hashJson(envelope.payload)) {
    fail("CONTEXT_HASH_MISMATCH", "Validation subject hash does not bind the full context payload");
  }
  if (!sameCanonical(envelope.payload.eventOrderSnapshotRevision, eventOrderAuthority.revision)) {
    fail("STALE_CONTEXT", "Validation context uses a different event-order revision");
  }
  validateContextCompleteness(envelope.payload, registry, eventOrderAuthority);
  return deepFreeze(envelope);
}

function verifyContextEnvelopeHash(candidate: unknown): ValidationImmutable<ValidationContextEnvelopeV0> {
  const envelope = parseExact(
    candidate,
    ValidationContextEnvelopeV0Schema,
    "validation context envelope",
  );
  if (envelope.validationSubjectHash !== hashJson(envelope.payload)) {
    fail("CONTEXT_HASH_MISMATCH", "Validation subject hash is stale");
  }
  return deepFreeze(envelope);
}

export function buildValidationPlanEnvelopeV0(
  payloadCandidate: unknown,
  contextCandidate: unknown,
): ValidationImmutable<ValidationPlanEnvelope> {
  const payload = parseExact(payloadCandidate, ValidationPlanPayloadSchema, "validation plan payload");
  const envelope = { validationPlanHash: hashJson(payload), payload };
  return verifyValidationPlanEnvelopeV0(envelope, contextCandidate);
}

export function verifyValidationPlanEnvelopeV0(
  candidate: unknown,
  contextCandidate: unknown,
): ValidationImmutable<ValidationPlanEnvelope> {
  const context = verifyContextEnvelopeHash(contextCandidate);
  const envelope = parseExact(candidate, ValidationPlanEnvelopeSchema, "validation plan envelope");
  if (envelope.validationPlanHash !== hashJson(envelope.payload)) {
    fail("CONTEXT_HASH_MISMATCH", "Validation plan hash is stale");
  }
  if (envelope.payload.validationSubjectHash !== context.validationSubjectHash) {
    fail("STALE_CONTEXT", "Validation plan does not bind the supplied frozen context");
  }
  if (!sameCanonical(
    envelope.payload.beatProofValidationObligations,
    context.payload.beatProofValidationObligations,
  )) {
    fail("VALIDATION_PLAN_INCOMPLETE", "Validation plan must cover the exact beat-proof obligation set");
  }
  if (context.payload.schemaVersion === "validation-context-v0") {
    const scalarUniverse = context.payload.beats.length !== 0
      || context.payload.canonicalAtoms.length !== 0
      || context.payload.effectiveProseConstraints.length !== 0
      || context.payload.claimValidationObligations.length !== 0
      || context.payload.beatProofValidationObligations.length !== 0
      || context.payload.claimMatcherRegistry.length !== 0;
    const expectedValidators: ImmutableValidatorDescriptorV0[] = scalarUniverse
      ? [
        { validatorId: "length", validatorVersion: "v0" },
        { validatorId: "required-surface", validatorVersion: "v0" },
        { validatorId: "scalar-canon", validatorVersion: "v0" },
        { validatorId: "beat-proof", validatorVersion: "v0" },
      ]
      : [{ validatorId: "length", validatorVersion: "v0" }];
    if (
      envelope.payload.requiredValidators.length !== expectedValidators.length
      || envelope.payload.requiredValidators.some((validator, index) => {
        const expected = expectedValidators[index]!;
        return validator.validatorId !== expected.validatorId
          || validator.validatorVersion !== expected.validatorVersion
          || validator.immutableInputHash !== validationImmutableInputHashV0(expected, context.payload);
      })
    ) fail("VALIDATION_PLAN_INCOMPLETE", "Validation plan must bind the exact ordered code-owned validator set");
  } else {
    const beatProofValidator = envelope.payload.requiredValidators.filter((item) => item.validatorId === "beat-proof");
    const expectedBeatProofHash = hashJson(context.payload.beatProofValidationObligations);
    if (context.payload.beatProofValidationObligations.length === 0) {
      if (beatProofValidator.length !== 0) fail("VALIDATION_PLAN_INCOMPLETE", "Empty beat-proof set cannot require a beat-proof validator");
    } else if (beatProofValidator.length !== 1 || beatProofValidator[0]!.immutableInputHash !== expectedBeatProofHash) {
      fail("VALIDATION_PLAN_INCOMPLETE", "Beat-proof validator must bind the exact obligation set");
    }
  }
  return deepFreeze(envelope);
}

export function buildValidatorResultEnvelopeV0(
  payloadCandidate: unknown,
): ValidationImmutable<ValidatorResultEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    ValidatorResultPayloadV0Schema,
    "validator result payload",
  );
  return deepFreeze({ resultPayloadHash: hashJson(payload), payload });
}

function verifyValidatorResultEnvelope(
  candidate: unknown,
): ValidationImmutable<ValidatorResultEnvelopeV0> {
  const envelope = parseExact(
    candidate,
    ValidatorResultEnvelopeV0Schema,
    "validator result envelope",
  );
  if (envelope.resultPayloadHash !== hashJson(envelope.payload)) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Validator result payload hash is stale");
  }
  return deepFreeze(envelope);
}

export interface ValidationAttestationAuthorityV0 {
  readonly validationContext: ValidationContextEnvelopeV0;
  readonly supportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly expectedSupportRegistryHash: Sha256;
  readonly eventOrderAuthority: EventOrderAuthorityV0;
  readonly expectedEventOrderRevision: RevisionRef;
  readonly validationPlan: ValidationPlanEnvelope;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly completions: readonly ValidatorCompletion[];
  readonly results: readonly ValidatorResultEnvelopeV0[];
  readonly expectedValidationPolicyVersion: string;
}

function deriveValidationAttestationFields(
  authorityCandidate: ValidationAttestationAuthorityV0,
): {
  authority: ValidationImmutable<ValidationAttestationAuthorityV0>;
  completionSetHash: Sha256;
  resultHash: Sha256;
  blockingViolationCount: number;
} {
  const authority = JSON.parse(
    canonicalInput(authorityCandidate, "validation attestation authority"),
  ) as ValidationAttestationAuthorityV0;
  const context = verifyValidationContextEnvelopeV0(
    authority.validationContext,
    authority.supportRegistry,
    authority.expectedSupportRegistryHash,
    authority.eventOrderAuthority,
    authority.expectedEventOrderRevision,
  );
  const plan = verifyValidationPlanEnvelopeV0(authority.validationPlan, context);
  const boundDraftIdentity = parseExact(
    authority.boundDraftIdentity,
    BoundDraftIdentitySchema,
    "bound draft identity",
  );
  if (
    authority.expectedValidationPolicyVersion.length === 0 ||
    authority.expectedValidationPolicyVersion !== authority.expectedValidationPolicyVersion.trim()
  ) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", "Validation policy version must be externally pinned");
  }
  if (context.payload.executionContextId !== boundDraftIdentity.executionContextId) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Validation context and bound draft execution identities differ");
  }
  const completions = authority.completions.map((completion) =>
    parseExact(completion, ValidatorCompletionSchema, "validator completion"),
  );
  const results = authority.results.map(verifyValidatorResultEnvelope);
  const requiredById = new Map(
    plan.payload.requiredValidators.map((item) => [item.validatorId, item]),
  );
  const completionIds = completions.map((item) => item.validatorId);
  if (new Set(completionIds).size !== completionIds.length) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Completion set contains duplicate validators");
  }
  if (completionIds.some((id) => !requiredById.has(id))) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Completion set contains an extra validator");
  }
  if (plan.payload.requiredValidators.some((item) => !completionIds.includes(item.validatorId))) {
    fail("VALIDATION_PLAN_INCOMPLETE", "A required validator completion is missing");
  }
  for (const completion of completions) {
    const required = requiredById.get(completion.validatorId);
    if (required === undefined) {
      fail("VALIDATOR_COMPLETION_MISMATCH", "Completion set contains an extra validator");
    }
    if (
      completion.validatorVersion !== required.validatorVersion ||
      completion.policyVersion !== required.policyVersion ||
      completion.immutableInputHash !== required.immutableInputHash ||
      completion.validationPlanHash !== plan.validationPlanHash ||
      completion.artifactId !== boundDraftIdentity.artifactId ||
      completion.draftContentHash !== boundDraftIdentity.draftContentHash ||
      completion.bundleHash !== boundDraftIdentity.sourceBundleHash ||
      completion.agentContextId !== boundDraftIdentity.sourceAgentContextId ||
      completion.producerContextHash !== boundDraftIdentity.producerContextHash
    ) {
      fail("VALIDATOR_COMPLETION_MISMATCH", "Validator completion identity drifted");
    }
  }
  const completionById = new Map(completions.map((item) => [item.validatorId, item]));
  const resultIds = results.map((item) => item.payload.validatorId);
  if (new Set(resultIds).size !== resultIds.length) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Result set contains duplicate validators");
  }
  if (resultIds.some((id) => !completionById.has(id))) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Result set contains an extra validator");
  }
  if (completions.some((item) => !resultIds.includes(item.validatorId))) {
    fail("VALIDATION_PLAN_INCOMPLETE", "A validator result is missing");
  }
  for (const result of results) {
    const completion = completionById.get(result.payload.validatorId);
    if (
      completion === undefined ||
      result.resultPayloadHash !== completion.resultPayloadHash ||
      result.payload.validatorVersion !== completion.validatorVersion ||
      result.payload.policyVersion !== completion.policyVersion ||
      result.payload.immutableInputHash !== completion.immutableInputHash
    ) {
      fail("VALIDATOR_COMPLETION_MISMATCH", "Validator result does not bind its completion");
    }
  }
  const sortedCompletions = canonicalUtf8Sort(completions);
  const sortedResults = canonicalUtf8Sort(results);
  const blockingViolationCount = results.reduce(
    (total, result) => total + result.payload.blockingViolations.length,
    0,
  );
  if (!Number.isSafeInteger(blockingViolationCount)) {
    fail("CONTEXT_WORK_LIMIT", "Blocking violation count exceeds safe integer bounds");
  }
  return {
    authority: deepFreeze({
      validationContext: context,
      supportRegistry: verifySupportRegistry(
        authority.supportRegistry,
        authority.expectedSupportRegistryHash,
      ),
      expectedSupportRegistryHash: authority.expectedSupportRegistryHash,
      eventOrderAuthority: verifyEventOrderAuthority(
        authority.eventOrderAuthority,
        authority.expectedEventOrderRevision,
      ),
      expectedEventOrderRevision: parseExact(
        authority.expectedEventOrderRevision,
        EventOrderAuthorityV0Schema.shape.revision,
        "expected event-order revision",
      ),
      validationPlan: plan,
      boundDraftIdentity,
      completions: sortedCompletions,
      results: sortedResults,
      expectedValidationPolicyVersion: authority.expectedValidationPolicyVersion,
    }),
    completionSetHash: hashJson(sortedCompletions),
    resultHash: hashJson(sortedResults),
    blockingViolationCount,
  };
}

export function buildValidationAttestationV0(
  attestationId: string,
  authorityCandidate: ValidationAttestationAuthorityV0,
): ValidationImmutable<ValidationAttestation> {
  const derived = deriveValidationAttestationFields(authorityCandidate);
  const identity = derived.authority.boundDraftIdentity;
  const candidate = {
    attestationId,
    artifactId: identity.artifactId,
    draftContentHash: identity.draftContentHash,
    bundleHash: identity.sourceBundleHash,
    executionContextId: identity.executionContextId,
    agentContextId: identity.sourceAgentContextId,
    producerContextHash: identity.producerContextHash,
    validationPlanHash: derived.authority.validationPlan.validationPlanHash,
    completionSetHash: derived.completionSetHash,
    validationPolicyVersion: derived.authority.expectedValidationPolicyVersion,
    resultHash: derived.resultHash,
    blockingViolationCount: derived.blockingViolationCount,
  };
  return verifyValidationAttestationV0(candidate, authorityCandidate);
}

export function verifyValidationAttestationV0(
  candidate: unknown,
  authorityCandidate: ValidationAttestationAuthorityV0,
): ValidationImmutable<ValidationAttestation> {
  const attestation = parseExact(
    candidate,
    ValidationAttestationSchema,
    "validation attestation",
  );
  const derived = deriveValidationAttestationFields(authorityCandidate);
  const identity = derived.authority.boundDraftIdentity;
  if (
    attestation.artifactId !== identity.artifactId ||
    attestation.draftContentHash !== identity.draftContentHash ||
    attestation.bundleHash !== identity.sourceBundleHash ||
    attestation.executionContextId !== identity.executionContextId ||
    attestation.agentContextId !== identity.sourceAgentContextId ||
    attestation.producerContextHash !== identity.producerContextHash
  ) {
    fail("STALE_CONTEXT", "Validation attestation identity drifted");
  }
  if (
    attestation.validationPlanHash !== derived.authority.validationPlan.validationPlanHash ||
    attestation.completionSetHash !== derived.completionSetHash ||
    attestation.validationPolicyVersion !== derived.authority.expectedValidationPolicyVersion ||
    attestation.resultHash !== derived.resultHash ||
    attestation.blockingViolationCount !== derived.blockingViolationCount
  ) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Validation attestation derived fields drifted");
  }
  return deepFreeze(attestation);
}

export function verifyValidationAttestationForDraftV0(
  candidate: unknown,
  currentDraftIdentityCandidate: unknown,
): ValidationImmutable<ValidationAttestation> {
  const attestation = parseExact(
    candidate,
    ValidationAttestationSchema,
    "validation attestation",
  );
  const identity = parseExact(
    currentDraftIdentityCandidate,
    BoundDraftIdentitySchema,
    "current draft identity",
  );
  if (
    attestation.artifactId !== identity.artifactId ||
    attestation.draftContentHash !== identity.draftContentHash ||
    attestation.bundleHash !== identity.sourceBundleHash ||
    attestation.executionContextId !== identity.executionContextId ||
    attestation.agentContextId !== identity.sourceAgentContextId ||
    attestation.producerContextHash !== identity.producerContextHash
  ) {
    fail("STALE_CONTEXT", "Draft bytes or producer authority changed after validation");
  }
  return deepFreeze(attestation);
}

/** Exact UTF-8 byte invalidation check for a current prose draft. */
export function verifyValidationAttestationForDraftBytesV0(
  candidate: unknown,
  currentDraft: string,
): ValidationImmutable<ValidationAttestation> {
  const attestation = parseExact(
    candidate,
    ValidationAttestationSchema,
    "validation attestation",
  );
  if (sha256Utf8(currentDraft) !== attestation.draftContentHash) {
    fail("STALE_CONTEXT", "Draft UTF-8 bytes changed after validation");
  }
  return deepFreeze(attestation);
}

function verifyCandidateFactSetEnvelope(
  candidate: unknown,
  expectedHash: Sha256,
): ValidationImmutable<DisclosureCandidateFactSetEnvelopeV0> {
  const envelope = parseExact(
    candidate,
    DisclosureCandidateFactSetEnvelopeV0Schema,
    "disclosure candidate fact set",
  );
  if (
    envelope.candidateFactSetHash !== hashJson(envelope.payload) ||
    envelope.candidateFactSetHash !== expectedHash
  ) {
    fail("DELTA_ATTESTATION_STALE", "Candidate fact universe is not the externally pinned set");
  }
  for (const candidateFact of envelope.payload.candidates) {
    if (candidateFact.readerState.readerStateRevision.contentHash !== hashJson(candidateFact.readerState.payload)) {
      fail("DELTA_ATTESTATION_STALE", "Pinned reader-state revision does not bind its payload");
    }
    if (
      !sameCanonical(
        candidateFact.readerState.payload.manuscriptSnapshotRevision,
        envelope.payload.manuscriptSnapshotRevision,
      )
    ) {
      fail("DELTA_ATTESTATION_STALE", "Candidate reader state uses a stale manuscript snapshot");
    }
  }
  return deepFreeze(envelope);
}

function verifyEvidenceSetEnvelope(
  candidate: unknown,
  expectedHash: Sha256,
): ValidationImmutable<DisclosureEvidenceSetEnvelopeV0> {
  const envelope = parseExact(
    candidate,
    DisclosureEvidenceSetEnvelopeV0Schema,
    "disclosure evidence set",
  );
  if (envelope.evidenceSetHash !== hashJson(envelope.payload) || envelope.evidenceSetHash !== expectedHash) {
    fail("DELTA_ATTESTATION_STALE", "Evidence set is not the externally pinned set");
  }
  assertUnique(
    envelope.payload.evidenceSpanRefs.map(refKey),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "evidence span references",
  );
  return deepFreeze(envelope);
}

export function buildDisclosureCandidateFactSetEnvelopeV0(
  payloadCandidate: unknown,
): ValidationImmutable<DisclosureCandidateFactSetEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    DisclosureCandidateFactSetPayloadV0Schema,
    "disclosure candidate fact set payload",
  );
  const envelope = { candidateFactSetHash: hashJson(payload), payload };
  return verifyCandidateFactSetEnvelope(envelope, envelope.candidateFactSetHash);
}

export function buildDisclosureEvidenceSetEnvelopeV0(
  payloadCandidate: unknown,
): ValidationImmutable<DisclosureEvidenceSetEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    DisclosureEvidenceSetPayloadV0Schema,
    "disclosure evidence set payload",
  );
  const envelope = { evidenceSetHash: hashJson(payload), payload };
  return verifyEvidenceSetEnvelope(envelope, envelope.evidenceSetHash);
}

function verifyDisclosureDeltaCoverage(
  payload: DisclosureDeltaSetPayloadV0,
  candidates: ValidationImmutable<DisclosureCandidateFactSetEnvelopeV0>,
  evidence: ValidationImmutable<DisclosureEvidenceSetEnvelopeV0>,
): void {
  if (
    payload.artifactId !== evidence.payload.artifactId ||
    payload.draftContentHash !== evidence.payload.draftContentHash ||
    !sameCanonical(payload.manuscriptSnapshotRevision, candidates.payload.manuscriptSnapshotRevision)
  ) {
    fail("DELTA_ATTESTATION_STALE", "Disclosure extraction inputs drifted");
  }
  const candidateByFact = new Map(
    candidates.payload.candidates.map((candidate) => [candidate.factId, candidate]),
  );
  const evidenceRefs = new Set(evidence.payload.evidenceSpanRefs.map(refKey));
  const stateRank = { UNREVEALED: 0, HINTED: 1, EXPLICIT: 2 } as const;
  for (const delta of payload.deltas) {
    const candidate = candidateByFact.get(delta.factId);
    if (candidate === undefined) {
      fail("DELTA_ATTESTATION_STALE", "Disclosure delta is outside the complete candidate universe");
    }
    if (!sameCanonical(delta.baseReaderStateRevision, candidate.readerState.readerStateRevision)) {
      fail("DELTA_ATTESTATION_STALE", "Disclosure delta uses a stale reader-state base");
    }
    if (stateRank[delta.nextState] < stateRank[candidate.readerState.payload.state]) {
      fail("DELTA_ATTESTATION_STALE", "Disclosure state transitions must be monotone");
    }
    assertUnique(
      delta.evidenceSpanRefs.map(refKey),
      "INCOMPLETE_CONTEXT_CONTRACT",
      "delta evidence span references",
    );
    for (const span of delta.evidenceSpanRefs) {
      if (!evidenceRefs.has(refKey(span))) {
        fail("DELTA_ATTESTATION_STALE", "Disclosure delta cites evidence outside the pinned set");
      }
    }
  }
}

function verifyDisclosureValidationCoverage(
  context: ValidationImmutable<ValidationContextPayload>,
  candidates: ValidationImmutable<DisclosureCandidateFactSetEnvelopeV0>,
  deltaSet: ValidationImmutable<DisclosureDeltaSetEnvelopeV0>,
): void {
  const policies = new Map(context.disclosurePolicies.map((policy) => [policy.factId, policy]));
  const states = new Map(context.readerDisclosureStates.map((state) => [state.factId, state]));
  const candidateIds = new Set(candidates.payload.candidates.map((candidate) => candidate.factId));
  if (
    candidateIds.size !== policies.size ||
    candidateIds.size !== states.size ||
    [...policies.keys()].some((factId) => !candidateIds.has(factId)) ||
    [...states.keys()].some((factId) => !candidateIds.has(factId))
  ) {
    fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Frozen disclosure candidate universe lacks exact policy/state coverage");
  }
  for (const candidate of candidates.payload.candidates) {
    const policy = policies.get(candidate.factId);
    const state = states.get(candidate.factId);
    if (
      policy === undefined ||
      state === undefined ||
      !sameCanonical(state, candidate.readerState.payload) ||
      !sameCanonical(state.manuscriptSnapshotRevision, candidates.payload.manuscriptSnapshotRevision) ||
      candidate.readerState.readerStateRevision.contentHash !== hashJson(state)
    ) {
      fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Disclosure candidate does not bind exact policy/reader authority");
    }
  }
  if (deltaSet.payload.deltas.some((delta) => !policies.has(delta.factId) || !states.has(delta.factId))) {
    fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Disclosure delta is outside validated disclosure authorities");
  }
}

export function buildDisclosureDeltaSetEnvelopeV0(
  payloadCandidate: unknown,
  candidateSetCandidate: unknown,
  evidenceSetCandidate: unknown,
  expectedCandidateFactSetHash: Sha256,
  expectedEvidenceSetHash: Sha256,
): ValidationImmutable<DisclosureDeltaSetEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    DisclosureDeltaSetPayloadV0Schema,
    "disclosure delta set payload",
  );
  const envelope = { disclosureDeltaSetHash: hashJson(payload), payload };
  return verifyDisclosureDeltaSetEnvelopeV0(
    envelope,
    candidateSetCandidate,
    evidenceSetCandidate,
    expectedCandidateFactSetHash,
    expectedEvidenceSetHash,
  );
}

export function verifyDisclosureDeltaSetEnvelopeV0(
  candidate: unknown,
  candidateSetCandidate: unknown,
  evidenceSetCandidate: unknown,
  expectedCandidateFactSetHash: Sha256,
  expectedEvidenceSetHash: Sha256,
): ValidationImmutable<DisclosureDeltaSetEnvelopeV0> {
  const candidateSet = verifyCandidateFactSetEnvelope(
    candidateSetCandidate,
    expectedCandidateFactSetHash,
  );
  const evidenceSet = verifyEvidenceSetEnvelope(evidenceSetCandidate, expectedEvidenceSetHash);
  const envelope = parseExact(
    candidate,
    DisclosureDeltaSetEnvelopeV0Schema,
    "disclosure delta set envelope",
  );
  if (envelope.disclosureDeltaSetHash !== hashJson(envelope.payload)) {
    fail("DELTA_ATTESTATION_STALE", "Disclosure delta-set hash is stale");
  }
  if (
    envelope.payload.candidateFactSetHash !== candidateSet.candidateFactSetHash ||
    envelope.payload.evidenceSetHash !== evidenceSet.evidenceSetHash
  ) {
    fail("DELTA_ATTESTATION_STALE", "Disclosure delta set does not bind the pinned candidate/evidence sets");
  }
  verifyDisclosureDeltaCoverage(envelope.payload, candidateSet, evidenceSet);
  return deepFreeze(envelope);
}

export interface DisclosureDeltaAttestationAuthorityV0 {
  readonly validationAttestation: ValidationAttestation;
  readonly validationAuthority: ValidationAttestationAuthorityV0;
  readonly deltaSet: DisclosureDeltaSetEnvelopeV0;
  readonly candidateSet: DisclosureCandidateFactSetEnvelopeV0;
  readonly evidenceSet: DisclosureEvidenceSetEnvelopeV0;
  readonly expectedCandidateFactSetHash: Sha256;
  readonly expectedEvidenceSetHash: Sha256;
  readonly executionContextId: Sha256;
  readonly expectedExtractorVersion: string;
  readonly expectedDisclosureReducerVersion: string;
}

export function buildDisclosureDeltaAttestationV0(
  authorityCandidate: DisclosureDeltaAttestationAuthorityV0,
): ValidationImmutable<DisclosureDeltaAttestationV0> {
  const authority = JSON.parse(
    canonicalInput(authorityCandidate, "disclosure delta attestation authority"),
  ) as DisclosureDeltaAttestationAuthorityV0;
  const validation = verifyValidationAttestationV0(
    authority.validationAttestation,
    authority.validationAuthority,
  );
  const deltaSet = verifyDisclosureDeltaSetEnvelopeV0(
    authority.deltaSet,
    authority.candidateSet,
    authority.evidenceSet,
    authority.expectedCandidateFactSetHash,
    authority.expectedEvidenceSetHash,
  );
  const candidate = {
    artifactId: validation.artifactId,
    draftContentHash: validation.draftContentHash,
    executionContextId: authority.executionContextId,
    validationAttestationId: validation.attestationId,
    disclosureDeltaSetHash: deltaSet.disclosureDeltaSetHash,
    extractorVersion: authority.expectedExtractorVersion,
    disclosureReducerVersion: authority.expectedDisclosureReducerVersion,
  };
  return verifyDisclosureDeltaAttestationV0(candidate, authority);
}

export function verifyDisclosureDeltaAttestationV0(
  candidate: unknown,
  authorityCandidate: DisclosureDeltaAttestationAuthorityV0,
): ValidationImmutable<DisclosureDeltaAttestationV0> {
  const authority = JSON.parse(
    canonicalInput(authorityCandidate, "disclosure delta attestation authority"),
  ) as DisclosureDeltaAttestationAuthorityV0;
  const attestation = parseExact(
    candidate,
    DisclosureDeltaAttestationV0Schema,
    "disclosure delta attestation",
  );
  const validation = verifyValidationAttestationV0(
    authority.validationAttestation,
    authority.validationAuthority,
  );
  const deltaSet = verifyDisclosureDeltaSetEnvelopeV0(
    authority.deltaSet,
    authority.candidateSet,
    authority.evidenceSet,
    authority.expectedCandidateFactSetHash,
    authority.expectedEvidenceSetHash,
  );
  const context = verifyValidationContextEnvelopeV0(
    authority.validationAuthority.validationContext,
    authority.validationAuthority.supportRegistry,
    authority.validationAuthority.expectedSupportRegistryHash,
    authority.validationAuthority.eventOrderAuthority,
    authority.validationAuthority.expectedEventOrderRevision,
  );
  if (validation.blockingViolationCount !== 0) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Blocking validation results cannot authorize disclosure commit");
  }
  verifyDisclosureValidationCoverage(context.payload, authority.candidateSet, deltaSet);
  if (
    attestation.artifactId !== validation.artifactId ||
    attestation.draftContentHash !== validation.draftContentHash ||
    attestation.executionContextId !== authority.executionContextId ||
    attestation.executionContextId !== validation.executionContextId ||
    attestation.validationAttestationId !== validation.attestationId ||
    attestation.disclosureDeltaSetHash !== deltaSet.disclosureDeltaSetHash ||
    deltaSet.payload.artifactId !== validation.artifactId ||
    deltaSet.payload.draftContentHash !== validation.draftContentHash ||
    attestation.extractorVersion !== authority.expectedExtractorVersion ||
    attestation.disclosureReducerVersion !== authority.expectedDisclosureReducerVersion
  ) {
    fail("DELTA_ATTESTATION_STALE", "Disclosure delta attestation identity or version drifted");
  }
  return deepFreeze(attestation);
}
