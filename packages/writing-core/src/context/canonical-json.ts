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

/** Descriptor-safe exact canonical UTF-8 measurement without materializing the
 * complete serialized value. Limits are checked while traversing. */
export function measureCanonicalJsonUtf8V0(value: unknown, options: CanonicalJsonMeasureOptionsV0): { bytes: number; nodes: number } {
  type Frame = { value: unknown; exit?: object };
  const stack: Frame[] = [{ value }];
  const active = new Set<object>();
  let bytes = 0;
  let nodes = 0;
  const charge = (amount: number) => {
    bytes += amount;
    if (bytes > options.maxBytes) fail("$", "canonical UTF-8 byte limit exceeded");
  };
  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.exit !== undefined) {
      active.delete(frame.exit);
      continue;
    }
    nodes += 1;
    if (nodes > options.maxNodes) fail("$", "canonical node limit exceeded");
    const candidate = frame.value;
    if (candidate === null) {
      charge(4);
      continue;
    }
    if (typeof candidate === "string") {
      if (Buffer.byteLength(candidate, "utf8") > options.maxStringBytes) fail("$", "canonical string limit exceeded");
      charge(Buffer.byteLength(JSON.stringify(candidate), "utf8"));
      continue;
    }
    if (typeof candidate === "boolean") {
      charge(candidate ? 4 : 5);
      continue;
    }
    if (typeof candidate === "number") {
      if (!Number.isFinite(candidate)) fail("$", "number must be finite");
      charge(Buffer.byteLength(JSON.stringify(candidate), "utf8"));
      continue;
    }
    if (typeof candidate !== "object") fail("$", `${typeof candidate} is not JSON-compatible`);
    if (active.has(candidate)) fail("$", "cycle detected");
    const prototype = Object.getPrototypeOf(candidate);
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) fail("$", "object must be plain");
    const keys = Reflect.ownKeys(candidate);
    if (keys.length > options.maxWidth) fail("$", "canonical width limit exceeded");
    active.add(candidate);
    stack.push({ value: null, exit: candidate });
    if (Array.isArray(candidate)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(candidate, "length");
      if (lengthDescriptor === undefined || !("value" in lengthDescriptor) || keys.length !== lengthDescriptor.value + 1 || lengthDescriptor.value > options.maxWidth) fail("$", "invalid array shape");
      charge(2 + Math.max(0, lengthDescriptor.value - 1));
      for (let index = 0; index < lengthDescriptor.value; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, String(index));
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) fail(`$[${index}]`, "array slots must be enumerable data properties");
        stack.push({ value: descriptor.value });
      }
      if (keys.some((key) => key !== "length" && (typeof key !== "string" || String(Number(key)) !== key))) fail("$", "arrays must not have extra own properties");
      continue;
    }
    charge(2 + Math.max(0, keys.length - 1));
    for (const key of keys) {
      if (typeof key !== "string") fail("$", "symbol keys are not JSON-compatible");
      if (Buffer.byteLength(key, "utf8") > options.maxStringBytes) fail("$", "canonical key limit exceeded");
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) fail(`$.${key}`, "properties must be enumerable data properties");
      charge(Buffer.byteLength(JSON.stringify(key), "utf8") + 1);
      stack.push({ value: descriptor.value });
    }
  }
  return { bytes, nodes };
}

/** Serialize a JSON-compatible value with recursively sorted object keys. */
export function canonicalJsonStringify(value: JsonValue): string {
  const serialize = (candidate: unknown, path: string, ancestors: Set<object>): string => {
    if (candidate === null) return "null";
    switch (typeof candidate) {
      case "string":
      case "boolean":
        return JSON.stringify(candidate);
      case "number":
        if (!Number.isFinite(candidate)) fail(path, "number must be finite");
        return JSON.stringify(candidate);
      case "undefined":
      case "function":
      case "symbol":
      case "bigint":
        return fail(path, `${typeof candidate} is not JSON-compatible`);
      case "object":
        break;
      default:
        return fail(path, "unsupported value");
    }
    const object = candidate as object;
    if (ancestors.has(object)) fail(path, "cycle detected");
    ancestors.add(object);
    try {
      if (Array.isArray(candidate)) {
        const items: string[] = [];
        const expectedKeys = new Set(Array.from({ length: candidate.length }, (_item, index) => String(index)));
        for (const key of Reflect.ownKeys(candidate)) {
          if (key === "length") continue;
          if (typeof key !== "string" || !expectedKeys.has(key)) fail(path, "arrays must not have extra own properties");
        }
        for (let index = 0; index < candidate.length; index += 1) {
          if (!(index in candidate)) fail(`${path}[${index}]`, "sparse array slot");
          const descriptor = Object.getOwnPropertyDescriptor(candidate, String(index));
          if (!descriptor?.enumerable || !("value" in descriptor)) fail(`${path}[${index}]`, "array slots must be enumerable data properties");
          items.push(serialize(descriptor.value, `${path}[${index}]`, ancestors));
        }
        return `[${items.join(",")}]`;
      }
      const prototype = Object.getPrototypeOf(candidate);
      if (prototype !== Object.prototype && prototype !== null) fail(path, "object must be plain");
      const ownKeys = Reflect.ownKeys(candidate);
      if (ownKeys.some((key) => typeof key === "symbol")) fail(path, "symbol keys are not JSON-compatible");
      const keys = (ownKeys as string[]).sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
      const entries = keys.map((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
        if (!descriptor?.enumerable || !("value" in descriptor)) fail(`${path}.${key}`, "properties must be enumerable data properties");
        return `${JSON.stringify(key)}:${serialize(descriptor.value, `${path}.${key}`, ancestors)}`;
      });
      return `{${entries.join(",")}}`;
    } finally {
      ancestors.delete(object);
    }
  };
  return serialize(value, "$", new Set<object>());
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
