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
