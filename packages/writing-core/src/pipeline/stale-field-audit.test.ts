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
  { file: "packages/writing-core/src/codex/seed.ts", line: 106, reason: "migration/backfill: seed characters from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 167, reason: "migration/backfill: seed hooks from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 203, reason: "migration/backfill: seed secrets from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 246, reason: "migration/backfill: orphan secret source lookup from RuntimeState" },
  // RETIRE-a pure legacy Codex migration planner — read-only corpus access for
  // fingerprint / runtime desired targets / typed archive / secret winners.
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 308, reason: "migration/backfill: fingerprint corpus characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 309, reason: "migration/backfill: fingerprint corpus hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 310, reason: "migration/backfill: fingerprint corpus secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 448, reason: "migration/backfill: runtime desired characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 500, reason: "migration/backfill: runtime desired hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 531, reason: "migration/backfill: runtime desired secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1009, reason: "migration/backfill: typed archive characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1010, reason: "migration/backfill: typed archive hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1011, reason: "migration/backfill: typed archive secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1206, reason: "migration/backfill: global secret winner map from runtime secrets" },
  { file: "packages/desktop/main/pipeline-host.test-utils.ts", line: 417, reason: "test util: state.summaries assignment" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 69, reason: "read-model legacy fallback when outline summaries are missing" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 88, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 89, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 90, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 91, reason: "read-model codexSeeded=false branch" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 103, reason: "resolveChars codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 114, reason: "resolveHooks codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 125, reason: "resolveSecrets codexSeeded=false fallback" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 136, reason: "resolveSummaries codexSeeded=false fallback" },
  { file: "packages/writing-core/src/outline/summary-backfill.ts", line: 80, reason: "backfill: migrate RuntimeState.summaries into outline" },
  { file: "packages/desktop/main/sessions/system-prompts.ts", line: 71, reason: "system prompt legacy/scratch fallback when readModel is unavailable" },
  { file: "packages/desktop/main/ipc/session-handlers.ts", line: 1604, reason: "recordClue codexSeeded=false legacy fallback" },
];

const KNOWN_VIOLATIONS: readonly AllowedHit[] = [
];

function scanDeprecatedReads(): AuditHit[] {
  // Fail-loud: require ripgrep (CI contract). No silent grep/|| true fallback.
  const command = String.raw`rg -n "\b(?:state|currentTruth|input\.currentTruth)\.(characters|hooks|secrets|summaries)\b" packages/writing-core/src/ packages/writing-agents/src/ packages/desktop/main/ -g '!*.test.*' --no-heading`;
  const output = execSync(command, {
    cwd: ROOT,
    encoding: "utf-8",
    maxBuffer: 10 * 1024 * 1024,
  });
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
    expect(KNOWN_VIOLATIONS.map((entry) => `${entry.file}:${entry.line}`)).toEqual([]);
  });
});
