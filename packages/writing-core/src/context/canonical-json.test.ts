import { describe, expect, it } from "vitest";
import {
  CANONICAL_JSON_SERIALIZATION_VERSION_V0,
  canonicalJsonStringify,
  measureCanonicalJsonUtf8V0,
  sha256Bytes,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";

function unsafe(value: unknown): JsonValue {
  return value as JsonValue;
}

describe("canonical JSON", () => {
  it("publishes the implementation-bound serialization version and exact escaped bytes", () => {
    expect(CANONICAL_JSON_SERIALIZATION_VERSION_V0).toBe("canonical-json-v0");
    expect(canonicalJsonStringify({ nul: "\u0000", spaced: "one  two" })).toBe('{"nul":"\\u0000","spaced":"one  two"}');
    expect(Function.prototype.toString.call(canonicalJsonStringify)).toContain("canonicalJsonStringifyMeasuredV0");
  });

  it("measures exact canonical bytes descriptor-safely and aborts before oversized serialization", () => {
    const value = { nul: "\u0000", number: 12.5, values: [true, null] };
    const options = { maxBytes: 1_000_000, maxNodes: 1_000, maxWidth: 1_000, maxStringBytes: 20_000 };
    expect(measureCanonicalJsonUtf8V0(value, options).bytes).toBe(Buffer.byteLength(canonicalJsonStringify(value), "utf8"));
    expect(() => measureCanonicalJsonUtf8V0(Array.from({ length: 700 }, () => "\u0000".repeat(16_000)), {
      ...options,
      maxBytes: 8 * 1024 * 1024,
    })).toThrow(/byte limit/);
    let calls = 0;
    const accessor = Object.defineProperty({}, "value", { enumerable: true, get: () => { calls += 1; return "secret"; } });
    expect(() => measureCanonicalJsonUtf8V0(accessor, options)).toThrow(/data properties/);
    expect(calls).toBe(0);
  });

  it("recursively sorts object keys while preserving array order", () => {
    const left = { z: [{ b: 2, a: 1 }, "first"], a: true };
    const right = { a: true, z: [{ a: 1, b: 2 }, "first"] };
    expect(canonicalJsonStringify(left)).toBe('{"a":true,"z":[{"a":1,"b":2},"first"]}');
    expect(canonicalJsonStringify(left)).toBe(canonicalJsonStringify(right));
    expect(sha256CanonicalJson(left)).toBe(sha256CanonicalJson(right));
    expect(sha256CanonicalJson({ ...right, a: false })).not.toBe(sha256CanonicalJson(right));
    expect(sha256CanonicalJson([1, 2])).not.toBe(sha256CanonicalJson([2, 1]));
  });

  it("hashes exact UTF-8 text and bytes", () => {
    expect(sha256Utf8("你好")).toBe(sha256Bytes(Buffer.from("你好", "utf8")));
    expect(sha256Utf8("你好")).not.toBe(sha256Utf8("您好"));
    expect(sha256Bytes(Uint8Array.of(0xff))).not.toBe(sha256Utf8("�"));
  });

  it.each([
    ["undefined", undefined],
    ["function", () => undefined],
    ["symbol", Symbol("value")],
    ["bigint", 1n],
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["date", new Date(0)],
    ["map", new Map()],
  ])("rejects %s", (_label, value) => {
    expect(() => canonicalJsonStringify(unsafe(value))).toThrow(/Canonical JSON rejected/);
  });

  it("rejects sparse arrays", () => {
    const sparse = new Array(2);
    sparse[1] = "present";
    expect(() => canonicalJsonStringify(unsafe(sparse))).toThrow(/sparse array slot/);
  });

  it("rejects arrays with extra or accessor properties", () => {
    const extra = [1] as Array<number> & { extra?: number };
    extra.extra = 2;
    expect(() => canonicalJsonStringify(unsafe(extra))).toThrow(/extra own properties/);
    const accessor = [1];
    Object.defineProperty(accessor, "0", { enumerable: true, get: () => 1 });
    expect(() => canonicalJsonStringify(unsafe(accessor))).toThrow(/enumerable data properties/);
  });

  it("rejects symbol-keyed and accessor properties", () => {
    const symbolKeyed = { value: 1, [Symbol("hidden")]: 2 };
    expect(() => canonicalJsonStringify(unsafe(symbolKeyed))).toThrow(/symbol keys/);
    const accessor = Object.defineProperty({}, "value", { enumerable: true, get: () => 1 });
    expect(() => canonicalJsonStringify(unsafe(accessor))).toThrow(/enumerable data properties/);
  });

  it("rejects direct and indirect cycles but permits repeated non-cyclic values", () => {
    const direct: Record<string, unknown> = {};
    direct.self = direct;
    expect(() => canonicalJsonStringify(unsafe(direct))).toThrow(/cycle detected/);

    const first: Record<string, unknown> = {};
    const second: Record<string, unknown> = { first };
    first.second = second;
    expect(() => canonicalJsonStringify(unsafe(first))).toThrow(/cycle detected/);

    const shared = { x: 1 };
    expect(canonicalJsonStringify([shared, shared])).toBe('[{"x":1},{"x":1}]');
  });

  it("serializes deep values iteratively and rejects deep accessors and cycles without stack overflow", () => {
    let deep: unknown = "leaf";
    for (let index = 0; index < 10_000; index += 1) deep = { value: deep };
    const serialized = canonicalJsonStringify(unsafe(deep));
    const measured = measureCanonicalJsonUtf8V0(deep, {
      maxBytes: 1_000_000,
      maxNodes: 20_001,
      maxWidth: 2,
      maxStringBytes: 20_000,
    });
    expect(measured.bytes).toBe(Buffer.byteLength(serialized, "utf8"));
    expect(serialized.endsWith(`${"}".repeat(10_000)}`)).toBe(true);

    let accessorCalls = 0;
    let accessorDeep: unknown = Object.defineProperty({}, "value", {
      enumerable: true,
      get: () => { accessorCalls += 1; return "secret"; },
    });
    for (let index = 0; index < 3_000; index += 1) accessorDeep = { value: accessorDeep };
    expect(() => canonicalJsonStringify(unsafe(accessorDeep))).toThrow(/data properties/);
    expect(accessorCalls).toBe(0);

    const cyclic: { value?: unknown } = {};
    let cyclicDeep: unknown = cyclic;
    for (let index = 0; index < 3_000; index += 1) cyclicDeep = { value: cyclicDeep };
    cyclic.value = cyclicDeep;
    expect(() => canonicalJsonStringify(unsafe(cyclicDeep))).toThrow(/cycle detected/);
  });
});
