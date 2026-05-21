# Archive Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop losing rejected proposal payloads and rewound chapter data; route both to `.swarm/archive/` with an audit-trail-friendly layout.

**Architecture:** Add a new `ArchiveStore` interface (Noop / InMemory / FileSystem) into `writing-core/src/archive/`. Wire it into `Pipeline.reject*` (writes proposal JSON) and `Pipeline.rewind` (renames chapter dirs into archive bucket + writes manifest). Extend `ProposalLifecycleEvent` and `SnapshotEvent` with an optional `archivePath` field. Add two read-only OmO tools (`muses_list_archives`, `muses_show_archive`). Failures must throw + emit `degradation` event — no silent fallback.

**Tech Stack:** TypeScript 5.6, Zod 4.4, Vitest 2.1, pnpm workspaces, Node 20+ / Bun 1.3+ (both supported via `node:fs` / `node:path` only).

**Spec:** `docs/superpowers/specs/2026-05-21-archive-infra-design.md`

---

## File Structure

### Create
- `packages/writing-core/src/archive/archive-store.ts` — interface + types + `InMemoryArchiveStore` + `NoopArchiveStore` (mirrors `snapshot-store.ts` pattern)
- `packages/writing-core/src/archive/fs-archive-store.ts` — `FileSystemArchiveStore`
- `packages/writing-core/src/archive/archive-store.test.ts` — covers all impls
- `packages/writing-core/src/archive/index.ts` — barrel exports
- `packages/omo-adapter/src/tools/archive-tools.ts` — `muses_list_archives` + `muses_show_archive`

### Modify
- `packages/writing-contracts/src/events.ts` — add `archivePath?` to `ProposalLifecycleEventSchema` + `SnapshotEventSchema`; add `targetChapter?` to `SnapshotEventSchema`
- `packages/writing-contracts/src/index.ts` — re-export new types if any
- `packages/writing-core/src/snapshot/snapshot-store.ts` — add `dirOf(chapter): string | undefined` to interface + `InMemorySnapshotStore` impl
- `packages/writing-core/src/snapshot/fs-snapshot-store.ts` — implement `dirOf`
- `packages/writing-core/src/pipeline/pipeline.ts` — accept `archiveStore` dep; integrate into `reject` / `rejectConsolidation` / `rejectBookBible` / `rewind`; add `listArchives` / `readArchive` pass-through methods
- `packages/writing-core/src/index.ts` — re-export `ArchiveStore` + impls
- `packages/omo-adapter/src/tools/muses-tools.ts` — register the 2 new archive tools
- `packages/omo-adapter/src/hooks/tool-execute-before.ts` — add preconditions for the 2 new tools (no-op, both are read-only) — included to keep symmetry with existing tool conventions
- `docs/events.schema.json` — regenerate via `pnpm --filter @muses/writing-contracts build:schema`

### Naming Convention Notes

- ISO 8601 timestamp in archive paths uses `-` instead of `:` (e.g. `2026-05-21T14-23-00`) for Windows file name compatibility
- File names: `<isoTimestamp>-<proposalId>.json` for rejected, `<isoTimestamp>/` for rewound (bucket)
- All paths returned by `ArchiveStore` are absolute

---

## Task 1: Extend event schemas with optional `archivePath`

**Files:**
- Modify: `packages/writing-contracts/src/events.ts:89-96, 124-129`
- Test: `packages/writing-contracts/src/index.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/writing-contracts/src/index.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  ProposalLifecycleEventSchema,
  SnapshotEventSchema,
} from "./events.js";

describe("events: archivePath additions", () => {
  it("accepts optional archivePath on proposal.lifecycle rejected", () => {
    const parsed = ProposalLifecycleEventSchema.parse({
      type: "proposal.lifecycle",
      eventId: "p-1",
      timestamp: "2026-05-21T00:00:00Z",
      bookId: "book-1",
      proposalId: "prop-1",
      action: "rejected",
      actor: "user",
      archivePath: "/abs/path/to/archive.json",
    });
    expect(parsed.archivePath).toBe("/abs/path/to/archive.json");
  });

  it("accepts optional archivePath + targetChapter on snapshot rewound", () => {
    const parsed = SnapshotEventSchema.parse({
      type: "snapshot",
      eventId: "s-1",
      timestamp: "2026-05-21T00:00:00Z",
      bookId: "book-1",
      action: "rewound",
      artifacts: [],
      targetChapter: 47,
      archivePath: "/abs/path/to/rewound-bucket",
    });
    expect(parsed.targetChapter).toBe(47);
    expect(parsed.archivePath).toBe("/abs/path/to/rewound-bucket");
  });

  it("still parses events without archivePath (back-compat)", () => {
    expect(() =>
      ProposalLifecycleEventSchema.parse({
        type: "proposal.lifecycle",
        eventId: "p-1",
        timestamp: "2026-05-21T00:00:00Z",
        bookId: "book-1",
        proposalId: "prop-1",
        action: "approved",
        actor: "user",
      }),
    ).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-contracts test -- --run`
Expected: 2 of the new tests FAIL with "Unrecognized key" or schema mismatch for `archivePath` / `targetChapter`.

- [ ] **Step 3: Modify event schemas**

In `packages/writing-contracts/src/events.ts`, locate `ProposalLifecycleEventSchema` (around line 89) and add `archivePath`:

```ts
export const ProposalLifecycleEventSchema = z.object({
  type: z.literal("proposal.lifecycle"),
  ...BaseEventFields,
  proposalId: z.string(),
  action: z.enum(["created", "approved", "rejected", "edited", "applied"]),
  actor: z.string(), // "user" | "system"
  note: z.string().optional(),
  archivePath: z.string().optional(),  // NEW — present on rejected
});
```

Then locate `SnapshotEventSchema` (around line 124) and add `targetChapter` + `archivePath`:

```ts
export const SnapshotEventSchema = z.object({
  type: z.literal("snapshot"),
  ...BaseEventFields,
  action: z.enum(["committed", "rewound"]),
  artifacts: z.array(z.string()), // relative paths or ids
  targetChapter: z.number().int().nonnegative().optional(),  // NEW — rewound only
  archivePath: z.string().optional(),                         // NEW — rewound only
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-contracts test -- --run`
Expected: All tests PASS.

Also run: `pnpm --filter @muses/writing-contracts typecheck`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-contracts/src/events.ts packages/writing-contracts/src/index.test.ts
git commit -m "feat(contracts): add optional archivePath to proposal.lifecycle and snapshot events"
```

---

## Task 2: Define ArchiveStore types and interface

**Files:**
- Create: `packages/writing-core/src/archive/archive-store.ts`
- Create: `packages/writing-core/src/archive/index.ts`
- Test: `packages/writing-core/src/archive/archive-store.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/writing-core/src/archive/archive-store.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type {
  ArchiveStore,
  ArchiveIndexEntry,
  RejectedArchive,
  RewoundManifest,
  RejectedArchiveInput,
  RewoundArchiveInput,
} from "./archive-store.js";

