/**
 * parsePendingHooksTable — markdown table → Hook[].
 *
 * The Architect's `=== SECTION: pending_hooks ===` block contains a
 * markdown table that we need to materialise into the `Hook[]` shape
 * `RuntimeState.hooks` expects. The table headers are expected to be:
 *
 *   | hook_id | description | type | status | startChapter
 *   | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
 *
 * Order and case are tolerated; only the listed names matter. Anything
 * the parser cannot map to a valid Hook causes a throw rather than a
 * silent skip — NoSilentFallback applies to setup data too.
 */

import {
  HookSchema,
  type Hook,
} from "@muses/writing-contracts";

const VALID_STATUSES = new Set([
  "planted",
  "progressing",
  "pressured",
  "near_payoff",
  "resolved",
  "deferred",
]);

const VALID_PAYOFF_TIMINGS = new Set([
  "immediate",
  "near-term",
  "mid-arc",
  "slow-burn",
  "endgame",
]);

function splitCells(line: string): string[] {
  // Drop the leading/trailing pipe before split so we don't get empty
  // bookend cells. Then trim each cell.
  const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function isSeparator(line: string): boolean {
  // | --- | --- | … |
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());
}

function parseBool(raw: string, field: string): boolean {
  const v = raw.toLowerCase();
  if (v === "true" || v === "yes" || v === "y" || v === "1") return true;
  if (v === "false" || v === "no" || v === "n" || v === "0" || v === "") return false;
  throw new Error(
    `parsePendingHooksTable: field "${field}" expects a boolean, got "${raw}"`,
  );
}

function parseInteger(raw: string, field: string): number {
  if (raw === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `parsePendingHooksTable: field "${field}" expects a non-negative integer, got "${raw}"`,
    );
  }
  return n;
}

/**
 * Parse the pending_hooks markdown table. Returns an empty array if the
 * input has no table rows (the architect produced an empty pool).
 */
export function parsePendingHooksTable(markdown: string): Hook[] {
  const lines = markdown.split("\n").map((l) => l.trimEnd());
  // Find the first row that looks like a table header.
  const headerIdx = lines.findIndex((l) => l.trim().startsWith("|"));
  if (headerIdx < 0) return [];
  const header = splitCells(lines[headerIdx]!).map((c) => c.toLowerCase());

  // The separator line should immediately follow; skip it if present.
  let cursor = headerIdx + 1;
  if (cursor < lines.length && isSeparator(lines[cursor]!)) cursor++;

  // Map header columns to their indices for tolerant lookup.
  const col = (name: string): number => {
    const idx = header.indexOf(name.toLowerCase());
    return idx;
  };
  const required = ["hook_id", "description", "status", "type", "expectedpayoff", "payofftiming"];
  for (const name of required) {
    if (col(name) < 0) {
      throw new Error(
        `parsePendingHooksTable: required column "${name}" missing from header [${header.join(", ")}]`,
      );
    }
  }

  const hooks: Hook[] = [];
  for (; cursor < lines.length; cursor++) {
    const line = lines[cursor]!;
    if (!line.trim().startsWith("|")) break;
    if (isSeparator(line)) continue;
    const cells = splitCells(line);
    const get = (name: string): string => {
      const idx = col(name);
      return idx >= 0 ? (cells[idx] ?? "") : "";
    };

    const id = get("hook_id");
    if (!id) {
      throw new Error(
        `parsePendingHooksTable: row ${cursor} missing hook_id; cells=[${cells.join(" | ")}]`,
      );
    }
    const status = get("status").toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      throw new Error(
        `parsePendingHooksTable: row "${id}" has invalid status "${status}"`,
      );
    }
    const payoffTiming = get("payofftiming").toLowerCase();
    if (!VALID_PAYOFF_TIMINGS.has(payoffTiming)) {
      throw new Error(
        `parsePendingHooksTable: row "${id}" has invalid payoffTiming "${payoffTiming}"`,
      );
    }
    const notes = get("notes");
    const raw: Hook = {
      id,
      description: get("description") || notes || "(no description)",
      status: status as Hook["status"],
      type: get("type") || "mystery",
      startChapter: parseInteger(get("startchapter"), "startChapter"),
      lastAdvancedChapter: parseInteger(
        // Column might be named "lastAdvanced" (Architect's preferred header)
        // or "lastAdvancedChapter" (the field name itself).
        col("lastadvanced") >= 0 ? get("lastadvanced") : get("lastadvancedchapter"),
        "lastAdvancedChapter",
      ),
      expectedPayoff: get("expectedpayoff") || "—",
      payoffTiming: payoffTiming as Hook["payoffTiming"],
      promoted: false,
      coreHook: parseBool(get("corehook") || "false", "coreHook"),
      dependsOn: [],
      ...(notes ? { notes } : {}),
    };

    // Final schema check — converts any remaining surprise into a clear error.
    const result = HookSchema.safeParse(raw);
    if (!result.success) {
      throw new Error(
        `parsePendingHooksTable: row "${id}" failed schema validation — ${result.error.message}`,
      );
    }
    hooks.push(result.data);
  }
  return hooks;
}
