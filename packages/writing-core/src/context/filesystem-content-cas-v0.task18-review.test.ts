import {
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { canonicalJsonStringify, sha256CanonicalJson } from "./canonical-json.js";
import {
  acquireFileSystemEpochLockScopeV0,
  captureFileSystemRuntimeRootIdentityV0,
  FileSystemContentCasBackendV0,
} from "./filesystem-content-cas-v0.js";

function root(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function liveChildIdentity(): Promise<{
  readonly child: ChildProcessWithoutNullStreams;
  readonly pid: number;
  readonly startedAtMs: number;
}> {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "--eval", "process.stdout.write(JSON.stringify({pid:process.pid,startedAtMs:Math.floor(Date.now()-process.uptime()*1000)})+'\\n');setInterval(()=>{},1000)"],
    { stdio: "pipe" },
  );
  const line = await new Promise<string>((resolveLine, rejectLine) => {
    let buffered = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      const newline = buffered.indexOf("\n");
      if (newline >= 0) resolveLine(buffered.slice(0, newline));
    });
    child.once("error", rejectLine);
    child.once("exit", (code) => rejectLine(new Error(`identity child exited early: ${code}`)));
  });
  const parsed = JSON.parse(line) as { readonly pid: number; readonly startedAtMs: number };
  return { child, ...parsed };
}

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
}

