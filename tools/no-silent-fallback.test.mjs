/**
 * Self-test for the no-silent-fallback linter.
 *
 * We can't write this as a vitest test (the rule runs against `packages/`,
 * which is what vitest itself lives in — circular fixture risk). Instead
 * we build a temp packages/ dir with synthetic fixtures and call
 * `scanWorkspace({ packagesDir })` directly.
 *
 * Run: node tools/no-silent-fallback.test.mjs
 * Exits 0 on pass, 1 on any unexpected outcome.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { scanWorkspace } from "./no-silent-fallback.mjs";

const tmp = mkdtempSync(path.join(tmpdir(), "nsf-self-"));
try {
  const pkgRoot = path.join(tmp, "packages");
  const goodDir = path.join(pkgRoot, "good", "src");
  const badDir = path.join(pkgRoot, "bad", "src");
  const allowDir = path.join(pkgRoot, "allow", "src");
  mkdirSync(goodDir, { recursive: true });
  mkdirSync(badDir, { recursive: true });
  mkdirSync(allowDir, { recursive: true });

  // Acceptable: re-throws.
  writeFileSync(
    path.join(goodDir, "rethrow.ts"),
    "export function f() { try { JSON.parse(''); } catch (e) { throw e; } }\n",
    "utf-8",
  );
  // Acceptable: emits degradation event.
  writeFileSync(
    path.join(goodDir, "emits.ts"),
    `export function f(bus: { emit: (e: unknown) => void }) {
  try {
    JSON.parse("");
  } catch (e) {
    bus.emit({
      type: "degradation",
      eventId: "x",
      timestamp: "x",
      bookId: "b",
      source: "test",
      reason: "fail",
      attemptedAction: "x",
      fallbackAction: "y",
    });
  }
}\n`,
    "utf-8",
  );
  // Acceptable: explicit allow-silent-fallback marker.
  writeFileSync(
    path.join(allowDir, "marker.ts"),
    `export function f() {
  try {
    JSON.parse("");
  } catch {
    // allow-silent-fallback: best-effort cleanup, errors are non-fatal here.
  }
}\n`,
    "utf-8",
  );
  // Bad: silent catch.
  writeFileSync(
    path.join(badDir, "silent.ts"),
    "export function f() { try { JSON.parse(''); } catch (e) { /* swallowed */ } }\n",
    "utf-8",
  );
  // Bad: catch emits the wrong event type.
  writeFileSync(
    path.join(badDir, "wrong-emit.ts"),
    `export function f(bus: { emit: (e: unknown) => void }) {
  try { JSON.parse(""); } catch { bus.emit({ type: "snapshot", action: "committed", artifacts: [] }); }
}\n`,
    "utf-8",
  );
  // Test files are skipped.
  writeFileSync(
    path.join(badDir, "irrelevant.test.ts"),
    "export function f() { try { JSON.parse(''); } catch {} }\n",
    "utf-8",
  );

  const violations = scanWorkspace({ packagesDir: pkgRoot });
  const byFile = new Map();
  for (const v of violations) {
    const arr = byFile.get(path.basename(v.file)) ?? [];
    arr.push(v);
    byFile.set(path.basename(v.file), arr);
  }

  assert.equal(violations.length, 2, `expected 2 violations, got ${violations.length}: ${JSON.stringify(violations, null, 2)}`);
  assert.ok(byFile.has("silent.ts"), "silent.ts should be flagged");
  assert.ok(byFile.has("wrong-emit.ts"), "wrong-emit.ts should be flagged");
  assert.ok(!byFile.has("rethrow.ts"), "rethrow.ts should NOT be flagged");
  assert.ok(!byFile.has("emits.ts"), "emits.ts should NOT be flagged");
  assert.ok(!byFile.has("marker.ts"), "marker.ts should NOT be flagged");
  assert.ok(!byFile.has("irrelevant.test.ts"), "test files should be skipped");

  console.log("no-silent-fallback self-test: OK");
  process.exit(0);
} catch (err) {
  console.error("no-silent-fallback self-test FAILED:", err);
  process.exit(1);
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    // allow-silent-fallback: temp dir cleanup on Windows often fails due to
    // open file locks; not fatal for a self-test.
  }
}
