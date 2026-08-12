import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../../..");

function resolveRgExecutable(): string {
  const candidates: string[] = [];
  // Portable Cursor / VS Code install roots via env (no machine-specific drive letters).
  for (const root of [
    process.env.CURSOR_INSTALL,
    process.env.VSCODE_INSTALL,
    process.env.VSCODE_PATH,
  ]) {
    if (!root) continue;
    candidates.push(
      resolve(root, "resources/app/node_modules/@vscode/ripgrep/bin/rg.exe"),
      resolve(root, "resources/app/node_modules/@vscode/ripgrep/bin/rg"),
    );
  }
  candidates.push(
    // Common default install locations (portable across machines on that OS).
    "C:/Program Files/cursor/resources/app/node_modules/@vscode/ripgrep/bin/rg.exe",
    "C:/Program Files/Microsoft VS Code/resources/app/node_modules/@vscode/ripgrep/bin/rg.exe",
    "/usr/share/code/resources/app/node_modules/@vscode/ripgrep/bin/rg",
    "/usr/bin/rg",
    resolve(ROOT, "node_modules/vscode-ripgrep/bin/rg"),
    resolve(ROOT, "node_modules/vscode-ripgrep/bin/rg.exe"),
    resolve(ROOT, "node_modules/.pnpm/vscode-ripgrep@1.15.9/node_modules/vscode-ripgrep/bin/rg"),
    resolve(ROOT, "node_modules/.pnpm/vscode-ripgrep@1.15.9/node_modules/vscode-ripgrep/bin/rg.exe"),
  );
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  // Fall through to PATH `rg`. Missing binary still fails loud in runRg
  // (ENOENT / non-1 exit), preserving the deliberate CI fail-loud contract.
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
  /**
   * For write-producer allowlist entries: substring(s) that MUST ALL be present
   * so the entry is not blindly line-trusted — they assert the producer's actual
   * gating semantics (version-gate expression, constant empty, verbatim patch
   * write, or the upstream V2 reject). A multi-field bookBiblePatch producer must
   * list the gate for EVERY mirror field it emits (roles + bookRules +
   * rawPendingHooks), so an ungated regression on any one field fails the check.
   * `gateScope: "file"` searches the whole source file (used when the gate lives
   * in an enclosing method, e.g. createBook's V2 fail-loud); otherwise a window
   * around the hit line.
   */
  readonly gate?: string | readonly string[];
  readonly gateScope?: "file";
}

const ALLOWED: readonly AllowedHit[] = [
  { file: "packages/writing-core/src/codex/seed.ts", line: 105, reason: "migration/backfill: seed characters from RuntimeState" },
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
  { file: "packages/desktop/main/pipeline-host.test-utils.ts", line: 444, reason: "test util: state.summaries assignment" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 70, reason: "read-model legacy fallback when outline summaries are missing" },
  { file: "packages/writing-core/src/memory/read-model.ts", line: 119, reason: "resolveSummaries outline/runtime fallback (summaries are not Codex)" },
  { file: "packages/writing-core/src/outline/summary-backfill.ts", line: 80, reason: "backfill: migrate RuntimeState.summaries into outline" },
  { file: "packages/desktop/main/sessions/system-prompts.ts", line: 71, reason: "system prompt legacy/scratch fallback when readModel is unavailable" },
  // RETIRE-b: Composer hooks no longer fall back to state.hooks (fail-loud
  // without readModel). Summaries remain non-Codex with RuntimeState fallback.
  { file: "packages/writing-agents/src/composer.ts", line: 381, reason: "legacy fallback: readModel.summaries ?? state.summaries (summaries are not Codex)" },
  { file: "packages/desktop/main/prompts/assembler.ts", line: 139, reason: "read-model legacy fallback when outline summaries are missing" },
  // RETIRE-b Package 4 resolved these two. The reads remain syntactically —
  // the assembler reads its OWN input fields — but editor-prompt-handlers now
  // fills them from the Codex read model, so they are residual, not violations.
  { file: "packages/desktop/main/prompts/assembler.ts", line: 137, reason: "assembler reads its own already-Codex-projected characters (projected in editor-prompt-handlers)" },
  { file: "packages/desktop/main/prompts/assembler.ts", line: 144, reason: "assembler reads its own already-Codex-projected hooks (projected in editor-prompt-handlers)" },
];

