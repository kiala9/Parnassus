import {
  AgentBundleEnvelopeSchema,
  AgentBundlePayloadSchema,
  AgentBundleProjectionAuditSnapshotV0Schema,
  AgentContextKeySchema,
  AgentInvocationPayloadSchema,
  AuditIssueSetEnvelopeSchema,
  AuditIssueSetPayloadSchema,
  FormalAuditIssueSetEnvelopeV1Schema,
  FormalAuditIssueSetPayloadV1Schema,
  AuditorBoundDraftInputSchema,
  AuditorProjectedTextSchema,
  BoundDraftIdentitySchema,
  ProseGeneratorBoundDraftInputSchema,
  ProseGeneratorProjectedTextSchema,
  ReviserTaskSetEnvelopeSchema,
  ReviserTaskSetPayloadSchema,
  Sha256Schema,
  auditModelVisibleLeavesV0,
  validateAgentMachineTokensV0,
  type AgentBundleEnvelope,
  type AgentBundlePayload,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentContextKey,
  type AgentInvocationPayload,
  type AgentMachineTokenField,
  type AuditIssueSetEnvelope,
  type AuditIssueSetPayload,
  type FormalAuditIssueSetEnvelopeV1,
  type FormalAuditIssueSetPayloadV1,
  type BoundDraftIdentity,
  type BoundDraftInput,
  type ProjectionAudience,
  type ProjectedText,
  type ReviserTaskSetEnvelope,
  type ReviserTaskSetPayload,
  type Sha256,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import { z } from "zod";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";
import { invocationAuthorityHashV0 } from "./invocation-authority-hash-v0.js";

export class AgentBundleV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "AgentBundleV0Error";
    this.code = code;
  }
}

export interface BuiltAgentInvocationV0 {
  readonly invocationHash: Sha256;
  readonly authorityHash: Sha256;
  readonly bundleHash: Sha256;
  readonly agentContextId: Sha256;
  readonly executionContextId: Sha256;
  readonly payload: AgentInvocationPayload;
}

export interface WriterBundleAuthorityV0 {
  readonly targetAgent: "WRITER";
}

export interface DraftProducerBindingV0 {
  readonly sourceEnvelope: unknown;
  readonly sourceAgentContextKey: unknown;
  readonly sourceInvocation: unknown;
  readonly sourceBundleAuthority: AgentBundleAuthorityV0;
  readonly expectedProducerContextIssuanceHash: Sha256;
}

export interface AuditorBundleAuthorityV0 {
  readonly targetAgent: "AUDITOR";
  readonly auditedDraftProducer: DraftProducerBindingV0;
}

export interface AuditIssueSetAuthorityV0 {
  readonly auditorEnvelope: unknown;
  readonly auditorAgentContextKey: unknown;
  readonly auditorInvocation: unknown;
  readonly auditorBundleAuthority: AuditorBundleAuthorityV0;
  readonly auditorInvocationIssuanceHash: Sha256;
}

export interface FormalAuditIssueSetAuthorityV1 {
  readonly auditorEnvelope: unknown;
  readonly auditorAgentContextKey: unknown;
  readonly auditorInvocation: unknown;
  readonly auditorBundleAuthority: AuditorBundleAuthorityV0;
  readonly auditorInvocationIssuanceHash: Sha256;
}

export interface ReviserTaskSetAuthorityV0 {
  readonly targetDraft: unknown;
  readonly targetDraftProducer: DraftProducerBindingV0;
  readonly sourceIssueSet: unknown;
  readonly sourceIssueSetAuthority: AuditIssueSetAuthorityV0 | FormalAuditIssueSetAuthorityV1;
}

export interface ReviserBundleAuthorityV0 extends ReviserTaskSetAuthorityV0 {
  readonly targetAgent: "REVISER";
}

export type AgentBundleAuthorityV0 =
  | WriterBundleAuthorityV0
  | AuditorBundleAuthorityV0
  | ReviserBundleAuthorityV0;

const MAX_SAFE_ENTRIES = 50_000;
const MAX_CONTAINER_WIDTH = 10_000;
const MAX_AUTHORITY_DEPTH = 64;

function fail(code: WriterContextErrorCode, message: string): never {
  throw new AgentBundleV0Error(code, message);
}

function isSafePlainData(input: unknown, requireFrozen: boolean): boolean {
  type Frame = { value: unknown; exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let entries = 0;
  try {
    while (stack.length > 0) {
      const { value, exit } = stack.pop()!;
      if (exit) {
        active.delete(value as object);
        continue;
      }
      entries += 1;
      if (entries > MAX_SAFE_ENTRIES) return false;
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
      ) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      active.add(value);
      if (requireFrozen && !Object.isFrozen(value)) return false;
      const prototype = Object.getPrototypeOf(value);
      if (
        prototype !== Object.prototype &&
        prototype !== null &&
        prototype !== Array.prototype
      ) return false;
      if (Array.isArray(value) && prototype !== Array.prototype) return false;
      if (Array.isArray(value)) {
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (
          length === undefined ||
          !("value" in length) ||
          !Number.isInteger(length.value) ||
          length.value < 0 ||
          length.value > MAX_CONTAINER_WIDTH
        ) return false;
      }
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_CONTAINER_WIDTH + (Array.isArray(value) ? 1 : 0)) return false;
      if (entries + keys.length > MAX_SAFE_ENTRIES) return false;
      if (Array.isArray(value)) {
        const length = Object.getOwnPropertyDescriptor(value, "length")!;
        if (keys.length !== (length as PropertyDescriptor & { value: number }).value + 1) return false;
      }
      stack.push({ value, exit: true });
      for (const key of keys) {
        if (Array.isArray(value) && key === "length") continue;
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

function deepFreeze<T>(value: T): Readonly<T> {
  const stack: object[] = [];
  if (value !== null && typeof value === "object") stack.push(value);
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === "object") stack.push(child);
    }
    Object.freeze(current);
  }
  return value;
}

