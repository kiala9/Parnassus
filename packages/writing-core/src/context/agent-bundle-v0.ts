import {
  AgentBundleEnvelopeSchema,
  AgentBundlePayloadSchema,
  AgentBundleProjectionAuditSnapshotV0Schema,
  AgentContextKeySchema,
  AgentInvocationPayloadSchema,
  AuditIssueSetEnvelopeSchema,
  AuditIssueSetPayloadSchema,
  AuditorBoundDraftInputSchema,
  AuditorProjectedTextSchema,
  BoundDraftIdentitySchema,
  ProseGeneratorBoundDraftInputSchema,
  ProseGeneratorProjectedTextSchema,
  ReviserTaskSetEnvelopeSchema,
  ReviserTaskSetPayloadSchema,
  auditModelVisibleLeavesV0,
  type AgentBundleEnvelope,
  type AgentBundlePayload,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentContextKey,
  type AgentInvocationPayload,
  type AuditIssueSetEnvelope,
  type AuditIssueSetPayload,
  type BoundDraftIdentity,
  type BoundDraftInput,
  type ProjectionAudience,
  type ProjectedText,
  type ReviserTaskSetEnvelope,
  type ReviserTaskSetPayload,
  type Sha256,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import type { z } from "zod";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";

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
  readonly payload: AgentInvocationPayload;
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new AgentBundleV0Error(code, message);
}

