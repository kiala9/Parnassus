import {
  ChapterExecutionContextBuildInputV0Schema,
  ChapterExecutionContextSchema,
  CompilationKeySchema,
  ExecutionRootKeySchema,
  RevisionRefSchema,
  RoutePlanSchema,
  RunProtocolFenceSchema,
  type AgentBundlePayload,
  type ChapterExecutionContext,
  type CompilationKey,
  type ExecutionRootKey,
  type RevisionRef,
  type RoutePlan,
  type RunProtocolFence,
  type Sha256,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import type { z } from "zod";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "./canonical-json.js";

export class ExecutionContextV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "ExecutionContextV0Error";
    this.code = code;
  }
}

export type Immutable<T> =
  T extends string | number | boolean | null | undefined
    ? T
    : T extends ReadonlyArray<infer U>
      ? ReadonlyArray<Immutable<U>>
      : T extends object
        ? { readonly [K in keyof T]: Immutable<T[K]> }
        : T;

export interface BuiltChapterExecutionContextV0 {
  readonly compilationKey: Immutable<CompilationKey>;
  readonly compilationKeyHash: Sha256;
  readonly executionRootKey: Immutable<ExecutionRootKey>;
  readonly chapterExecutionContext: Immutable<ChapterExecutionContext>;
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new ExecutionContextV0Error(code, message);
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
      nodes += 1;
      if (nodes > 50_000 || (requireFrozen && !Object.isFrozen(value))) return false;
      active.add(value);
      stack.push({ value, exit: true });

      const prototype = Object.getPrototypeOf(value);
      if (Array.isArray(value)) {
        if (prototype !== Array.prototype) return false;
        const keys = Reflect.ownKeys(value);
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (
          length === undefined ||
          !("value" in length) ||
          !Number.isInteger(length.value) ||
          length.value < 0 ||
          keys.length !== length.value + 1
        ) return false;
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
            return (
              !Number.isInteger(index) ||
              index < 0 ||
              index >= length.value ||
              String(index) !== key
            );
          })
        ) return false;
        continue;
      }

      if (prototype !== Object.prototype && prototype !== null) return false;
      for (const key of Reflect.ownKeys(value)) {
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

function canonicalInput(
  input: unknown,
  label: string,
  requireFrozen = false,
): string {
  if (!isSafePlainData(input, requireFrozen)) {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be finite, acyclic${requireFrozen ? ", deeply frozen," : ""} canonical plain JSON data`,
    );
  }
  try {
    return canonicalJsonStringify(input as JsonValue);
  } catch {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be finite, acyclic canonical plain JSON data`,
    );
  }
}

