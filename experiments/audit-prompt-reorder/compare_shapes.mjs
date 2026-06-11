#!/usr/bin/env node
/**
 * Audit Token Economy v1 — Task 7 comparison report (spec §6 acceptance).
 * Takes the JSONL outputs of run_audit_shapes.mjs for the OLD and NEW
 * prompt shapes and emits report/comparison.md: per-module block/warn
 * counts, category overlap, and four-class token spend.
 *
 *   node experiments/audit-prompt-reorder/compare_shapes.mjs \
 *     --old experiments/audit-prompt-reorder/results-old \
 *     --new experiments/audit-prompt-reorder/results-new \
 *     --out experiments/audit-prompt-reorder/report/comparison.md
 *
 * Acceptance (merge gate): per module, no systematic block/warn drop
 * (count + dimension overlap); info drift reported, non-blocking.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

const oldDir = arg("old");
const newDir = arg("new");
const outFile = arg("out", path.join(path.dirname(new URL(import.meta.url).pathname), "report", "comparison.md"));
if (!oldDir || !newDir) {
  console.error("usage: compare_shapes.mjs --old <dir> --new <dir> [--out file]");
  process.exit(2);
}

function loadDir(dir) {
  const rows = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".jsonl")) continue;
    for (const line of readFileSync(path.join(dir, file), "utf-8").split("\n")) {
      if (line.trim()) rows.push(JSON.parse(line));
    }
  }
  return rows;
}

const MODULES = ["prose-surface", "memo-compliance", "continuity", "structural", "fair-play"];
const SEVERITIES = ["block", "warn", "info"];

function aggregate(rows) {
  const perModule = {};
  for (const m of MODULES) {
    perModule[m] = { block: 0, warn: 0, info: 0, dimensions: new Set() };
  }
  const tokens = { prompt: 0, completion: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
  let audits = 0;
  for (const row of rows) {
    audits += 1;
    tokens.prompt += row.tokens?.prompt ?? 0;
    tokens.completion += row.tokens?.completion ?? 0;
    tokens.cacheRead += row.tokens?.cacheRead ?? 0;
    tokens.cacheWrite += row.tokens?.cacheWrite ?? 0;
    tokens.calls += row.tokens?.calls ?? 0;
    for (const issue of row.issues ?? []) {
      const slot = perModule[issue.module];
      if (!slot) continue;
      if (SEVERITIES.includes(issue.severity)) slot[issue.severity] += 1;
      slot.dimensions.add(`${issue.severity}:${issue.dimension}`);
    }
  }
  return { perModule, tokens, audits };
}

const oldAgg = aggregate(loadDir(oldDir));
const newAgg = aggregate(loadDir(newDir));

const lines = [];
lines.push("# Audit prompt-shape regression — old vs new");
lines.push("");
lines.push(`- old: ${oldDir} (${oldAgg.audits} audits)`);
lines.push(`- new: ${newDir} (${newAgg.audits} audits)`);
lines.push("");
lines.push("## Detections per module (totals across runs)");
lines.push("");
lines.push("| module | block old→new | warn old→new | info old→new | dimension overlap |");
lines.push("|---|---|---|---|---|");
let verdictOk = true;
for (const m of MODULES) {
  const o = oldAgg.perModule[m];
  const n = newAgg.perModule[m];
  const overlapDims = [...o.dimensions].filter((d) => n.dimensions.has(d)).length;
  const union = new Set([...o.dimensions, ...n.dimensions]).size;
  const overlap = union === 0 ? "n/a" : `${overlapDims}/${union}`;
  // crude systematic-drop flag: new finds less than half the old block+warn
  const oldHard = o.block + o.warn;
  const newHard = n.block + n.warn;
  const dropped = oldHard >= 2 && newHard < oldHard / 2;
  if (dropped) verdictOk = false;
  lines.push(
    `| ${m}${dropped ? " ⚠️" : ""} | ${o.block}→${n.block} | ${o.warn}→${n.warn} | ${o.info}→${n.info} | ${overlap} |`,
  );
}
lines.push("");
lines.push("## Token spend per audit (four classes, mean)");
lines.push("");
lines.push("| shape | prompt | completion | cacheRead | cacheWrite | calls |");
lines.push("|---|---|---|---|---|---|");
for (const [name, agg] of [["old", oldAgg], ["new", newAgg]]) {
  const d = Math.max(1, agg.audits);
  lines.push(
    `| ${name} | ${Math.round(agg.tokens.prompt / d)} | ${Math.round(agg.tokens.completion / d)} | ${Math.round(agg.tokens.cacheRead / d)} | ${Math.round(agg.tokens.cacheWrite / d)} | ${(agg.tokens.calls / d).toFixed(1)} |`,
  );
}
lines.push("");
lines.push(
  verdictOk
    ? "**Verdict: no systematic block/warn drop detected.** (Human review still required before merge — spec §6.)"
    : "**Verdict: ⚠️ possible systematic drop flagged above — investigate before merge.**",
);
lines.push("");

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, lines.join("\n"), "utf-8");
console.error(`comparison → ${outFile}`);