/**
 * Temporary, still-unfixed direct reads. RETIRE-b Package 4 cleared the last
 * two entries (the editor-prompt assembler projection); the list stays as the
 * landing place for any future ones.
 */
const KNOWN_VIOLATIONS: readonly AllowedHit[] = [];

// ── RETIRE-b P7 B1: legacy bookBible mirror guard ────────────────────────────
// The V2 book "legacy mirror" is retired: V2 books must never populate or read
// bookBible.roles / bookBible.bookRules / bookBible.rawPendingHooks. Canonical
// V2 sources are the typed story frame + Codex. Every remaining reference to the
// three mirror fields in production is either a legacy(V1)-migration read or the
// dumb delta applier — enumerated here with an exact file:line + reason. A new
// unexplained hit fails the guard.

// Scan A — any access (read OR direct write) of a bookBible mirror field.
// Also covers local aliases `bible.` / `b.` / `bible?.` / `b?.` used after
// `const bible = state.bookBible` / `const b = base.bookBible` (the bare
// `.bookBible.field` pattern misses those).
const BOOKBIBLE_READ_ALLOWED: readonly AllowedHit[] = [
  { file: "packages/writing-core/src/codex/seed.ts", line: 141, reason: "migration/backfill: planCodexSeed reads legacy bookRules to seed the Codex world_rule" },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 118, reason: "delta applier: writes patch.roles verbatim; version gating lives at the producers (scan B)" },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 119, reason: "delta applier: writes patch.bookRules verbatim; version gating lives at the producers (scan B)" },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 121, reason: "delta applier: writes patch.rawPendingHooks verbatim; version gating lives at the producers (scan B)" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 525, reason: "RETIRE-a legacy(V1) migration: reads legacy bookRules to migrate into Codex" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 648, reason: "RETIRE-a legacy(V1) migration: reads legacy roles to migrate into Codex" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 649, reason: "RETIRE-a legacy(V1) migration: reads legacy bookRules to migrate into Codex" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 650, reason: "RETIRE-a legacy(V1) migration: reads legacy rawPendingHooks to migrate into Codex" },
  // Alias reads (bible. / b. / bible?. / b?.) — previously invisible to the .bookBible.field scan.
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 319, reason: "alias bible.roles: RETIRE-a fingerprint corpus includes legacy mirror" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 320, reason: "alias bible.bookRules: RETIRE-a fingerprint corpus includes legacy mirror" },
  { file: "packages/writing-core/src/codex/legacy-codex-migration.ts", line: 321, reason: "alias bible.rawPendingHooks: RETIRE-a fingerprint corpus includes legacy mirror" },
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 54, reason: "alias bible.*: V2 match check requires empty mirror before skipping hydrate" },
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 58, reason: "alias bible.roles: V1 draft↔truth equality check" },
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 59, reason: "alias bible.bookRules: V1 draft↔truth equality check" },
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 60, reason: "alias bible.rawPendingHooks: V1 draft↔truth equality check" },
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 118, reason: "alias b.*: V2 reopen clears stale mirror fields on disk" },
  { file: "packages/desktop/main/ipc/outline-handlers.ts", line: 91, reason: "alias bible.bookRules: composeBibleSummary param (caller injects Codex-rendered rules, not RuntimeState.bookBible)" },
];