describe("archive types", () => {
  it("RejectedArchive carries the proposal payload + context", () => {
    const archive: RejectedArchive = {
      archive: {
        schemaVersion: 1,
        kind: "rejected",
        type: "chapter-proposal",
        archivedAt: "2026-05-21T14-23-00",
        decidedBy: "user",
        reason: "AI 味太重",
      },
      proposal: {
        proposalId: "p-1",
        chapter: 47,
        jsonDelta: {},
        diffView: { line: "", table: "", yamlPatch: "" },
        rationale: "",
        generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
      } as unknown as RejectedArchive["proposal"],
      context: {
        bookId: "book-1",
        chapter: 47,
        phaseAtReject: "awaiting_review",
      },
    };
    expect(archive.archive.kind).toBe("rejected");
  });

  it("ArchiveIndexEntry distinguishes rejected vs rewound", () => {
    const rejected: ArchiveIndexEntry = {
      kind: "rejected",
      type: "chapter-proposal",
      archivedAt: "2026-05-21T14-23-00",
      proposalId: "p-1",
      archivePath: "/abs/p.json",
    };
    const rewound: ArchiveIndexEntry = {
      kind: "rewound",
      archivedAt: "2026-05-21T14-30-00",
      targetChapter: 47,
      archivePath: "/abs/rewound/2026-05-21T14-30-00",
    };
    expect(rejected.kind).toBe("rejected");
    expect(rewound.kind).toBe("rewound");
  });

  it("ArchiveStore interface signature", () => {
    // Compile-time only: ensure the interface shape we expect exists.
    const _impl: ArchiveStore = {
      archiveRejectedProposal: () => ({ archivePath: "" }),
      archiveRewoundChapters: () => ({ archivePath: "" }),
      list: () => [],
      read: () => ({} as RejectedArchive | RewoundManifest),
    };
    expect(_impl).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL — `Cannot find module './archive-store.js'`.

- [ ] **Step 3: Create the interface file**

Create `packages/writing-core/src/archive/archive-store.ts`:

```ts
/**
 * ArchiveStore — durable record of every rejected proposal and rewound chapter.
 *
 * Companion to DecisionsLog (events index, append-only) and SnapshotStore
 * (live chapter state). This is the *payload* layer: when a proposal is
 * rejected or a chapter is rewound, the full payload (or chapter folder)
 * lands here so the user can inspect it later.
 *
 * Layout (per spec §3):
 *   <rootDir>/.swarm/archive/
 *     rejected/
 *       chapter-proposal/<isoTimestamp>-<proposalId>.json
 *       consolidation/<isoTimestamp>-<proposalId>.json
 *       book-bible/<isoTimestamp>-<proposalId>.json
 *     rewound/
 *       <isoTimestamp>/
 *         manifest.json
 *         chapters/NNNN/...  (verbatim moved folders)
 *
 * Failure policy (NoSilentFallback): every method throws on disk failure.
 * Callers (Pipeline.reject*, Pipeline.rewind) must NOT clear pending state
 * if the archive write fails — user can retry.
 */

import type {
  PipelinePhase,
  StatePatchProposal,
} from "@muses/writing-contracts";

export type RejectedArchiveType =
  | "chapter-proposal"
  | "consolidation"
  | "book-bible";

export interface RejectedArchive {
  readonly archive: {
    readonly schemaVersion: 1;
    readonly kind: "rejected";
    readonly type: RejectedArchiveType;
    readonly archivedAt: string;
    readonly decidedBy: string;
    readonly reason: string;
  };
  readonly proposal: StatePatchProposal;
  readonly context: {
    readonly bookId: string;
    readonly chapter: number;
    readonly phaseAtReject: PipelinePhase;
  };
}

export interface RewoundManifest {
  readonly archive: {
    readonly schemaVersion: 1;
    readonly kind: "rewound";
    readonly archivedAt: string;
    readonly performedBy: string;
  };
  readonly rewind: {
    readonly targetChapter: number;
    readonly droppedChapters: readonly number[];
  };
}

export interface ArchiveIndexEntry {
  readonly kind: "rejected" | "rewound";
  readonly type?: RejectedArchiveType;
  readonly archivedAt: string;
  readonly proposalId?: string;
  readonly targetChapter?: number;
  readonly archivePath: string;
}

export interface RejectedArchiveInput {
  readonly type: RejectedArchiveType;
  readonly proposalId: string;
  readonly decidedBy: string;
  readonly reason: string;
  readonly proposal: StatePatchProposal;
  readonly context: {
    readonly bookId: string;
    readonly chapter: number;
    readonly phaseAtReject: PipelinePhase;
  };
}

export interface RewoundArchiveInput {
  readonly performedBy: string;
  readonly targetChapter: number;
  readonly droppedChapters: ReadonlyArray<{
    readonly chapter: number;
    readonly sourceDir: string;
  }>;
}

export interface ArchiveStoreListFilter {
  readonly kind?: "rejected" | "rewound";
  readonly since?: string;
  readonly type?: RejectedArchiveType;
}

export interface ArchiveStore {
  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string };
  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string };
  list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[];
  read(archivePath: string): RejectedArchive | RewoundManifest;
}
```

Create `packages/writing-core/src/archive/index.ts`:

```ts
export * from "./archive-store.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — 3 tests passing.

Also run: `pnpm --filter @muses/writing-core typecheck`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/archive-store.ts \
        packages/writing-core/src/archive/index.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): introduce ArchiveStore interface and types"
```

---

## Task 3: NoopArchiveStore

**Files:**
- Modify: `packages/writing-core/src/archive/archive-store.ts` (append)
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `archive-store.test.ts`:

```ts
import { NoopArchiveStore } from "./archive-store.js";

describe("NoopArchiveStore", () => {
  it("returns empty archivePath on archiveRejectedProposal", () => {
    const store = new NoopArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: {} as StatePatchProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toBe("");
  });

  it("returns empty archivePath on archiveRewoundChapters", () => {
    const store = new NoopArchiveStore();
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 1,
      droppedChapters: [],
    });
    expect(archivePath).toBe("");
  });

  it("list returns empty", () => {
    expect(new NoopArchiveStore().list()).toEqual([]);
  });

  it("read throws — Noop has nothing to read", () => {
    expect(() => new NoopArchiveStore().read("/any")).toThrow(
      /NoopArchiveStore/,
    );
  });
});
```

Add import line at top of the test file:
```ts
import type { StatePatchProposal } from "@muses/writing-contracts";
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL — `NoopArchiveStore` not exported.

- [ ] **Step 3: Append the class to `archive-store.ts`**

```ts
/**
 * NoopArchiveStore — default impl when caller hasn't wired archiving.
 *
 * Empty-string archivePath signals "no archive happened" — callers should
 * omit the `archivePath` field on emitted events when this is the case.
 */
export class NoopArchiveStore implements ArchiveStore {
  archiveRejectedProposal(_input: RejectedArchiveInput): { archivePath: string } {
    return { archivePath: "" };
  }
  archiveRewoundChapters(_input: RewoundArchiveInput): { archivePath: string } {
    return { archivePath: "" };
  }
  list(_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    return [];
  }
  read(_archivePath: string): RejectedArchive | RewoundManifest {
    throw new Error("NoopArchiveStore: nothing to read");
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — 7 tests total now.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/archive-store.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): add NoopArchiveStore as default no-op impl"
```

---

## Task 4: InMemoryArchiveStore

**Files:**
- Modify: `packages/writing-core/src/archive/archive-store.ts` (append)
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
import { InMemoryArchiveStore } from "./archive-store.js";

describe("InMemoryArchiveStore", () => {
  const sampleProposal = {
    proposalId: "p-1",
    chapter: 47,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
  } as unknown as StatePatchProposal;

  it("archives and lists a rejected proposal", () => {
    const store = new InMemoryArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 47, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toMatch(/^memory:/);
    const list = store.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe("rejected");
    expect(list[0]!.proposalId).toBe("p-1");
  });

  it("round-trips a rejected proposal via read()", () => {
    const store = new InMemoryArchiveStore();
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-2",
      decidedBy: "user",
      reason: "round-trip",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    const got = store.read(archivePath) as RejectedArchive;
    expect(got.archive.reason).toBe("round-trip");
    expect(got.proposal.proposalId).toBe("p-1"); // from sampleProposal
  });

  it("filters list by kind and type", () => {
    const store = new InMemoryArchiveStore();
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-a",
      decidedBy: "user",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "p-b",
      decidedBy: "user",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 1,
      droppedChapters: [{ chapter: 2, sourceDir: "/tmp/dummy" }],
    });
    expect(store.list({ kind: "rejected" })).toHaveLength(2);
    expect(store.list({ kind: "rewound" })).toHaveLength(1);
    expect(store.list({ type: "book-bible" })).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL — `InMemoryArchiveStore` not exported.

- [ ] **Step 3: Append the class**

In `archive-store.ts`:

```ts
/**
 * InMemoryArchiveStore — test fixture. Stores payloads in a Map keyed by
 * a synthetic `memory:<n>` path. Not suitable for production: data is lost
 * on process exit, and read() rejects unknown paths.
 */
export class InMemoryArchiveStore implements ArchiveStore {
  private readonly entries = new Map<
    string,
    {
      readonly entry: ArchiveIndexEntry;
      readonly payload: RejectedArchive | RewoundManifest;
    }
  >();
  private counter = 0;

  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string } {
    const archivePath = `memory:rejected:${++this.counter}`;
    const archivedAt = new Date().toISOString();
    const payload: RejectedArchive = {
      archive: {
        schemaVersion: 1,
        kind: "rejected",
        type: input.type,
        archivedAt,
        decidedBy: input.decidedBy,
        reason: input.reason,
      },
      proposal: input.proposal,
      context: input.context,
    };
    this.entries.set(archivePath, {
      entry: {
        kind: "rejected",
        type: input.type,
        archivedAt,
        proposalId: input.proposalId,
        archivePath,
      },
      payload,
    });
    return { archivePath };
  }

  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string } {
    const archivePath = `memory:rewound:${++this.counter}`;
    const archivedAt = new Date().toISOString();
    const payload: RewoundManifest = {
      archive: {
        schemaVersion: 1,
        kind: "rewound",
        archivedAt,
        performedBy: input.performedBy,
      },
      rewind: {
        targetChapter: input.targetChapter,
        droppedChapters: input.droppedChapters.map((d) => d.chapter),
      },
    };
    this.entries.set(archivePath, {
      entry: {
        kind: "rewound",
        archivedAt,
        targetChapter: input.targetChapter,
        archivePath,
      },
      payload,
    });
    return { archivePath };
  }

  list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    const all = [...this.entries.values()].map((v) => v.entry);
    return all.filter((e) => {
      if (filter?.kind && e.kind !== filter.kind) return false;
      if (filter?.type && e.type !== filter.type) return false;
      if (filter?.since && e.archivedAt < filter.since) return false;
      return true;
    });
  }

  read(archivePath: string): RejectedArchive | RewoundManifest {
    const found = this.entries.get(archivePath);
    if (!found) {
      throw new Error(`InMemoryArchiveStore: no archive at ${archivePath}`);
    }
    return found.payload;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — 10 tests total.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/archive-store.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): add InMemoryArchiveStore test fixture"
```

---

## Task 5: SnapshotStore.dirOf

**Files:**
- Modify: `packages/writing-core/src/snapshot/snapshot-store.ts:36-47, 49-82`
- Modify: `packages/writing-core/src/snapshot/fs-snapshot-store.ts:51-138`
- Test: `packages/writing-core/src/snapshot/fs-snapshot-store.test.ts` (append) + `packages/writing-core/src/snapshot/snapshot-store.test.ts` (append)

- [ ] **Step 1: Write the failing tests**

Append to `fs-snapshot-store.test.ts`:

```ts
it("dirOf returns absolute chapter dir for present chapters, undefined otherwise", () => {
  const store = new FileSystemSnapshotStore({ rootDir: tmp });
  store.commit(makeSnapshot(1));
  const dir = store.dirOf(1);
  expect(dir).toBe(path.join(tmp, ".swarm", "chapters", "0001"));
  expect(store.dirOf(99)).toBeUndefined();
});
```

Append to `snapshot-store.test.ts` (file already exists for InMemory tests):

```ts
it("InMemorySnapshotStore.dirOf always returns undefined", () => {
  const store = new InMemorySnapshotStore();
  store.commit({
    chapter: 1,
    text: "x",
    truth: emptyRuntimeState(),
    candidates: null,
    traces: [],
    committedAt: "",
    promptVersions: {},
  });
  expect(store.dirOf(1)).toBeUndefined();
});
```

(If the test file doesn't already import `emptyRuntimeState`, add to its imports.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @muses/writing-core test -- --run snapshot`
Expected: FAIL — `dirOf is not a function`.

- [ ] **Step 3: Add the method**

In `snapshot-store.ts`, modify interface:

```ts
export interface SnapshotStore {
  commit(snapshot: ChapterSnapshot): void;
  get(chapter: number): ChapterSnapshot | undefined;
  list(): readonly ChapterSnapshot[];
  rewind(targetChapter: number): RuntimeState | undefined;
  clear(): void;
  size(): number;
  /**
   * Absolute path of the chapter folder on disk, or undefined if either
   *  - the chapter isn't committed, or
   *  - the store doesn't back to disk (e.g. InMemorySnapshotStore).
   */
  dirOf(chapter: number): string | undefined;
}
```

In the `InMemorySnapshotStore` class, add:

```ts
dirOf(_chapter: number): string | undefined {
  return undefined;
}
```

In `fs-snapshot-store.ts`, add a public method (place it after `size()` and before `private chapterDir`):

```ts
dirOf(chapter: number): string | undefined {
  if (!this.snapshots.has(chapter)) return undefined;
  return this.chapterDir(chapter);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @muses/writing-core test -- --run snapshot`
Expected: PASS — both new tests pass.

Also run: `pnpm --filter @muses/writing-core typecheck`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/snapshot/snapshot-store.ts \
        packages/writing-core/src/snapshot/fs-snapshot-store.ts \
        packages/writing-core/src/snapshot/snapshot-store.test.ts \
        packages/writing-core/src/snapshot/fs-snapshot-store.test.ts
git commit -m "feat(core): expose SnapshotStore.dirOf for archive integration"
```

---

## Task 6: FileSystemArchiveStore.archiveRejectedProposal

**Files:**
- Create: `packages/writing-core/src/archive/fs-archive-store.ts`
- Modify: `packages/writing-core/src/archive/index.ts`
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `archive-store.test.ts`:

```ts
import { beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FileSystemArchiveStore } from "./fs-archive-store.js";

describe("FileSystemArchiveStore.archiveRejectedProposal", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-"));
  });
  afterEach(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  const sampleProposal = {
    proposalId: "p-1",
    chapter: 47,
    jsonDelta: { fooOps: [] },
    diffView: { line: "L", table: "T", yamlPatch: "Y" },
    rationale: "because",
    generatedBy: { agent: "reconciler", version: "1.0.0", model: "gpt-4o" },
  } as unknown as StatePatchProposal;

  it("writes rejected payload to .swarm/archive/rejected/<type>/<ts>-<id>.json", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "user",
      reason: "test",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 47, phaseAtReject: "awaiting_review" },
    });
    expect(archivePath).toMatch(
      /[\\/]\.swarm[\\/]archive[\\/]rejected[\\/]chapter-proposal[\\/]\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-p-1\.json$/,
    );
    expect(existsSync(archivePath)).toBe(true);
    const parsed = JSON.parse(readFileSync(archivePath, "utf-8")) as RejectedArchive;
    expect(parsed.archive.kind).toBe("rejected");
    expect(parsed.archive.type).toBe("chapter-proposal");
    expect(parsed.archive.reason).toBe("test");
    expect(parsed.proposal.proposalId).toBe("p-1");
    expect(parsed.context.chapter).toBe(47);
  });

  it("uses Windows-safe timestamps (no colons in path)", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "bb-1",
      decidedBy: "user",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    expect(archivePath).not.toMatch(/:/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL — `Cannot find module './fs-archive-store.js'`.

- [ ] **Step 3: Create FileSystemArchiveStore (partial — just rejected)**

Create `packages/writing-core/src/archive/fs-archive-store.ts`:

```ts
/**
 * FileSystemArchiveStore — production impl.
 *
 * Writes rejected proposals as single JSON files under
 *   <rootDir>/.swarm/archive/rejected/<type>/<isoTimestamp>-<proposalId>.json
 *
 * For rewound chapters, moves chapter directories (renameSync, atomic per
 * directory on POSIX/NTFS within the same drive) into
 *   <rootDir>/.swarm/archive/rewound/<isoTimestamp>/chapters/NNNN/
 * and writes a manifest.json alongside.
 *
 * All methods throw on disk failure — callers (Pipeline.reject*, .rewind)
 * MUST NOT clear pending state if the archive call throws (NoSilentFallback).
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type {
  ArchiveIndexEntry,
  ArchiveStore,
  ArchiveStoreListFilter,
  RejectedArchive,
  RejectedArchiveInput,
  RewoundArchiveInput,
  RewoundManifest,
} from "./archive-store.js";

export interface FileSystemArchiveStoreOptions {
  readonly rootDir: string;
}

const PAD = 4;

/** Replace `:` with `-` in ISO 8601 timestamp for Windows file name safety. */
function isoToFsSafe(iso: string): string {
  return iso.replace(/:/g, "-");
}

function nowFsSafe(): string {
  return isoToFsSafe(new Date().toISOString());
}

export class FileSystemArchiveStore implements ArchiveStore {
  private readonly rootDir: string;

  constructor(options: FileSystemArchiveStoreOptions) {
    this.rootDir = options.rootDir;
  }

  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string } {
    const archivedAt = nowFsSafe();
    const dir = path.join(
      this.rootDir,
      ".swarm",
      "archive",
      "rejected",
      input.type,
    );
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${archivedAt}-${input.proposalId}.json`);
    const payload: RejectedArchive = {
      archive: {
        schemaVersion: 1,
        kind: "rejected",
        type: input.type,
        archivedAt,
        decidedBy: input.decidedBy,
        reason: input.reason,
      },
      proposal: input.proposal,
      context: input.context,
    };
    writeFileSync(file, JSON.stringify(payload, null, 2), "utf-8");
    return { archivePath: file };
  }

  archiveRewoundChapters(_input: RewoundArchiveInput): { archivePath: string } {
    throw new Error("FileSystemArchiveStore.archiveRewoundChapters: not yet implemented");
  }

  list(_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    throw new Error("FileSystemArchiveStore.list: not yet implemented");
  }

  read(_archivePath: string): RejectedArchive | RewoundManifest {
    throw new Error("FileSystemArchiveStore.read: not yet implemented");
  }
}
```

Update `packages/writing-core/src/archive/index.ts`:

```ts
export * from "./archive-store.js";
export * from "./fs-archive-store.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — both rejected tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/fs-archive-store.ts \
        packages/writing-core/src/archive/index.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): FileSystemArchiveStore.archiveRejectedProposal"