function canonicalInput(
  input: unknown,
  label: string,
  invalidCode: WriterContextErrorCode = "INCOMPLETE_CONTEXT_CONTRACT",
): string {
  if (!isSafePlainData(input, false)) {
    return fail(
      invalidCode,
      `${label} must be finite, acyclic canonical plain JSON data`,
    );
  }
  try {
    return canonicalJsonStringify(input as JsonValue);
  } catch {
    return fail(
      invalidCode,
      `${label} must be finite, acyclic canonical plain JSON data`,
    );
  }
}

function hashJson(value: unknown): Sha256 {
  return sha256CanonicalJson(value as JsonValue);
}

function parseCanonical<T>(
  input: unknown,
  schema: z.ZodType<T>,
  label: string,
  invalidCode: WriterContextErrorCode = "INCOMPLETE_CONTEXT_CONTRACT",
): T {
  const rawCanonical = canonicalInput(input, label, invalidCode);
  let parsed: ReturnType<typeof schema.safeParse>;
  try {
    parsed = schema.safeParse(input);
  } catch {
    return fail(invalidCode, `${label} could not be safely parsed`);
  }
  if (!parsed.success) {
    return fail(invalidCode, `${label} schema is invalid`);
  }
  const parsedCanonical = canonicalInput(parsed.data, `${label} parsed value`, invalidCode);
  if (parsedCanonical !== rawCanonical) {
    return fail(
      invalidCode,
      `${label} is not in exact canonical schema form and would require repair`,
    );
  }
  return parsed.data;
}

