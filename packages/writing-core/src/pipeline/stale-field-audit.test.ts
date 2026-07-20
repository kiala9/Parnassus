import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../../..");

function resolveRgExecutable(): string {
  const candidates = [
    "/usr/share/code/resources/app/node_modules/@vscode/ripgrep/bin/rg",
    "/usr/bin/rg",
    resolve(ROOT, "node_modules/vscode-ripgrep/bin/rg"),
    resolve(ROOT, "node_modules/.pnpm/vscode-ripgrep@1.15.9/node_modules/vscode-ripgrep/bin/rg"),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return "rg";
}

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
  { file: "packages/writing-core/src/codex/seed.ts", line: 110, reason: "migration/backfill: seed characters from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 220, reason: "migration/backfill: seed hooks from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 256, reason: "migration/backfill: seed secrets from RuntimeState" },
  { file: "packages/writing-core/src/codex/seed.ts", line: 299, reason: "migration/backfill: orphan secret source lookup from RuntimeState" },
  // RETIRE-a pure legacy Codex migration planner — read-only corpus access for
  // fingerprint / runtime desired targets / typed archive / secret winners.
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 323, reason: "migration/backfill: fingerprint corpus characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 324, reason: "migration/backfill: fingerprint corpus hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 325, reason: "migration/backfill: fingerprint corpus secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 497, reason: "migration/backfill: runtime desired characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 585, reason: "migration/backfill: runtime desired hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 616, reason: "migration/backfill: runtime desired secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1094, reason: "migration/backfill: typed archive characters" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1095, reason: "migration/backfill: typed archive hooks" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1096, reason: "migration/backfill: typed archive secrets" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 1295, reason: "migration/backfill: global secret winner map from runtime secrets" },
  { file: "packages/desktop/main/pipeline-host.test-utils.ts", line: 417, reason: "test util: state.summaries assignment" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 70, reason: "read-model legacy fallback when outline summaries are missing" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 118, reason: "resolveSummaries outline/runtime fallback (summaries are not Codex)" },
  { file: "packages/writing-core/src/outline/summary-backfill.ts", line: 80, reason: "backfill: migrate RuntimeState.summaries into outline" },
  { file: "packages/desktop/main/sessions/system-prompts.ts", line: 71, reason: "system prompt legacy/scratch fallback when readModel is unavailable" },
  // RETIRE-b removed the third composer residual (state.characters filter when
  // writerCodexContext is missing); the remaining two shifted up as the legacy
  // imports went away.
  { file: "packages/writing-agents/src/composer.ts", line: 276, reason: "legacy fallback: readModel?.summaries ?? state.summaries when readModel is missing" },
  { file: "packages/writing-agents/src/composer.ts", line: 285, reason: "legacy fallback: readModel?.hooks ?? state.hooks when readModel is missing" },
  { file: "packages/desktop/main/prompts/assembler.ts", line: 122, reason: "read-model legacy fallback when outline summaries are missing" },
  // RETIRE-b Package 4 resolved these two. The reads remain syntactically —
  // the assembler reads its OWN input fields — but editor-prompt-handlers now
  // fills them from the Codex read model, so they are residual, not violations.
  { file: "packages/desktop/main/prompts/assembler.ts", line: 120, reason: "assembler reads its own already-Codex-projected characters (projected in editor-prompt-handlers)" },
  { file: "packages/desktop/main/prompts/assembler.ts", line: 127, reason: "assembler reads its own already-Codex-projected hooks (projected in editor-prompt-handlers)" },
];

/**
 * Temporary, still-unfixed direct reads. RETIRE-b Package 4 cleared the last
 * two entries (the editor-prompt assembler projection); the list stays as the
 * landing place for any future ones.
 */
const KNOWN_VIOLATIONS: readonly AllowedHit[] = [];

function scanDeprecatedReads(): AuditHit[] {
  // Fail-loud: require ripgrep (CI contract). Force text mode (-a) so null bytes in source files do not cause binary skipping.
  const rg = resolveRgExecutable();
  const command = String.raw`${rg} -a -n "\b(?:state|currentTruth|input\.currentTruth|rt)\??\.(characters|hooks|secrets|summaries)\b" packages/writing-core/src/ packages/writing-agents/src/ packages/desktop/main/ -g '!*.test.*' -g '!**/test-support/**' --no-heading`;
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

function scanProductionImportsOfTestSupport(): string[] {
  const rg = resolveRgExecutable();
  const command = String.raw`${rg} -a -n "test-support/" packages/writing-core/src/ packages/writing-agents/src/ packages/desktop/main/ -g '!*.test.*' --no-heading`;
  try {
    const output = execSync(command, {
      cwd: ROOT,
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    });
    return output.trim().split("\n").filter(Boolean);
  } catch (err) {
    const error = err as { status?: number; stdout?: string };
    if (error.status === 1) return [];
    throw err;
  }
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

  it("scans composer.ts and detects its legacy fallbacks without binary skipping", () => {
    const hits = scanDeprecatedReads();
    const composerHits = hits.filter((h) => h.file.includes("composer.ts"));
    expect(composerHits.length).toBeGreaterThan(0);
  });

  it("keeps the allowed residual list current", () => {
    const hits = scanDeprecatedReads();
    const allListed = [...ALLOWED, ...KNOWN_VIOLATIONS];
    const stale = allListed.filter((entry) => !hits.some((hit) =>
      hit.file === entry.file && hit.line === entry.line,
    ));
    expect(stale.map((entry) => `${entry.file}:${entry.line} - ${entry.reason}`)).toEqual([]);
  });

  it("keeps every listed known violation actually present in the source", () => {
    const hits = scanDeprecatedReads();
    const activeKnown = KNOWN_VIOLATIONS.filter((entry) =>
      hits.some((hit) => hit.file === entry.file && hit.line === entry.line),
    );
    // Guards against the list going stale in either direction. The old
    // `length > 0` assertion was scaffolding for the RETIRE-b transition and
    // would now fail purely because the cleanup succeeded and the list is empty.
    expect(activeKnown).toEqual(KNOWN_VIOLATIONS);
  });

  it("forbids production src from importing package test-support helpers", () => {
    expect(scanProductionImportsOfTestSupport()).toEqual([]);
  });
});
