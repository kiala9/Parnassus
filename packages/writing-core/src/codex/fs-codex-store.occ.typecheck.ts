import type { CodexStore } from "./fs-codex-store.js";

type Assert<T extends true> = T;
type AssertFalse<T extends false> = T;
type IsPublic<Key extends PropertyKey> = Key extends keyof CodexStore ? true : false;

// Raw applyBatch must not be a public OCC bypass.
type _NoPublicApplyBatch = AssertFalse<IsPublic<"applyBatch">>;
// Stale side-channel getter must not exist.
type _NoPublicLastChangedIds = AssertFalse<IsPublic<"getLastChangedIds">>;

// Seed kernel is public but versioned: each item requires expectedVersion number|null.
// null = create-only; number = OCC match against the version the caller actually read.
type SeedBatchItem = Parameters<CodexStore["applyBatchForSeed"]>[0][number];
type _SeedBatchHasInput = Assert<"input" extends keyof SeedBatchItem ? true : false>;
type _SeedBatchHasExpectedVersion = Assert<
  "expectedVersion" extends keyof SeedBatchItem ? true : false
>;
type _SeedExpectedVersionRequired = Assert<
  undefined extends SeedBatchItem["expectedVersion"] ? false : true
>;
type _SeedExpectedVersionShape = Assert<
  SeedBatchItem["expectedVersion"] extends number | null
    ? number extends SeedBatchItem["expectedVersion"]
      ? null extends SeedBatchItem["expectedVersion"]
        ? true
        : false
      : false
    : false
>;
// Seed is not a freeform CodexOp[] stream.
type _SeedBatchNotCodexOp = AssertFalse<"type" extends keyof SeedBatchItem ? true : false>;

// Public archive requires the version actually read by the caller.
type ArchiveArgs = Parameters<CodexStore["archive"]>;
type _ArchiveHasExpectedVersion = Assert<undefined extends ArchiveArgs[1] ? false : true>;

// Public update requires expectedVersion (versioned OCC).
type UpdateArgs = Parameters<CodexStore["update"]>;
type _UpdateHasExpectedVersion = Assert<undefined extends UpdateArgs[1] ? false : true>;

// Batch callers receive changed ids from the operation result.
type ApplyOpsResult = ReturnType<CodexStore["applyOps"]>;
type _ApplyOpsReturnsChangedIds = Assert<"changedIds" extends keyof ApplyOpsResult ? true : false>;

export {};
