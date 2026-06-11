#!/usr/bin/env node
/**
 * Audit Token Economy v1 — Task 7 detection-rate regression harness
 * (spec §6). Runs the full 5-module audit against real book chapters and
 * records per-module issues + four-class token usage, so the OLD prompt
 * shape (worktree pinned at the Task-4 tip, commit d777bc36) and the NEW
 * shape (current tree) can be compared like-for-like.
 *
 * Usage (run from THIS worktree's repo root; requires `pnpm -r build`):
 *
 *   node experiments/audit-prompt-reorder/run_audit_shapes.mjs \
 *     --book "E:/path/to/夜枭"  --chapters 18,19,20  --runs 2 \
 *     --label new  --out experiments/audit-prompt-reorder/results \
 *     --provider-id openai  --preset openai  --base-url https://api.openai.com/v1 \
 *     --model gpt-5.5
 *
 *   MUSES_API_KEY=sk-...   (env; never on the command line)
 *
 *   --dry-run     faux runtime, zero spend — validates plumbing end-to-end
 *   --stagger force|auto|off   (default auto)
 *                 auto  = trust the model catalog's price metadata (pi-ai);
 *                         models missing from the catalog resolve to zero
 *                         cost → stagger gate stays CLOSED (found in the
 *                         2026-06-12 run: deepseek-v4-flash not in pi-ai
 *                         0.74.2's catalog → 5 modules fired in parallel →
 *                         DeepSeek's async cache write missed → cold-run
 *                         cacheRead = 0, intra-audit sharing untested).
 *                 force = report a fake discounted price so the auditor
 *                         staggers 1-then-N regardless of catalog coverage.
 *                 off   = report no pricing (never stagger) — for A/B-ing
 *                         the stagger itself.
 *
 * Inputs per chapter N (from the book's .swarm stores):
 *   chapterText = snapshot(N).text
 *   truth       = snapshot(N-1).truth   (pre-chapter approved canon;
 *                 empty state for N=1)
 *   memo        = empty (sparse memo is legal; identical on both sides of
 *                 the A/B so the comparison stays fair — pass real memos
 *                 later via --memo-dir <dir>/NNNN.md if wanted)
 *
 * Output: <out>/<label>-run<i>.jsonl — one line per (chapter, module) with
 * issues + tokens; plus <out>/<label>-summary.json.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const core = await import(
  new URL(`file://${ROOT.replaceAll("\\", "/")}/packages/writing-core/dist/index.js`)
);
const agents = await import(
  new URL(`file://${ROOT.replaceAll("\\", "/")}/packages/writing-agents/dist/index.js`)
);
const contracts = await import(
  new URL(`file://${ROOT.replaceAll("\\", "/")}/packages/writing-contracts/dist/index.js`)
);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return process.argv[i + 1];
}
const flag = (name) => process.argv.includes(`--${name}`);

const bookRoot = arg("book");
const chapters = (arg("chapters", "") ?? "")
  .split(",")
  .map((s) => Number.parseInt(s.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);
const runs = Number.parseInt(arg("runs", "2"), 10);
const label = arg("label", "new");
const outDir = arg("out", path.join(HERE, "results"));
const memoDir = arg("memo-dir");
const dryRun = flag("dry-run");

if (!bookRoot || chapters.length === 0) {
  console.error(
    "usage: run_audit_shapes.mjs --book <root> --chapters 1,2 [--runs 2] " +
      "[--label old|new] [--out dir] [--memo-dir dir] [--dry-run] " +
      "[--provider-id id --preset id --base-url url --model slug]",
  );
  process.exit(2);
}

mkdirSync(outDir, { recursive: true });

// --- runtime ---------------------------------------------------------------

function fauxRuntime(bus) {
  return {
    async execute(req) {
      bus.emit({
        type: "llm.call",
        eventId: `llm-${Math.random().toString(36).slice(2)}`,
        timestamp: new Date().toISOString(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        agent: req.agent,
        stage: req.stage,
        route: req.route,
        promptHash: "dry-run",
        tokens: { prompt: 1000, completion: 100, cacheRead: 800, cacheWrite: 100 },
        durationMs: 1,
        status: "success",
        childSessionId: `dry-${req.agent}`,
      });
      return {
        content: JSON.stringify({
          passed: true,
          overall_score: 90,
          issues: [],
          summary: "dry-run ok",
        }),
        sessionId: `dry-${req.agent}`,
        tokens: { prompt: 1000, completion: 100, cacheRead: 800, cacheWrite: 100 },
      };
    },
    async stream() {
      throw new Error("harness does not stream");
    },
  };
}

function realRuntime(bus) {
  const apiKey = process.env.MUSES_API_KEY;
  if (!apiKey) {
    console.error("MUSES_API_KEY env var is required for a real run");
    process.exit(2);
  }
  const providerId = arg("provider-id", "openai");
  const profile = {
    id: providerId,
    kind: "preset",
    presetId: arg("preset", "openai"),
    baseURL: arg("base-url", "https://api.openai.com/v1"),
    apiKeySource: "manual",
    apiKey,
  };
  const providerStore = {
    get: (id) => (id === providerId ? profile : undefined),
    getActive: () => profile,
    getPreset: () => undefined,
  };
  return { runtime: new core.PiAiAgentRuntime(providerStore, bus), providerId };
}

// --- inputs ----------------------------------------------------------------

const snapshots = new core.FileSystemSnapshotStore({ rootDir: bookRoot });

function inputsFor(chapter) {
  const snap = snapshots.get(chapter);
  if (!snap) throw new Error(`no snapshot for chapter ${chapter} under ${bookRoot}`);
  const prior = chapter > 1 ? snapshots.get(chapter - 1) : undefined;
  const truth = prior?.truth ?? contracts.emptyRuntimeState();
  let memo = "";
  if (memoDir) {
    const memoPath = path.join(memoDir, `${String(chapter).padStart(4, "0")}.md`);
    if (existsSync(memoPath)) memo = readFileSync(memoPath, "utf-8");
  }
  return {
    chapterNumber: chapter,
    chapterTitle: snap.title ?? `第 ${chapter} 章`,
    chapterText: snap.text,
    memo,
    currentTruth: truth,
    profile: "full",
  };
}

// --- run -------------------------------------------------------------------

const model = arg("model", "gpt-5.5");
const bus = new core.EventBus();
const llmEvents = [];
bus.onAny((event) => {
  if (event.type === "llm.call") llmEvents.push(event);
});

const runtimeBundle = dryRun
  ? { runtime: fauxRuntime(bus), providerId: "faux" }
  : realRuntime(bus);

// --stagger force|auto|off — see header. Wraps cachePricing only; execute()
// still goes through the real runtime so accounting stays untouched.
const staggerMode = arg("stagger", "auto");
if (!["auto", "force", "off"].includes(staggerMode)) {
  console.error(`unknown --stagger value: ${staggerMode} (want force|auto|off)`);
  process.exit(2);
}
if (staggerMode !== "auto") {
  const base = runtimeBundle.runtime;
  // force pretends an explicit-breakpoint route: since the 2026-06-12 run the
  // product gate staggers on anthropic-messages only (auto-cache providers'
  // async writes never became hittable within one audit).
  const forced = staggerMode === "force"
    ? { input: 1, cacheRead: 0.1, api: "anthropic-messages" }
    : undefined;
  runtimeBundle.runtime = {
    execute: (req) => base.execute(req),
    stream: (req, callbacks) => base.stream(req, callbacks),
    cachePricing: () => forced,
  };
}

// Surface the stagger gate's view up front: this is what AuditorAgent will
// see, so a silent "off" (catalog miss) is visible in the run log instead of
// only showing up later as cacheRead=0 in the results.
{
  const probeRoute = {
    matched: true,
    provider: runtimeBundle.providerId,
    model,
    temperature: 0.2,
  };
  const pricing = runtimeBundle.runtime.cachePricing?.(probeRoute);
  const engaged =
    pricing !== undefined &&
    pricing.api === "anthropic-messages" &&
    pricing.cacheRead > 0 &&
    pricing.cacheRead < pricing.input;
  console.error(
    `[stagger] mode=${staggerMode} pricing=${pricing ? `in=${pricing.input}/cacheRead=${pricing.cacheRead}/api=${pricing.api}` : "unknown"}` +
      ` → ${engaged ? "ENGAGED (1-then-N)" : "OFF (all modules parallel)"}`,
  );
}

const auditor = new agents.AuditorAgent();
const summary = { label, model: dryRun ? "faux" : model, chapters: {}, totals: zeroTotals() };

function zeroTotals() {
  return { prompt: 0, completion: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
}
function addTokens(totals, ev) {
  totals.prompt += ev.tokens?.prompt ?? 0;
  totals.completion += ev.tokens?.completion ?? 0;
  totals.cacheRead += ev.tokens?.cacheRead ?? 0;
  totals.cacheWrite += ev.tokens?.cacheWrite ?? 0;
  totals.calls += 1;
}

for (let run = 1; run <= runs; run += 1) {
  const lines = [];
  for (const chapter of chapters) {
    const input = inputsFor(chapter);
    const before = llmEvents.length;
    const ctx = {
      runtime: runtimeBundle.runtime,
      bus,
      bookId: "harness",
      chapter,
      stage: "auditing",
      route: {
        matched: true,
        provider: runtimeBundle.providerId,
        model,
        temperature: 0.2,
      },
    };
    console.error(`[${label} run ${run}] auditing chapter ${chapter}…`);
    const report = await auditor.invoke(input, ctx);
    const events = llmEvents.slice(before);
    const tokens = zeroTotals();
    for (const ev of events) addTokens(tokens, ev);
    addAll(summary.totals, tokens);
    summary.chapters[chapter] ??= zeroTotals();
    addAll(summary.chapters[chapter], tokens);
    lines.push(
      JSON.stringify({
        label,
        run,
        chapter,
        passed: report.passed,
        overallScore: report.overallScore,
        tokens,
        issues: report.issues.map((issue) => ({
          module: issue.module,
          severity: issue.severity,
          dimension: issue.dimension,
          description: issue.description,
          evidence: issue.evidence,
        })),
      }),
    );
  }
  const file = path.join(outDir, `${label}-run${run}.jsonl`);
  writeFileSync(file, lines.join("\n") + "\n", "utf-8");
  console.error(`[${label} run ${run}] wrote ${file}`);
}

function addAll(into, from) {
  into.prompt += from.prompt;
  into.completion += from.completion;
  into.cacheRead += from.cacheRead;
  into.cacheWrite += from.cacheWrite;
  into.calls += from.calls;
}

writeFileSync(
  path.join(outDir, `${label}-summary.json`),
  JSON.stringify(summary, null, 2),
  "utf-8",
);
console.error(`[${label}] summary → ${path.join(outDir, `${label}-summary.json`)}`);