function parseAuditSnapshot(
  input: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): AgentBundleProjectionAuditSnapshotV0 {
  const expectedAuthorityHash = parseCanonical(
    expectedMachineTokenAuthorityHash,
    Sha256Schema,
    "expected machine-token authority hash",
  );
  if (!isSafePlainData(input, true)) {
    return fail(
      "PROJECTION_PERIMETER_VIOLATION",
      "Projection audit snapshot must be deeply frozen plain data",
    );
  }
  const snapshot = parseCanonical(
    input,
    AgentBundleProjectionAuditSnapshotV0Schema,
    "projection audit snapshot",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (hashJson(snapshot.machineTokenAuthority.tokensByField) !== snapshot.machineTokenAuthority.authorityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Machine-token authority hash mismatch");
  }
  if (snapshot.machineTokenAuthority.authorityHash !== expectedAuthorityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Machine-token authority does not match the externally pinned hash");
  }
  for (const token of snapshot.registeredDerivationIds) {
    requireTrustedMachineToken(snapshot, "derivationId", token, "registered derivation ID");
  }
  for (const token of snapshot.registeredSourceSpanIds) {
    requireTrustedMachineToken(snapshot, "sourceSpanId", token, "registered source-span ID");
  }
  return snapshot;
}

function requireTrustedMachineToken(
  snapshot: AgentBundleProjectionAuditSnapshotV0,
  field: AgentMachineTokenField,
  token: string,
  label: string,
): void {
  if (!snapshot.machineTokenAuthority.tokensByField[field].includes(token)) {
    fail("PROJECTION_PERIMETER_VIOLATION", `${label} is not registered by the machine-token authority`);
  }
}

function verifyTrustedMachineTokens(
  value: unknown,
  snapshot: AgentBundleProjectionAuditSnapshotV0,
  label: string,
): void {
  if (!validateAgentMachineTokensV0(value, snapshot.machineTokenAuthority.tokensByField)) {
    fail("PROJECTION_PERIMETER_VIOLATION", `${label} contains an unregistered machine token`);
  }
}

function projectionLeaves<A extends ProjectionAudience>(projection: {
  modelPayload: {
    entityLabel: ProjectedText<A>;
    predicate: ProjectedText<A>;
    value?: ProjectedText<A> | undefined;
    instruction: ProjectedText<A>;
  };
  knowledgeByScope: Array<{ believedValue?: ProjectedText<A> | undefined }>;
  forbiddenClaims?: ProjectedText<A>[] | undefined;
}): ProjectedText<A>[] {
  const leaves = [
    projection.modelPayload.entityLabel,
    projection.modelPayload.predicate,
    projection.modelPayload.instruction,
  ];
  if (projection.modelPayload.value !== undefined) leaves.push(projection.modelPayload.value);
  for (const knowledge of projection.knowledgeByScope) {
    if (knowledge.believedValue !== undefined) leaves.push(knowledge.believedValue);
  }
  leaves.push(...(projection.forbiddenClaims ?? []));
  return leaves;
}

function proseContextLeaves(
  context: Extract<AgentBundlePayload, { targetAgent: "WRITER" }>["payload"],
): ProjectedText<"PROSE_GENERATOR">[] {
  const leaves: ProjectedText<"PROSE_GENERATOR">[] = [
    context.chapter.writerObjective,
    context.chapter.focalization.instruction,
    ...context.chapter.writerBeats.map((beat) => beat.instruction),
    ...context.forbiddenSurfaceClaims,
    ...context.continuity.stateAtoms.map((atom) => atom.renderedText),
    ...context.proseAnchors.map((anchor) => anchor.text),
    ...context.styleRules,
    ...context.optionalEnrichment.map((reference) => reference.text),
  ];
  for (const projection of [
    ...context.canonicalConstraints,
    ...context.allowedToState,
    ...context.hintOnly,
  ]) {
    leaves.push(...projectionLeaves(projection));
  }
  return leaves;
}

function auditLeaves<A extends ProjectionAudience>(
  leaves: readonly ProjectedText<A>[],
  audience: A,
  snapshot: AgentBundleProjectionAuditSnapshotV0,
  label: string,
): void {
  for (let index = 0; index < leaves.length; index += 1) {
    const result = auditModelVisibleLeavesV0(leaves[index], {
      targetAudience: audience,
      projectionPolicyHash: snapshot.projectionPolicyHash,
      registeredDerivationIds: snapshot.registeredDerivationIds,
      registeredSourceSpanIds: snapshot.registeredSourceSpanIds,
      machineOnlyPaths: {},
    });
    if (!result.valid) {
      fail(
        "PROJECTION_PERIMETER_VIOLATION",
        `${label} projected text leaf ${index} failed the fixed-schema perimeter audit`,
      );
    }
  }
}

function verifyBoundDraftHashes<A extends ProjectionAudience>(draft: BoundDraftInput<A>): void {
  const identityHash = boundDraftIdentityHashV0(draft.identity);
  if (identityHash !== draft.identityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Bound draft identity hash mismatch");
  }
  if (sha256Utf8(draft.content.text) !== draft.identity.draftContentHash) {
    fail("CONTEXT_HASH_MISMATCH", "Bound draft content UTF-8 hash mismatch");
  }
}

function boundDraftSchema<A extends ProjectionAudience>(audience: A): z.ZodType<BoundDraftInput<A>> {
  if (audience === "PROSE_GENERATOR") {
    return ProseGeneratorBoundDraftInputSchema as unknown as z.ZodType<BoundDraftInput<A>>;
  }
  if (audience === "AUDITOR") {
    return AuditorBoundDraftInputSchema as unknown as z.ZodType<BoundDraftInput<A>>;
  }
  return fail("PROJECTION_PERIMETER_VIOLATION", "Unsupported bound draft audience");
}

function projectedTextSchema<A extends ProjectionAudience>(
  audience: A,
): z.ZodType<ProjectedText<A>> {
  if (audience === "PROSE_GENERATOR") {
    return ProseGeneratorProjectedTextSchema as unknown as z.ZodType<ProjectedText<A>>;
  }
  if (audience === "AUDITOR") {
    return AuditorProjectedTextSchema as unknown as z.ZodType<ProjectedText<A>>;
  }
  return fail("PROJECTION_PERIMETER_VIOLATION", "Unsupported projected-text audience");
}

function auditBundlePayload(
  payload: AgentBundlePayload,
  snapshot: AgentBundleProjectionAuditSnapshotV0,
): void {
  if (payload.targetAgent === "WRITER") {
    verifyTrustedMachineTokens(payload, snapshot, "Writer bundle payload");
  } else if (payload.targetAgent === "AUDITOR") {
    // The bound draft identity is a runtime-produced, hash-bearing authority;
    // it cannot be pre-registered before Writer bytes exist. Its projected
    // leaf and producer graph are verified separately below/at the edge.
    verifyTrustedMachineTokens({
      targetAgent: payload.targetAgent,
      payload: {
        schemaVersion: payload.payload.schemaVersion,
        proseContext: payload.payload.proseContext,
        auditOnlyProjections: payload.payload.auditOnlyProjections,
      },
    }, snapshot, "Auditor bundle static payload");
  } else {
    // Same boundary for the dynamic target-draft and task-set hashes. The
    // exact task IDs/templates and every PROSE leaf remain registry checked by
    // verifyReviserTaskSetEnvelopeV0 and auditLeaves.
    verifyTrustedMachineTokens({
      targetAgent: payload.targetAgent,
      payload: {
        schemaVersion: payload.payload.schemaVersion,
        proseContext: payload.payload.proseContext,
      },
    }, snapshot, "Reviser bundle static payload");
  }
  const proseContext = payload.targetAgent === "WRITER"
    ? payload.payload
    : payload.payload.proseContext;
  if (proseContext.projectionPolicyHash !== snapshot.projectionPolicyHash) {
    fail("PROJECTION_PERIMETER_VIOLATION", "Bundle projection policy hash mismatch");
  }
  auditLeaves(proseContextLeaves(proseContext), "PROSE_GENERATOR", snapshot, "prose context");

  if (payload.targetAgent === "REVISER") {
    const inner = payload.payload;
    auditLeaves(
      [inner.targetDraft.content, ...inner.taskSet.payload.tasks.map((task) => task.instruction)],
      "PROSE_GENERATOR",
      snapshot,
      "reviser",
    );
  } else if (payload.targetAgent === "AUDITOR") {
    const inner = payload.payload;
    auditLeaves([inner.auditedDraft.content], "AUDITOR", snapshot, "audited draft");
    auditLeaves(
      inner.auditOnlyProjections.flatMap((projection) => projectionLeaves(projection)),
      "AUDITOR",
      snapshot,
      "audit-only projection",
    );
  }
}

export function boundDraftIdentityHashV0(identityCandidate: unknown): Sha256 {
  const identity = parseCanonical(
    identityCandidate,
    BoundDraftIdentitySchema,
    "bound draft identity",
  );
  return hashJson(identity);
}

export function agentContextIdV0(keyCandidate: unknown): Sha256 {
  const key = parseCanonical(keyCandidate, AgentContextKeySchema, "agent context key");
  return hashJson(key);
}

const BuiltAgentInvocationSchema = z
  .object({
    invocationHash: Sha256Schema,
    authorityHash: Sha256Schema,
    bundleHash: Sha256Schema,
    agentContextId: Sha256Schema,
    executionContextId: Sha256Schema,
    payload: AgentInvocationPayloadSchema,
  })
  .strict();

function requireAuthorityDepth(depth: number): void {
  if (depth > MAX_AUTHORITY_DEPTH) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", "Agent authority graph exceeds the bounded depth");
  }
}

function exactCanonicalEqual(left: unknown, right: unknown, label: string): boolean {
  return canonicalInput(left, `${label} left`) === canonicalInput(right, `${label} right`);
}

function authorityRecord<T>(candidate: T, label: string): T {
  canonicalInput(candidate, label);
  return candidate;
}