// Scan B — mirror WRITES. Two independent sub-scans so a producer that omits
// rawPendingHooks cannot slip through:
//   (i)  object-literal bookBiblePatch producers — matched by the `bookBiblePatch: {`
//        opening, so ANY producer is caught regardless of which of the three
//        mirror fields it sets (incl. roles/bookRules-only).
//   (ii) direct `.bookBible.(roles|bookRules|rawPendingHooks) =` field writes.
// Each hit carries a `gate` asserting its real version-gating semantics (see the
// "gating expression" test) — line-only trust is not permitted.
const BOOKBIBLE_WRITE_ALLOWED: readonly AllowedHit[] = [
  { file: "packages/writing-core/src/pipeline/hydrate-runtime-state.ts", line: 178, reason: "hydrate producer: all three mirror fields version-gated", gate: ['roles: isV2 ? ""', 'bookRules: isV2 ? ""', 'rawPendingHooks: isV2 ? ""'] },
  { file: "packages/writing-core/src/pipeline/pipeline.ts", line: 7849, reason: "createBook StatePatchProposal producer: V1-only; createBook rejects V2 fail-loud upstream (branch + throw message)", gate: ["if (foundationVersion === 2)", "V2 books do not use the legacy StatePatchProposal flow"], gateScope: "file" },
  { file: "packages/writing-core/src/pipeline/pipeline.ts", line: 8274, reason: "applyBookBibleContent producer: all three mirror fields version-gated", gate: ['roles: isV2 ? ""', 'bookRules: isV2 ? ""', 'rawPendingHooks: isV2 ? ""'] },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 118, reason: "delta applier: writes patch.roles verbatim; gating is at the producers", gate: "next.bookBible.roles = patch.roles" },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 119, reason: "delta applier: writes patch.bookRules verbatim; gating is at the producers", gate: "next.bookBible.bookRules = patch.bookRules" },
  { file: "packages/writing-core/src/diff/apply-delta.ts", line: 121, reason: "delta applier: writes patch.rawPendingHooks verbatim; gating is at the producers", gate: "next.bookBible.rawPendingHooks = patch.rawPendingHooks" },
];

// Scan C — symbols deleted by RETIRE-b (P7 B2 / residuals + earlier T-packages)
// must not reappear in production source. Test files may still name the retired
// `codexSeeded` key as fixture data to prove the schema strips it, so this scan
// is production-only. Runs full-src across every production root incl.
// writing-contracts and all desktop production dirs (simple whole-word zero).
const DELETED_SYMBOLS: readonly string[] = [
  "codexSeeded",
  "markCodexSeeded",
  "deriveCodexSeedStatus",
  "commitCodexSeedFromRuntime",
  "seedCodexFromRuntime",
  "applySecretDelta",
  "routeDelta",
  "routeDeltaFromEntries",
  "shouldUseLegacyRoles",
  "applyBookBibleDraft",
  "buildSecretDelta",
  "buildClueDelta",
];

// Mirror scans run over the runtime-state CONSUMERS (writing-contracts is the
// schema DEFINER, not a consumer — its field decls are not mirror populations).
const CONSUMER_ROOTS = "packages/writing-core/src/ packages/writing-agents/src/ packages/desktop/main/";
// The deleted-symbol zero-scan is full-src: every production root, incl.
// writing-contracts and all desktop production dirs.
const DELETED_SYMBOL_ROOTS =
  "packages/writing-core/src/ packages/writing-agents/src/ packages/writing-contracts/src/ "
  + "packages/desktop/main/ packages/desktop/shared/ packages/desktop/preload/ packages/desktop/renderer/src/";

function runRg(
  pattern: string,
  roots: string = CONSUMER_ROOTS,
  {
    allowEmpty = true,
    excludeTestUtils = false,
  }: { allowEmpty?: boolean; excludeTestUtils?: boolean } = {},
): AuditHit[] {
  const rg = resolveRgExecutable();
  // argv form — never shell-interpolate patterns. Windows PATH `rg` + shell
  // quoting mangles `\s*\{` / `\b` into PCRE parse errors and silent misses.
  const args = [
    "-a",
    "-n",
    "--no-heading",
    "-g",
    "!*.test.*",
    "-g",
    "!**/test-support/**",
    ...(excludeTestUtils ? ["-g", "!**/*.test-utils.ts"] : []),
    "-e",
    pattern,
    ...roots.split(/\s+/).filter(Boolean),
  ];
  let output: string;
  try {
    output = execFileSync(rg, args, {
      cwd: ROOT,
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    const error = err as { status?: number; stdout?: string };
    if (error.status === 1 && allowEmpty) return [];
    throw err;
  }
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
        file: line.slice(0, firstColon).replace(/\\/g, "/"),
        line: Number.parseInt(line.slice(firstColon + 1, secondColon), 10),
        match: line.slice(secondColon + 1).trim(),
      };
    });
}