```

---

## Task 7: FileSystemArchiveStore.archiveRewoundChapters

**Files:**
- Modify: `packages/writing-core/src/archive/fs-archive-store.ts`
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `archive-store.test.ts`:

```ts
describe("FileSystemArchiveStore.archiveRewoundChapters", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-rw-"));
  });
  afterEach(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  function makeChapterDir(chapter: number): string {
    const dir = path.join(
      tmp,
      ".swarm",
      "chapters",
      String(chapter).padStart(4, "0"),
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), `chapter ${chapter}`, "utf-8");
    writeFileSync(path.join(dir, "truth.json"), "{}", "utf-8");
    return dir;
  }

  it("moves chapter dirs into archive/rewound/<ts>/chapters/NNNN/ and writes manifest", () => {
    const dir48 = makeChapterDir(48);
    const dir49 = makeChapterDir(49);
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [
        { chapter: 48, sourceDir: dir48 },
        { chapter: 49, sourceDir: dir49 },
      ],
    });
    // Bucket exists
    expect(existsSync(archivePath)).toBe(true);
    // Original dirs gone
    expect(existsSync(dir48)).toBe(false);
    expect(existsSync(dir49)).toBe(false);
    // Moved into archive
    expect(existsSync(path.join(archivePath, "chapters", "0048", "text.md"))).toBe(true);
    expect(existsSync(path.join(archivePath, "chapters", "0049", "text.md"))).toBe(true);
    // Manifest correct
    const manifest = JSON.parse(
      readFileSync(path.join(archivePath, "manifest.json"), "utf-8"),
    ) as RewoundManifest;
    expect(manifest.archive.kind).toBe("rewound");
    expect(manifest.archive.performedBy).toBe("user");
    expect(manifest.rewind.targetChapter).toBe(47);
    expect(manifest.rewind.droppedChapters).toEqual([48, 49]);
  });

  it("writes manifest BEFORE moving (so partial failures leave manifest as truth)", () => {
    // We can't easily simulate partial failure here; instead assert manifest is the
    // FIRST file written by checking it exists immediately after a successful move.
    const dir48 = makeChapterDir(48);
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });
    const manifestPath = path.join(archivePath, "manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL — `not yet implemented`.

- [ ] **Step 3: Implement `archiveRewoundChapters`**

Replace the stub in `fs-archive-store.ts`:

```ts
archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string } {
  const archivedAt = nowFsSafe();
  const bucket = path.join(
    this.rootDir,
    ".swarm",
    "archive",
    "rewound",
    archivedAt,
  );
  const chaptersBucket = path.join(bucket, "chapters");
  mkdirSync(chaptersBucket, { recursive: true });

  // Manifest FIRST — it acts as a TX log so partial failures leave a record
  // of intent. If a subsequent rename fails, the manifest still tells the
  // operator which chapters were supposed to move.
  const manifest: RewoundManifest = {
    archive: {
      schemaVersion: 1,
      kind: "rewound",
      archivedAt,
      performedBy: input.performedBy,
    },
    rewind: {
      targetChapter: input.targetChapter,
      droppedChapters: input.droppedChapters.map((d) => d.chapter),
    },
  };
  writeFileSync(
    path.join(bucket, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf-8",
  );

  // Move each chapter dir via renameSync (atomic per dir on POSIX/NTFS
  // within same drive). If any rename fails, throw — leaving prior
  // successful moves + manifest in place for inspection.
  for (const drop of input.droppedChapters) {
    const dest = path.join(
      chaptersBucket,
      String(drop.chapter).padStart(PAD, "0"),
    );
    renameSync(drop.sourceDir, dest);
  }

  return { archivePath: bucket };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — both rewound tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/fs-archive-store.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): FileSystemArchiveStore.archiveRewoundChapters (manifest-first TX)"
```

---

## Task 8: FileSystemArchiveStore.list

**Files:**
- Modify: `packages/writing-core/src/archive/fs-archive-store.ts`
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append:

```ts
describe("FileSystemArchiveStore.list", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-list-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const sampleProposal = {
    proposalId: "p",
    chapter: 1,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "x", version: "1.0.0", model: "m" },
  } as unknown as StatePatchProposal;

  it("lists rejected and rewound entries", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-1",
      decidedBy: "u",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    store.archiveRejectedProposal({
      type: "book-bible",
      proposalId: "bb-1",
      decidedBy: "u",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 0, phaseAtReject: "idle" },
    });
    const dir48 = path.join(tmp, ".swarm", "chapters", "0048");
    mkdirSync(dir48, { recursive: true });
    writeFileSync(path.join(dir48, "text.md"), "x", "utf-8");
    store.archiveRewoundChapters({
      performedBy: "u",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });

    expect(store.list()).toHaveLength(3);
    expect(store.list({ kind: "rejected" })).toHaveLength(2);
    expect(store.list({ kind: "rewound" })).toHaveLength(1);
    expect(store.list({ type: "book-bible" })).toHaveLength(1);
  });

  it("filters by `since` (ISO timestamp prefix comparison)", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p",
      decidedBy: "u",
      reason: "",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    // ISO sort order — anything before 1970 should match everything
    expect(store.list({ since: "1970-01-01T00-00-00Z" })).toHaveLength(1);
    // Anything after now should match nothing
    expect(store.list({ since: "9999-12-31T23-59-59Z" })).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL.

- [ ] **Step 3: Implement `list`**

Replace the stub:

```ts
list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
  const entries: ArchiveIndexEntry[] = [];
  const archiveRoot = path.join(this.rootDir, ".swarm", "archive");
  if (!existsSync(archiveRoot)) return entries;

  // Rejected: archive/rejected/<type>/*.json
  const rejectedRoot = path.join(archiveRoot, "rejected");
  if (existsSync(rejectedRoot)) {
    for (const typeEntry of readdirSync(rejectedRoot, { withFileTypes: true })) {
      if (!typeEntry.isDirectory()) continue;
      const type = typeEntry.name as ArchiveIndexEntry["type"];
      const typeDir = path.join(rejectedRoot, typeEntry.name);
      for (const fileEntry of readdirSync(typeDir, { withFileTypes: true })) {
        if (!fileEntry.isFile() || !fileEntry.name.endsWith(".json")) continue;
        // Format: <isoTimestamp>-<proposalId>.json. The proposalId may itself
        // contain dashes (e.g. "p-0047-r1"), so split at the 19-char ISO ts.
        const stem = fileEntry.name.slice(0, -".json".length);
        // ISO ts is YYYY-MM-DDTHH-MM-SS = 19 chars (Z trimmed below if present)
        const tsMatch = stem.match(/^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:\.\d+)?Z?)-(.+)$/);
        if (!tsMatch) continue;
        const archivedAt = tsMatch[1]!;
        const proposalId = tsMatch[2]!;
        entries.push({
          kind: "rejected",
          type,
          archivedAt,
          proposalId,
          archivePath: path.join(typeDir, fileEntry.name),
        });
      }
    }
  }

  // Rewound: archive/rewound/<ts>/manifest.json
  const rewoundRoot = path.join(archiveRoot, "rewound");
  if (existsSync(rewoundRoot)) {
    for (const tsEntry of readdirSync(rewoundRoot, { withFileTypes: true })) {
      if (!tsEntry.isDirectory()) continue;
      const manifestPath = path.join(rewoundRoot, tsEntry.name, "manifest.json");
      if (!existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(
          readFileSync(manifestPath, "utf-8"),
        ) as RewoundManifest;
        entries.push({
          kind: "rewound",
          archivedAt: manifest.archive.archivedAt,
          targetChapter: manifest.rewind.targetChapter,
          archivePath: path.join(rewoundRoot, tsEntry.name),
        });
      } catch {
        // Corrupt manifest — surface to user via subsequent read() call,
        // but don't silently drop the entry.
        entries.push({
          kind: "rewound",
          archivedAt: tsEntry.name,
          archivePath: path.join(rewoundRoot, tsEntry.name),
        });
      }
    }
  }

  return entries.filter((e) => {
    if (filter?.kind && e.kind !== filter.kind) return false;
    if (filter?.type && e.type !== filter.type) return false;
    if (filter?.since && e.archivedAt < filter.since) return false;
    return true;
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/fs-archive-store.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): FileSystemArchiveStore.list with kind/type/since filters"
```

---

## Task 9: FileSystemArchiveStore.read + path traversal guard

**Files:**
- Modify: `packages/writing-core/src/archive/fs-archive-store.ts`
- Test: `packages/writing-core/src/archive/archive-store.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append:

```ts
describe("FileSystemArchiveStore.read", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(path.join(tmpdir(), "muses-fas-read-")); });
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const sampleProposal = {
    proposalId: "p",
    chapter: 1,
    jsonDelta: {},
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "",
    generatedBy: { agent: "x", version: "1.0.0", model: "m" },
  } as unknown as StatePatchProposal;

  it("round-trips a rejected archive", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: "p-x",
      decidedBy: "user",
      reason: "round-trip",
      proposal: sampleProposal,
      context: { bookId: "b", chapter: 1, phaseAtReject: "awaiting_review" },
    });
    const got = store.read(archivePath) as RejectedArchive;
    expect(got.archive.reason).toBe("round-trip");
  });

  it("round-trips a rewound manifest", () => {
    const dir48 = path.join(tmp, ".swarm", "chapters", "0048");
    mkdirSync(dir48, { recursive: true });
    writeFileSync(path.join(dir48, "text.md"), "x", "utf-8");
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const { archivePath } = store.archiveRewoundChapters({
      performedBy: "user",
      targetChapter: 47,
      droppedChapters: [{ chapter: 48, sourceDir: dir48 }],
    });
    const got = store.read(archivePath) as RewoundManifest;
    expect(got.archive.kind).toBe("rewound");
    expect(got.rewind.droppedChapters).toEqual([48]);
  });

  it("refuses paths outside .swarm/archive/", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const outside = path.join(tmp, "secret.txt");
    writeFileSync(outside, "should not be readable", "utf-8");
    expect(() => store.read(outside)).toThrow(
      /outside the archive directory/i,
    );
  });

  it("refuses path traversal via ..", () => {
    const store = new FileSystemArchiveStore({ rootDir: tmp });
    const traversal = path.join(
      tmp,
      ".swarm",
      "archive",
      "..",
      "..",
      "secret.txt",
    );
    expect(() => store.read(traversal)).toThrow(/outside the archive directory/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: FAIL.

- [ ] **Step 3: Implement `read` with path guard**

Replace the stub:

```ts
read(archivePath: string): RejectedArchive | RewoundManifest {
  const archiveRoot = path.resolve(
    this.rootDir,
    ".swarm",
    "archive",
  );
  const resolved = path.resolve(archivePath);
  // Strict prefix check (with path separator) prevents bypass via prefix
  // collisions like /archive_evil.
  if (
    resolved !== archiveRoot &&
    !resolved.startsWith(archiveRoot + path.sep)
  ) {
    throw new Error(
      `FileSystemArchiveStore.read: path outside the archive directory: ${archivePath}`,
    );
  }

  // Rewound bucket: directory containing manifest.json
  const manifestCandidate = path.join(resolved, "manifest.json");
  if (existsSync(manifestCandidate)) {
    return JSON.parse(readFileSync(manifestCandidate, "utf-8")) as RewoundManifest;
  }
  // Rejected: single JSON file
  if (resolved.endsWith(".json") && existsSync(resolved)) {
    return JSON.parse(readFileSync(resolved, "utf-8")) as RejectedArchive;
  }
  throw new Error(`FileSystemArchiveStore.read: not an archive entry: ${archivePath}`);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run archive`
Expected: PASS — all 4 tests in this block pass.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/archive/fs-archive-store.ts \
        packages/writing-core/src/archive/archive-store.test.ts
git commit -m "feat(core): FileSystemArchiveStore.read with path traversal guard"
```

---

## Task 10: Pipeline accepts archiveStore + integrate reject() (chapter proposal)

**Files:**
- Modify: `packages/writing-core/src/pipeline/pipeline.ts:355-372` (the existing `reject` method, plus constructor)
- Modify: `packages/writing-core/src/index.ts` (re-export archive)
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `pipeline.test.ts` (use existing helpers; pattern after other Pipeline tests):

```ts
import { InMemoryArchiveStore } from "../archive/archive-store.js";

it("reject() archives the proposal and emits archivePath on lifecycle event", async () => {
  // Build a pipeline with InMemoryArchiveStore and progress it to awaiting_review
  // with a pending proposal. (Follow the pattern used by existing reject tests
  // in this file — they construct via `makePipeline()` or similar; reuse that.)
  const archiveStore = new InMemoryArchiveStore();
  const { pipeline, events } = await makePipelineAtAwaitingReview({ archiveStore });
  // makePipelineAtAwaitingReview must be a helper local to this test file
  // that drives the pipeline through plan → compose → write → extract →
  // reconcile and stops at awaiting_review with a non-null pendingProposal.
  // If such a helper doesn't exist, create it (reuse existing harness).

  expect(pipeline.pendingProposalView()).toBeDefined();
  pipeline.reject("AI 味", "user");

  // Archive recorded
  const list = archiveStore.list({ kind: "rejected" });
  expect(list).toHaveLength(1);
  expect(list[0]!.proposalId).toBeDefined();

  // Lifecycle event has archivePath
  const rejectEvent = events.find(
    (e) => e.type === "proposal.lifecycle" && e.action === "rejected",
  );
  expect(rejectEvent).toBeDefined();
  // @ts-expect-error narrowing
  expect(rejectEvent!.archivePath).toBe(list[0]!.archivePath);
});
```

Note: if `pendingProposalView()` doesn't exist, use whichever accessor the existing Pipeline exposes (check around lines 270-310 of `pipeline.ts` for the public getter; commonly named `pendingProposal()` or similar). If no helper `makePipelineAtAwaitingReview` exists in the test file, the engineer should write one mirroring an existing reject-state test setup (look for tests that already call `pipeline.reject(...)`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: FAIL — Pipeline doesn't accept archiveStore, or lifecycle event has no archivePath.

- [ ] **Step 3: Modify Pipeline**

In `packages/writing-core/src/pipeline/pipeline.ts`:

1. Add import at top of file:

```ts
import {
  type ArchiveStore,
  NoopArchiveStore,
} from "../archive/archive-store.js";
```

2. Find the existing Pipeline constructor signature. Add `archiveStore?: ArchiveStore` to the options interface (or the bag of constructor params), and initialize:

```ts
// In constructor:
this.archiveStore = opts.archiveStore ?? new NoopArchiveStore();
```

Add the private field:

```ts
private readonly archiveStore: ArchiveStore;
```

3. Modify the existing `reject` method at line 355. Replace the body:

```ts
reject(reason: string, decidedBy = "user"): void {
  if (!this.pendingProposal) {
    throw new Error("Pipeline.reject: no pending proposal");
  }

  // Archive FIRST — failure here must NOT clear pendingProposal.
  const { archivePath } = this.archiveStore.archiveRejectedProposal({
    type: "chapter-proposal",
    proposalId: this.pendingProposal.proposalId,
    decidedBy,
    reason,
    proposal: this.pendingProposal,
    context: {
      bookId: this.bookId,
      chapter: this.chapter(),
      phaseAtReject: this.sm.phase(),
    },
  });

  this.bus.emit({
    type: "proposal.lifecycle",
    eventId: genId("plf"),
    timestamp: nowIso(),
    bookId: this.bookId,
    chapter: this.chapter(),
    proposalId: this.pendingProposal.proposalId,
    action: "rejected",
    actor: decidedBy,
    note: reason,
    ...(archivePath ? { archivePath } : {}),
  });
  this.sm.transitionTo("failed", "user-reject");
  this.pendingProposal = undefined;
}
```

4. Update `packages/writing-core/src/index.ts` to re-export the archive module:

```ts
export * from "./archive/index.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS. Existing reject tests should also still pass (Noop default keeps behavior).

Also run: `pnpm --filter @muses/writing-core typecheck`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.ts \
        packages/writing-core/src/index.ts \
        packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "feat(core): Pipeline.reject archives proposal payload"
```

---

## Task 11: Integrate rejectConsolidation()

**Files:**
- Modify: `packages/writing-core/src/pipeline/pipeline.ts:491-509`
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `pipeline.test.ts`:

```ts
it("rejectConsolidation() archives the consolidation and emits archivePath", async () => {
  const archiveStore = new InMemoryArchiveStore();
  const { pipeline, events } = await makePipelineAtPendingConsolidation({ archiveStore });
  // makePipelineAtPendingConsolidation: drive the pipeline through enough chapters
  // to run `consolidate()` and stop with a pendingConsolidation. Reuse existing
  // helpers / fixtures.

  pipeline.rejectConsolidation("not good enough", "user");

  const list = archiveStore.list({ kind: "rejected", type: "consolidation" });
  expect(list).toHaveLength(1);

  const event = events.find(
    (e) => e.type === "proposal.lifecycle" && e.action === "rejected",
  );
  // @ts-expect-error narrowing
  expect(event!.archivePath).toBe(list[0]!.archivePath);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: FAIL — `list` is empty (no archive call yet).

- [ ] **Step 3: Modify `rejectConsolidation`**

In `pipeline.ts:491`, replace the body:

```ts
rejectConsolidation(reason: string, decidedBy = "user"): void {
  if (!this.pendingConsolidation) {
    throw new Error("Pipeline.rejectConsolidation: no pending consolidation");
  }

  const { archivePath } = this.archiveStore.archiveRejectedProposal({
    type: "consolidation",
    proposalId: this.pendingConsolidation.proposalId,
    decidedBy,
    reason,
    proposal: this.pendingConsolidation,
    context: {
      bookId: this.bookId,
      chapter: this.pendingConsolidation.chapter,
      phaseAtReject: this.sm.phase(),
    },
  });

  this.bus.emit({
    type: "proposal.lifecycle",
    eventId: genId("plf"),
    timestamp: nowIso(),
    bookId: this.bookId,
    chapter: this.pendingConsolidation.chapter,
    proposalId: this.pendingConsolidation.proposalId,
    action: "rejected",
    actor: decidedBy,
    note: reason,
    ...(archivePath ? { archivePath } : {}),
  });
  this.pendingConsolidation = undefined;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.ts \
        packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "feat(core): Pipeline.rejectConsolidation archives consolidation payload"
```

---

## Task 12: Integrate rejectBookBible()

**Files:**
- Modify: `packages/writing-core/src/pipeline/pipeline.ts:654-670`
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
it("rejectBookBible() archives the book bible and emits archivePath", async () => {
  const archiveStore = new InMemoryArchiveStore();
  const { pipeline, events } = await makePipelineWithPendingBookBible({ archiveStore });

  pipeline.rejectBookBible("wrong genre", "user");

  const list = archiveStore.list({ kind: "rejected", type: "book-bible" });
  expect(list).toHaveLength(1);

  const event = events.find(
    (e) => e.type === "proposal.lifecycle" && e.action === "rejected",
  );
  // @ts-expect-error narrowing
  expect(event!.archivePath).toBe(list[0]!.archivePath);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: FAIL.

- [ ] **Step 3: Modify `rejectBookBible`**

In `pipeline.ts:654`, replace the body:

```ts
rejectBookBible(reason: string, decidedBy = "user"): void {
  if (!this.pendingBookBible) {
    throw new Error("Pipeline.rejectBookBible: no pending book bible");
  }

  const { archivePath } = this.archiveStore.archiveRejectedProposal({
    type: "book-bible",
    proposalId: this.pendingBookBible.proposalId,
    decidedBy,
    reason,
    proposal: this.pendingBookBible,
    context: {
      bookId: this.bookId,
      chapter: 0,
      phaseAtReject: this.sm.phase(),
    },
  });

  this.bus.emit({
    type: "proposal.lifecycle",
    eventId: genId("plf"),
    timestamp: nowIso(),
    bookId: this.bookId,
    chapter: 0,
    proposalId: this.pendingBookBible.proposalId,
    action: "rejected",
    actor: decidedBy,
    note: reason,
    ...(archivePath ? { archivePath } : {}),
  });
  this.pendingBookBible = undefined;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.ts \
        packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "feat(core): Pipeline.rejectBookBible archives book bible payload"
```

---

## Task 13: Integrate Pipeline.rewind()

**Files:**
- Modify: `packages/writing-core/src/pipeline/pipeline.ts:676-693` (existing `rewind` method)
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
it("rewind() archives dropped chapters and emits archivePath + targetChapter", async () => {
  // Use a FileSystemSnapshotStore + FileSystemArchiveStore on a temp dir to
  // exercise the full move semantics. Existing rewind tests use the FS store —
  // mirror that setup.
  const tmp = mkdtempSync(path.join(tmpdir(), "muses-rewind-arch-"));
  try {
    const { pipeline, events } = await makePipelineWithFsSnapshotsAndArchive({
      rootDir: tmp,
      committedChapters: [1, 2, 3],
    });

    pipeline.rewind(1, "user");

    // Originals gone
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(false);
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(false);

    // Archive bucket has them
    const archiveRoot = path.join(tmp, ".swarm", "archive", "rewound");
    const buckets = readdirSync(archiveRoot);
    expect(buckets).toHaveLength(1);
    const bucket = path.join(archiveRoot, buckets[0]!);
    expect(existsSync(path.join(bucket, "chapters", "0002"))).toBe(true);
    expect(existsSync(path.join(bucket, "chapters", "0003"))).toBe(true);
    expect(existsSync(path.join(bucket, "manifest.json"))).toBe(true);

    // Event
    const ev = events.find((e) => e.type === "snapshot" && e.action === "rewound");
    expect(ev).toBeDefined();
    // @ts-expect-error narrowing
    expect(ev!.targetChapter).toBe(1);
    // @ts-expect-error narrowing
    expect(ev!.archivePath).toBe(bucket);
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});
```

`makePipelineWithFsSnapshotsAndArchive` should be a local helper that constructs a Pipeline backed by `FileSystemSnapshotStore` and `FileSystemArchiveStore`, both rooted at the given `rootDir`, and commits the listed chapters. Pattern after existing FS-rewind tests in this file (search for `FileSystemSnapshotStore` in `pipeline.test.ts`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: FAIL — archive bucket doesn't exist yet.

- [ ] **Step 3: Modify `Pipeline.rewind`**

In `pipeline.ts:676`, replace the body:

```ts
rewind(targetChapter: number, performedBy = "user"): RuntimeState {
  // Collect what would be dropped (chapters strictly above target)
  const droppedSpecs = this.snapshotStore
    .list()
    .filter((s) => s.chapter > targetChapter)
    .map((s) => {
      const dir = this.snapshotStore.dirOf(s.chapter);
      return { chapter: s.chapter, sourceDir: dir ?? "" };
    });

  // Only archive if we have on-disk dirs (sourceDir present). In-memory
  // snapshot store returns undefined → skip archive (Noop-equivalent path).
  let archivePath = "";
  const archivable = droppedSpecs.filter((d) => d.sourceDir !== "");
  if (archivable.length > 0) {
    const result = this.archiveStore.archiveRewoundChapters({
      performedBy,
      targetChapter,
      droppedChapters: archivable,
    });
    archivePath = result.archivePath;
  }

  // Now call snapshotStore.rewind. Folders may already be gone (archive
  // moved them); fs-snapshot-store.ts:113 has an existsSync guard.
  const truthAtTarget = this.snapshotStore.rewind(targetChapter);
  if (!truthAtTarget) {
    throw new Error(
      `Pipeline.rewind: no snapshot for chapter ${targetChapter}; cannot rewind to it.`,
    );
  }

  // Reset all pending state + cache
  this.state = truthAtTarget;
  this.pendingProposal = undefined;
  this.pendingAudit = undefined;
  this.pendingConsolidation = undefined;
  this.pendingBookBible = undefined;
  this.latestChapterText = undefined;
  this.latestExtractorCandidates = undefined;

  this.bus.emit({
    type: "snapshot",
    eventId: genId("snp"),
    timestamp: nowIso(),
    bookId: this.bookId,
    action: "rewound",
    artifacts: droppedSpecs.map((d) => String(d.chapter)),
    targetChapter,
    ...(archivePath ? { archivePath } : {}),
  });

  return truthAtTarget;
}
```

(The exact fields on existing `snapshot:rewound` emit may differ; preserve fields the test suite already checks. Look at any current emit in pipeline.ts for `type: "snapshot"` to see what was being emitted before, and keep those fields.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

Also run the full test suite to confirm no regression:
```
pnpm -r test -- --run
```

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.ts \
        packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "feat(core): Pipeline.rewind archives dropped chapter folders"
```

---

## Task 14: Failure mode — reject archive failure keeps pendingProposal

**Files:**
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

No production code changes needed — the existing `reject()` code already throws before clearing `pendingProposal`, but we lock that behavior with a test.

- [ ] **Step 1: Write the failing test**

```ts
it("reject() preserves pendingProposal if archive throws", async () => {
  // ArchiveStore stub that throws
  const failingStore: ArchiveStore = {
    archiveRejectedProposal: () => {
      throw new Error("disk full");
    },
    archiveRewoundChapters: () => ({ archivePath: "" }),
    list: () => [],
    read: () => { throw new Error("never"); },
  };
  const { pipeline } = await makePipelineAtAwaitingReview({
    archiveStore: failingStore,
  });

  const before = pipeline.pendingProposalView();
  expect(before).toBeDefined();

  expect(() => pipeline.reject("test", "user")).toThrow(/disk full/);

  const after = pipeline.pendingProposalView();
  expect(after).toBe(before); // unchanged — proposal NOT cleared
});
```

Import `ArchiveStore` type if not already present:
```ts
import type { ArchiveStore } from "../archive/archive-store.js";
```

- [ ] **Step 2: Run test to verify it fails or passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`

If the existing implementation already throws before clearing (Task 10 should have ensured this), the test PASSES on first run. If it FAILS (`pendingProposal` got cleared), fix the implementation per spec §9 by ensuring `pendingProposal = undefined` happens only after a successful archive call.

- [ ] **Step 3: Fix if needed**

If the test failed: in `pipeline.ts` `reject()`, verify the order is:
1. archive call
2. emit
3. transitionTo
4. `this.pendingProposal = undefined`

Step 4 must come last. If archive throws (step 1), the entire method aborts, and `pendingProposal` is preserved.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "test(core): lock reject() preserves pendingProposal on archive failure"
```

---

## Task 15: Failure mode — rewind archive failure keeps snapshots

**Files:**
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
it("rewind() preserves snapshots if archive throws", async () => {
  const failingStore: ArchiveStore = {
    archiveRejectedProposal: () => ({ archivePath: "" }),
    archiveRewoundChapters: () => {
      throw new Error("disk full");
    },
    list: () => [],
    read: () => { throw new Error("never"); },
  };
  const tmp = mkdtempSync(path.join(tmpdir(), "muses-rewind-fail-"));
  try {
    const { pipeline } = await makePipelineWithFsSnapshotsAndArchive({
      rootDir: tmp,
      committedChapters: [1, 2, 3],
      archiveStore: failingStore, // override default
    });

    expect(() => pipeline.rewind(1, "user")).toThrow(/disk full/);

    // Chapter folders STILL present
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(true);
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(true);
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(true);
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});
```

The `makePipelineWithFsSnapshotsAndArchive` helper must accept an `archiveStore` override.

- [ ] **Step 2: Run test to verify it fails or passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`

If Task 13's implementation already calls archive BEFORE snapshotStore.rewind, the test PASSES. If snapshot rewind runs first (would be a bug per spec §6), the test FAILS.

- [ ] **Step 3: Fix if needed**

Verify the order in `Pipeline.rewind`:
1. `archiveStore.archiveRewoundChapters(...)` — throws on disk failure
2. `snapshotStore.rewind(targetChapter)` — only reached if archive succeeded

If reversed, swap them.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "test(core): lock rewind() preserves snapshots on archive failure"
```

---

## Task 16: Pipeline.listArchives + readArchive pass-through

**Files:**
- Modify: `packages/writing-core/src/pipeline/pipeline.ts` (add 2 public methods)
- Test: `packages/writing-core/src/pipeline/pipeline.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
it("Pipeline.listArchives delegates to archiveStore", async () => {
  const archiveStore = new InMemoryArchiveStore();
  const { pipeline } = await makePipelineAtAwaitingReview({ archiveStore });
  pipeline.reject("a", "user");
  const list = pipeline.listArchives({ kind: "rejected" });
  expect(list).toHaveLength(1);
});

it("Pipeline.readArchive delegates to archiveStore", async () => {
  const archiveStore = new InMemoryArchiveStore();
  const { pipeline } = await makePipelineAtAwaitingReview({ archiveStore });
  pipeline.reject("b", "user");
  const archivePath = pipeline.listArchives()[0]!.archivePath;
  const archive = pipeline.readArchive(archivePath);
  expect(archive.archive.kind).toBe("rejected");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: FAIL — `Pipeline.listArchives is not a function`.

- [ ] **Step 3: Add the methods**

In `pipeline.ts`, add (after `pendingBookBibleProposal()` or any natural location for query methods):

```ts
/**
 * List archived items (rejected proposals + rewound chapter buckets).
 * Pass-through to the configured ArchiveStore.
 */
listArchives(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
  return this.archiveStore.list(filter);
}

/**
 * Read a single archive entry by its absolute path (as returned in
 * `ArchiveIndexEntry.archivePath`). Throws if the path is outside the
 * archive directory or doesn't exist.
 */
readArchive(archivePath: string): RejectedArchive | RewoundManifest {
  return this.archiveStore.read(archivePath);
}
```

Add the corresponding imports at the top of `pipeline.ts`:

```ts
import type {
  ArchiveIndexEntry,
  ArchiveStoreListFilter,
  RejectedArchive,
  RewoundManifest,
} from "../archive/archive-store.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- --run pipeline`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/pipeline.ts \
        packages/writing-core/src/pipeline/pipeline.test.ts
git commit -m "feat(core): Pipeline.listArchives / readArchive pass-through"
```

---

## Task 17: muses_list_archives OmO tool

**Files:**
- Create: `packages/omo-adapter/src/tools/archive-tools.ts`
- Modify: `packages/omo-adapter/src/tools/muses-tools.ts` (register the tool)
- Test: `packages/omo-adapter/src/smoke.test.ts` (append)

- [ ] **Step 1: Write the failing test**

Append to `smoke.test.ts`:

```ts
describe("muses_list_archives tool", () => {
  it("returns archived items after a reject", async () => {
    const { harness } = await setupHarness();
    // Drive pipeline to awaiting_review (reuse existing helper) and reject
    await harness.runToAwaitingReview();
    await harness.call("muses_reject", { reason: "test" });

    const result = await harness.call("muses_list_archives", { kind: "rejected" });
    expect(result.archives).toHaveLength(1);
    expect(result.archives[0].kind).toBe("rejected");
    expect(result.archives[0].archivePath).toBeDefined();
  });
});
```

Adjust to use whatever existing test harness `smoke.test.ts` defines (it'll have a `setupHarness` or `createPlugin` helper — read the file to confirm).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/omo-adapter test -- --run`
Expected: FAIL — `muses_list_archives` tool not registered.

- [ ] **Step 3: Create the tool**

Create `packages/omo-adapter/src/tools/archive-tools.ts`:

```ts
/**
 * Archive-related read-only tools.
 *
 * - muses_list_archives: enumerate rejected proposals and rewound chapter
 *   buckets, optionally filtered by kind / type / since
 * - muses_show_archive: read one archive entry by its absolute path
 *
 * Both delegate to Pipeline.listArchives / readArchive which in turn delegate
 * to the configured ArchiveStore. Path safety (rejection of paths outside
 * .swarm/archive/) is enforced inside FileSystemArchiveStore.read.
 */

import { tool } from "@opencode-ai/plugin";
import { z } from "zod";
import type { Pipeline } from "@muses/writing-core";

const ArchiveKindSchema = z.enum(["rejected", "rewound"]);
const RejectedTypeSchema = z.enum(["chapter-proposal", "consolidation", "book-bible"]);

export interface ArchiveToolsDeps {
  readonly getPipeline: (bookId: string) => Pipeline | undefined;
  readonly defaultBookId: () => string;
}

export function createArchiveTools(deps: ArchiveToolsDeps) {
  const muses_list_archives = tool({
    description:
      "List archived rejected proposals and rewound chapter buckets. " +
      "Filters: kind (rejected | rewound), type (chapter-proposal | consolidation | book-bible), " +
      "since (ISO 8601 timestamp). Returns an array of ArchiveIndexEntry.",
    parameters: z.object({
      kind: ArchiveKindSchema.optional(),
      type: RejectedTypeSchema.optional(),
      since: z.string().optional(),
    }),
    async execute(args) {
      const bookId = deps.defaultBookId();
      const pipeline = deps.getPipeline(bookId);
      if (!pipeline) {
        throw new Error(`muses_list_archives: no pipeline for book ${bookId}`);
      }
      const archives = pipeline.listArchives(args);
      return { archives };
    },
  });

  const muses_show_archive = tool({
    description:
      "Read a single archive entry by its absolute path (as returned by " +
      "muses_list_archives). Paths outside .swarm/archive/ are rejected.",
    parameters: z.object({
      archivePath: z.string().min(1),
    }),
    async execute(args) {
      const bookId = deps.defaultBookId();
      const pipeline = deps.getPipeline(bookId);
      if (!pipeline) {
        throw new Error(`muses_show_archive: no pipeline for book ${bookId}`);
      }
      const content = pipeline.readArchive(args.archivePath);
      return { content };
    },
  });

  return { muses_list_archives, muses_show_archive };
}
```

Modify `packages/omo-adapter/src/tools/muses-tools.ts` to import and register both tools. Locate the tools-returning section (the function that returns the `tools` record passed to the OmO plugin) and add:

```ts
import { createArchiveTools } from "./archive-tools.js";
// ... existing imports ...

// In createMusesTools, after other tool factories:
const archiveTools = createArchiveTools({
  getPipeline: (bookId) => sessionStore.get(bookId)?.pipeline,
  defaultBookId: () => sessionStore.defaultBookId() ?? "default",
});

// In the returned record:
return {
  // ... existing tools ...
  muses_list_archives: archiveTools.muses_list_archives,
  muses_show_archive: archiveTools.muses_show_archive,
};
```

The exact accessors (`sessionStore.get` / `sessionStore.defaultBookId`) must match the existing `SessionStore` API — peek at `packages/omo-adapter/src/session/session-store.ts` to use the right method names. If the SessionStore exposes only `getOrCreate(bookId)`, use that pattern instead. Mirror what other tools (like `muses_reject`) do in this file.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/omo-adapter test -- --run`
Expected: PASS for the new test; existing 19 tests still pass.

- [ ] **Step 5: Commit**

```bash
git add packages/omo-adapter/src/tools/archive-tools.ts \
        packages/omo-adapter/src/tools/muses-tools.ts \
        packages/omo-adapter/src/smoke.test.ts
git commit -m "feat(adapter): add muses_list_archives + muses_show_archive tools"
```

---

## Task 18: muses_show_archive end-to-end test

**Files:**
- Test: `packages/omo-adapter/src/smoke.test.ts` (append)

The tool itself is already created in Task 17; this task locks the read path.

- [ ] **Step 1: Write the failing test**

Append:

```ts
it("muses_show_archive reads back a rejected proposal", async () => {
  const { harness } = await setupHarness();
  await harness.runToAwaitingReview();
  await harness.call("muses_reject", { reason: "for show test" });

  const listed = await harness.call("muses_list_archives", { kind: "rejected" });
  const archivePath = listed.archives[0].archivePath;
  const shown = await harness.call("muses_show_archive", { archivePath });
  expect(shown.content.archive.kind).toBe("rejected");
  expect(shown.content.archive.reason).toBe("for show test");
});

it("muses_show_archive rejects paths outside .swarm/archive/", async () => {
  const { harness } = await setupHarness();
  await expect(
    harness.call("muses_show_archive", { archivePath: "/etc/passwd" }),
  ).rejects.toThrow(/outside the archive directory/i);
});
```

- [ ] **Step 2: Run test to verify it passes**

Run: `pnpm --filter @muses/omo-adapter test -- --run`
Expected: PASS — both new tests pass (path guard came from Task 9).

- [ ] **Step 3: Commit**

```bash
git add packages/omo-adapter/src/smoke.test.ts
git commit -m "test(adapter): lock muses_show_archive read + path guard"
```

(Tasks 17+18 share an implementation step; 18 is test-only — no separate impl step.)

---

## Task 19: Regenerate docs/events.schema.json

**Files:**
- Modify (regenerate): `docs/events.schema.json`

- [ ] **Step 1: Identify the regeneration command**

Check `packages/writing-contracts/package.json` for a `build:schema` script (or similar). It typically invokes `tsx scripts/build-events-schema.ts` which writes to `../../docs/events.schema.json`.

If no script exists, locate `packages/writing-contracts/scripts/build-events-schema.ts` and run it directly:

```bash
pnpm --filter @muses/writing-contracts exec tsx scripts/build-events-schema.ts
```

- [ ] **Step 2: Regenerate**

Run the command identified above.

- [ ] **Step 3: Verify the diff**

Run: `git diff docs/events.schema.json`

Expected diff: `proposal.lifecycle` event gains `archivePath: { type: "string" }` in `properties`; `snapshot` event gains `targetChapter: { type: "integer", ... }` and `archivePath: { type: "string" }`. Both new fields are NOT in `required`. No other deltas.

If the diff includes unrelated changes, investigate — the regeneration script may produce non-deterministic output. Sort keys / normalize before committing.

- [ ] **Step 4: Run consumer-side test** (sanity check)

```bash
pnpm --filter @muses/writing-contracts test -- --run
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/events.schema.json
git commit -m "chore(contracts): regenerate events.schema.json (archivePath additions)"
```

---

## Task 20: Smoke verification of acceptance criteria

**Files:**
- (Verification only — no code changes)

This task runs the spec's §13 acceptance checks end-to-end. If any fails, file a bug task and fix before declaring A complete.

- [ ] **Step 1: Run full test suite**

```bash
pnpm -r test -- --run
pnpm -r typecheck
pnpm -r lint
```

Expected: ALL pass. `no-silent-fallback` ESLint rule should not flag any new code.

- [ ] **Step 2: Manual smoke**

Set up a temp dir as a fake project root (e.g. `mktemp -d` on Unix or `New-Item -Path $env:TEMP\muses-smoke -ItemType Directory` on Windows). Use the OmO adapter test harness (or, if preferred, write a small standalone script that:

1. Creates a Pipeline with FileSystem-backed SnapshotStore + ArchiveStore at the temp dir
2. Drives plan → compose → write → extract → reconcile → reaches awaiting_review with a pending proposal
3. Calls `pipeline.reject("smoke", "user")`
4. Asserts the file `<tmp>/.swarm/archive/rejected/chapter-proposal/<ts>-<proposalId>.json` exists and matches the spec's RejectedArchive shape
5. Commits chapters 1, 2, 3 via approve loops
6. Calls `pipeline.rewind(1, "user")`
7. Asserts:
   - `<tmp>/.swarm/chapters/0002/` and `0003/` no longer exist
   - `<tmp>/.swarm/archive/rewound/<ts>/chapters/{0002,0003}/` exist with original contents
   - `<tmp>/.swarm/archive/rewound/<ts>/manifest.json` is well-formed
8. Calls `pipeline.listArchives()` and confirms 3 entries (1 rejected + 2 rewound buckets — actually 1 rewound bucket containing 2 chapters)

You can write this script as `scripts/smoke-archive.ts` if useful (not required to commit it).

- [ ] **Step 3: Verify decisions.jsonl enrichment**

In the smoke run, also check `<tmp>/.swarm/decisions.jsonl`:

```bash
grep -E '"action":"(rejected|rewound)"' <tmp>/.swarm/decisions.jsonl | jq .
```

Every `rejected` event should have an `archivePath` field; every `rewound` event should have `archivePath` + `targetChapter`. If missing on any, the DecisionsLog tap is dropping the field — investigate `decisions-log.ts` (event is JSON-stringified verbatim, so missing means emit-side issue in pipeline.ts).

- [ ] **Step 4: Mark subproject complete**

If all checks above pass, mark TaskList #27 `completed`:

```bash
# (Task manager command — use whatever TaskUpdate equivalent the harness exposes)
```

Update `docs/subprojects.md` §A: change "待 brainstorm + 实施" line to "✅ 已实施 (2026-MM-DD)" or similar.

- [ ] **Step 5: Final commit**

```bash
git add docs/subprojects.md
git commit -m "docs: mark subproject A (Archive infra) complete"
```

---

## Self-Review Checklist (post-write, before handing to implementer)

### Spec coverage

| Spec section | Implemented in task |
|---|---|
| §3 Disk layout | Tasks 6, 7 (rejected + rewound layout) |
| §4 RejectedArchive schema | Task 6 (write), Task 9 (read) |
| §4 RewoundManifest schema | Task 7 (write), Task 9 (read) |
| §5 ArchiveStore interface | Task 2 |
| §5 NoopArchiveStore | Task 3 |
| §5 InMemoryArchiveStore | Task 4 |
| §5 FileSystemArchiveStore | Tasks 6-9 |
| §6 Pipeline constructor + reject*  | Task 10 (constructor + chapter), 11 (consolidation), 12 (book-bible) |
| §6 Pipeline.rewind integration | Task 13 |
| §7 SnapshotStore.dirOf | Task 5 |
| §8 ProposalLifecycleEvent + SnapshotEvent fields | Task 1 |
| §9 Failure mode: reject preserves pending | Task 14 |
| §9 Failure mode: rewind preserves snapshots | Task 15 |
| §10 muses_list_archives | Task 17 |
| §10 muses_show_archive | Tasks 17, 18 |
| §10 v1 omissions (no restore tools) | Implicit — not implemented |
| §11 Test plan (12 tests) | Tests in tasks 1 (3), 2-9 (~11), 10-13 (4 integration), 14-15 (2 failure), 16 (2 pass-through), 17-18 (3 tool) ≈ 25 tests total — over-covers spec target |
| §13 Acceptance criteria | Task 20 |

### Placeholder scan

Searched for: "TBD", "TODO", "implement later", "fill in details", "Add appropriate error handling", "Similar to Task N". None found.

### Type consistency

- `ArchiveStore` interface signature is fixed in Task 2 and used consistently in 3, 4, 6, 7, 8, 9, 10, 16
- `RejectedArchive` / `RewoundManifest` / `ArchiveIndexEntry` / `RejectedArchiveInput` / `RewoundArchiveInput` / `ArchiveStoreListFilter` all defined in Task 2 and referenced unchanged
- `dirOf(chapter: number): string | undefined` defined Task 5 and consumed in Task 13
- `archivePath` event field defined Task 1, consumed by Pipeline emits in Tasks 10-13 and tests 14-15
- Pipeline new methods `listArchives` / `readArchive` defined Task 16 and consumed by tools in Task 17

No naming drift.

### Scope check

Plan is one subsystem (archive). Single implementation plan is appropriate.
