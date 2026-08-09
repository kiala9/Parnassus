import type {
  Sha256,
  ValidationContextEnvelopeV0,
  ValidationPlanEnvelope,
  WriterContextErrorCode,
} from "@muses/writing-contracts";

import type {
  ExecutionManifestCasOutcome,
  ExecutionManifestCasRequest,
  ExecutionManifestReadResult,
  ExecutionManifestStore,
  ExecutionManifestValue,
  Immutable,
} from "./execution-context-v0.js";
import {
  canonicalJsonStringify,
  measureCanonicalJsonUtf8V0,
  type JsonValue,
} from "./canonical-json.js";

const MAX_CONTENT_BYTES = 16 * 1024 * 1024;
const MAX_CONTENT_NODES = 100_000;
const MAX_CONTENT_WIDTH = 10_000;
const MAX_STRING_BYTES = 4 * 1024 * 1024;

export class ContentCasV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "ContentCasV0Error";
    this.code = code;
  }
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new ContentCasV0Error(code, message);
}

function canonicalClone<T>(candidate: unknown, label: string): T {
  try {
    measureCanonicalJsonUtf8V0(candidate, {
      maxBytes: MAX_CONTENT_BYTES,
      maxNodes: MAX_CONTENT_NODES,
      maxWidth: MAX_CONTENT_WIDTH,
      maxStringBytes: MAX_STRING_BYTES,
    });
    return JSON.parse(canonicalJsonStringify(candidate as JsonValue)) as T;
  } catch {
    return fail("CONTEXT_HASH_MISMATCH", `${label} is not bounded canonical plain data`);
  }
}

function canonicalEqual(left: unknown, right: unknown): boolean {
  try {
    return canonicalJsonStringify(left as JsonValue) === canonicalJsonStringify(right as JsonValue);
  } catch {
    return false;
  }
}

function deepFreeze<T>(value: T): Immutable<T> {
  const pending: object[] = [];
  const seen = new Set<object>();
  if (value !== null && typeof value === "object") pending.push(value);
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(current))) {
      if ("value" in descriptor && descriptor.value !== null && typeof descriptor.value === "object") {
        pending.push(descriptor.value);
      }
    }
    Object.freeze(current);
  }
  return value as Immutable<T>;
}

export type ContentCasReadResultV0<T> =
  | { readonly state: "ABSENT" }
  | { readonly state: "PRESENT"; readonly value: Immutable<T> };

export type ContentCasWriteOutcomeV0<T> =
  | { readonly status: "APPLIED"; readonly current: Immutable<T> }
  | { readonly status: "IDEMPOTENT"; readonly current: Immutable<T> }
  | { readonly status: "CONFLICT"; readonly current: Immutable<T> };

export interface ContentCasBackendV0 {
  read(key: Sha256): unknown;
  compareAndSetAbsent(key: Sha256, value: unknown): unknown;
  listKeys(cursor: string | undefined, limit: number): unknown;
}

export interface ContentCasStoreV0<T> {
  read(key: Sha256): ContentCasReadResultV0<T>;
  compareAndSetAbsent(value: Immutable<T>): ContentCasWriteOutcomeV0<T>;
  listKeys(cursor?: string, limit?: number): readonly Sha256[];
}

export interface ContentCasCodecV0<T> {
  readonly label: string;
  key(value: Immutable<T>): Sha256;
  verify(candidate: unknown): Immutable<T>;
}

/** Strict content-CAS boundary. Backend output is never trusted or repaired. */
export class ContentCasStoreBoundaryV0<T> implements ContentCasStoreV0<T> {
  constructor(
    private readonly backend: ContentCasBackendV0,
    private readonly codec: ContentCasCodecV0<T>,
  ) {}

  read(key: Sha256): ContentCasReadResultV0<T> {
    const raw = canonicalClone<Record<string, unknown>>(this.backend.read(key), `${this.codec.label} read`);
    const keys = Object.keys(raw).sort().join("|");
    if (raw.state === "ABSENT" && keys === "state") return deepFreeze({ state: "ABSENT" });
    if (raw.state !== "PRESENT" || keys !== "state|value") {
      return fail("CONTEXT_HASH_MISMATCH", `${this.codec.label} backend returned an invalid read result`);
    }
    const value = this.codec.verify(raw.value);
    if (this.codec.key(value) !== key) {
      fail("CONTRACT_EDGE_MISMATCH", `${this.codec.label} backend returned a value under the wrong key`);
    }
    return Object.freeze({ state: "PRESENT", value }) as ContentCasReadResultV0<T>;
  }