describe("Task18 filesystem authority review regressions", () => {
  it("revokes the exact retained formal lock scope after release", () => {
    const runtimeRoot = root("muses-task18-retained-formal-scope-");
    const identity = captureFileSystemRuntimeRootIdentityV0(runtimeRoot);
    const lease = acquireFileSystemEpochLockScopeV0(join(runtimeRoot, "formal-scope-owner"), identity);
    let released = false;
    try {
      expect(() => lease.scope.fsyncDirectory("")).not.toThrow();
      expect(lease.scope.writeFileExclusive("formal-scope-canary", Buffer.from("bound", "utf8"))).toBe("APPLIED");
      lease.release();
      released = true;
      expect(() => lease.scope.listDirectory("", 10)).toThrow(/stable runtime root is closed/);
      expect(() => rmSync(runtimeRoot, { recursive: true, force: true })).not.toThrow();
    } finally {
      if (!released) lease.release();
      rmSync(runtimeRoot, { recursive: true, force: true });
    }
  });

  it.each(["journal", "checkpoint"] as const)(
    "rejects preexisting and active-owner Task15 %s hard links without changing alias bytes",
    (suffix) => {
      const runtimeRoot = root("muses-task18-task15-hardlink-");
      const outside = root("muses-task18-task15-hardlink-outside-");
      try {
        const active = new FileSystemContentCasBackendV0(runtimeRoot, "task18-hardlink-active");
        const path = join(runtimeRoot, `writer-context.authority.${suffix}`);
        const alias = join(outside, `${suffix}-alias`);
        linkSync(path, alias);
        const before = readFileSync(alias);
        const key = sha256CanonicalJson({ suffix, probe: "active-owner" });

        expect(() => active.read(key)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
        expect(readFileSync(alias)).toEqual(before);
        expect(() => new FileSystemContentCasBackendV0(runtimeRoot, "task18-hardlink-reopen"))
          .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
        expect(readFileSync(alias)).toEqual(before);
      } finally {
        rmSync(runtimeRoot, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
      }
    },
  );

  it("rejects a runtime-root link before creating any outside cache, journal, or epoch entry", () => {
    const parent = root("muses-task18-task15-root-link-parent-");
    const outside = root("muses-task18-task15-root-link-outside-");
    const linkedRoot = join(parent, "runtime-root");
    try {
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      symlinkSync(outside, linkedRoot, process.platform === "win32" ? "junction" : "dir");
      const before = readdirSync(outside);

      expect(() => new FileSystemContentCasBackendV0(linkedRoot, "task18-root-link"))
        .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
      expect(readdirSync(outside)).toEqual(before);
      expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("rejects a missing runtime root below a linked parent before creating anything outside", () => {
    const parent = root("muses-task18-task15-linked-parent-");
    const outside = root("muses-task18-task15-linked-parent-outside-");
    const linkedParent = join(parent, "linked-parent");
    const missingRuntimeRoot = join(linkedParent, "runtime-root");
    try {
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      symlinkSync(outside, linkedParent, process.platform === "win32" ? "junction" : "dir");
      const before = readdirSync(outside);

      expect(() => new FileSystemContentCasBackendV0(missingRuntimeRoot, "task18-linked-parent"))
        .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
      expect(readdirSync(outside)).toEqual(before);
      expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("reclaims a legacy ACTIVE epoch whose live PID belongs to another process incarnation", () => {
    const runtimeRoot = root("muses-task18-task15-pid-reuse-");
    try {
      new FileSystemContentCasBackendV0(runtimeRoot, "task18-pid-reuse");
      const epochs = readdirSync(runtimeRoot)
        .filter((name) => name.startsWith("writer-context.authority.lock-epoch-"))
        .sort();
      const previous = JSON.parse(readFileSync(join(runtimeRoot, epochs.at(-1)!), "utf8")) as {
        readonly epoch: number;
        readonly token: string;
      };
      const epoch = previous.epoch + 1;
      writeFileSync(
        join(runtimeRoot, `writer-context.authority.lock-epoch-${String(epoch).padStart(6, "0")}`),
        canonicalJsonStringify({
          epoch,
          pid: process.pid,
          previousToken: previous.token,
          state: "ACTIVE",
          token: "foreign-prior-incarnation-token",
        }),
        "utf8",
      );

      expect(() => new FileSystemContentCasBackendV0(runtimeRoot, "task18-pid-reuse")).not.toThrow();
      const recoveredEpochs = readdirSync(runtimeRoot)
        .filter((name) => name.startsWith("writer-context.authority.lock-epoch-"))
        .sort();
      expect(recoveredEpochs.at(-1)).toBe(`writer-context.authority.lock-epoch-${String(epoch + 2).padStart(6, "0")}`);
      expect(JSON.parse(readFileSync(join(runtimeRoot, recoveredEpochs.at(-1)!), "utf8")))
        .toMatchObject({ state: "RELEASED", previousToken: expect.any(String) });
    } finally {
      rmSync(runtimeRoot, { recursive: true, force: true });
    }
  });

  it("keeps a legacy ACTIVE epoch fenced while its exact foreign process incarnation is live", async () => {
    const runtimeRoot = root("muses-task18-task15-live-legacy-owner-");
    const { child, pid, startedAtMs } = await liveChildIdentity();
    try {
      new FileSystemContentCasBackendV0(runtimeRoot, "task18-live-legacy-owner");
      const epochs = readdirSync(runtimeRoot)
        .filter((name) => name.startsWith("writer-context.authority.lock-epoch-"))
        .sort();
      const previous = JSON.parse(readFileSync(join(runtimeRoot, epochs.at(-1)!), "utf8")) as {
        readonly epoch: number;
        readonly token: string;
      };
      const epoch = previous.epoch + 1;
      writeFileSync(
        join(runtimeRoot, `writer-context.authority.lock-epoch-${String(epoch).padStart(6, "0")}`),
        canonicalJsonStringify({
          epoch,
          pid,
          previousToken: previous.token,
          state: "ACTIVE",
          token: `${pid}:${startedAtMs}:${randomUUID()}:${randomUUID()}`,
        }),
        "utf8",
      );

      const started = Date.now();
      expect(() => new FileSystemContentCasBackendV0(runtimeRoot, "task18-live-legacy-owner"))
        .toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(child.exitCode).toBeNull();
      expect(readdirSync(runtimeRoot).filter((name) => name.startsWith("writer-context.authority.lock-epoch-")).at(-1))
        .toBe(`writer-context.authority.lock-epoch-${String(epoch).padStart(6, "0")}`);
    } finally {
      await stopChild(child);
      rmSync(runtimeRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it("reclaims a legacy epoch when the same live PID started after the immutable claim birth", async () => {
    const runtimeRoot = root("muses-task18-task15-reused-legacy-pid-");
    let child: ChildProcessWithoutNullStreams | undefined;
    try {
      new FileSystemContentCasBackendV0(runtimeRoot, "task18-reused-legacy-pid");
      const epochs = readdirSync(runtimeRoot)
        .filter((name) => name.startsWith("writer-context.authority.lock-epoch-"))
        .sort();
      const previous = JSON.parse(readFileSync(join(runtimeRoot, epochs.at(-1)!), "utf8")) as {
        readonly epoch: number;
        readonly token: string;
      };
      const epoch = previous.epoch + 1;
      const claimPath = join(runtimeRoot, `writer-context.authority.lock-epoch-${String(epoch).padStart(6, "0")}`);
      const priorStart = Date.now() - 60_000;
      writeFileSync(
        claimPath,
        canonicalJsonStringify({
          epoch,
          pid: 2_147_483_647,
          previousToken: previous.token,
          state: "ACTIVE",
          token: `2147483647:${priorStart}:${randomUUID()}:${randomUUID()}`,
        }),
        "utf8",
      );
      // The legacy token timestamp is not reclaim authority. Establish the
      // only accepted synthetic PID-reuse evidence instead: this immutable
      // claim file predates the live replacement process by more than the
      // cross-platform process-start timestamp tolerance.
      await new Promise((resolveWait) => setTimeout(resolveWait, 6_000));
      const identity = await liveChildIdentity();
      child = identity.child;
      writeFileSync(
        claimPath,
        canonicalJsonStringify({
          epoch,
          pid: identity.pid,
          previousToken: previous.token,
          state: "ACTIVE",
          token: `${identity.pid}:${priorStart}:${randomUUID()}:${randomUUID()}`,
        }),
        "utf8",
      );

      expect(() => new FileSystemContentCasBackendV0(runtimeRoot, "task18-reused-legacy-pid")).not.toThrow();
      expect(child.exitCode).toBeNull();
      const recoveredEpochs = readdirSync(runtimeRoot)
        .filter((name) => name.startsWith("writer-context.authority.lock-epoch-"))
        .sort();
      expect(recoveredEpochs.at(-1)).toBe(`writer-context.authority.lock-epoch-${String(epoch + 2).padStart(6, "0")}`);
    } finally {
      if (child !== undefined) await stopChild(child);
      rmSync(runtimeRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