function scanBookBibleMirrorReads(): AuditHit[] {
  // Direct `.bookBible.field` plus local aliases `bible.field` / `b.field`
  // (and optional-chaining `bible?.field` / `b?.field`) after
  // `const bible|b = …bookBible`.
  const opts = { excludeTestUtils: true } as const;
  const direct = runRg(
    String.raw`\.bookBible\??\.(roles|bookRules|rawPendingHooks)\b`,
    CONSUMER_ROOTS,
    opts,
  );
  const aliases = runRg(
    String.raw`\b(?:bible|b)\??\.(roles|bookRules|rawPendingHooks)\b`,
    CONSUMER_ROOTS,
    opts,
  );
  const seen = new Set<string>();
  const out: AuditHit[] = [];
  for (const hit of [...direct, ...aliases]) {
    const key = `${hit.file}:${hit.line}:${hit.match}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
  }
  return out;
}

function scanBookBibleMirrorWrites(): AuditHit[] {
  // Union of the two independent sub-scans (producer literals + direct writes).
  const producers = runRg(String.raw`bookBiblePatch:\s*\{`, CONSUMER_ROOTS, {
    excludeTestUtils: true,
  });
  const directWrites = runRg(
    String.raw`\.bookBible\.(roles|bookRules|rawPendingHooks)\s*=`,
    CONSUMER_ROOTS,
    { excludeTestUtils: true },
  );
  return [...producers, ...directWrites];
}

function scanDeletedSymbols(): AuditHit[] {
  const pattern = String.raw`\b(?:${DELETED_SYMBOLS.join("|")})\b`;
  return runRg(pattern, DELETED_SYMBOL_ROOTS);
}

function scanDeprecatedReads(): AuditHit[] {
  // Fail-loud: require ripgrep (CI contract). Force text mode (-a) so null
  // bytes in source files do not cause binary skipping. Goes through runRg
  // (argv) — shell-interpolated patterns break on Windows PCRE rg.
  return runRg(
    String.raw`\b(?:state|currentTruth|input\.currentTruth|rt)\??\.(characters|hooks|secrets|summaries)\b`,
  );
}

function scanProductionImportsOfTestSupport(): string[] {
  return runRg(String.raw`test-support/`).map(
    (hit) => `${hit.file}:${hit.line}:${hit.match}`,
  );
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

describe("RETIRE-b P7 B1 legacy bookBible mirror audit", () => {
  it("has no unexpected reads/writes of bookBible.roles/bookRules/rawPendingHooks", () => {
    const hits = scanBookBibleMirrorReads();
    const violations = hits.filter((hit) => !isListed(hit, BOOKBIBLE_READ_ALLOWED));
    expect(violations.map((hit) => `${hit.file}:${hit.line} - ${hit.match}`)).toEqual([]);
  });

  it("keeps the bookBible read allowlist current (no stale entries)", () => {
    const hits = scanBookBibleMirrorReads();
    const stale = BOOKBIBLE_READ_ALLOWED.filter(
      (entry) => !hits.some((hit) => hit.file === entry.file && hit.line === entry.line),
    );
    expect(stale.map((entry) => `${entry.file}:${entry.line} - ${entry.reason}`)).toEqual([]);
  });

  it("every bookBiblePatch producer is enumerated and version-gated", () => {
    const hits = scanBookBibleMirrorWrites();
    const violations = hits.filter((hit) => !isListed(hit, BOOKBIBLE_WRITE_ALLOWED));
    expect(violations.map((hit) => `${hit.file}:${hit.line} - ${hit.match}`)).toEqual([]);
  });

  it("keeps the bookBible write allowlist current (no stale entries)", () => {
    const hits = scanBookBibleMirrorWrites();
    const stale = BOOKBIBLE_WRITE_ALLOWED.filter(
      (entry) => !hits.some((hit) => hit.file === entry.file && hit.line === entry.line),
    );
    expect(stale.map((entry) => `${entry.file}:${entry.line} - ${entry.reason}`)).toEqual([]);
  });

  it("every allowed mirror-write carries its real gating expression (not line-only trust)", () => {
    // Line-only allowlisting is not permitted: each producer must SHOW its
    // version-gate / constant / verbatim-write / upstream-reject in the source.
    const missing: string[] = [];
    for (const entry of BOOKBIBLE_WRITE_ALLOWED) {
      if (entry.gate === undefined) {
        missing.push(`${entry.file}:${entry.line} - no gate declared`);
        continue;
      }
      const src = readFileSync(resolve(ROOT, entry.file), "utf-8");
      const haystack = entry.gateScope === "file"
        ? src
        : src.split("\n").slice(Math.max(0, entry.line - 2), entry.line + 10).join("\n");
      // ALL required substrings must be present — a multi-field producer that
      // gates roles but leaves bookRules/rawPendingHooks ungated fails here.
      const required = Array.isArray(entry.gate) ? entry.gate : [entry.gate];
      for (const needle of required) {
        if (!haystack.includes(needle)) {
          missing.push(`${entry.file}:${entry.line} - gate not found: ${needle}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("no P7-deleted symbol reappears in production source", () => {
    const hits = scanDeletedSymbols();
    expect(hits.map((hit) => `${hit.file}:${hit.line} - ${hit.match}`)).toEqual([]);
  });

  it("red-capability: each scan actually detects an unlisted violation", () => {
    // The scans must not be vacuously green. Prove the classification logic
    // flags a synthetic hit in each direction rather than silently passing.
    const syntheticRead: AuditHit = { file: "packages/writing-core/src/x.ts", line: 1, match: "state.bookBible.roles" };
    const syntheticAliasRead: AuditHit = { file: "packages/writing-core/src/x.ts", line: 4, match: "bible.roles" };
    const syntheticOptionalAliasRead: AuditHit = { file: "packages/writing-core/src/x.ts", line: 5, match: "bible?.roles" };
    // A roles/bookRules-ONLY producer (no rawPendingHooks) must still be caught
    // by the producer sub-scan — the exact gap bozo flagged.
    const syntheticRolesOnlyProducer: AuditHit = { file: "packages/writing-core/src/y.ts", line: 2, match: "bookBiblePatch: {" };
    const syntheticDirectWrite: AuditHit = { file: "packages/writing-core/src/z.ts", line: 3, match: "next.bookBible.bookRules = someUngatedValue" };
    expect(isListed(syntheticRead, BOOKBIBLE_READ_ALLOWED)).toBe(false);
    expect(isListed(syntheticAliasRead, BOOKBIBLE_READ_ALLOWED)).toBe(false);
    expect(isListed(syntheticOptionalAliasRead, BOOKBIBLE_READ_ALLOWED)).toBe(false);
    expect(isListed(syntheticRolesOnlyProducer, BOOKBIBLE_WRITE_ALLOWED)).toBe(false);
    expect(isListed(syntheticDirectWrite, BOOKBIBLE_WRITE_ALLOWED)).toBe(false);
    // The producer sub-scan pattern matches a roles/bookRules-only literal.
    expect(/bookBiblePatch:\s*\{/.test("  bookBiblePatch: {\n roles: x, bookRules: y")).toBe(true);
    // Alias scan must catch `bible.` / `b.` and optional-chaining `bible?.` / `b?.`.
    const aliasPattern = /\b(?:bible|b)\??\.(roles|bookRules|rawPendingHooks)\b/;
    expect(aliasPattern.test("  if (bible.roles === \"\")")).toBe(true);
    expect(aliasPattern.test("  if (b.bookRules !== \"\")")).toBe(true);
    expect(aliasPattern.test("  if (bible?.roles === \"\")")).toBe(true);
    expect(aliasPattern.test("  if (b?.rawPendingHooks !== \"\")")).toBe(true);
    // The deleted-symbol pattern matches a raw occurrence of each token.
    const pattern = new RegExp(String.raw`\b(?:${DELETED_SYMBOLS.join("|")})\b`);
    for (const symbol of DELETED_SYMBOLS) {
      expect(pattern.test(`const x = state.${symbol}`)).toBe(true);
    }
  });
});
