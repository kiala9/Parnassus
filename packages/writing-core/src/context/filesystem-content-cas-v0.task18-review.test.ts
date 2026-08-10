import {
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { canonicalJsonStringify, sha256CanonicalJson } from "./canonical-json.js";
import { FileSystemContentCasBackendV0 } from "./filesystem-content-cas-v0.js";

function root(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("Task18 filesystem authority review regressions", () => {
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
});
