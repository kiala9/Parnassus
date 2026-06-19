import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../../..");

interface AuditHit {
  readonly file: string;
  readonly line: number;
  readonly match: string;
}

interface AllowedHit {
  readonly file: string;
  readonly line: number;
  readonly reason: string;
}

const ALLOWED: readonly AllowedHit[] = [
  { file: "packages/writing-core/src/codex/seed.ts", line: 20, reason: "migration/backfill: seed characters from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 60, reason: "migration/backfill: seed hooks from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 90, reason: "migration/backfill: seed secrets from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 118, reason: "migration/backfill: patch secret revealChapter from RuntimeState" },
  { file: "packages/desktop/main/pipeline-host.test-utils.ts", line: 349, reason: "test util: state.summaries assignment" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 32, reason: "read-model legacy fallback when outline summaries are missing" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 51, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 52, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 53, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 54, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 66, reason: "resolveChars codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 77, reason: "resolveHooks codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 88, reason: "resolveSecrets codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 99, reason: "resolveSummaries codexSeeded=false fallback" },
  { file: "packages/writing-core/src/outline/summary-backfill.ts", line: 80, reason: "backfill: migrate RuntimeState.summaries into outline" },
];

const KNOWN_VIOLATIONS: readonly AllowedHit[] = [
  { file: "packages/desktop/main/sessions/system-prompts.ts", line: 70, reason: "temporary S4 violation: buildProjectHeader direct summary read" },
  { file: "packages/desktop/main/ipc/session-handlers.ts", line: 1409, reason: "temporary S4 violation: recordClue direct secrets read" },
];

function scanDeprecatedReads(): AuditHit[] {
  const command = String.raw`rg -n "\b(?:state|currentTruth|input\.currentTruth)\.(characters|hooks|secrets|summaries)\b" packages/writing-core/src/ packages/writing-agents/src/ packages/desktop/main/ -g '!*.test.*' --no-heading`;
  const output = execSync(command, { cwd: ROOT, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 });
  return output
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const firstColon = line.indexOf(":");
      const secondColon = line.indexOf(":", firstColon + 1);
      if (firstColon < 0 || secondColon < 0) {
        throw new Error(`stale-field-audit: unexpected rg output line: ${line}`);
      }
      return {
        file: line.slice(0, firstColon),
        line: Number.parseInt(line.slice(firstColon + 1, secondColon), 10),
        match: line.slice(secondColon + 1).trim(),
      };
    });
}

function isListed(hit: AuditHit, list: readonly AllowedHit[]): boolean {
  return list.some((candidate) => candidate.file === hit.file && candidate.line === hit.line);
}

describe("P8-5 S4 stale-field audit", () => {
  it("has no unexpected direct reads of deprecated RuntimeState fields", () => {
    const hits = scanDeprecatedReads();
    const violations = hits.filter(
      (hit) => !isListed(hit, ALLOWED) && !isListed(hit, KNOWN_VIOLATIONS),
    );
    expect(
      violations.map((hit) => `${hit.file}:${hit.line} - ${hit.match}`),
    ).toEqual([]);
  });

  it("keeps the allowed residual list current", () => {
    const hits = scanDeprecatedReads();
    const allListed = [...ALLOWED, ...KNOWN_VIOLATIONS];
    const stale = allListed.filter((entry) => !hits.some((hit) =>
      hit.file === entry.file && hit.line === entry.line,
    ));
    expect(stale.map((entry) => `${entry.file}:${entry.line} - ${entry.reason}`)).toEqual([]);
  });

  it("keeps temporary known violations visible until S4 cleanup removes them", () => {
    expect(KNOWN_VIOLATIONS.map((entry) => `${entry.file}:${entry.line}`)).toEqual([
      "packages/desktop/main/sessions/system-prompts.ts:70",
      "packages/desktop/main/ipc/session-handlers.ts:1409",
    ]);
  });
});