function parseCanonical<T>(
  input: unknown,
  schema: z.ZodType<T>,
  label: string,
  requireFrozen = false,
): T {
  const rawCanonical = canonicalInput(input, label, requireFrozen);
  let cloned: unknown;
  let parsed: ReturnType<typeof schema.safeParse>;
  try {
    cloned = JSON.parse(rawCanonical) as unknown;
    parsed = schema.safeParse(cloned);
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} could not be safely parsed`);
  }
  if (!parsed.success) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} schema is invalid`);
  }
  const parsedCanonical = canonicalInput(parsed.data, `${label} parsed value`);
  if (parsedCanonical !== rawCanonical) {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} is not in exact canonical schema form and would require repair`,
    );
  }
  return parsed.data;
}

function deepFreeze<T>(value: T): Immutable<T> {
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
  return value as Immutable<T>;
}

function hashJson(value: unknown): Sha256 {
  return sha256CanonicalJson(value as JsonValue);
}

export function compilationKeyHashV0(candidate: unknown): Sha256 {
  return hashJson(parseCanonical(candidate, CompilationKeySchema, "compilation key"));
}

export function protocolFenceHashV0(candidate: unknown): Sha256 {
  return hashJson(parseCanonical(candidate, RunProtocolFenceSchema, "run protocol fence"));
}

export function routePlanHashV0(candidate: unknown): Sha256 {
  return hashJson(parseCanonical(candidate, RoutePlanSchema, "route plan"));
}

export function executionContextIdV0(candidate: unknown): Sha256 {
  return hashJson(parseCanonical(candidate, ExecutionRootKeySchema, "execution root key"));
}

/**
 * Hash a pinned dependency set after sorting exact canonical RevisionRef bytes.
 * The caller must have already frozen the duplicate-free read set.
 */
export function dependencySetHashV0(candidate: unknown): Sha256 {
  const refs = parseCanonical(
    candidate,
    zArrayOfRevisionRefs,
    "dependency revision set",
    true,
  );
  const keyed = refs.map((ref) => ({
    ref,
    canonical: canonicalJsonStringify(ref as unknown as JsonValue),
  }));
  keyed.sort((left, right) =>
    Buffer.compare(Buffer.from(left.canonical, "utf8"), Buffer.from(right.canonical, "utf8"))
  );
  for (let index = 1; index < keyed.length; index += 1) {
    if (keyed[index - 1]!.canonical === keyed[index]!.canonical) {
      fail("INCOMPLETE_CONTEXT_CONTRACT", "Dependency revision set must be duplicate-free");
    }
  }
  return hashJson(keyed.map((item) => item.ref));
}

const zArrayOfRevisionRefs = RevisionRefSchema.array();

function assertRoutePlanAgreement(
  planning: RoutePlan,
  postPlan: RoutePlan,
  fence: RunProtocolFence,
): void {
  if (planning.stage !== "PLANNING" || postPlan.stage !== "POST_PLAN") {
    fail("CONTRACT_EDGE_MISMATCH", "Route plans must occupy their frozen planning/post-plan stages");
  }
  if (
    planning.ruleSetVersion !== fence.routingPolicyVersion ||
    postPlan.ruleSetVersion !== fence.routingPolicyVersion
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Route-plan rule set must match the protocol routing policy");
  }

  const planningAgents = planning.decisions.map((decision) => decision.agent);
  if (planningAgents.length !== 1 || planningAgents[0] !== "planner") {
    fail("CONTRACT_EDGE_MISMATCH", "The planning route plan must route Planner only");
  }
  const requiredPostPlanAgents = ["writer", "reviser", "auditor"] as const;
  const postPlanAgents = new Set(postPlan.decisions.map((decision) => decision.agent));
  if (
    postPlanAgents.size !== requiredPostPlanAgents.length ||
    requiredPostPlanAgents.some((agent) => !postPlanAgents.has(agent))
  ) {
    fail(
      "CONTRACT_EDGE_MISMATCH",
      "The post-plan route plan must route Writer, Reviser, and Auditor only",
    );
  }
}

export function buildChapterExecutionContextV0(
  inputCandidate: unknown,
): Immutable<BuiltChapterExecutionContextV0> {
  const input = parseCanonical(
    inputCandidate,
    ChapterExecutionContextBuildInputV0Schema,
    "chapter execution context build input",
  );
  assertRoutePlanAgreement(
    input.planningRoutePlan,
    input.postPlanRoutePlan,
    input.protocolFence,
  );

  const compilationKeyHash = compilationKeyHashV0(input.compilationKey);
  const executionRootKey = parseCanonical(
    {
      runId: input.runId,
      chapterId: input.chapterId,
      runProtocolFenceHash: protocolFenceHashV0(input.protocolFence),
      planningRoutePlanHash: routePlanHashV0(input.planningRoutePlan),
      compilationKeyHash,
      postPlanRoutePlanHash: routePlanHashV0(input.postPlanRoutePlan),
    },
    ExecutionRootKeySchema,
    "derived execution root key",
  );
  const executionContextId = executionContextIdV0(executionRootKey);
  const chapterExecutionContext = parseCanonical(
    {
      executionContextId,
      chapterId: input.chapterId,
      chapterNumber: input.chapterNumber,
      compilationKeyHash,
      protocolFence: input.protocolFence,
      narrativeFunctions: input.narrativeFunctions,
      riskFlags: input.riskFlags,
      ...(input.openingContractRef === undefined
        ? {}
        : { openingContractRef: input.openingContractRef }),
      codexUseProfiles: input.codexUseProfiles,
      hasRequiredBeats: input.requiredBeatCount > 0,
      hasDisclosureOperations: input.disclosureOperationCount > 0,
      hasExpectedStateDeltas: input.expectedStateDeltaCount > 0,
      planningRoutePlan: input.planningRoutePlan,
      postPlanRoutePlan: input.postPlanRoutePlan,
    },
    ChapterExecutionContextSchema,
    "derived chapter execution context",
  );

  return verifyChapterExecutionContextV0(
    input.compilationKey,
    executionRootKey,
    chapterExecutionContext,
  );
}

export function verifyChapterExecutionContextV0(
  compilationKeyCandidate: unknown,
  executionRootKeyCandidate: unknown,
  contextCandidate: unknown,
): Immutable<BuiltChapterExecutionContextV0> {
  const compilationKey = parseCanonical(
    compilationKeyCandidate,
    CompilationKeySchema,
    "compilation key",
  );
  const executionRootKey = parseCanonical(
    executionRootKeyCandidate,
    ExecutionRootKeySchema,
    "execution root key",
  );
  const chapterExecutionContext = parseCanonical(
    contextCandidate,
    ChapterExecutionContextSchema,
    "chapter execution context",
  );

  assertRoutePlanAgreement(
    chapterExecutionContext.planningRoutePlan,
    chapterExecutionContext.postPlanRoutePlan,
    chapterExecutionContext.protocolFence,
  );
  const compilationKeyHash = compilationKeyHashV0(compilationKey);
  if (
    executionRootKey.compilationKeyHash !== compilationKeyHash ||
    chapterExecutionContext.compilationKeyHash !== compilationKeyHash
  ) {
    fail("CONTEXT_HASH_MISMATCH", "Compilation key hash does not agree across execution identity");
  }
  if (executionRootKey.chapterId !== chapterExecutionContext.chapterId) {
    fail("CONTRACT_EDGE_MISMATCH", "Execution root and chapter context chapter IDs differ");
  }
  if (
    executionRootKey.runProtocolFenceHash !==
      protocolFenceHashV0(chapterExecutionContext.protocolFence) ||
    executionRootKey.planningRoutePlanHash !==
      routePlanHashV0(chapterExecutionContext.planningRoutePlan) ||
    executionRootKey.postPlanRoutePlanHash !==
      routePlanHashV0(chapterExecutionContext.postPlanRoutePlan)
  ) {
    fail("CONTEXT_HASH_MISMATCH", "Execution root does not bind the exact fence and route plans");
  }
  if (chapterExecutionContext.executionContextId !== executionContextIdV0(executionRootKey)) {
    fail("CONTEXT_HASH_MISMATCH", "Execution context ID does not match its execution root key");
  }
  return deepFreeze({
    compilationKey,
    compilationKeyHash,
    executionRootKey,
    chapterExecutionContext,
  });
}

export interface AgentBundleBlob {
  readonly bundleHash: Sha256;
  readonly payload: Immutable<AgentBundlePayload>;
}

export type AgentBundleStoreReadResult =
  | { readonly state: "ABSENT" }
  | { readonly state: "PRESENT"; readonly blob: Immutable<AgentBundleBlob> };

export type AgentBundleStoreCasOutcome =
  | { readonly status: "APPLIED"; readonly current: Immutable<AgentBundleBlob> }
  | { readonly status: "IDEMPOTENT"; readonly current: Immutable<AgentBundleBlob> }
  | {
      readonly status: "CONFLICT";
      readonly current: Immutable<AgentBundleBlob>;
    };

/** Content CAS: same-hash/same-payload retries report IDEMPOTENT, never ambiguity. */
export interface AgentBundleStore {
  read(bundleHash: Sha256): AgentBundleStoreReadResult;
  compareAndSetAbsent(blob: Immutable<AgentBundleBlob>): AgentBundleStoreCasOutcome;
}

export interface ExecutionManifestPending {
  readonly state: "PENDING";
  readonly executionContextId: Sha256;
}

export interface ExecutionManifestReady {
  readonly state: "READY";
  readonly executionContextId: Sha256;
  readonly writerAgentContextId: Sha256;
  readonly bundleHash: Sha256;
  readonly validationPlanHash: Sha256;
}

export type ExecutionManifestValue =
  | ExecutionManifestPending
  | ExecutionManifestReady;

export type ExecutionManifestReadResult =
  | { readonly state: "ABSENT"; readonly executionContextId: Sha256 }
  | Immutable<ExecutionManifestValue>;

export type ExecutionManifestCasRequest =
  | {
      readonly executionContextId: Sha256;
      readonly expected: "ABSENT";
      readonly next: "PENDING";
    }
  | {
      readonly executionContextId: Sha256;
      readonly expected: "PENDING";
      readonly next: Immutable<Omit<ExecutionManifestReady, "state" | "executionContextId">>;
    };

export type ExecutionManifestCasOutcome =
  | { readonly status: "APPLIED"; readonly current: Immutable<ExecutionManifestValue> }
  | { readonly status: "IDEMPOTENT"; readonly current: Immutable<ExecutionManifestValue> }
  | { readonly status: "CONFLICT"; readonly current: ExecutionManifestReadResult };

/**
 * Initial Writer publication only: ABSENT -> PENDING -> READY. A retry of an
 * already-applied exact transition is IDEMPOTENT; every divergent value is an
 * explicit CONFLICT.
 */
export interface ExecutionManifestStore {
  read(executionContextId: Sha256): ExecutionManifestReadResult;
  compareAndSet(request: ExecutionManifestCasRequest): ExecutionManifestCasOutcome;
}