function verifyDraftProducerBindingInternal(
  bindingCandidate: DraftProducerBindingV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): {
  envelope: Readonly<AgentBundleEnvelope>;
  key: AgentContextKey;
  invocation: Readonly<BuiltAgentInvocationV0>;
} {
  requireAuthorityDepth(depth);
  const binding = authorityRecord(bindingCandidate, "draft producer binding");
  const key = parseCanonical(binding.sourceAgentContextKey, AgentContextKeySchema, "producer agent context key");
  if (key.targetAgent !== "WRITER" && key.targetAgent !== "REVISER") {
    fail("CONTRACT_EDGE_MISMATCH", "Only Writer or Reviser may produce a bound draft");
  }
  const envelope = verifyAgentBundleEnvelopeInternal(
    binding.sourceEnvelope,
    key,
    snapshotCandidate,
    binding.sourceBundleAuthority,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const built = parseCanonical(
    binding.sourceInvocation,
    BuiltAgentInvocationSchema,
    "producer invocation",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const invocation = verifyAgentInvocationInternal(
    built,
    envelope,
    key,
    snapshotCandidate,
    binding.sourceBundleAuthority,
    binding.expectedProducerContextIssuanceHash,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  return { envelope, key, invocation };
}

function verifyBoundDraftAuthority<A extends ProjectionAudience>(
  draft: BoundDraftInput<A>,
  producerBinding: DraftProducerBindingV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): void {
  verifyBoundDraftHashes(draft);
  const snapshot = parseAuditSnapshot(snapshotCandidate, expectedMachineTokenAuthorityHash);
  // Runtime-produced draft identities contain content/provenance hashes and a
  // code-derived artifact ID that cannot exist in the pre-draft token registry.
  // The ProjectedText leaf remains fully registry-checked below; identity
  // authority comes from its self-hash plus the verified producer invocation.
  if (draft.content.projectionPolicyHash !== snapshot.projectionPolicyHash) {
    fail("PROJECTION_PERIMETER_VIOLATION", "Bound draft projection policy hash mismatch");
  }
  auditLeaves([draft.content], draft.content.targetAudience, snapshot, "bound draft");
  const producer = verifyDraftProducerBindingInternal(
    producerBinding,
    snapshotCandidate,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const identity = draft.identity;
  if (
    identity.sourceBundleHash !== producer.envelope.bundleHash ||
    identity.sourceAgentContextId !== producer.envelope.agentContextId ||
    identity.producerContextHash !== producerBinding.expectedProducerContextIssuanceHash ||
    identity.executionContextId !== producer.envelope.executionContextId ||
    producer.key.executionContextId !== identity.executionContextId
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Bound draft provenance does not match its verified producer");
  }
  if (
    producer.key.targetAgent === "REVISER" &&
    producer.envelope.payload.targetAgent !== "REVISER"
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Reviser draft must bind a verified Reviser producer");
  }
}

export function buildBoundDraftInputV0<A extends ProjectionAudience>(
  audience: A,
  identityCandidate: unknown,
  contentCandidate: unknown,
  producerBinding: DraftProducerBindingV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<BoundDraftInput<A>> {
  const identity = parseCanonical(identityCandidate, BoundDraftIdentitySchema, "bound draft identity");
  const content = parseCanonical(
    contentCandidate,
    projectedTextSchema(audience),
    "bound draft projected content",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const draft = parseCanonical(
    { identityHash: boundDraftIdentityHashV0(identity), identity, content },
    boundDraftSchema(audience),
    "bound draft input",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  verifyBoundDraftAuthority(draft, producerBinding, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(draft) as Readonly<BoundDraftInput<A>>;
}

export function verifyBoundDraftInputV0<A extends ProjectionAudience>(
  audience: A,
  draftCandidate: unknown,
  producerBinding: DraftProducerBindingV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<BoundDraftInput<A>> {
  const draft = parseCanonical(
    draftCandidate,
    boundDraftSchema(audience),
    "bound draft input",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  verifyBoundDraftAuthority(draft, producerBinding, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(draft) as Readonly<BoundDraftInput<A>>;
}

function verifyAuditIssueSetAuthority(
  envelope: AuditIssueSetEnvelope,
  authorityCandidate: AuditIssueSetAuthorityV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): void {
  requireAuthorityDepth(depth);
  const authority = authorityRecord(authorityCandidate, "audit issue-set authority");
  const snapshot = parseAuditSnapshot(snapshotCandidate, expectedMachineTokenAuthorityHash);
  for (const issue of envelope.payload.issues) {
    requireTrustedMachineToken(snapshot, "issueId", issue.id, "audit issue ID");
  }
  const key = parseCanonical(
    authority.auditorAgentContextKey,
    AgentContextKeySchema,
    "auditor agent context key",
  );
  if (key.targetAgent !== "AUDITOR") {
    fail("CONTRACT_EDGE_MISMATCH", "Audit issue set must be authorized by an Auditor key");
  }
  const auditorEnvelope = verifyAgentBundleEnvelopeInternal(
    authority.auditorEnvelope,
    key,
    snapshotCandidate,
    authority.auditorBundleAuthority,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const built = parseCanonical(
    authority.auditorInvocation,
    BuiltAgentInvocationSchema,
    "auditor invocation",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const invocation = verifyAgentInvocationInternal(
    built,
    auditorEnvelope,
    key,
    snapshotCandidate,
    authority.auditorBundleAuthority,
    authority.auditorInvocationIssuanceHash,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  if (auditorEnvelope.payload.targetAgent !== "AUDITOR") {
    fail("CONTRACT_EDGE_MISMATCH", "Audit issue-set authority is not an Auditor bundle");
  }
  const payload = envelope.payload;
  if (
    payload.auditedDraftIdentityHash !== key.auditedDraftIdentityHash ||
    payload.auditedDraftIdentityHash !== auditorEnvelope.payload.payload.auditedDraft.identityHash ||
    payload.auditorAgentContextId !== auditorEnvelope.agentContextId ||
    payload.auditorInvocationHash !== invocation.invocationHash ||
    payload.auditorBundleHash !== auditorEnvelope.bundleHash
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Audit issue set does not match its verified Auditor authority");
  }
}

export function buildAuditIssueSetEnvelopeV0(
  payloadCandidate: unknown,
  authority: AuditIssueSetAuthorityV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<AuditIssueSetEnvelope> {
  const payload = parseCanonical(
    payloadCandidate,
    AuditIssueSetPayloadSchema,
    "audit issue-set payload",
  );
  const envelope = parseCanonical({
    issueSetHash: hashJson(payload),
    payload,
  }, AuditIssueSetEnvelopeSchema, "audit issue-set envelope");
  verifyAuditIssueSetAuthority(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<AuditIssueSetEnvelope>;
}

export function verifyAuditIssueSetEnvelopeV0(
  envelopeCandidate: unknown,
  authority: AuditIssueSetAuthorityV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<AuditIssueSetEnvelope> {
  const envelope = parseCanonical(
    envelopeCandidate,
    AuditIssueSetEnvelopeSchema,
    "audit issue-set envelope",
  );
  if (hashJson(envelope.payload) !== envelope.issueSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Audit issue-set hash mismatch");
  }
  verifyAuditIssueSetAuthority(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<AuditIssueSetEnvelope>;
}

function verifyFormalAuditIssueSetAuthorityV1(
  envelope: FormalAuditIssueSetEnvelopeV1,
  authorityCandidate: FormalAuditIssueSetAuthorityV1,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): void {
  requireAuthorityDepth(depth);
  const authority = authorityRecord(authorityCandidate, "formal audit issue-set authority");
  const snapshot = parseAuditSnapshot(snapshotCandidate, expectedMachineTokenAuthorityHash);
  const key = parseCanonical(authority.auditorAgentContextKey, AgentContextKeySchema, "auditor agent context key");
  if (key.targetAgent !== "AUDITOR") {
    fail("CONTRACT_EDGE_MISMATCH", "Formal audit issue set must be authorized by an Auditor key");
  }
  const auditorEnvelope = verifyAgentBundleEnvelopeInternal(
    authority.auditorEnvelope,
    key,
    snapshotCandidate,
    authority.auditorBundleAuthority,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const built = parseCanonical(
    authority.auditorInvocation,
    BuiltAgentInvocationSchema,
    "formal auditor invocation",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const invocation = verifyAgentInvocationInternal(
    built,
    auditorEnvelope,
    key,
    snapshotCandidate,
    authority.auditorBundleAuthority,
    authority.auditorInvocationIssuanceHash,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  if (auditorEnvelope.payload.targetAgent !== "AUDITOR") {
    fail("CONTRACT_EDGE_MISMATCH", "Formal issue-set authority is not an Auditor bundle");
  }
  const auditedDraft = auditorEnvelope.payload.payload.auditedDraft;
  const payload = envelope.payload;
  if (
    payload.auditedDraftIdentityHash !== key.auditedDraftIdentityHash ||
    payload.auditedDraftIdentityHash !== auditedDraft.identityHash ||
    payload.auditedDraftContentHash !== auditedDraft.identity.draftContentHash ||
    payload.executionContextId !== auditorEnvelope.executionContextId ||
    payload.writerProducerContextHash !== auditedDraft.identity.producerContextHash ||
    payload.auditorAgentContextId !== auditorEnvelope.agentContextId ||
    payload.auditorInvocationHash !== invocation.invocationHash ||
    payload.auditorBundleHash !== auditorEnvelope.bundleHash
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Formal audit issue set does not match its exact Auditor/draft authority");
  }
  const draftBytes = Buffer.from(auditedDraft.content.text, "utf8");
  for (const issue of payload.issues) {
    requireTrustedMachineToken(snapshot, "issueId", issue.id, "formal audit issue ID");
    auditLeaves([issue.auditDetail], "AUDITOR", snapshot, "formal audit issue detail");
    for (const evidence of issue.evidence) {
      requireTrustedMachineToken(snapshot, "evidenceSpanId", evidence.evidenceSpanId, "formal audit evidence span ID");
      if (evidence.endUtf8Byte > draftBytes.byteLength) {
        fail("CONTRACT_EDGE_MISMATCH", "Formal audit evidence span is outside the audited draft bytes");
      }
      const slice = draftBytes.subarray(evidence.startUtf8Byte, evidence.endUtf8Byte);
      const decoded = slice.toString("utf8");
      if (!Buffer.from(decoded, "utf8").equals(slice) || sha256Utf8(decoded) !== evidence.contentHash) {
        fail("CONTEXT_HASH_MISMATCH", "Formal audit evidence span hash/boundary does not match the audited draft");
      }
    }
  }
}

export function buildFormalAuditIssueSetEnvelopeV1(
  payloadCandidate: unknown,
  authority: FormalAuditIssueSetAuthorityV1,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<FormalAuditIssueSetEnvelopeV1> {
  const payload = parseCanonical(
    payloadCandidate,
    FormalAuditIssueSetPayloadV1Schema,
    "formal audit issue-set payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const envelope = parseCanonical({
    schemaVersion: "formal-audit-issue-set-envelope-v1",
    issueSetHash: hashJson(payload),
    payload,
  }, FormalAuditIssueSetEnvelopeV1Schema, "formal audit issue-set envelope", "PROJECTION_PERIMETER_VIOLATION");
  verifyFormalAuditIssueSetAuthorityV1(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<FormalAuditIssueSetEnvelopeV1>;
}

export function verifyFormalAuditIssueSetEnvelopeV1(
  envelopeCandidate: unknown,
  authority: FormalAuditIssueSetAuthorityV1,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<FormalAuditIssueSetEnvelopeV1> {
  const envelope = parseCanonical(
    envelopeCandidate,
    FormalAuditIssueSetEnvelopeV1Schema,
    "formal audit issue-set envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (hashJson(envelope.payload) !== envelope.issueSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Formal audit issue-set hash mismatch");
  }
  verifyFormalAuditIssueSetAuthorityV1(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<FormalAuditIssueSetEnvelopeV1>;
}

function verifyReviserTaskSetAuthority(
  envelope: ReviserTaskSetEnvelope,
  authorityCandidate: ReviserTaskSetAuthorityV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): void {
  requireAuthorityDepth(depth);
  const authority = authorityRecord(authorityCandidate, "reviser task-set authority");
  const snapshot = parseAuditSnapshot(snapshotCandidate, expectedMachineTokenAuthorityHash);
  verifyTrustedMachineTokens(envelope.payload, snapshot, "reviser task-set payload");
  const targetDraft = verifyBoundDraftInputInternal(
    "PROSE_GENERATOR",
    authority.targetDraft,
    authority.targetDraftProducer,
    snapshotCandidate,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const formalIssueParse = FormalAuditIssueSetEnvelopeV1Schema.safeParse(authority.sourceIssueSet);
  const issueSet = formalIssueParse.success
    ? verifyFormalAuditIssueSetEnvelopeInternalV1(
        authority.sourceIssueSet,
        authority.sourceIssueSetAuthority as FormalAuditIssueSetAuthorityV1,
        snapshotCandidate,
        expectedMachineTokenAuthorityHash,
        depth + 1,
      )
    : verifyAuditIssueSetEnvelopeInternal(
        authority.sourceIssueSet,
        authority.sourceIssueSetAuthority as AuditIssueSetAuthorityV0,
        snapshotCandidate,
        expectedMachineTokenAuthorityHash,
        depth + 1,
      );
  if (
    envelope.payload.sourceIssueSetHash !== issueSet.issueSetHash ||
    envelope.payload.targetDraftIdentityHash !== targetDraft.identityHash ||
    issueSet.payload.auditedDraftIdentityHash !== targetDraft.identityHash
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Reviser task set does not bind its issue set and target draft");
  }
  const issueIds = new Set(issueSet.payload.issues.map((issue) => issue.id));
  if (envelope.payload.tasks.some((task) => !issueIds.has(task.sourceIssueId))) {
    fail("CONTRACT_EDGE_MISMATCH", "Reviser task references an issue outside its source issue set");
  }
}

function verifyFormalAuditIssueSetEnvelopeInternalV1(
  envelopeCandidate: unknown,
  authority: FormalAuditIssueSetAuthorityV1,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): Readonly<FormalAuditIssueSetEnvelopeV1> {
  const envelope = parseCanonical(
    envelopeCandidate,
    FormalAuditIssueSetEnvelopeV1Schema,
    "formal audit issue-set envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (hashJson(envelope.payload) !== envelope.issueSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Formal audit issue-set hash mismatch");
  }
  verifyFormalAuditIssueSetAuthorityV1(envelope, authority, snapshotCandidate, expectedMachineTokenAuthorityHash, depth);
  return deepFreeze(envelope) as Readonly<FormalAuditIssueSetEnvelopeV1>;
}

function verifyAuditIssueSetEnvelopeInternal(
  envelopeCandidate: unknown,
  authority: AuditIssueSetAuthorityV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): Readonly<AuditIssueSetEnvelope> {
  const envelope = parseCanonical(envelopeCandidate, AuditIssueSetEnvelopeSchema, "audit issue-set envelope");
  if (hashJson(envelope.payload) !== envelope.issueSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Audit issue-set hash mismatch");
  }
  verifyAuditIssueSetAuthority(envelope, authority, snapshotCandidate, expectedMachineTokenAuthorityHash, depth);
  return deepFreeze(envelope) as Readonly<AuditIssueSetEnvelope>;
}

function verifyBoundDraftInputInternal<A extends ProjectionAudience>(
  audience: A,
  draftCandidate: unknown,
  producerBinding: DraftProducerBindingV0,
  snapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): Readonly<BoundDraftInput<A>> {
  const draft = parseCanonical(
    draftCandidate,
    boundDraftSchema(audience),
    "bound draft input",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  verifyBoundDraftAuthority(draft, producerBinding, snapshotCandidate, expectedMachineTokenAuthorityHash, depth);
  return deepFreeze(draft) as Readonly<BoundDraftInput<A>>;
}

export function buildReviserTaskSetEnvelopeV0(
  payloadCandidate: unknown,
  authority: ReviserTaskSetAuthorityV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<ReviserTaskSetEnvelope> {
  const payload = parseCanonical(
    payloadCandidate,
    ReviserTaskSetPayloadSchema,
    "reviser task-set payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const envelope = parseCanonical({
    taskSetHash: hashJson(payload),
    payload,
  }, ReviserTaskSetEnvelopeSchema, "reviser task-set envelope", "PROJECTION_PERIMETER_VIOLATION");
  verifyReviserTaskSetAuthority(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<ReviserTaskSetEnvelope>;
}

export function verifyReviserTaskSetEnvelopeV0(
  envelopeCandidate: unknown,
  authority: ReviserTaskSetAuthorityV0,
  auditSnapshotCandidate: unknown,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<ReviserTaskSetEnvelope> {
  const envelope = parseCanonical(
    envelopeCandidate,
    ReviserTaskSetEnvelopeSchema,
    "reviser task-set envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (hashJson(envelope.payload) !== envelope.taskSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Reviser task-set hash mismatch");
  }
  verifyReviserTaskSetAuthority(envelope, authority, auditSnapshotCandidate, expectedMachineTokenAuthorityHash, 0);
  return deepFreeze(envelope) as Readonly<ReviserTaskSetEnvelope>;
}

function assertBundleEdges(
  envelope: AgentBundleEnvelope,
  key: AgentContextKey,
  snapshotCandidate: unknown,
  authorityCandidate: AgentBundleAuthorityV0,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): void {
  requireAuthorityDepth(depth);
  const authority = authorityRecord(authorityCandidate, "agent bundle authority");
  if (
    envelope.targetAgent !== key.targetAgent ||
    envelope.payload.targetAgent !== key.targetAgent
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Agent target discriminants do not agree");
  }
  if (envelope.executionContextId !== key.executionContextId) {
    fail("CONTRACT_EDGE_MISMATCH", "Envelope execution context does not match its key");
  }
  if (envelope.agentContextId !== agentContextIdV0(key)) {
    fail("CONTEXT_HASH_MISMATCH", "Agent context ID does not match its key");
  }

  if (key.targetAgent !== authority.targetAgent) {
    fail("CONTRACT_EDGE_MISMATCH", "Bundle authority target does not match the agent key");
  }
  if (key.targetAgent === "AUDITOR" && envelope.payload.targetAgent === "AUDITOR" && authority.targetAgent === "AUDITOR") {
    const draft = envelope.payload.payload.auditedDraft;
    verifyBoundDraftAuthority(
      draft,
      authority.auditedDraftProducer,
      snapshotCandidate,
      expectedMachineTokenAuthorityHash,
      depth + 1,
    );
    if (draft.identityHash !== key.auditedDraftIdentityHash) {
      fail("CONTRACT_EDGE_MISMATCH", "Auditor key does not bind the audited draft");
    }
  } else if (key.targetAgent === "REVISER" && envelope.payload.targetAgent === "REVISER" && authority.targetAgent === "REVISER") {
    const { targetDraft, taskSet } = envelope.payload.payload;
    if (!exactCanonicalEqual(targetDraft, authority.targetDraft, "reviser authority target draft")) {
      fail("CONTRACT_EDGE_MISMATCH", "Reviser authority target draft differs from its bundle");
    }
    verifyBoundDraftAuthority(
      targetDraft,
      authority.targetDraftProducer,
      snapshotCandidate,
      expectedMachineTokenAuthorityHash,
      depth + 1,
    );
    verifyReviserTaskSetAuthority(
      taskSet,
      authority,
      snapshotCandidate,
      expectedMachineTokenAuthorityHash,
      depth + 1,
    );
    if (
      targetDraft.identityHash !== key.targetDraftIdentityHash ||
      taskSet.taskSetHash !== key.taskSetHash ||
      taskSet.payload.targetDraftIdentityHash !== targetDraft.identityHash
    ) {
      fail("CONTRACT_EDGE_MISMATCH", "Reviser key, draft, and task set do not agree");
    }
  }
}

function verifyAgentBundleEnvelopeInternal(
  envelopeCandidate: unknown,
  keyCandidate: unknown,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): Readonly<AgentBundleEnvelope> {
  requireAuthorityDepth(depth);
  const envelope = parseCanonical(
    envelopeCandidate,
    AgentBundleEnvelopeSchema,
    "agent bundle envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const key = parseCanonical(keyCandidate, AgentContextKeySchema, "agent context key");
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate, expectedMachineTokenAuthorityHash);
  requireTrustedMachineToken(snapshot, "bundleId", envelope.bundleId, "bundle ID");
  if (hashJson(envelope.payload) !== envelope.bundleHash) {
    fail("CONTEXT_HASH_MISMATCH", "Agent bundle hash mismatch");
  }
  auditBundlePayload(envelope.payload, snapshot);
  assertBundleEdges(
    envelope,
    key,
    auditSnapshotCandidate,
    authority,
    expectedMachineTokenAuthorityHash,
    depth,
  );
  return deepFreeze(envelope) as Readonly<AgentBundleEnvelope>;
}

export function buildAgentBundleEnvelopeV0(
  bundleId: string,
  keyCandidate: unknown,
  payloadCandidate: unknown,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<AgentBundleEnvelope> {
  const key = parseCanonical(keyCandidate, AgentContextKeySchema, "agent context key");
  const payload = parseCanonical(
    payloadCandidate,
    AgentBundlePayloadSchema,
    "agent bundle payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (key.targetAgent !== payload.targetAgent) {
    fail("CONTRACT_EDGE_MISMATCH", "Agent key and payload targetAgent do not agree");
  }
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate, expectedMachineTokenAuthorityHash);
  requireTrustedMachineToken(snapshot, "bundleId", bundleId, "bundle ID");
  const candidate = {
    bundleId,
    executionContextId: key.executionContextId,
    agentContextId: agentContextIdV0(key),
    targetAgent: key.targetAgent,
    bundleHash: hashJson(payload),
    payload,
  };
  const envelope = parseCanonical(candidate, AgentBundleEnvelopeSchema, "agent bundle envelope");
  auditBundlePayload(payload, snapshot);
  assertBundleEdges(
    envelope,
    key,
    auditSnapshotCandidate,
    authority,
    expectedMachineTokenAuthorityHash,
    0,
  );
  return deepFreeze(envelope) as Readonly<AgentBundleEnvelope>;
}

export function verifyAgentBundleEnvelopeV0(
  envelopeCandidate: unknown,
  keyCandidate: unknown,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<AgentBundleEnvelope> {
  canonicalInput(
    envelopeCandidate,
    "agent bundle envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (
    envelopeCandidate !== null &&
    typeof envelopeCandidate === "object" &&
    !Array.isArray(envelopeCandidate)
  ) {
    const targetDescriptor = Object.getOwnPropertyDescriptor(envelopeCandidate, "targetAgent");
    const payloadDescriptor = Object.getOwnPropertyDescriptor(envelopeCandidate, "payload");
    const rawTarget = targetDescriptor !== undefined && "value" in targetDescriptor
      ? targetDescriptor.value
      : undefined;
    const rawPayload = payloadDescriptor !== undefined && "value" in payloadDescriptor
      ? payloadDescriptor.value
      : undefined;
    if (
      rawPayload !== null &&
      typeof rawPayload === "object" &&
      !Array.isArray(rawPayload) &&
      rawTarget !== Object.getOwnPropertyDescriptor(rawPayload, "targetAgent")?.value
    ) {
      fail("CONTRACT_EDGE_MISMATCH", "Envelope and payload targetAgent do not agree");
    }
  }
  return verifyAgentBundleEnvelopeInternal(
    envelopeCandidate,
    keyCandidate,
    auditSnapshotCandidate,
    authority,
    expectedMachineTokenAuthorityHash,
    0,
  );
}

function verifyAgentInvocationInternal(
  invocationCandidate: unknown,
  expectedEnvelopeCandidate: unknown,
  expectedKeyCandidate: unknown,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedProducerContextIssuanceHash: Sha256,
  expectedMachineTokenAuthorityHash: Sha256,
  depth: number,
): Readonly<BuiltAgentInvocationV0> {
  requireAuthorityDepth(depth);
  const pinnedIssuanceHash = parseCanonical(
    expectedProducerContextIssuanceHash,
    Sha256Schema,
    "expected producer-context issuance hash",
  );
  const envelope = verifyAgentBundleEnvelopeInternal(
    expectedEnvelopeCandidate,
    expectedKeyCandidate,
    auditSnapshotCandidate,
    authority,
    expectedMachineTokenAuthorityHash,
    depth + 1,
  );
  const built = parseCanonical(
    invocationCandidate,
    BuiltAgentInvocationSchema,
    "built agent invocation",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const payload = built.payload;
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate, expectedMachineTokenAuthorityHash);
  if (payload.targetAgent === "WRITER") {
    verifyTrustedMachineTokens(payload, snapshot, "Writer invocation payload");
  } else {
    // The exact embedded bundle payload was already authenticated above. Its
    // runtime-generated draft/task identities cannot be pre-registered; the
    // invocation adds only these two static machine-token fields.
    requireTrustedMachineToken(snapshot, "promptTemplateVersion", payload.payload.promptTemplateVersion, "invocation prompt template version");
    requireTrustedMachineToken(snapshot, "modelRoute", payload.payload.modelRoute, "invocation model route");
  }
  if (built.authorityHash !== pinnedIssuanceHash) {
    fail("CONTEXT_HASH_MISMATCH", "Invocation differs from the externally pinned issuance receipt");
  }
  if (
    payload.targetAgent !== envelope.targetAgent ||
    !exactCanonicalEqual(payload.payload.bundlePayload, envelope.payload.payload, "invocation bundle payload") ||
    built.bundleHash !== envelope.bundleHash ||
    built.agentContextId !== envelope.agentContextId ||
    built.executionContextId !== envelope.executionContextId
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Invocation is not authorized by the expected bundle and key");
  }
  const invocationHash = hashJson(payload);
  const authorityHash = invocationAuthorityHashV0(invocationHash, envelope);
  if (built.invocationHash !== invocationHash || built.authorityHash !== authorityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Agent invocation hash mismatch");
  }
  return deepFreeze({
    invocationHash,
    authorityHash,
    bundleHash: envelope.bundleHash,
    agentContextId: envelope.agentContextId,
    executionContextId: envelope.executionContextId,
    payload,
  }) as Readonly<BuiltAgentInvocationV0>;
}

export function buildAgentInvocationV0(
  envelopeCandidate: unknown,
  keyCandidate: unknown,
  promptTemplateVersion: string,
  modelRoute: string,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<BuiltAgentInvocationV0> {
  const envelope = verifyAgentBundleEnvelopeV0(
    envelopeCandidate,
    keyCandidate,
    auditSnapshotCandidate,
    authority,
    expectedMachineTokenAuthorityHash,
  );
  const payloadCandidate = {
    targetAgent: envelope.targetAgent,
    payload: {
      bundlePayload: envelope.payload.payload,
      frozenToolCatalog: [],
      promptTemplateVersion,
      modelRoute,
    },
  };
  const payload = parseCanonical(
    payloadCandidate,
    AgentInvocationPayloadSchema,
    "agent invocation payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate, expectedMachineTokenAuthorityHash);
  requireTrustedMachineToken(snapshot, "promptTemplateVersion", promptTemplateVersion, "prompt template version");
  requireTrustedMachineToken(snapshot, "modelRoute", modelRoute, "model route");
  const invocationHash = hashJson(payload);
  return deepFreeze({
    invocationHash,
    authorityHash: invocationAuthorityHashV0(invocationHash, envelope),
    bundleHash: envelope.bundleHash,
    agentContextId: envelope.agentContextId,
    executionContextId: envelope.executionContextId,
    payload,
  }) as Readonly<BuiltAgentInvocationV0>;
}

/**
 * Pure verification boundary. The caller must load both expected hashes from
 * execution-scoped authority persisted independently of the candidate value;
 * candidate-derived/self-declared hashes are not issuance authority.
 */
export function verifyAgentInvocationV0(
  invocationCandidate: unknown,
  expectedEnvelopeCandidate: unknown,
  expectedKeyCandidate: unknown,
  auditSnapshotCandidate: unknown,
  authority: AgentBundleAuthorityV0,
  expectedProducerContextIssuanceHash: Sha256,
  expectedMachineTokenAuthorityHash: Sha256,
): Readonly<BuiltAgentInvocationV0> {
  return verifyAgentInvocationInternal(
    invocationCandidate,
    expectedEnvelopeCandidate,
    expectedKeyCandidate,
    auditSnapshotCandidate,
    authority,
    expectedProducerContextIssuanceHash,
    expectedMachineTokenAuthorityHash,
    0,
  );
}

export const computeBoundDraftIdentityHashV0 = boundDraftIdentityHashV0;
export const computeAgentContextIdV0 = agentContextIdV0;
