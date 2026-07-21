import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexStore } from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function isSymlinkPermissionError(error: unknown): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && ((error as { code: unknown }).code === "EPERM"
      || (error as { code: unknown }).code === "EACCES")
  );
}

describe("CodexStore adversarial OCC/readiness surface", () => {
  it("keeps missing canonical truth blocked across restart until that canonical file is repaired", () => {
    const root = makeRoot("codex-forensic-restart-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    const filename = codexEntryFilename("codex:glossary:broken");
    writeFileSync(join(codexDir, filename), "{broken", "utf8");

    const first = CodexStore.load(root);
    expect(first.isReadyForGeneration()).toBe(false);
    const retained = first
      .listReadinessBlockers()
      .find((blocker) => blocker.code === "forensic_retained");
    expect(retained?.forensicPath).toBeTruthy();
    expect(existsSync(retained!.forensicPath!)).toBe(true);

    const restarted = CodexStore.load(root);
    expect(restarted.isReadyForGeneration()).toBe(false);
    expect(
      restarted.listReadinessBlockers().some((blocker) => blocker.code === "generation_blocked"),
    ).toBe(true);

    writeFileSync(
      join(codexDir, filename),
      JSON.stringify({
        id: "codex:glossary:broken",
        kind: "glossary",
        name: "repaired",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        data: { fields: {} },
      }),
      "utf8",
    );
    const repaired = CodexStore.load(root);
    expect(repaired.isReadyForGeneration()).toBe(true);
    expect(repaired.listReadinessBlockers()).toEqual([]);
  });

  it("reconstructs blockers from retained forensic artifacts when metadata is lost or corrupt", () => {
    const root = makeRoot("codex-forensic-meta-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, codexEntryFilename("codex:glossary:lost-meta")),
      "{broken",
      "utf8",
    );
    expect(CodexStore.load(root).isReadyForGeneration()).toBe(false);

    writeFileSync(join(codexDir, ".forensic-active.json"), "{broken-meta", "utf8");
    const restarted = CodexStore.load(root);
    expect(restarted.isReadyForGeneration()).toBe(false);
    expect(
      restarted.listReadinessBlockers().some((blocker) => blocker.code === "generation_blocked"),
    ).toBe(true);
  });

  it("treats a valid entry stored under the wrong canonical filename as corrupt truth", () => {
    const root = makeRoot("codex-forensic-filename-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, codexEntryFilename("codex:glossary:claimed-name")),
      JSON.stringify({
        id: "codex:glossary:different-id",
        kind: "glossary",
        name: "misfiled",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        data: { fields: {} },
      }),
      "utf8",
    );

    const store = CodexStore.load(root);
    expect(store.list()).toEqual([]);
    expect(store.isReadyForGeneration()).toBe(false);
    const blockers = store.listReadinessBlockers();
    expect(blockers.some((blocker) => blocker.code === "generation_blocked")).toBe(true);
    // Misfiled valid JSON still exposes payload id on readiness blockers.
    expect(
      blockers.filter((b) => b.code === "forensic_retained" || b.code === "generation_blocked"),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "forensic_retained",
          entryId: "codex:glossary:different-id",
        }),
        expect.objectContaining({
          code: "generation_blocked",
          entryId: "codex:glossary:different-id",
        }),
      ]),
    );
  });

  it("omits entryId on readiness blockers when forensic bytes are not JSON", () => {
    const root = makeRoot("codex-forensic-noid-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, codexEntryFilename("codex:glossary:opaque")),
      "{broken",
      "utf8",
    );
    const retained = CodexStore.load(root)
      .listReadinessBlockers()
      .find((b) => b.code === "forensic_retained");
    expect(retained?.forensicPath).toBeTruthy();
    expect(retained?.entryId).toBeUndefined();
  });

  it("does not read entryId from forensic meta paths outside this book's corruptDir", () => {
    const root = makeRoot("codex-forensic-escape-");
    const outside = makeRoot("codex-forensic-outside-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    const externalPath = join(outside, "leaked-entry.json");
    writeFileSync(
      externalPath,
      JSON.stringify({
        id: "codex:glossary:must-not-leak",
        kind: "glossary",
        name: "leaked",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        data: { fields: {} },
      }),
      "utf8",
    );
    // Hand-edited legacy absolute path pointing outside .swarm/codex/.corrupt
    writeFileSync(
      join(codexDir, ".forensic-active.json"),
      JSON.stringify({
        [codexEntryFilename("codex:glossary:claimed")]: externalPath,
      }),
      "utf8",
    );

    const retained = CodexStore.load(root)
      .listReadinessBlockers()
      .find((b) => b.code === "forensic_retained");
    expect(retained?.forensicPath).toBe(externalPath);
    expect(retained?.entryId).toBeUndefined();
    expect(
      CodexStore.load(root)
        .listReadinessBlockers()
        .some((b) => b.entryId === "codex:glossary:must-not-leak"),
    ).toBe(false);
  });

  it("does not follow a symlink artifact inside corruptDir for entryId", (context) => {
    const root = makeRoot("codex-forensic-symlink-");
    const outside = makeRoot("codex-forensic-symlink-out-");
    const codexDir = join(root, ".swarm", "codex");
    const corruptDir = join(codexDir, ".corrupt");
    mkdirSync(corruptDir, { recursive: true });
    const externalPath = join(outside, "leaked-via-symlink.json");
    writeFileSync(
      externalPath,
      JSON.stringify({
        id: "codex:glossary:symlink-leak",
        kind: "glossary",
        name: "leaked",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        data: { fields: {} },
      }),
      "utf8",
    );
    const basename = codexEntryFilename("codex:glossary:claimed");
    const linkPath = join(corruptDir, `${basename}.1-abc.corrupt`);
    try {
      symlinkSync(externalPath, linkPath);
    } catch (error) {
      if (isSymlinkPermissionError(error)) {
        context.skip();
        return;
      }
      throw error;
    }
    writeFileSync(
      join(codexDir, ".forensic-active.json"),
      JSON.stringify({ [basename]: linkPath }),
      "utf8",
    );

    const retained = CodexStore.load(root)
      .listReadinessBlockers()
      .find((b) => b.code === "forensic_retained");
    expect(retained?.forensicPath).toBe(linkPath);
    expect(retained?.entryId).toBeUndefined();
    expect(
      CodexStore.load(root)
        .listReadinessBlockers()
        .some((b) => b.entryId === "codex:glossary:symlink-leak"),
    ).toBe(false);
  });

  it("returns changed ids from applyOps itself and reports semantic no-ops directly", () => {
    const root = makeRoot("codex-changed-result-");
    const store = CodexStore.load(root);
    const created = store.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: "codex:glossary:g",
            kind: "glossary",
            name: "g",
            data: { fields: {} },
          },
        },
      ],
      "manual",
    );
    expect(created.changedIds).toEqual(["codex:glossary:g"]);

    const noOp = store.applyOps(
      [
        {
          type: "patch",
          id: "codex:glossary:g",
          expectedVersion: 1,
          patch: {
            kind: "glossary",
            ops: [{ op: "set", field: "name", value: "g" }],
          },
        },
      ],
      "manual",
    );
    expect(noOp.changedIds).toEqual([]);
    expect(store.get("codex:glossary:g")?.version).toBe(1);
  });

  it("checks archive OCC before treating an already-archived entry as a no-op", () => {
    const root = makeRoot("codex-archive-occ-");
    const store = CodexStore.load(root);
    const created = store.create({
      id: "codex:glossary:archive",
      kind: "glossary",
      name: "archive",
      data: { fields: {} },
    });
    expect(store.archive(created.id, created.version)).toBe(true);
    expect(store.get(created.id)?.version).toBe(2);
    expect(() => store.archive(created.id, created.version)).toThrow(/version/i);
    expect(store.archive(created.id, 2)).toBe(false);
    expect(store.get(created.id)?.version).toBe(2);
  });

  it("treats canceling patch operations as a net no-op", () => {
    const root = makeRoot("codex-canceling-patch-");
    const store = CodexStore.load(root);
    const created = store.create({
      id: "codex:glossary:cancel",
      kind: "glossary",
      name: "A",
      data: { fields: {} },
    });

    const result = store.update(created.id, created.version, {
      kind: "glossary",
      ops: [
        { op: "set", field: "name", value: "B" },
        { op: "set", field: "name", value: "A" },
      ],
    });

    expect(result.changed).toBe(false);
    expect(result.changedIds).toEqual([]);
    expect(store.get(created.id)?.version).toBe(created.version);
    expect(store.history(created.id)).toEqual([]);
  });

  it("does not expose mutable canonical entry references through read APIs", () => {
    const root = makeRoot("codex-read-clone-");
    const store = CodexStore.load(root);
    const created = store.create({
      id: "codex:character:clone",
      kind: "character",
      name: "Original",
      data: { role: "ally", knownInfo: ["fact"] },
    });
    const id = created.id;
    created.name = "mutated create result";

    const byId = store.get(id)!;
    byId.name = "mutated outside OCC";
    if (byId.kind === "character") byId.data.knownInfo.push("injected");
    const fromList = store.list()[0]!;
    fromList.status = "archived";

    const canonical = store.get(id)!;
    expect(canonical.name).toBe("Original");
    expect(canonical.status).toBe("active");
    if (canonical.kind === "character") {
      expect(canonical.data.knownInfo).toEqual(["fact"]);
    }
    expect(canonical.version).toBe(1);
  });

  it("lets an explicit create source override a conflicting input source", () => {
    const root = makeRoot("codex-create-source-");
    const store = CodexStore.load(root);
    const created = store.create(
      {
        id: "codex:glossary:source",
        kind: "glossary",
        name: "source",
        source: "architect",
        data: { fields: {} },
      },
      "manual",
    );

    expect(created.source).toBe("manual");
    expect(store.get(created.id)?.source).toBe("manual");
  });

  it("rolls back forensic map + meta when batch/undo fails after a repair write", () => {
    const root = makeRoot("codex-forensic-undo-");
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    const filename = codexEntryFilename("codex:glossary:broken");
    writeFileSync(join(codexDir, filename), "{broken", "utf8");
    const first = CodexStore.load(root);
    expect(first.isReadyForGeneration()).toBe(false);
    const blockerPath = first.listReadinessBlockers().find((b) => b.code === "forensic_retained")?.forensicPath;
    expect(blockerPath && existsSync(blockerPath)).toBe(true);

    // Batch: first op repairs the corrupt filename; second op forces failure via applyBatchForSeed OCC
    // Use applyBatchForSeed with create of broken-id-valid + create that fails... simpler: apply then undo.
    const repairedInput = {
      id: "codex:glossary:broken",
      kind: "glossary" as const,
      name: "repaired",
      data: { fields: {} },
    };
    // create-only won't work for repair of missing id - the file was quarantined so id not in store
    const batch = first.applyBatchForSeed([
      { input: repairedInput, expectedVersion: null, source: "manual" },
    ]);
    // Successful write clears forensic for that basename
    expect(first.isReadyForGeneration()).toBe(true);
    // Explicit undo must restore forensic blocker + meta
    batch.undo();
    expect(first.isReadyForGeneration()).toBe(false);
    const restarted = CodexStore.load(root);
    expect(restarted.isReadyForGeneration()).toBe(false);
    expect(
      restarted.listReadinessBlockers().some((b) => b.code === "generation_blocked"),
    ).toBe(true);
  });

  it("rejects sneaky outer CodexOp keys with zero write", () => {
    const root = makeRoot("codex-ops-strict-");
    const store = CodexStore.load(root);
    expect(() =>
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "glossary", name: "g", data: { fields: {} } },
          sneaky: true,
        } as never,
      ]),
    ).toThrow(/schema/i);
    expect(store.list()).toEqual([]);
  });


  it("seed structural no-op ignores glossary fields key order; preserves source/sourceChapter", () => {
    const root = makeRoot("codex-seed-struct-");
    const store = CodexStore.load(root);
    const created = store.create(
      {
        id: "codex:glossary:g",
        kind: "glossary",
        name: "g",
        source: "architect",
        sourceChapter: 7,
        data: { fields: { a: "1", b: "2" } },
      },
      "architect",
    );
    expect(created.source).toBe("architect");
    expect(created.sourceChapter).toBe(7);

    // Reordered fields + spoofed provenance must be true no-op
    const batch = store.applyBatchForSeed([
      {
        input: {
          id: "codex:glossary:g",
          kind: "glossary",
          name: "g",
          source: "manual",
          sourceChapter: 99,
          data: { fields: { b: "2", a: "1" } },
        },
        expectedVersion: created.version,
        source: "migrated",
      },
    ]);
    expect(batch.changedIds).toEqual([]);
    expect(store.get(created.id)?.version).toBe(created.version);
    expect(store.get(created.id)?.source).toBe("architect");
    expect(store.get(created.id)?.sourceChapter).toBe(7);

    // Real content change still writes, but provenance stays locked
    const batch2 = store.applyBatchForSeed([
      {
        input: {
          id: "codex:glossary:g",
          kind: "glossary",
          name: "g2",
          source: "manual",
          sourceChapter: 1,
          data: { fields: { a: "1", b: "2" } },
        },
        expectedVersion: created.version,
        source: "migrated",
      },
    ]);
    expect(batch2.changedIds).toEqual(["codex:glossary:g"]);
    const after = store.get(created.id)!;
    expect(after.name).toBe("g2");
    expect(after.version).toBe(created.version + 1);
    expect(after.source).toBe("architect");
    expect(after.sourceChapter).toBe(7);
  });

  it("returns the generated canonical id for an id-less seed create", () => {
    const root = makeRoot("codex-seed-generated-id-");
    const store = CodexStore.load(root);
    const batch = store.applyBatchForSeed([
      {
        input: {
          kind: "glossary",
          name: "generated",
          data: { fields: {} },
        },
        expectedVersion: null,
        source: "migrated",
      },
    ]);

    expect(batch.changedIds).toHaveLength(1);
    expect(batch.changedIds[0]).toMatch(/^codex:glossary:/);
    expect(batch.entries[0]?.id).toBe(batch.changedIds[0]);
    expect(store.get(batch.changedIds[0]!)?.source).toBe("migrated");
  });

});
