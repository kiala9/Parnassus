import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  BookTransactionManifestSchema,
  CodexMutationIntentSchema,
  type BookTransactionManifest,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import {
  assertNoPortablePathCollisions,
  normalizeBookRelativeTargetPath,
  type BookTransactionPrepareFileInput,
  type BookTransactionPrepareInput,
  type BookTransactionManifestStore,
} from "./book-transaction-manifest-store.js";

interface ComparableTargetRecord {
  readonly path: string;
  readonly checksum: string;
  readonly tombstone: boolean;
  /** Canonical: tombstone records use record.tombstoneKind ?? "file". */
  readonly tombstoneKind: "file" | "directory";
}

interface CanonicalFileRecord {
  readonly path: string;
  readonly checksum: string;
  readonly tombstone: boolean;
  readonly tombstoneKind?: "file" | "directory";
}

interface CanonicalTransaction {
  readonly prepareInput: BookTransactionPrepareInput;
  readonly files: readonly CanonicalFileRecord[];
}

type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

const OMIT_UNDEFINED = Symbol("omit-undefined-json-property");

export interface BookTransactionCoordinatorResult {
  readonly manifest: BookTransactionManifest;
  /** True when execute found and safely resumed an existing transaction. */
  readonly resumed: boolean;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function assertSafeTransactionId(id: unknown): asserts id is string {
  if (
    typeof id !== "string"
    || id.length === 0
    || id.includes("/")
    || id.includes("\\")
    || id.includes("..")
    || id.includes(":")
    || id.includes("\0")
  ) {
    throw new Error(
      `BookTransactionCoordinator.execute: unsafe transaction id ${String(id)}`,
    );
  }
}

function normalizeAndAssertUniquePaths(
  paths: readonly string[],
  context: string,
): void {
  const seen = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) {
      throw new Error(
        `BookTransactionCoordinator.${context}: duplicate target path ${path}`,
      );
    }
    seen.add(path);
  }
  assertNoPortablePathCollisions(paths, `coordinator.${context}`);
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function snapshotJsonValue(
  value: unknown,
  path: string,
  active: Set<object>,
  allowUndefinedOmission: boolean,
): JsonValue | typeof OMIT_UNDEFINED {
  if (value === undefined) {
    if (allowUndefinedOmission) return OMIT_UNDEFINED;
    throw new Error(`${path} contains undefined outside an object property`);
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`${path} contains a non-finite number`);
    }
    return value;
  }
  if (typeof value !== "object") {
    throw new Error(`${path} contains non-JSON ${typeof value}`);
  }
  if (active.has(value)) {
    throw new Error(`${path} contains a cycle`);
  }

  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error(`${path} contains a non-plain array`);
      }
      const ownKeys = Reflect.ownKeys(value);
      for (const key of ownKeys) {
        if (typeof key === "symbol") {
          throw new Error(`${path} contains a symbol-keyed array property`);
        }
        if (key === "length") continue;
        const numeric = Number(key);
        if (
          !Number.isInteger(numeric)
          || numeric < 0
          || numeric >= value.length
          || String(numeric) !== key
        ) {
          throw new Error(`${path} contains non-index array property ${key}`);
        }
      }

      const result: JsonValue[] = [];
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor === undefined) {
          throw new Error(`${path}[${index}] is a sparse array slot`);
        }
        if (!("value" in descriptor)) {
          throw new Error(`${path}[${index}] is an accessor`);
        }
        const item = snapshotJsonValue(
          descriptor.value,
          `${path}[${index}]`,
          active,
          false,
        );
        if (item === OMIT_UNDEFINED) {
          throw new Error(`${path}[${index}] cannot be omitted`);
        }
        result.push(item);
      }
      return result;
    }

    if (!isPlainObject(value)) {
      throw new Error(`${path} contains a non-plain object`);
    }
    const result: { [key: string]: JsonValue } = Object.create(null) as {
      [key: string]: JsonValue;
    };
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === "symbol") {
        throw new Error(`${path} contains a symbol-keyed property`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !descriptor.enumerable) {
        throw new Error(`${path}.${key} contains a hidden property`);
      }
      if (!("value" in descriptor)) {
        throw new Error(`${path}.${key} is an accessor`);
      }
      const item = snapshotJsonValue(
        descriptor.value,
        `${path}.${key}`,
        active,
        true,
      );
      if (item !== OMIT_UNDEFINED) result[key] = item;
    }
    return result;
  } finally {
    active.delete(value);
  }
}

function deepFreezeJson(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return;
  }
  for (const child of Object.values(value)) deepFreezeJson(child);
  Object.freeze(value);
}

