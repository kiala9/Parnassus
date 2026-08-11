import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openStableRuntimeRootIoV0 } from "./stable-root-io-v0.js";

const retainedRoots: string[] = [];
const supportedPlatform = process.platform === "win32" || process.platform === "linux";

afterEach(() => {
  for (const root of retainedRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("stable runtime-root native I/O v0", () => {
  it.runIf(supportedPlatform)(
    "loads the native seam and performs root-relative direct read/CAS without a path fallback",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-native-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(root);
      const io = openStableRuntimeRootIoV0(root);
      try {
        const namespaceIdentity = io.pinDirectory("authority", true);
        expect(namespaceIdentity.fileIdHex).toMatch(/^[0-9a-f]{32}$/);
        expect(io.writeFileExclusive("authority/value.json", Buffer.from("native-authority", "utf8"))).toBe("APPLIED");
        expect(() => io.fsyncDirectory("authority")).not.toThrow();
        expect(io.writeFileExclusive("authority/value.json", Buffer.from("conflict", "utf8"))).toBe("EXISTS");
        expect(io.readFile("authority/value.json", 1024)?.toString("utf8")).toBe("native-authority");
        expect(() => io.readFile("authority/value.json", 2)).toThrow(/CONTEXT_WORK_LIMIT/);
        expect(io.listDirectory("authority", 10)).toEqual([{ name: "value.json", kind: "FILE" }]);
        io.replaceFile("authority/value.json", Buffer.from("replaced", "utf8"));
        expect(io.readFile("authority/value.json", 1024)?.toString("utf8")).toBe("replaced");
        expect(io.unlinkFile("authority/value.json")).toBe("REMOVED");
        expect(io.unlinkFile("authority/value.json")).toBe("ABSENT");
      } finally {
        io.close();
      }
    },
  );

  it.runIf(supportedPlatform)(
    "recovers exact publish state after real child termination during write, at temp-fsync, and publish-before-parent-fsync",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-child-crash-"));
      retainedRoots.push(parent);
      const source = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "stable-root-io-v0.ts")).href;
      for (const boundary of [
        "duringPublicationTempWrite",
        "afterPublicationTempFsync",
        "afterPublicationPublishBeforeParentFsync",
      ] as const) {
        const root = join(parent, boundary);
        mkdirSync(root);
        const child = spawnSync(process.execPath, [
          "--experimental-strip-types",
          "--input-type=module",
          "-e",
          `const m=await import(${JSON.stringify(source)});` +
          `const io=m.openStableRuntimeRootIoV0(${JSON.stringify(root)},{${boundary}:()=>process.kill(process.pid,"SIGKILL")});` +
          `io.pinDirectory("authority",true);` +
          `io.writeFileExclusive("authority/value.json",Buffer.from("child-crash-authority","utf8"));`,
        ], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8", timeout: 30_000 });
        expect(child.status).not.toBe(0);
        const io = openStableRuntimeRootIoV0(root);
        try {
          io.pinDirectory("authority", false);
          const outcome = io.writeFileExclusive(
            "authority/value.json",
            Buffer.from("child-crash-authority", "utf8"),
          );
          expect(["APPLIED", "EXISTS"]).toContain(outcome);
          expect(io.readFile("authority/value.json", 1024)?.toString("utf8")).toBe("child-crash-authority");
          if (process.platform === "linux" && boundary === "afterPublicationPublishBeforeParentFsync") {
            expect(statSync(join(root, "authority", "value.json")).nlink).toBe(1);
          }
          expect(readdirSync(join(root, "authority")).filter((name) =>
            name.startsWith(".value.json.muses-publish-v1.") && name.endsWith(".tmp")).length).toBeLessThanOrEqual(1);
        } finally {
          io.close();
        }
      }
    },
    60_000,
  );

  it.runIf(supportedPlatform)(
    "ignores unique partial or conflicting publication orphans without mistaking them for retry authority",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-publish-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(root);
      const io = openStableRuntimeRootIoV0(root);
      try {
        io.pinDirectory("authority", true);
        const exact = Buffer.from("exact-crash-retry", "utf8");
        const orphanName = "authority/.value.json.muses-publish-v1.00000000-0000-4000-8000-000000000001.tmp";
        const orphan = io.openMutableFile(orphanName, "CREATE");
        expect(orphan).toBeDefined();
        orphan!.writeAll(0, exact.subarray(0, 3));
        orphan!.truncate(3);
        orphan!.fsync();
        orphan!.close();

        expect(io.writeFileExclusive("authority/value.json", exact)).toBe("APPLIED");
        expect(io.readFile(orphanName, 1024)).toEqual(exact.subarray(0, 3));
        expect(io.writeFileExclusive("authority/value.json", Buffer.from("retry-does-not-replace", "utf8"))).toBe("EXISTS");
        expect(io.readFile("authority/value.json", 1024)).toEqual(exact);

        const conflicting = Buffer.from("conflicting-orphan", "utf8");
        const conflictName = "authority/.other.json.muses-publish-v1.00000000-0000-4000-8000-000000000002.tmp";
        const conflictOrphan = io.openMutableFile(conflictName, "CREATE");
        expect(conflictOrphan).toBeDefined();
        conflictOrphan!.writeAll(0, conflicting);
        conflictOrphan!.truncate(conflicting.length);
        conflictOrphan!.fsync();
        conflictOrphan!.close();
        expect(io.writeFileExclusive("authority/other.json", Buffer.from("different", "utf8"))).toBe("APPLIED");
        expect(io.readFile("authority/other.json", 1024)?.toString("utf8")).toBe("different");
        expect(io.readFile(conflictName, 1024)).toEqual(conflicting);
      } finally {
        io.close();
      }
    },
  );

  it.runIf(supportedPlatform)(
    "does not delete a concurrent writer's live UUID temp and converges to one immutable winner",
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-two-writers-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(join(root, "authority"), { recursive: true });
      const source = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "stable-root-io-v0.ts")).href;
      const markerA = join(parent, "writer-a.ready");
      const markerB = join(parent, "writer-b.ready");
      const launch = (marker: string, peer: string): Promise<Readonly<{ code: number | null; stdout: string; stderr: string }>> =>
        new Promise((resolveChild) => {
          const child = spawn(process.execPath, [
            "--experimental-strip-types",
            "--input-type=module",
            "-e",
            `const fs=await import("node:fs");const m=await import(${JSON.stringify(source)});` +
            `const wait=new Int32Array(new SharedArrayBuffer(4));` +
            `const io=m.openStableRuntimeRootIoV0(${JSON.stringify(root)},{afterPublicationTempFsync:()=>{` +
            `fs.writeFileSync(${JSON.stringify(marker)},"ready");const deadline=Date.now()+10000;` +
            `while(!fs.existsSync(${JSON.stringify(peer)})){if(Date.now()>deadline)throw new Error("barrier timeout");Atomics.wait(wait,0,0,5);}` +
            `}});io.pinDirectory("authority",false);` +
            `const result=io.writeFileExclusive("authority/value.json",Buffer.from("same-authority","utf8"));` +
            `io.close();process.stdout.write(result);`,
          ], { cwd: dirname(fileURLToPath(import.meta.url)) });
          let stdout = "";
          let stderr = "";
          child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
          child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
          child.on("exit", (code) => resolveChild({ code, stdout, stderr }));
        });
      const results = await Promise.all([launch(markerA, markerB), launch(markerB, markerA)]);
      expect(results).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 0, stdout: "APPLIED" }),
        expect.objectContaining({ code: 0, stdout: "EXISTS" }),
      ]));
      expect(readFileSync(join(root, "authority", "value.json"), "utf8")).toBe("same-authority");
      expect(readdirSync(join(root, "authority")).filter((name) => name.includes(".muses-publish-v1."))).toEqual([]);
    },
    30_000,
  );

  it.runIf(supportedPlatform)(
    "retries an atomic replacement after real child termination during its unique temp write",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-replace-crash-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(root);
      const seeded = openStableRuntimeRootIoV0(root);
      try {
        seeded.pinDirectory("authority", true);
        expect(seeded.writeFileExclusive("authority/value.json", Buffer.from("old", "utf8"))).toBe("APPLIED");
      } finally {
        seeded.close();
      }
      const source = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "stable-root-io-v0.ts")).href;
      const child = spawnSync(process.execPath, [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        `const m=await import(${JSON.stringify(source)});` +
        `const io=m.openStableRuntimeRootIoV0(${JSON.stringify(root)},{duringReplacementTempWrite:()=>process.kill(process.pid,"SIGKILL")});` +
        `io.pinDirectory("authority",false);` +
        `io.replaceFile("authority/value.json",Buffer.from("replacement-after-crash","utf8"));`,
      ], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8", timeout: 30_000 });
      expect(child.status).not.toBe(0);

      const recovered = openStableRuntimeRootIoV0(root);
      try {
        recovered.pinDirectory("authority", false);
        expect(recovered.readFile("authority/value.json", 1024)?.toString("utf8")).toBe("old");
        expect(() => recovered.replaceFile(
          "authority/value.json",
          Buffer.from("replacement-after-crash", "utf8"),
        )).not.toThrow();
        expect(recovered.readFile("authority/value.json", 1024)?.toString("utf8"))
          .toBe("replacement-after-crash");
        expect(readdirSync(join(root, "authority")).filter((name) =>
          name.startsWith(".value.json.muses-replace-v1.") && name.endsWith(".tmp")).length).toBe(1);
      } finally {
        recovered.close();
      }
    },
    30_000,
  );

  it.runIf(supportedPlatform)(
    "keeps mutable fixed files alias-bound, bounded, durable, and unconditionally closable after drift",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-mutable-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(root);
      const io = openStableRuntimeRootIoV0(root);
      try {
        io.pinDirectory("authority", true);
        const created = io.openMutableFile("authority/journal.bin", "CREATE");
        expect(created?.created).toBe(true);
        created!.writeAll(0, Buffer.from("abcdef", "utf8"));
        created!.truncate(6);
        created!.fsync();
        expect(created!.readExact(1, 3).toString("utf8")).toBe("bcd");
        created!.close();
        expect(() => created!.size()).toThrow(/CONTRACT_EDGE_MISMATCH/);

        const reopened = io.openMutableFile("authority/journal.bin", "OPEN");
        expect(reopened?.created).toBe(false);
        expect(reopened!.size()).toBe(6);
        reopened!.writeAll(3, Buffer.from("XYZ", "utf8"));
        reopened!.truncate(6);
        reopened!.fsync();
        expect(reopened!.readExact(0, 6).toString("utf8")).toBe("abcXYZ");
        expect(() => reopened!.writeAll(512 * 1024 * 1024, Buffer.from("x"))).toThrow(/CONTRACT_EDGE_MISMATCH/);
        reopened!.close();

        const drifting = io.openMutableFile("authority/journal.bin", "OPEN");
        expect(drifting).toBeDefined();
        renameSync(join(root, "authority", "journal.bin"), join(root, "authority", "journal-old.bin"));
        writeFileSync(join(root, "authority", "journal.bin"), "replacement", "utf8");
        expect(() => drifting!.writeAll(0, Buffer.from("blocked"))).toThrow(/CONTEXT_HASH_MISMATCH/);
        expect(() => drifting!.close()).toThrow(/CONTEXT_HASH_MISMATCH/);
        expect(() => drifting!.size()).toThrow(/CONTRACT_EDGE_MISMATCH/);
        expect(readFileSync(join(root, "authority", "journal.bin"), "utf8")).toBe("replacement");
      } finally {
        io.close();
      }
    },
  );

  it.runIf(supportedPlatform)(
    "rejects unsafe or overlong components and byte/retained-handle work-limit expansion",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-bounds-"));
      retainedRoots.push(parent);
      const root = join(parent, "runtime-root");
      mkdirSync(root);
      const io = openStableRuntimeRootIoV0(root);
      try {
        expect(() => io.pinDirectory("CON", true)).toThrow(/CONTRACT_EDGE_MISMATCH/);
        expect(() => io.pinDirectory("safe/../escape", true)).toThrow(/CONTRACT_EDGE_MISMATCH/);
        expect(() => io.pinDirectory("x".repeat(256), true)).toThrow(/CONTRACT_EDGE_MISMATCH/);
        expect(() => io.pinDirectory(Array.from({ length: 65 }, (_, index) => `d${index}`).join("/"), true))
          .toThrow(/CONTRACT_EDGE_MISMATCH/);
        io.pinDirectory("authority", true);
        expect(() => io.writeFileExclusive("authority/large.bin", Buffer.alloc(8 * 1024 * 1024 + 1)))
          .toThrow(/CONTRACT_EDGE_MISMATCH/);
        for (let index = 0; index < 126; index += 1) io.pinDirectory(`retained-${index}`, true);
        expect(() => io.pinDirectory("retained-over-limit", true)).toThrow(/CONTEXT_WORK_LIMIT/);
      } finally {
        io.close();
      }
    },
  );

  it.runIf(process.platform === "win32")(
    "retains the full root and namespace identity so rename/junction replacement cannot receive a write",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-swap-"));
      const outside = mkdtempSync(join(tmpdir(), "muses-stable-root-outside-"));
      retainedRoots.push(parent, outside);
      const root = join(parent, "runtime-root");
      const moved = join(parent, "runtime-root-old");
      mkdirSync(root);
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      const before = readdirSync(outside);
      const io = openStableRuntimeRootIoV0(root);
      try {
        io.pinDirectory("authority", true);
        expect(() => renameSync(root, moved)).toThrow();
        renameSync(join(root, "authority"), join(root, "authority-old"));
        symlinkSync(outside, join(root, "authority"), "junction");
        expect(() => io.writeFileExclusive("authority/retained.json", Buffer.from("retained", "utf8")))
          .toThrow(/CONTEXT_HASH_MISMATCH/);
        expect(readdirSync(outside)).toEqual(before);
        expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
      } finally {
        io.close();
      }
      renameSync(root, moved);
    },
  );

  it.runIf(process.platform === "linux")(
    "publishes only to the captured inode when the root is replaced during write, then fails current and future operations",
    () => {
      const parent = mkdtempSync(join(tmpdir(), "muses-stable-root-linux-swap-"));
      const outside = mkdtempSync(join(tmpdir(), "muses-stable-root-linux-outside-"));
      retainedRoots.push(parent, outside);
      const root = join(parent, "runtime-root");
      const moved = join(parent, "runtime-root-old");
      mkdirSync(root);
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      const io = openStableRuntimeRootIoV0(root, {
        duringPublicationTempWrite: () => {
          renameSync(root, moved);
          mkdirSync(root);
          symlinkSync(outside, join(root, "authority"), "dir");
        },
      });
      try {
        io.pinDirectory("authority", true);
        expect(() => io.writeFileExclusive("authority/value.json", Buffer.from("captured-inode", "utf8")))
          .toThrow(/CONTEXT_HASH_MISMATCH/);
        expect(readFileSync(join(moved, "authority", "value.json"), "utf8")).toBe("captured-inode");
        expect(readdirSync(outside)).toEqual(["sentinel"]);
        expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
        expect(() => io.writeFileExclusive("authority/next.json", Buffer.from("blocked", "utf8")))
          .toThrow(/CONTEXT_HASH_MISMATCH/);
      } finally {
        io.close();
      }
    },
  );
});