  compareAndSetAbsent(candidate: Immutable<T>): ContentCasWriteOutcomeV0<T> {
    const expected = this.codec.verify(candidate);
    const key = this.codec.key(expected);
    const raw = canonicalClone<Record<string, unknown>>(
      this.backend.compareAndSetAbsent(key, expected),
      `${this.codec.label} CAS outcome`,
    );
    if (
      (raw.status !== "APPLIED" && raw.status !== "IDEMPOTENT" && raw.status !== "CONFLICT") ||
      Object.keys(raw).sort().join("|") !== "current|status"
    ) {
      return fail("CONTEXT_HASH_MISMATCH", `${this.codec.label} backend returned an invalid CAS outcome`);
    }
    const current = this.codec.verify(raw.current);
    if (this.codec.key(current) !== key) {
      fail("CONTRACT_EDGE_MISMATCH", `${this.codec.label} CAS outcome used a different content key`);
    }
    if (!canonicalEqual(current, expected)) {
      return Object.freeze({ status: "CONFLICT", current }) as ContentCasWriteOutcomeV0<T>;
    }
    return Object.freeze({
      status: raw.status === "APPLIED" ? "APPLIED" : "IDEMPOTENT",
      current,
    }) as ContentCasWriteOutcomeV0<T>;
  }

  listKeys(cursor?: string, limit = 256): readonly Sha256[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
      return fail("CONTEXT_WORK_LIMIT", `${this.codec.label} key-list limit is invalid`);
    }
    const raw = canonicalClone<unknown>(this.backend.listKeys(cursor, limit), `${this.codec.label} key list`);
    if (!Array.isArray(raw) || raw.length > limit || raw.some((key) => typeof key !== "string")) {
      return fail("CONTEXT_HASH_MISMATCH", `${this.codec.label} backend returned an invalid key list`);
    }
    const keys = raw as Sha256[];
    if (new Set(keys).size !== keys.length || keys.some((key, index) => index > 0 && keys[index - 1]! >= key)) {
      return fail("CONTEXT_HASH_MISMATCH", `${this.codec.label} backend key list is not unique canonical order`);
    }
    return deepFreeze([...keys]);
  }
}

/** Deterministic repository used by the runtime and crash/retry harnesses. */
export class InMemoryContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #values = new Map<Sha256, unknown>();

  read(key: Sha256): unknown {
    const value = this.#values.get(key);
    return value === undefined ? { state: "ABSENT" } : { state: "PRESENT", value };
  }

  compareAndSetAbsent(key: Sha256, candidate: unknown): unknown {
    const current = this.#values.get(key);
    if (current === undefined) {
      const stored = deepFreeze(canonicalClone(candidate, "content CAS write"));
      this.#values.set(key, stored);
      return { status: "APPLIED", current: stored };
    }
    return {
      status: canonicalEqual(current, candidate) ? "IDEMPOTENT" : "CONFLICT",
      current,
    };
  }

  listKeys(cursor: string | undefined, limit: number): unknown {
    return [...this.#values.keys()]
      .sort()
      .filter((key) => cursor === undefined || key > cursor)
      .slice(0, limit);
  }
}

export function validationContextStoreCodecV0(
  verify: (candidate: unknown) => Immutable<ValidationContextEnvelopeV0>,
): ContentCasCodecV0<ValidationContextEnvelopeV0> {
  return {
    label: "validation context",
    key: (value) => value.validationSubjectHash,
    verify,
  };
}

export function validationPlanStoreCodecV0(
  verify: (candidate: unknown) => Immutable<ValidationPlanEnvelope>,
): ContentCasCodecV0<ValidationPlanEnvelope> {
  return {
    label: "validation plan",
    key: (value) => value.validationPlanHash,
    verify,
  };
}

export interface WriterContextOrphanSetV0 {
  readonly bundleHashes: readonly Sha256[];
  readonly validationSubjectHashes: readonly Sha256[];
  readonly validationPlanHashes: readonly Sha256[];
}

export function discoverWriterContextOrphansV0(input: {
  readonly bundleKeys: readonly Sha256[];
  readonly validationContextKeys: readonly Sha256[];
  readonly validationPlanKeys: readonly Sha256[];
  readonly referencedBundleHashes: ReadonlySet<Sha256>;
  readonly referencedValidationSubjectHashes: ReadonlySet<Sha256>;
  readonly referencedValidationPlanHashes: ReadonlySet<Sha256>;
}): Immutable<WriterContextOrphanSetV0> {
  const bounded = input.bundleKeys.length + input.validationContextKeys.length + input.validationPlanKeys.length;
  if (bounded > 3_000) fail("CONTEXT_WORK_LIMIT", "Orphan discovery exceeded its bounded page");
  return deepFreeze({
    bundleHashes: input.bundleKeys.filter((hash) => !input.referencedBundleHashes.has(hash)),
    validationSubjectHashes: input.validationContextKeys.filter(
      (hash) => !input.referencedValidationSubjectHashes.has(hash),
    ),
    validationPlanHashes: input.validationPlanKeys.filter(
      (hash) => !input.referencedValidationPlanHashes.has(hash),
    ),
  });
}

