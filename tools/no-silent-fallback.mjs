#!/usr/bin/env node
/**
 * no-silent-fallback — CI-enforced lint for Muses' NoSilentFallback policy.
 *
 * Plan §3.4: "所有降级路径必须 emit DegradationEvent 让 UI 通知。核心实现要
 * 求：写一个 assertNoSilentFallback() lint，CI 卡死任何 catch-and-continue
 * 而不 emit 事件的代码。"
 *
 * What it scans: every `.ts` under `packages/<name>/src/` except `*.test.ts`.
 *
 * What it flags: any catch clause whose body does NOT:
 *   1. `throw` something (re-throw or new error), OR
 *   2. call `.emit(` with an object literal having `type: "degradation"`, OR
 *   3. have a `// allow-silent-fallback: <reason>` line comment inside the
 *      catch body (escape hatch with an explicit, reviewable reason).
 *
 * Usage:
 *   node tools/no-silent-fallback.mjs           # exits 1 on violations
 *   node tools/no-silent-fallback.mjs --json    # machine-readable output
 *
 * Why this lives at tools/ rather than as an ESLint plugin: a single-rule
 * ESLint setup would be 3x the LOC and another build dep. AST via the
 * TypeScript package (already in devDeps) is enough.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const packagesDir = path.join(repoRoot, "packages");

const ALLOW_MARKER_RE = /allow-silent-fallback:/i;

function collectTsFiles(rootDir) {
  const out = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // allow-silent-fallback: directory may not exist on a fresh checkout
      // before pnpm install — that's not a lint violation.
      continue;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()
        && full.endsWith(".ts")
        && !full.endsWith(".test.ts")
        && !full.endsWith(".d.ts")) {
        out.push(full);
      }
    }
  }
  return out;
}

/**
 * Inspect a catch clause's body block. Returns:
 *   - { ok: true } if the block is allowed
 *   - { ok: false, reason } otherwise
 */
function inspectCatchBody(block, source) {
  const start = block.getStart(source);
  const end = block.getEnd();
  const text = source.text.slice(start, end);

  // Escape hatch: `allow-silent-fallback:` comment inside the body.
  if (ALLOW_MARKER_RE.test(text)) return { ok: true };

  let hasThrow = false;
  let hasDegradationEmit = false;

  const visit = (node) => {
    if (ts.isThrowStatement(node)) {
      hasThrow = true;
      return;
    }
    // Look for `.emit(...)` calls; if any argument object literal sets
    // `type: "degradation"`, we count it as a guarded fallback.
    if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (ts.isPropertyAccessExpression(fn) && fn.name.text === "emit") {
        for (const arg of node.arguments) {
          if (ts.isObjectLiteralExpression(arg)) {
            for (const prop of arg.properties) {
              if (ts.isPropertyAssignment(prop)
                && ts.isIdentifier(prop.name)
                && prop.name.text === "type"
                && ts.isStringLiteral(prop.initializer)
                && prop.initializer.text === "degradation") {
                hasDegradationEmit = true;
              }
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(block);

  if (hasThrow || hasDegradationEmit) return { ok: true };
  return {
    ok: false,
    reason:
      "catch block neither re-throws nor emits a `degradation` event "
      + "(add re-throw, emit({ type: 'degradation', ... }), or a "
      + "`// allow-silent-fallback: <reason>` comment).",
  };
}

function scanFile(filePath) {
  const source = ts.createSourceFile(
    filePath,
    readFileSync(filePath, "utf-8"),
    ts.ScriptTarget.ES2022,
    /* setParentNodes */ true,
    ts.ScriptKind.TS,
  );
  const violations = [];
  const visit = (node) => {
    if (ts.isCatchClause(node) && node.block) {
      const result = inspectCatchBody(node.block, source);
      if (!result.ok) {
        const lc = source.getLineAndCharacterOfPosition(
          node.getStart(source),
        );
        violations.push({
          file: filePath,
          line: lc.line + 1,
          column: lc.character + 1,
          message: result.reason,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function scanWorkspace(opts = {}) {
  const root = opts.packagesDir ?? packagesDir;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    // allow-silent-fallback: packages dir absent means nothing to scan;
    // emit a clear failure rather than passing silently.
    throw new Error(`no-silent-fallback: packages dir not found at ${root}`);
  }
  const violations = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const srcDir = path.join(root, entry.name, "src");
    for (const file of collectTsFiles(srcDir)) {
      violations.push(...scanFile(file));
    }
  }
  return violations;
}

// CLI entry point.
const isMain = import.meta.url === `file://${process.argv[1]}`
  || import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}`;

if (isMain) {
  const violations = scanWorkspace();
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(violations, null, 2) + "\n");
  } else {
    if (violations.length === 0) {
      process.stdout.write("no-silent-fallback: OK (0 violations)\n");
    } else {
      for (const v of violations) {
        process.stderr.write(`${v.file}:${v.line}:${v.column}: ${v.message}\n`);
      }
      process.stderr.write(
        `\n${violations.length} silent-fallback violation${violations.length === 1 ? "" : "s"}.\n`,
      );
    }
  }
  process.exit(violations.length === 0 ? 0 : 1);
}