function isSafePlainData(input: unknown, requireFrozen: boolean): boolean {
  type Frame = { value: unknown; exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const { value, exit } = stack.pop()!;
      if (exit) {
        active.delete(value as object);
        continue;
      }
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
      ) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      active.add(value);
      nodes += 1;
      if (nodes > 50_000 || (requireFrozen && !Object.isFrozen(value))) return false;
      const prototype = Object.getPrototypeOf(value);
      if (
        prototype !== Object.prototype &&
        prototype !== null &&
        prototype !== Array.prototype
      ) return false;
      if (Array.isArray(value) && prototype !== Array.prototype) return false;
      const keys = Reflect.ownKeys(value);
      if (Array.isArray(value)) {
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (
          length === undefined ||
          !("value" in length) ||
          !Number.isInteger(length.value) ||
          length.value < 0 ||
          keys.length !== length.value + 1
        ) return false;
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
): AgentBundleProjectionAuditSnapshotV0 {
  if (!isSafePlainData(input, true)) {
    return fail(
      "PROJECTION_PERIMETER_VIOLATION",
      "Projection audit snapshot must be deeply frozen plain data",
    );
  }
  return parseCanonical(
    input,
    AgentBundleProjectionAuditSnapshotV0Schema,
    "projection audit snapshot",
    "PROJECTION_PERIMETER_VIOLATION",
  );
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

function verifyBoundDraft<A extends ProjectionAudience>(
  draft: BoundDraftInput<A>,
  expectedExecutionContextId?: string,
): void {
  const identityHash = boundDraftIdentityHashV0(draft.identity);
  if (identityHash !== draft.identityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Bound draft identity hash mismatch");
  }
  if (sha256Utf8(draft.content.text) !== draft.identity.draftContentHash) {
    fail("CONTEXT_HASH_MISMATCH", "Bound draft content UTF-8 hash mismatch");
  }
  if (
    expectedExecutionContextId !== undefined &&
    draft.identity.executionContextId !== expectedExecutionContextId
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Bound draft execution context mismatch");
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

export function buildBoundDraftInputV0<A extends ProjectionAudience>(
  audience: A,
  identityCandidate: unknown,
  contentCandidate: unknown,
): Readonly<BoundDraftInput<A>> {
  const identity = parseCanonical(
    identityCandidate,
    BoundDraftIdentitySchema,
    "bound draft identity",
  );
  const content = parseCanonical(
    contentCandidate,
    projectedTextSchema(audience),
    "bound draft projected content",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  if (sha256Utf8(content.text) !== identity.draftContentHash) {
    fail("CONTEXT_HASH_MISMATCH", "Bound draft content UTF-8 hash mismatch");
  }
  const draft = parseCanonical(
    {
      identityHash: boundDraftIdentityHashV0(identity),
      identity,
      content,
    },
    boundDraftSchema(audience),
    "bound draft input",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  return deepFreeze(draft) as Readonly<BoundDraftInput<A>>;
}

export function verifyBoundDraftInputV0<A extends ProjectionAudience>(
  audience: A,
  draftCandidate: unknown,
  expectedExecutionContextId?: string,
): Readonly<BoundDraftInput<A>> {
  const draft = parseCanonical(
    draftCandidate,
    boundDraftSchema(audience),
    "bound draft input",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  verifyBoundDraft(draft, expectedExecutionContextId);
  return deepFreeze(draft) as Readonly<BoundDraftInput<A>>;
}

function auditBundlePayload(
  payload: AgentBundlePayload,
  snapshot: AgentBundleProjectionAuditSnapshotV0,
): void {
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

export function buildAuditIssueSetEnvelopeV0(
  payloadCandidate: unknown,
): Readonly<AuditIssueSetEnvelope> {
  const payload = parseCanonical(
    payloadCandidate,
    AuditIssueSetPayloadSchema,
    "audit issue-set payload",
  );
  return deepFreeze({
    issueSetHash: hashJson(payload),
    payload,
  }) as Readonly<AuditIssueSetEnvelope>;
}

export function verifyAuditIssueSetEnvelopeV0(
  envelopeCandidate: unknown,
): Readonly<AuditIssueSetEnvelope> {
  const envelope = parseCanonical(
    envelopeCandidate,
    AuditIssueSetEnvelopeSchema,
    "audit issue-set envelope",
  );
  if (hashJson(envelope.payload) !== envelope.issueSetHash) {
    fail("CONTEXT_HASH_MISMATCH", "Audit issue-set hash mismatch");
  }
  return deepFreeze(envelope) as Readonly<AuditIssueSetEnvelope>;
}

export function buildReviserTaskSetEnvelopeV0(
  payloadCandidate: unknown,
): Readonly<ReviserTaskSetEnvelope> {
  const payload = parseCanonical(
    payloadCandidate,
    ReviserTaskSetPayloadSchema,
    "reviser task-set payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  return deepFreeze({
    taskSetHash: hashJson(payload),
    payload,
  }) as Readonly<ReviserTaskSetEnvelope>;
}

export function verifyReviserTaskSetEnvelopeV0(
  envelopeCandidate: unknown,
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
  return deepFreeze(envelope) as Readonly<ReviserTaskSetEnvelope>;
}

function assertBundleEdges(
  envelope: AgentBundleEnvelope,
  key: AgentContextKey,
): void {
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

  if (key.targetAgent === "AUDITOR" && envelope.payload.targetAgent === "AUDITOR") {
    const draft = envelope.payload.payload.auditedDraft;
    verifyBoundDraft(draft, key.executionContextId);
    if (draft.identityHash !== key.auditedDraftIdentityHash) {
      fail("CONTRACT_EDGE_MISMATCH", "Auditor key does not bind the audited draft");
    }
  } else if (key.targetAgent === "REVISER" && envelope.payload.targetAgent === "REVISER") {
    const { targetDraft, taskSet } = envelope.payload.payload;
    verifyBoundDraft(targetDraft, key.executionContextId);
    verifyReviserTaskSetEnvelopeV0(taskSet);
    if (
      targetDraft.identityHash !== key.targetDraftIdentityHash ||
      taskSet.taskSetHash !== key.taskSetHash ||
      taskSet.payload.targetDraftIdentityHash !== targetDraft.identityHash
    ) {
      fail("CONTRACT_EDGE_MISMATCH", "Reviser key, draft, and task set do not agree");
    }
  }
}

export function buildAgentBundleEnvelopeV0(
  bundleId: string,
  keyCandidate: unknown,
  payloadCandidate: unknown,
  auditSnapshotCandidate: unknown,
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
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate);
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
  assertBundleEdges(envelope, key);
  return deepFreeze(envelope) as Readonly<AgentBundleEnvelope>;
}

export function verifyAgentBundleEnvelopeV0(
  envelopeCandidate: unknown,
  keyCandidate: unknown,
  auditSnapshotCandidate: unknown,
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
  const envelope = parseCanonical(
    envelopeCandidate,
    AgentBundleEnvelopeSchema,
    "agent bundle envelope",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const key = parseCanonical(keyCandidate, AgentContextKeySchema, "agent context key");
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate);
  if (hashJson(envelope.payload) !== envelope.bundleHash) {
    fail("CONTEXT_HASH_MISMATCH", "Agent bundle hash mismatch");
  }
  auditBundlePayload(envelope.payload, snapshot);
  assertBundleEdges(envelope, key);
  return deepFreeze(envelope) as Readonly<AgentBundleEnvelope>;
}

function verifyInvocationPayloadEdges(payload: AgentInvocationPayload): void {
  if (payload.targetAgent === "AUDITOR") {
    verifyBoundDraft(payload.payload.bundlePayload.auditedDraft);
  } else if (payload.targetAgent === "REVISER") {
    const bundle = payload.payload.bundlePayload;
    verifyBoundDraft(bundle.targetDraft);
    const taskSet = verifyReviserTaskSetEnvelopeV0(bundle.taskSet);
    if (taskSet.payload.targetDraftIdentityHash !== bundle.targetDraft.identityHash) {
      fail("CONTRACT_EDGE_MISMATCH", "Invocation task set does not bind its target draft");
    }
  }
}

export function buildAgentInvocationV0(
  envelopeCandidate: unknown,
  keyCandidate: unknown,
  promptTemplateVersion: string,
  modelRoute: string,
  auditSnapshotCandidate: unknown,
): Readonly<BuiltAgentInvocationV0> {
  const envelope = verifyAgentBundleEnvelopeV0(
    envelopeCandidate,
    keyCandidate,
    auditSnapshotCandidate,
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
  verifyInvocationPayloadEdges(payload);
  return deepFreeze({
    invocationHash: hashJson(payload),
    payload,
  }) as Readonly<BuiltAgentInvocationV0>;
}

export function verifyAgentInvocationV0(
  invocationCandidate: unknown,
  expectedInvocationHash: unknown,
  auditSnapshotCandidate: unknown,
): Readonly<BuiltAgentInvocationV0> {
  const payload = parseCanonical(
    invocationCandidate,
    AgentInvocationPayloadSchema,
    "agent invocation payload",
    "PROJECTION_PERIMETER_VIOLATION",
  );
  const snapshot = parseAuditSnapshot(auditSnapshotCandidate);
  const bundlePayload: AgentBundlePayload = {
    targetAgent: payload.targetAgent,
    payload: payload.payload.bundlePayload,
  } as AgentBundlePayload;
  auditBundlePayload(bundlePayload, snapshot);
  verifyInvocationPayloadEdges(payload);
  const invocationHash = hashJson(payload);
  if (expectedInvocationHash !== invocationHash) {
    fail("CONTEXT_HASH_MISMATCH", "Agent invocation hash mismatch");
  }
  return deepFreeze({ invocationHash, payload }) as Readonly<BuiltAgentInvocationV0>;
}

export const computeBoundDraftIdentityHashV0 = boundDraftIdentityHashV0;
export const computeAgentContextIdV0 = agentContextIdV0;