function manifestValue(candidate: unknown, executionContextId: Sha256): Immutable<ExecutionManifestValue> {
  const raw = canonicalClone<Record<string, unknown>>(candidate, "execution manifest value");
  const pendingKeys = "executionContextId|state";
  const readyKeys = "bundleHash|executionContextId|machineTokenAuthorityHash|state|validationPlanHash|writerAgentContextId|writerInvocationIssuanceHash";
  const keys = Object.keys(raw).sort().join("|");
  if (raw.state === "PENDING" && keys === pendingKeys && raw.executionContextId === executionContextId) {
    return deepFreeze(raw as unknown as ExecutionManifestValue);
  }
  if (raw.state === "READY" && keys === readyKeys && raw.executionContextId === executionContextId) {
    for (const key of [
      "bundleHash", "machineTokenAuthorityHash", "validationPlanHash",
      "writerAgentContextId", "writerInvocationIssuanceHash",
    ] as const) {
      if (typeof raw[key] !== "string" || !/^sha256:[a-f0-9]{64}$/.test(raw[key])) {
        fail("CONTEXT_HASH_MISMATCH", `Execution READY manifest has invalid ${key}`);
      }
    }
    return deepFreeze(raw as unknown as ExecutionManifestValue);
  }
  return fail("CONTEXT_HASH_MISMATCH", "Execution manifest value is invalid or keyed incorrectly");
}

export interface ExecutionManifestStoreBackendV0 {
  read(executionContextId: Sha256): unknown;
  compareAndSet(request: ExecutionManifestCasRequest): unknown;
}

/** Revalidates every execution-manifest backend read and CAS response. */
export class ExecutionManifestStoreBoundaryV0 implements ExecutionManifestStore {
  constructor(private readonly backend: ExecutionManifestStoreBackendV0) {}

  read(executionContextId: Sha256): ExecutionManifestReadResult {
    const raw = canonicalClone<Record<string, unknown>>(this.backend.read(executionContextId), "execution manifest read");
    if (
      raw.state === "ABSENT" && raw.executionContextId === executionContextId &&
      Object.keys(raw).sort().join("|") === "executionContextId|state"
    ) return deepFreeze(raw as unknown as ExecutionManifestReadResult);
    return manifestValue(raw, executionContextId);
  }

  compareAndSet(request: ExecutionManifestCasRequest): ExecutionManifestCasOutcome {
    const raw = canonicalClone<Record<string, unknown>>(this.backend.compareAndSet(request), "execution manifest CAS");
    if (
      (raw.status !== "APPLIED" && raw.status !== "IDEMPOTENT" && raw.status !== "CONFLICT") ||
      Object.keys(raw).sort().join("|") !== "current|status"
    ) return fail("CONTEXT_HASH_MISMATCH", "Execution manifest CAS outcome is invalid");
    const current = raw.current as unknown;
    const verifiedCurrent = current !== null && typeof current === "object" &&
        Object.getOwnPropertyDescriptor(current, "state")?.value === "ABSENT"
      ? this.verifyAbsent(current, request.executionContextId)
      : manifestValue(current, request.executionContextId);
    const expectedCurrent: ExecutionManifestValue = request.next === "PENDING"
      ? { state: "PENDING", executionContextId: request.executionContextId }
      : { state: "READY", executionContextId: request.executionContextId, ...request.next };
    if (canonicalEqual(verifiedCurrent, expectedCurrent)) {
      return deepFreeze({
        status: raw.status === "APPLIED" ? "APPLIED" : "IDEMPOTENT",
        current: verifiedCurrent as Immutable<ExecutionManifestValue>,
      });
    }
    return deepFreeze({ status: "CONFLICT", current: verifiedCurrent });
  }

  private verifyAbsent(candidate: unknown, executionContextId: Sha256): ExecutionManifestReadResult {
    const raw = candidate as Record<string, unknown>;
    if (
      raw.state !== "ABSENT" || raw.executionContextId !== executionContextId ||
      Object.keys(raw).sort().join("|") !== "executionContextId|state"
    ) fail("CONTEXT_HASH_MISMATCH", "Execution manifest ABSENT value is invalid");
    return deepFreeze(raw as unknown as ExecutionManifestReadResult);
  }
}

export class InMemoryExecutionManifestStoreV0 implements ExecutionManifestStore {
  readonly #values = new Map<Sha256, Immutable<ExecutionManifestValue>>();

  read(executionContextId: Sha256): ExecutionManifestReadResult {
    return this.#values.get(executionContextId) ?? deepFreeze({ state: "ABSENT", executionContextId });
  }

  compareAndSet(request: ExecutionManifestCasRequest): ExecutionManifestCasOutcome {
    const current = this.read(request.executionContextId);
    const expectedCurrent: ExecutionManifestValue = request.next === "PENDING"
      ? { state: "PENDING", executionContextId: request.executionContextId }
      : { state: "READY", executionContextId: request.executionContextId, ...request.next };
    if (canonicalEqual(current, expectedCurrent)) {
      return deepFreeze({ status: "IDEMPOTENT", current: expectedCurrent });
    }
    const expectedMatches = request.expected === "ABSENT"
      ? current.state === "ABSENT"
      : current.state === "PENDING";
    if (!expectedMatches) return deepFreeze({ status: "CONFLICT", current });
    const next = deepFreeze(canonicalClone<ExecutionManifestValue>(expectedCurrent, "execution manifest write"));
    this.#values.set(request.executionContextId, next);
    return deepFreeze({ status: "APPLIED", current: next });
  }
}
