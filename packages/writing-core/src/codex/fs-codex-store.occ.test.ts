import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { assertCodexReadyForGeneration, CodexStore } from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";
import { canonicalJsonStringify } from "../context/canonical-json.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmpStore(): CodexStore {
  const d = mkdtempSync(join(tmpdir(), "codex-occ-"));
  dirs.push(d);
  return CodexStore.load(d);
}

const ev = { evidence: { note: "t" } as const, sourceChapter: 0 as const };

describe("CodexStore OCC batch (REOPEN-2)", () => {
  it("rejects whole batch on missing id with zero writes", () => {
    const store = tmpStore();
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:missing",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "x" }] },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("missing_id");
    expect(store.list()).toHaveLength(0);
  });

  it("rejects version mismatch with zero writes", () => {
    const store = tmpStore();
    store.create(
      { kind: "glossary", id: "codex:glossary:g", name: "g", data: { fields: { a: "1" } } },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 99,
        baseVersion: 99,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "g2" }] },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("version_mismatch");
    expect(store.get("codex:glossary:g")?.version).toBe(1);
  });

  it("rejects duplicate target ids in one batch (no sequential sim)", () => {
    const store = tmpStore();
    store.create(
      { kind: "glossary", id: "codex:glossary:g", name: "g", data: { fields: {} } },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "g1" }] },
        ...ev,
      },
      {
        action: "archive",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 2,
        baseVersion: 2,
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("duplicate_id");
    expect(store.get("codex:glossary:g")?.name).toBe("g");
    expect(store.get("codex:glossary:g")?.version).toBe(1);
  });

  it("create null succeeds; existing-id create fails; upsert create-only", () => {
    const store = tmpStore();
    const ok = store.applyMutationBatch([
      {
        action: "create",
        expectedVersion: null,
        entry: {
          kind: "character",
          id: "codex:character:lin",
          name: "林",
          data: { role: "protagonist", behavioralConstraints: ["冷静"] },
          source: "architect",
        },
        evidence: { note: "occ-create" },
        sourceChapter: 0,
      },
    ]);
    expect(ok.ok).toBe(true);
    expect(() =>
      store.upsert({
        kind: "character",
        id: "codex:character:lin",
        name: "林2",
        data: { role: "protagonist" },
      }),
    ).toThrow(/create-only|exists/);
  });

  it("typed field ops execute; set-same is true no-op (no version bump)", () => {
    const store = tmpStore();
    store.create(
      {
        kind: "character",
        id: "codex:character:a",
        name: "A",
        data: { role: "protagonist", knownInfo: ["k1"], behavioralConstraints: ["lock-a"] },
        notes: "temp",
      },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "data.role", value: "ally" },
            { op: "unset", field: "notes" },
            { op: "appendUnique", field: "data.knownInfo", value: "k2" },
            { op: "appendUnique", field: "data.knownInfo", value: "k1" },
          ],
        },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.changedIds).toEqual(["codex:character:a"]);
    const e = store.get("codex:character:a")!;
    expect(e.version).toBe(2);
    expect(e.notes).toBeUndefined();
    expect(e.data).toMatchObject({ role: "ally", knownInfo: ["k1", "k2"] });

    const noop = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 2,
        baseVersion: 2,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.role", value: "ally" }],
        },
        ...ev,
      },
    ]);
    expect(noop.ok).toBe(true);
    if (noop.ok) expect(noop.changedIds).toEqual([]);
    expect(store.get("codex:character:a")?.version).toBe(2);
  });

  it("fresh-checks every semantic no-op surface against another same-process store", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-noop-occ-"));
    dirs.push(root);
    const first = CodexStore.load(root);
    const created = first.create({ kind: "glossary", id: "codex:glossary:noop", name: "old", data: { fields: {} } });
    const staleOps = CodexStore.load(root);
    const staleMutation = CodexStore.load(root);
    const staleSeed = CodexStore.load(root);
    first.update(created.id, created.version, { kind: "glossary", ops: [{ op: "set", field: "name", value: "new" }] });

    let opsError: unknown;
    try {
      staleOps.applyOps([{
        type: "patch", id: created.id, expectedVersion: 1,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "old" }] },
      }]);
    } catch (error) { opsError = error; }
    expect(opsError).toMatchObject({ code: "version_mismatch" });
    const mutation = staleMutation.applyMutationBatch([{
      action: "update", id: created.id, kind: "glossary", expectedVersion: 1, baseVersion: 1,
      patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "old" }] }, ...ev,
    }]);
    expect(mutation).toMatchObject({ ok: false, error: { code: "version_mismatch" } });
    let seedError: unknown;
    try {
      staleSeed.applyBatchForSeed([{
        input: { ...created, name: "old" }, expectedVersion: 1, source: "manual",
      }]);
    } catch (error) { seedError = error; }
    expect(seedError).toMatchObject({ code: "version_mismatch" });
    expect(first.get(created.id)).toMatchObject({ version: 2, name: "new" });

    const current = CodexStore.load(root);
    expect(current.applyOps([{
      type: "patch", id: created.id, expectedVersion: 2,
      patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "new" }] },
    }])).toMatchObject({ changedIds: [] });
    expect(current.applyMutationBatch([{
      action: "update", id: created.id, kind: "glossary", expectedVersion: 2, baseVersion: 2,
      patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "new" }] }, ...ev,
    }])).toMatchObject({ ok: true, changedIds: [] });
    expect(current.applyBatchForSeed([{
      input: current.get(created.id)!, expectedVersion: 2, source: "manual",
    }]).changedIds).toEqual([]);
    expect(current.get(created.id)?.version).toBe(2);
  });

  it("rejects a semantic no-op after canonical disk bytes drift outside the stale memory view", () => {
    const store = tmpStore();
    const created = store.create({ kind: "glossary", id: "codex:glossary:disk-drift", name: "old", data: { fields: {} } });
    const root = dirs[dirs.length - 1]!;
    const canonicalFile = join(root, ".swarm", "codex", codexEntryFilename(created.id));
    writeFileSync(canonicalFile, JSON.stringify({ ...created, version: 2, name: "external", updatedAt: new Date().toISOString() }, null, 2), "utf8");
    const result = store.applyMutationBatch([{
      action: "update", id: created.id, kind: "glossary", expectedVersion: 1, baseVersion: 1,
      patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "old" }] }, ...ev,
    }]);
    expect(result).toMatchObject({ ok: false, error: { code: "version_mismatch" } });
  });

  it("rejects mixed stale no-op plus effective writes atomically on every mutation surface", () => {
    const make = () => {
      const root = mkdtempSync(join(tmpdir(), "codex-mixed-noop-occ-"));
      dirs.push(root);
      const owner = CodexStore.load(root);
      const noOp = owner.create({ kind: "glossary", id: `codex:glossary:noop-${dirs.length}`, name: "old", data: { fields: {} } });
      const effective = owner.create({ kind: "glossary", id: `codex:glossary:write-${dirs.length}`, name: "before", data: { fields: {} } });
      const stale = CodexStore.load(root);
      owner.update(noOp.id, noOp.version, { kind: "glossary", ops: [{ op: "set", field: "name", value: "new" }] });
      return { owner, stale, noOp, effective };
    };

    {
      const { owner, stale, noOp, effective } = make();
      let error: unknown;
      try {
        stale.applyOps([
          { type: "patch", id: noOp.id, expectedVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "old" }] } },
          { type: "patch", id: effective.id, expectedVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] } },
        ]);
      } catch (caught) { error = caught; }
      expect(error).toMatchObject({ code: "version_mismatch", batchError: { code: "version_mismatch" } });
      expect(owner.reloadFromDisk()).toBeUndefined();
      expect(owner.get(effective.id)).toMatchObject({ version: 1, name: "before" });
    }

    {
      const { owner, stale, noOp, effective } = make();
      const result = stale.applyMutationBatch([
        { action: "update", id: noOp.id, kind: "glossary", expectedVersion: 1, baseVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "old" }] }, ...ev },
        { action: "update", id: effective.id, kind: "glossary", expectedVersion: 1, baseVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] }, ...ev },
      ]);
      expect(result).toMatchObject({ ok: false, error: { code: "version_mismatch" } });
      owner.reloadFromDisk();
      expect(owner.get(effective.id)).toMatchObject({ version: 1, name: "before" });
    }

    {
      const { owner, stale, noOp, effective } = make();
      let error: unknown;
      try {
        stale.applyBatchForSeed([
          { input: noOp, expectedVersion: 1, source: "manual" },
          { input: { ...effective, name: "after" }, expectedVersion: 1, source: "manual" },
        ]);
      } catch (caught) { error = caught; }
      expect(error).toMatchObject({ code: "version_mismatch" });
      owner.reloadFromDisk();
      expect(owner.get(effective.id)).toMatchObject({ version: 1, name: "before" });
    }
  });

  it("keeps sequential same-id no-op steps inside the transition before-image chain", () => {
    const store = tmpStore();
    const entry = store.create({ kind: "glossary", id: "codex:glossary:sequential", name: "before", data: { fields: {} } });
    const result = store.applyOps([
      { type: "patch", id: entry.id, expectedVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] } },
      { type: "patch", id: entry.id, expectedVersion: 2, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] } },
    ]);
    expect(result.changedIds).toEqual([entry.id]);
    expect(store.get(entry.id)).toMatchObject({ version: 2, name: "after" });
  });

  it("commits fresh mixed no-op plus effective batches without writing the no-op target", () => {
    const make = (suffix: string) => {
      const store = tmpStore();
      const noOp = store.create({ kind: "glossary", id: `codex:glossary:fresh-noop-${suffix}`, name: "same", data: { fields: {} } });
      const effective = store.create({ kind: "glossary", id: `codex:glossary:fresh-write-${suffix}`, name: "before", data: { fields: {} } });
      return { store, noOp, effective };
    };
    const ops = make("ops");
    expect(ops.store.applyOps([
      { type: "patch", id: ops.noOp.id, expectedVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "same" }] } },
      { type: "patch", id: ops.effective.id, expectedVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] } },
    ]).changedIds).toEqual([ops.effective.id]);
    expect(ops.store.get(ops.noOp.id)?.version).toBe(1);

    const mutation = make("mutation");
    expect(mutation.store.applyMutationBatch([
      { action: "update", id: mutation.noOp.id, kind: "glossary", expectedVersion: 1, baseVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "same" }] }, ...ev },
      { action: "update", id: mutation.effective.id, kind: "glossary", expectedVersion: 1, baseVersion: 1, patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] }, ...ev },
    ])).toMatchObject({ ok: true, changedIds: [mutation.effective.id] });
    expect(mutation.store.get(mutation.noOp.id)?.version).toBe(1);

    const seed = make("seed");
    expect(seed.store.applyBatchForSeed([
      { input: seed.noOp, expectedVersion: 1 },
      { input: { ...seed.effective, name: "after" }, expectedVersion: 1 },
    ]).changedIds).toEqual([seed.effective.id]);
    expect(seed.store.get(seed.noOp.id)?.version).toBe(1);
  });

  it("applyOps rejects existing-id upsert and returns changedIds", () => {
    const store = tmpStore();
    store.create({ kind: "character", id: "codex:character:x", name: "X", data: { role: "minor" } });
    expect(() =>
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "character", id: "codex:character:x", name: "Y", data: { role: "minor" } },
        },
      ]),
    ).toThrow(/create-only|exists/);
    const { entries, changedIds } = store.applyOps([
      {
        type: "upsert",
        expectedVersion: null,
        entry: { kind: "glossary", id: "codex:glossary:n", name: "N", data: { fields: {} } },
      },
    ]);
    expect(entries).toHaveLength(1);
    expect(changedIds).toEqual(["codex:glossary:n"]);
  });

  it("rejects data.role value 42 at schema parse", () => {
    const store = tmpStore();
    store.create({
      kind: "character",
      id: "codex:character:a",
      name: "A",
      data: { role: "protagonist" },
    });
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.role", value: 42 as never }],
        },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("schema");
  });

  it("forensic blockers persist across restart until same filename is repaired", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-forensic-"));
    dirs.push(root);
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, codexEntryFilename("codex:glossary:bad")),
      JSON.stringify({ kind: "glossary", id: "codex:glossary:bad", name: "x" }),
      "utf8",
    );
    const store = CodexStore.load(root);
    expect(store.listReadinessBlockers().some((b) => b.code === "generation_blocked")).toBe(true);
    expect(store.isReadyForGeneration()).toBe(false);
    const again = CodexStore.load(root);
    expect(again.isReadyForGeneration()).toBe(false);
    again.create(
      { kind: "glossary", id: "codex:glossary:bad", name: "fixed", data: { fields: { k: "v" } } },
      "manual",
    );
    expect(again.isReadyForGeneration()).toBe(true);
    expect(CodexStore.load(root).isReadyForGeneration()).toBe(true);
  });

  it("shares one immutable epoch owner across same-process same-root stores", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-owner-shared-"));
    dirs.push(root);
    const first = CodexStore.load(root);
    const second = CodexStore.load(root);
    first.create({ kind: "glossary", id: "codex:glossary:shared", name: "shared", data: { fields: {} } });
    second.reloadFromDisk();
    expect(second.get("codex:glossary:shared")).toMatchObject({ version: 1 });
    expect(readdirSync(join(root, ".swarm", "codex")).filter((name) => name.includes("publication-owner-v0-epoch"))).toHaveLength(1);
  });

  it("permanently fences an old Codex owner before byte mutation after a higher epoch appears", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-owner-fenced-"));
    dirs.push(root);
    const store = CodexStore.load(root);
    const created = store.create({ kind: "glossary", id: "codex:glossary:fenced", name: "before", data: { fields: {} } });
    const file = join(root, ".swarm", "codex", codexEntryFilename(created.id));
    const before = readFileSync(file);
    const codexDir = join(root, ".swarm", "codex");
    const firstClaimName = readdirSync(codexDir).find((name) => name.endsWith("publication-owner-v0-epoch-000001"))!;
    const firstClaim = JSON.parse(readFileSync(join(codexDir, firstClaimName), "utf8")) as { token: string };
    writeFileSync(join(codexDir, firstClaimName.replace("000001", "000002")), canonicalJsonStringify({
      epoch: 2, state: "ACTIVE", pid: 2_147_483_647,
      token: "forced-higher-codex-owner-token", previousToken: firstClaim.token,
    }), "utf8");
    expect(() => store.update(created.id, created.version, { kind: "glossary", ops: [{ op: "set", field: "name", value: "after" }] }))
      .toThrow(/ownership fence was lost/);
    expect(readFileSync(file)).toEqual(before);
  });

  it("serializes three CodexStore processes after a killed immutable epoch owner", async () => {
    const root = mkdtempSync(join(tmpdir(), "codex-owner-process-race-"));
    dirs.push(root);
    const moduleUrl = new URL("../../dist/codex/fs-codex-store.js", import.meta.url).href;
    const paused = join(root, "owner-paused");
    const ownerScript = `const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});m.CodexStore.load(${JSON.stringify(root)});fs.writeFileSync(${JSON.stringify(paused)},'1');const wait=new Int32Array(new SharedArrayBuffer(4));for(;;)Atomics.wait(wait,0,0,1000);`;
    const owner = spawn(process.execPath, ["--input-type=module", "--eval", ownerScript], { stdio: ["ignore", "pipe", "pipe"] });
    for (let attempt = 0; attempt < 400 && !readFileIfPresent(paused); attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    }
    expect(readFileIfPresent(paused)).toBe("1");
    owner.kill();
    await new Promise<void>((resolveExit) => owner.once("exit", () => resolveExit()));

    const resume = join(root, "resume-contenders");
    const launch = (contenderId: string) => {
      const marker = join(root, `contender-${contenderId}`);
      const script = `const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});const s=m.CodexStore.load(${JSON.stringify(root)});const id='codex:glossary:process-race';let result='PRESENT';if(s.get(id)===null){s.create({kind:'glossary',id,name:'winner',data:{fields:{}}});result='APPLIED'}fs.writeFileSync(${JSON.stringify(marker)},result);const wait=new Int32Array(new SharedArrayBuffer(4));while(!fs.existsSync(${JSON.stringify(resume)}))Atomics.wait(wait,0,0,5);process.stdout.write(result);`;
      return spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
    };
    const contenders = [launch("a"), launch("b"), launch("c")];
    for (let attempt = 0; attempt < 400 && readdirSync(root).filter((name) => name.startsWith("contender-")).length === 0; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    }
    expect(readdirSync(root).filter((name) => name.startsWith("contender-"))).toHaveLength(1);
    expect(contenders.every((child) => child.exitCode === null)).toBe(true);
    writeFileSync(resume, "1", "utf8");
    const outputs = await Promise.all(contenders.map((child) => new Promise<string>((resolveExit, rejectExit) => {
      let output = "";
      let error = "";
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { error += chunk.toString("utf8"); });
      child.once("error", rejectExit);
      child.once("exit", (code) => code === 0 ? resolveExit(output) : rejectExit(new Error(error || `contender ${code}`)));
    })));
    expect(outputs.sort()).toEqual(["APPLIED", "PRESENT", "PRESENT"]);
    const claims = readdirSync(join(root, ".swarm", "codex"))
      .filter((name) => name.includes("publication-owner-v0-epoch"));
    expect(claims).toHaveLength(4);
    expect(CodexStore.load(root).get("codex:glossary:process-race")).toMatchObject({ version: 1, name: "winner" });
  }, 20_000);
});

function readFileIfPresent(path: string): string | undefined {
  try { return readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
