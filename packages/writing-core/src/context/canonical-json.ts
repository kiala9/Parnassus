import { createHash } from "node:crypto";
import type { Sha256 } from "@muses/writing-contracts";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };

function fail(path: string, message: string): never {
  throw new TypeError(`Canonical JSON rejected ${path}: ${message}`);
}

export const CANONICAL_JSON_SERIALIZATION_VERSION_V0 = "canonical-json-v0" as const;

export type CanonicalJsonMeasureOptionsV0 = Readonly<{
  maxBytes: number;
  maxNodes: number;
  maxWidth: number;
  maxStringBytes: number;
}>;

type CanonicalFrame =
  | { kind: "VALUE"; value: unknown }
  | { kind: "TOKEN"; token: string }
  | { kind: "EXIT"; object: object };

function walkCanonicalJsonV0(
  value: unknown,
  options: CanonicalJsonMeasureOptionsV0,
  emit?: (token: string) => void,
): { bytes: number; nodes: number } {
  const stack: CanonicalFrame[] = [{ kind: "VALUE", value }];
  const active = new Set<object>();
  let bytes = 0;
  let nodes = 0;
  const token = (valueToEmit: string) => {
    bytes += Buffer.byteLength(valueToEmit, "utf8");
    if (bytes > options.maxBytes) fail("$", "canonical UTF-8 byte limit exceeded");
    emit?.(valueToEmit);
  };
  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.kind === "TOKEN") {
      token(frame.token);
      continue;
    }
    if (frame.kind === "EXIT") {
      active.delete(frame.object);
      continue;
    }
    nodes += 1;
    if (nodes > options.maxNodes) fail("$", "canonical node limit exceeded");
    const candidate = frame.value;
    if (candidate === null) {
      token("null");
      continue;
    }
    if (typeof candidate === "string") {
      if (Buffer.byteLength(candidate, "utf8") > options.maxStringBytes) fail("$", "canonical string limit exceeded");
      token(JSON.stringify(candidate));
      continue;
    }
    if (typeof candidate === "boolean") {
      token(candidate ? "true" : "false");
      continue;
    }
    if (typeof candidate === "number") {
      if (!Number.isFinite(candidate)) fail("$", "number must be finite");
      token(JSON.stringify(candidate));
      continue;
    }
    if (typeof candidate !== "object") fail("$", `${typeof candidate} is not JSON-compatible`);
    if (active.has(candidate)) fail("$", "cycle detected");
    const prototype = Object.getPrototypeOf(candidate);
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) fail("$", "object must be plain");
    const keys = Reflect.ownKeys(candidate);
    if (keys.length > options.maxWidth) fail("$", "canonical width limit exceeded");
    active.add(candidate);
    stack.push({ kind: "EXIT", object: candidate });
    if (Array.isArray(candidate)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(candidate, "length");
      if (lengthDescriptor === undefined || !("value" in lengthDescriptor) || lengthDescriptor.value > options.maxWidth) fail("$", "invalid array shape");
      const expectedKeys = new Set(Array.from({ length: lengthDescriptor.value }, (_item, index) => String(index)));
      if (keys.some((key) => key !== "length" && (typeof key !== "string" || !expectedKeys.has(key)))) fail("$", "arrays must not have extra own properties");
      stack.push({ kind: "TOKEN", token: "]" });
      for (let index = lengthDescriptor.value - 1; index >= 0; index -= 1) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, String(index));
        if (descriptor === undefined) fail(`$[${index}]`, "sparse array slot");
        if (!("value" in descriptor) || !descriptor.enumerable) fail(`$[${index}]`, "array slots must be enumerable data properties");
        stack.push({ kind: "VALUE", value: descriptor.value });
        if (index > 0) stack.push({ kind: "TOKEN", token: "," });
      }
      stack.push({ kind: "TOKEN", token: "[" });
      continue;
    }
    if (keys.some((key) => typeof key === "symbol")) fail("$", "symbol keys are not JSON-compatible");
    const sortedKeys = (keys as string[]).sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
    stack.push({ kind: "TOKEN", token: "}" });
    for (let index = sortedKeys.length - 1; index >= 0; index -= 1) {
      const key = sortedKeys[index]!;
      if (typeof key !== "string") fail("$", "symbol keys are not JSON-compatible");
      if (Buffer.byteLength(key, "utf8") > options.maxStringBytes) fail("$", "canonical key limit exceeded");
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) fail(`$.${key}`, "properties must be enumerable data properties");
      stack.push({ kind: "VALUE", value: descriptor.value });
      stack.push({ kind: "TOKEN", token: `${JSON.stringify(key)}:` });
      if (index > 0) stack.push({ kind: "TOKEN", token: "," });
    }
    stack.push({ kind: "TOKEN", token: "{" });
  }
  return { bytes, nodes };
}

/** Descriptor-safe exact canonical UTF-8 measurement without materializing the
 * complete serialized value. Limits are checked while traversing. */
export function measureCanonicalJsonUtf8V0(value: unknown, options: CanonicalJsonMeasureOptionsV0): { bytes: number; nodes: number } {
  return walkCanonicalJsonV0(value, options);
}

/** Serialize once while returning the exact traversal statistics produced by
 * the shared iterative writer. */
export function canonicalJsonStringifyMeasuredV0(value: JsonValue): { json: string; bytes: number; nodes: number } {
  const chunks: string[] = [];
  const measured = walkCanonicalJsonV0(value, {
    maxBytes: Number.MAX_SAFE_INTEGER,
    maxNodes: Number.MAX_SAFE_INTEGER,
    maxWidth: Number.MAX_SAFE_INTEGER,
    maxStringBytes: Number.MAX_SAFE_INTEGER,
  }, (valueToEmit) => chunks.push(valueToEmit));
  return { json: chunks.join(""), ...measured };
}

/** Iteratively serialize a JSON-compatible value with recursively sorted object keys. */
export function canonicalJsonStringify(value: JsonValue): string {
  return canonicalJsonStringifyMeasuredV0(value).json;
}

/** Hash the exact UTF-8 bytes of a string. */
export function sha256Utf8(value: string): Sha256 {
  return sha256Bytes(Buffer.from(value, "utf8"));
}

/** Hash an exact byte sequence without decoding or coercion. */
export function sha256Bytes(value: Uint8Array): Sha256 {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

/** Hash the canonical UTF-8 JSON representation of a value. */
export function sha256CanonicalJson(value: JsonValue): Sha256 {
  return sha256Utf8(canonicalJsonStringify(value));
}
