import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(packageRoot, "../..");
const constantPath = "packages/writing-core/src/context/surface-projector-source-fingerprint-v0.ts";
const contractsIndexPath = "packages/writing-contracts/src/index.ts";
const graphSeeds = Object.freeze([
  "packages/writing-core/src/context/surface-projector-v0.ts",
  contractsIndexPath,
]);
const buildAuthorityPaths = Object.freeze([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "packages/writing-contracts/package.json",
  "packages/writing-contracts/tsconfig.json",
  "packages/writing-core/package.json",
  "packages/writing-core/tsconfig.json",
  "packages/writing-core/scripts/verify-surface-projector-source-fingerprint.mjs",
]);

function repoPath(absolutePath) {
  return relative(repoRoot, absolutePath).replaceAll("\\", "/");
}

function indexedArtifactBytes(relativePath) {
  try {
    return execFileSync("git", ["show", `:${relativePath}`], { cwd: repoRoot, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    // A newly introduced reachable source has no index entry until staged.
    return readFileSync(resolve(repoRoot, relativePath));
  }
}

function sourceBytes(relativePath, probePath, graphProbePath) {
  let bytes = indexedArtifactBytes(relativePath);
  if (relativePath === probePath) bytes = Buffer.concat([bytes, Buffer.from("\n/* fingerprint mutation probe */\n", "utf8")]);
  if (relativePath === contractsIndexPath && graphProbePath !== undefined) {
    const target = relative(resolve(repoRoot, "packages/writing-contracts/src"), resolve(repoRoot, graphProbePath)).replaceAll("\\", "/").replace(/\.tsx?$/, ".js");
    const specifier = target.startsWith(".") ? target : `./${target}`;
    bytes = Buffer.concat([bytes, Buffer.from(`\nexport * from ${JSON.stringify(specifier)};\n`, "utf8")]);
  }
  return bytes;
}

function resolveSourceImport(fromPath, specifier) {
  if (specifier === "@muses/writing-contracts") return contractsIndexPath;
  if (!specifier.startsWith(".")) return undefined;
  const requested = resolve(repoRoot, dirname(fromPath), specifier);
  const candidates = extname(requested) === ".js"
    ? [requested.slice(0, -3) + ".ts", requested.slice(0, -3) + ".tsx"]
    : [requested, `${requested}.ts`, `${requested}.tsx`, resolve(requested, "index.ts")];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const candidatePath = repoPath(candidate);
    if (candidatePath === constantPath || candidatePath.startsWith("../")) return undefined;
    return candidatePath;
  }
  return undefined;
}

function discoverReachableSources(probePath, graphProbePath) {
  const discovered = new Set();
  const pending = [...graphSeeds];
  while (pending.length > 0) {
    const relativePath = pending.pop();
    if (relativePath === undefined || discovered.has(relativePath)) continue;
    if (!existsSync(resolve(repoRoot, relativePath))) throw new Error(`Fingerprint graph source is missing: ${relativePath}`);
    discovered.add(relativePath);
    const source = sourceBytes(relativePath, probePath, graphProbePath).toString("utf8");
    const imports = ts.preProcessFile(source, true, true).importedFiles
      .map((item) => resolveSourceImport(relativePath, item.fileName))
      .filter((item) => item !== undefined);
    for (const imported of imports) if (!discovered.has(imported)) pending.push(imported);
  }
  return [...discovered].sort();
}

function fingerprintPaths(probePath, graphProbePath) {
  return [...new Set([...buildAuthorityPaths, ...discoverReachableSources(probePath, graphProbePath)])].sort();
}

export function computeSurfaceProjectorSourceSetDigestV0(probePath, graphProbePath) {
  const hash = createHash("sha256");
  for (const relativePath of fingerprintPaths(probePath, graphProbePath)) {
    const bytes = sourceBytes(relativePath, probePath, graphProbePath);
    const pathBytes = Buffer.from(relativePath, "utf8");
    const frame = Buffer.allocUnsafe(16);
    frame.writeBigUInt64BE(BigInt(pathBytes.byteLength), 0);
    frame.writeBigUInt64BE(BigInt(bytes.byteLength), 8);
    hash.update(frame).update(pathBytes).update(bytes);
  }
  return `sha256:${hash.digest("hex")}`;
}

const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};
const probePath = valueAfter("--probe");
const graphProbePath = valueAfter("--graph-probe");
const paths = fingerprintPaths(probePath, graphProbePath);
if (args.includes("--list")) {
  process.stdout.write(`${paths.join("\n")}\n`);
} else {
  const digest = computeSurfaceProjectorSourceSetDigestV0(probePath, graphProbePath);
  if (args.includes("--print") || probePath !== undefined || graphProbePath !== undefined) {
    process.stdout.write(`${digest}\n`);
  } else if (args.includes("--write")) {
    writeFileSync(resolve(repoRoot, constantPath), `/** Generated by verify-surface-projector-source-fingerprint.mjs; excluded from its own digest. */\nexport const SURFACE_PROJECTOR_SOURCE_SET_DIGEST_V0 = "${digest}" as const;\n`, "utf8");
  } else {
    const source = readFileSync(resolve(repoRoot, constantPath), "utf8");
    const expected = source.match(/sha256:[a-f0-9]{64}/)?.[0];
    if (expected !== digest) {
      process.stderr.write(`Surface projector source-set fingerprint is stale. Expected ${expected ?? "missing"}; actual ${digest}. Run pnpm --filter @muses/writing-core fingerprint:surface -- --write.\n`);
      process.exitCode = 1;
    }
  }
}