function canonicalizeIntent(raw: unknown, index: number): CodexMutationIntent {
  const parsed = CodexMutationIntentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `BookTransactionCoordinator.execute: intents[${index}] invalid: ${parsed.error.message}`,
    );
  }

  let jsonSnapshot: JsonValue | typeof OMIT_UNDEFINED;
  try {
    jsonSnapshot = snapshotJsonValue(
      parsed.data,
      `intents[${index}]`,
      new Set<object>(),
      false,
    );
  } catch (error) {
    throw new Error(
      `BookTransactionCoordinator.execute: intents[${index}] is not JSON-safe: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (jsonSnapshot === OMIT_UNDEFINED) {
    throw new Error(
      `BookTransactionCoordinator.execute: intents[${index}] cannot be omitted`,
    );
  }

  // This is the exact representation the manifest store persists. Re-parse it
  // so defaults and omitted undefined object properties have one identity.
  const durableRaw = JSON.parse(JSON.stringify(jsonSnapshot)) as unknown;
  const canonical = CodexMutationIntentSchema.parse(durableRaw);
  deepFreezeJson(canonical);
  return canonical;
}

function snapshotFile(
  raw: unknown,
  index: number,
): {
  readonly input: BookTransactionPrepareFileInput;
  readonly record: CanonicalFileRecord;
} {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(
      `BookTransactionCoordinator.execute: files[${index}] must be an object`,
    );
  }
  const file = raw as Record<PropertyKey, unknown>;
  const path = normalizeBookRelativeTargetPath(file.path as string);
  const tombstone = file.tombstone;
  if (tombstone !== undefined && tombstone !== false && tombstone !== true) {
    throw new Error(
      `BookTransactionCoordinator.execute: files[${index}] tombstone must be true|false`,
    );
  }

  const hasOwnContent = Object.prototype.hasOwnProperty.call(file, "content");
  if (tombstone === true) {
    if (hasOwnContent) {
      throw new Error(
        `BookTransactionCoordinator.execute: files[${index}] tombstone must not contain content`,
      );
    }
    const kindRaw = file.tombstoneKind;
    if (
      kindRaw !== undefined
      && kindRaw !== "file"
      && kindRaw !== "directory"
    ) {
      throw new Error(
        `BookTransactionCoordinator.execute: files[${index}] tombstoneKind must be file|directory`,
      );
    }
    const tombstoneKind = kindRaw as "file" | "directory" | undefined;
    const input = Object.freeze({
      path,
      tombstone: true as const,
      ...(tombstoneKind !== undefined ? { tombstoneKind } : {}),
    });
    const record = Object.freeze({
      path,
      checksum: sha256Hex(new Uint8Array()),
      tombstone: true,
      ...(tombstoneKind !== undefined ? { tombstoneKind } : {}),
    });
    return { input, record };
  }
  if (Object.prototype.hasOwnProperty.call(file, "tombstoneKind")) {
    throw new Error(
      `BookTransactionCoordinator.execute: files[${index}] tombstoneKind only allowed with tombstone:true`,
    );
  }

  if (!hasOwnContent) {
    throw new Error(
      `BookTransactionCoordinator.execute: files[${index}] payload requires content`,
    );
  }
  const content = file.content;
  if (typeof content !== "string" && !(content instanceof Uint8Array)) {
    throw new Error(
      `BookTransactionCoordinator.execute: files[${index}] content must be string|Uint8Array`,
    );
  }
  if (typeof content === "string") {
    const input = Object.freeze({ path, content, tombstone: false as const });
    const record = Object.freeze({
      path,
      checksum: sha256Hex(Buffer.from(content, "utf8")),
      tombstone: false,
    });
    return { input, record };
  }

  // Clone before hashing and retain only the private clone in the prepare
  // snapshot, breaking all aliases to caller-owned mutable bytes.
  const bytes = new Uint8Array(content);
  const input = Object.freeze({ path, content: bytes, tombstone: false as const });
  const record = Object.freeze({
    path,
    checksum: sha256Hex(bytes),
    tombstone: false,
  });
  return { input, record };
}

/** Fully validate, canonicalize, and detach the request before any store call. */
function canonicalizeInput(input: BookTransactionPrepareInput): CanonicalTransaction {
  if (typeof input !== "object" || input === null) {
    throw new Error("BookTransactionCoordinator.execute: input must be an object");
  }
  const raw = input as unknown as Record<PropertyKey, unknown>;

  // Capture every top-level caller value exactly once. No caller-owned object
  // is consulted after this function returns.
  const id = raw.id;
  const bookId = raw.bookId;
  const rawIntents = raw.intents;
  const hasCreatedAt = Object.prototype.hasOwnProperty.call(raw, "createdAt");
  const rawCreatedAt = hasCreatedAt ? raw.createdAt : undefined;
  const rawFiles = raw.files;

  assertSafeTransactionId(id);
  if (typeof bookId !== "string" || bookId.trim().length === 0) {
    throw new Error("BookTransactionCoordinator.execute: bookId required");
  }
  if (rawIntents !== undefined && !Array.isArray(rawIntents)) {
    throw new Error(
      "BookTransactionCoordinator.execute: intents must be undefined or an array",
    );
  }
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    throw new Error(
      "BookTransactionCoordinator.execute: files must be a non-empty array",
    );
  }

  const intentItems = rawIntents === undefined ? [] : Array.from(rawIntents);
  const fileItems = Array.from(rawFiles);
  const intents = Object.freeze(
    intentItems.map((intent, index) => canonicalizeIntent(intent, index)),
  );
  const snapshots = fileItems.map((file, index) => snapshotFile(file, index));
  const paths = snapshots.map(({ record }) => record.path);
  normalizeAndAssertUniquePaths(paths, "execute");

  const files = Object.freeze(snapshots.map(({ input: file }) => file));
  const records = Object.freeze(snapshots.map(({ record }) => record));
  const validation = BookTransactionManifestSchema.safeParse({
    id,
    bookId,
    intents,
    createdAt: hasCreatedAt ? rawCreatedAt : "coordinator-generated-at-prepare",
    status: "prepared",
    files: records,
  });
  if (!validation.success) {
    throw new Error(
      `BookTransactionCoordinator.execute: input invalid: ${validation.error.message}`,
    );
  }

  const prepareInput: BookTransactionPrepareInput = Object.freeze({
    id: validation.data.id,
    bookId: validation.data.bookId,
    intents,
    ...(hasCreatedAt ? { createdAt: validation.data.createdAt } : {}),
    files,
  });
  return Object.freeze({ prepareInput, files: records });
}

function comparableFileRecords(
  files: readonly {
    readonly path: string;
    readonly checksum: string;
    readonly tombstone?: boolean | undefined;
    readonly tombstoneKind?: "file" | "directory" | undefined;
  }[],
  context: string,
): readonly ComparableTargetRecord[] {
  const normalized = files.map((file) => {
    const tombstone = file.tombstone === true;
    return {
      path: normalizeBookRelativeTargetPath(file.path),
      checksum: file.checksum,
      tombstone,
      // Directory must round-trip; legacy undefined → file.
      tombstoneKind: (tombstone
        ? (file.tombstoneKind ?? "file")
        : "file") as "file" | "directory",
    };
  });
  normalizeAndAssertUniquePaths(
    normalized.map((file) => file.path),
    context,
  );
  return normalized;
}

function comparableManifestFiles(
  manifest: BookTransactionManifest,
): readonly ComparableTargetRecord[] {
  const files = (manifest.files ?? []).map((file) => ({
    path: file.path,
    checksum: file.checksum,
    tombstone: file.tombstone,
    tombstoneKind: file.tombstoneKind,
  }));
  return comparableFileRecords(files, "existing");
}

function assertExistingMatches(
  existing: BookTransactionManifest,
  desired: CanonicalTransaction,
): void {
  const input = desired.prepareInput;
  if (existing.id !== input.id) {
    throw new Error(
      `BookTransactionCoordinator.execute: existing transaction id mismatch for ${input.id}`,
    );
  }
  if (existing.bookId !== input.bookId) {
    throw new Error(
      `BookTransactionCoordinator.execute: existing transaction ${input.id} bookId mismatch`,
    );
  }
  if (!isDeepStrictEqual(existing.intents ?? [], input.intents ?? [])) {
    throw new Error(
      `BookTransactionCoordinator.execute: existing transaction ${input.id} intents mismatch`,
    );
  }
  if (
    !isDeepStrictEqual(
      comparableManifestFiles(existing),
      comparableFileRecords(desired.files, "desired"),
    )
  ) {
    throw new Error(
      `BookTransactionCoordinator.execute: existing transaction ${input.id} files mismatch`,
    );
  }
}

/**
 * Bounded prepare/commit coordinator with fail-closed same-process retries.
 *
 * It deliberately delegates every commit attempt, including an already
 * committed manifest, so the store can perform its idempotent staging cleanup.
 * Commit faults are allowed to escape to keep the caller's gate pending.
 */
export class BookTransactionCoordinator {
  constructor(private readonly store: BookTransactionManifestStore) {}

  execute(input: BookTransactionPrepareInput): BookTransactionCoordinatorResult {
    // Complete validation, canonicalization, cloning, and hashing before the
    // first store call. All later work uses only this detached snapshot.
    const desired = canonicalizeInput(input);
    const { id } = desired.prepareInput;
    const existing = this.store.readManifest(id);

    if (existing !== null) {
      assertExistingMatches(existing, desired);
      return { manifest: this.store.commit(id), resumed: true };
    }

    this.store.prepare(desired.prepareInput);
    return { manifest: this.store.commit(id), resumed: false };
  }
}
