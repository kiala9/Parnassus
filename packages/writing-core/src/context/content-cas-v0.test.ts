import { describe, expect, it } from "vitest";
import type { Sha256 } from "@muses/writing-contracts";

import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import {
  ContentCasStoreBoundaryV0,
  ExecutionManifestStoreBoundaryV0,
  InMemoryContentCasBackendV0,
  InMemoryExecutionManifestStoreV0,
  discoverWriterContextOrphansV0,
  type ContentCasBackendV0,
  type ContentCasCodecV0,
} from "./content-cas-v0.js";

type Blob = { readonly hash: Sha256; readonly payload: { readonly value: string } };

function blob(value: string): Blob {
  const payload = { value };
  return { hash: sha256CanonicalJson(payload as JsonValue), payload };
}

const codec: ContentCasCodecV0<Blob> = {
  label: "test blob",
  key: (value) => value.hash,
  verify(candidate) {
    const parsed = candidate as Blob;
    if (
      parsed === null || typeof parsed !== "object" ||
      typeof parsed.hash !== "string" || typeof parsed.payload?.value !== "string" ||
      parsed.hash !== sha256CanonicalJson(parsed.payload as JsonValue)
    ) throw Object.assign(new TypeError("CONTEXT_HASH_MISMATCH"), { code: "CONTEXT_HASH_MISMATCH" });
    return Object.freeze({ hash: parsed.hash, payload: Object.freeze({ value: parsed.payload.value }) });
  },
};

describe("strict content CAS V0", () => {
  it("normalizes same-key same-bytes retries and returns fresh immutable reads", () => {
    const store = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), codec);
    const value = blob("alpha");
    expect(store.compareAndSetAbsent(value).status).toBe("APPLIED");
    expect(store.compareAndSetAbsent(JSON.parse(JSON.stringify(value))).status).toBe("IDEMPOTENT");
    const first = store.read(value.hash);
    const second = store.read(value.hash);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    if (first.state === "PRESENT") expect(Object.isFrozen(first.value.payload)).toBe(true);
  });

  it("fails closed on wrong-key, forged payload, and divergent same-key backend results", () => {
    const expected = blob("expected");
    const wrong = blob("wrong");
    const wrongKeyBackend: ContentCasBackendV0 = {
      read: () => ({ state: "PRESENT", value: wrong }),
      compareAndSetAbsent: () => ({ status: "APPLIED", current: wrong }),
      listKeys: () => [],
    };
    const store = new ContentCasStoreBoundaryV0(wrongKeyBackend, codec);
    expect(() => store.read(expected.hash)).toThrow(/CONTRACT_EDGE_MISMATCH/);
    expect(() => store.compareAndSetAbsent(expected)).toThrow(/CONTRACT_EDGE_MISMATCH/);

    const forged = { ...expected, payload: { value: "tampered" } };
    expect(() => new ContentCasStoreBoundaryV0({
      ...wrongKeyBackend,
      read: () => ({ state: "PRESENT", value: forged }),
    }, codec).read(expected.hash)).toThrow(/CONTEXT_HASH_MISMATCH/);

    const collidingCodec: ContentCasCodecV0<Blob> = {
      ...codec,
      key: () => expected.hash,
    };
    const conflict = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), collidingCodec);
    expect(conflict.compareAndSetAbsent(expected).status).toBe("APPLIED");
    expect(conflict.compareAndSetAbsent(wrong).status).toBe("CONFLICT");
  });

  it("rejects accessors, cycles, sparse arrays, over-width and over-byte backend values without getters", () => {
    let getterCalls = 0;
    const accessor = {};
    Object.defineProperty(accessor, "state", {
      enumerable: true,
      get: () => {
        getterCalls += 1;
        return "ABSENT";
      },
    });
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    const sparse = new Array(2);
    sparse[1] = "x";
    const tooWide = Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [`k${index}`, index]));
    const tooLarge = { state: "ABSENT", padding: "x".repeat(16 * 1024 * 1024 + 1) };
    for (const candidate of [accessor, cycle, sparse, tooWide, tooLarge]) {
      const store = new ContentCasStoreBoundaryV0({
        read: () => candidate,
        compareAndSetAbsent: () => candidate,
        listKeys: () => [],
      }, codec);
      expect(() => store.read(blob("x").hash)).toThrow(/CONTEXT_HASH_MISMATCH/);
    }
    expect(getterCalls).toBe(0);
  });

  it("discovers bounded orphan candidates without treating content existence as READY", () => {
    const a = blob("a").hash;
    const b = blob("b").hash;
    const c = blob("c").hash;
    expect(discoverWriterContextOrphansV0({
      bundleKeys: [a, b],
      validationContextKeys: [b],
      validationPlanKeys: [c],
      referencedBundleHashes: new Set([a]),
      referencedValidationSubjectHashes: new Set<Sha256>(),
      referencedValidationPlanHashes: new Set([c]),
    })).toEqual({ bundleHashes: [b], validationSubjectHashes: [b], validationPlanHashes: [] });
  });
});

describe("execution manifest store V0", () => {
  const hashes = Array.from({ length: 7 }, (_, index) =>
    `sha256:${String(index).repeat(64)}` as Sha256
  );

  it("allows only ABSENT to PENDING to one immutable READY value", () => {
    const store = new InMemoryExecutionManifestStoreV0();
    const executionContextId = hashes[0]!;
    expect(store.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" }).status).toBe("APPLIED");
    expect(store.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" }).status).toBe("IDEMPOTENT");
    const next = {
      writerAgentContextId: hashes[1]!,
      writerInvocationIssuanceHash: hashes[2]!,
      machineTokenAuthorityHash: hashes[3]!,
      bundleHash: hashes[4]!,
      validationPlanHash: hashes[5]!,
    };
    expect(store.compareAndSet({ executionContextId, expected: "PENDING", next }).status).toBe("APPLIED");
    expect(store.compareAndSet({ executionContextId, expected: "PENDING", next }).status).toBe("IDEMPOTENT");
    expect(store.compareAndSet({
      executionContextId,
      expected: "PENDING",
      next: { ...next, bundleHash: hashes[6]! },
    }).status).toBe("CONFLICT");
    expect(store.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" }).status).toBe("CONFLICT");
  });

  it("rejects a backend that forges or retargets CAS outcomes", () => {
    const executionContextId = hashes[0]!;
    const boundary = new ExecutionManifestStoreBoundaryV0({
      read: () => ({ state: "ABSENT", executionContextId: hashes[1] }),
      compareAndSet: () => ({
        status: "APPLIED",
        current: { state: "PENDING", executionContextId: hashes[1] },
      }),
    });
    expect(() => boundary.read(executionContextId)).toThrow(/CONTEXT_HASH_MISMATCH/);
    expect(() => boundary.compareAndSet({
      executionContextId,
      expected: "ABSENT",
      next: "PENDING",
    })).toThrow(/CONTEXT_HASH_MISMATCH/);
  });
});
