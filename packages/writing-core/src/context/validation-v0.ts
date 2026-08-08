import {
  BoundDraftIdentitySchema,
  DisclosureCandidateFactSetEnvelopeV0Schema,
  DisclosureCandidateFactSetPayloadV0Schema,
  DisclosureDeltaAttestationV0Schema,
  DisclosureDeltaSetEnvelopeV0Schema,
  DisclosureDeltaSetPayloadV0Schema,
  DisclosureEvidenceSetEnvelopeV0Schema,
  DisclosureEvidenceSetPayloadV0Schema,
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

const MAX_CANONICAL_NODES = 50_000;
const MAX_CONTAINER_WIDTH = 10_000;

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
        typeof value === "string" ||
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
    "factId" in atom
      ? JSON.stringify(["FACT", atom.factId, atom.editorialRevision])
      : JSON.stringify(["RULE", atom.ruleId, atom.editorialRevision]),
  );
  assertUnique(factKeys, "INCOMPLETE_CONTEXT_CONTRACT", "canonical atom identities");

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
  const safeHintIds = new Set(context.safeHints.map((hint) => hint.hintId));
  for (const obligation of context.claimValidationObligations) {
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
  for (const binding of context.ruleEvaluationBindings) {
    if (!sameCanonical(binding.eventOrderSnapshotRevision, context.eventOrderSnapshotRevision)) {
      fail("STALE_CONTEXT", "Rule binding uses a different event-order revision");
    }
  }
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
): ValidationImmutable<ValidationContextEnvelopeV0> {
  const payload = parseExact(
    payloadCandidate,
    ValidationContextPayloadSchema,
    "validation context payload",
  );
  const envelope = { validationSubjectHash: hashJson(payload), payload };
  return verifyValidationContextEnvelopeV0(envelope, registryCandidate, expectedRegistryHash);
}

export function verifyValidationContextEnvelopeV0(
  candidate: unknown,
  registryCandidate: unknown,
  expectedRegistryHash: Sha256,
): ValidationImmutable<ValidationContextEnvelopeV0> {
  const registry = verifySupportRegistry(registryCandidate, expectedRegistryHash);
  const envelope = parseExact(
    candidate,
    ValidationContextEnvelopeV0Schema,
    "validation context envelope",
  );
  if (envelope.validationSubjectHash !== hashJson(envelope.payload)) {
    fail("CONTEXT_HASH_MISMATCH", "Validation subject hash does not bind the full context payload");
  }
  validateContextCompleteness(envelope.payload, registry);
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
  const context = verifyValidationContextEnvelopeV0(
    authorityCandidate.validationContext,
    authorityCandidate.supportRegistry,
    authorityCandidate.expectedSupportRegistryHash,
  );
  const plan = verifyValidationPlanEnvelopeV0(authorityCandidate.validationPlan, context);
  const boundDraftIdentity = parseExact(
    authorityCandidate.boundDraftIdentity,
    BoundDraftIdentitySchema,
    "bound draft identity",
  );
  if (
    authorityCandidate.expectedValidationPolicyVersion.length === 0 ||
    authorityCandidate.expectedValidationPolicyVersion !==
      authorityCandidate.expectedValidationPolicyVersion.trim()
  ) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", "Validation policy version must be externally pinned");
  }
  const completions = authorityCandidate.completions.map((completion) =>
    parseExact(completion, ValidatorCompletionSchema, "validator completion"),
  );
  const results = authorityCandidate.results.map(verifyValidatorResultEnvelope);
  if (
    completions.length !== plan.payload.requiredValidators.length ||
    new Set(completions.map((item) => item.validatorId)).size !== completions.length
  ) {
    fail(
      "VALIDATION_PLAN_INCOMPLETE",
      "Every required validator must have exactly one completion",
    );
  }
  const requiredById = new Map(
    plan.payload.requiredValidators.map((item) => [item.validatorId, item]),
  );
  for (const completion of completions) {
    const required = requiredById.get(completion.validatorId);
    if (required === undefined) {
      fail("VALIDATION_PLAN_INCOMPLETE", "Completion set contains an extra validator");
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
  if (
    results.length !== completions.length ||
    new Set(results.map((item) => item.payload.validatorId)).size !== results.length
  ) {
    fail("VALIDATION_PLAN_INCOMPLETE", "Every completion must have exactly one result payload");
  }
  const completionById = new Map(completions.map((item) => [item.validatorId, item]));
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
        authorityCandidate.supportRegistry,
        authorityCandidate.expectedSupportRegistryHash,
      ),
      expectedSupportRegistryHash: authorityCandidate.expectedSupportRegistryHash,
      validationPlan: plan,
      boundDraftIdentity,
      completions: sortedCompletions,
      results: sortedResults,
      expectedValidationPolicyVersion: authorityCandidate.expectedValidationPolicyVersion,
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
  authority: DisclosureDeltaAttestationAuthorityV0,
): ValidationImmutable<DisclosureDeltaAttestationV0> {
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
  authority: DisclosureDeltaAttestationAuthorityV0,
): ValidationImmutable<DisclosureDeltaAttestationV0> {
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
  if (validation.blockingViolationCount !== 0) {
    fail("VALIDATOR_COMPLETION_MISMATCH", "Blocking validation results cannot authorize disclosure commit");
  }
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
