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
const coreIndexPath = "packages/writing-core/src/index.ts";
const graphSeeds = Object.freeze([coreIndexPath, contractsIndexPath]);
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
const indexedBytesCache = new Map();
const trackedCache = new Map();

function repoPath(absolutePath) {
  return relative(repoRoot, absolutePath).replaceAll("\\", "/");
}

function indexedArtifactBytes(relativePath) {
  const cached = indexedBytesCache.get(relativePath);
  if (cached !== undefined) return cached;
  try {
    const bytes = execFileSync("git", ["show", `:${relativePath}`], { cwd: repoRoot, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    indexedBytesCache.set(relativePath, bytes);
    return bytes;
  } catch {
    // A newly introduced reachable source has no index entry until staged.
    const bytes = readFileSync(resolve(repoRoot, relativePath));
    indexedBytesCache.set(relativePath, bytes);
    return bytes;
  }
}

function isTracked(relativePath) {
  const cached = trackedCache.get(relativePath);
  if (cached !== undefined) return cached;
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", "--", relativePath], { cwd: repoRoot, stdio: "ignore" });
    trackedCache.set(relativePath, true);
    return true;
  } catch {
    trackedCache.set(relativePath, false);
    return false;
  }
}

function assertIndexMatchesWorkingTree(relativePaths, workingProbePath) {
  for (const relativePath of relativePaths) {
    if (!isTracked(relativePath)) continue;
    let clean = true;
    try {
      execFileSync("git", ["diff-files", "--quiet", "--", relativePath], { cwd: repoRoot, stdio: "ignore" });
    } catch {
      clean = false;
    }
    if (relativePath === workingProbePath) clean = false;
    if (!clean) throw new Error(`Fingerprint input diverges between the Git index and compiler working tree: ${relativePath}`);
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

function emitContractsRuntime() {
  const configPath = resolve(repoRoot, "packages/writing-contracts/tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath), { incremental: false }, configPath);
  const outputs = new Map();
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const result = program.emit(undefined, (fileName, data) => outputs.set(repoPath(fileName), Buffer.from(data, "utf8")));
  const errors = ts.getPreEmitDiagnostics(program).concat(result.diagnostics).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0 || result.emitSkipped) {
    throw new Error(`Contracts runtime emission failed:\n${ts.formatDiagnostics(errors, {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => repoRoot,
      getNewLine: () => "\n",
    })}`);
  }
  return outputs;
}

function assertContractsDistMatchesEmission(outputs, distProbePath, distMissingProbePath) {
  for (const [relativePath, emitted] of outputs) {
    if (!relativePath.startsWith("packages/writing-contracts/dist/")) continue;
    const absolutePath = resolve(repoRoot, relativePath);
    if (!existsSync(absolutePath) || relativePath === distMissingProbePath) {
      throw new Error(`Contracts emitted runtime is missing or stale: ${relativePath}`);
    }
    const actual = relativePath === distProbePath
      ? Buffer.concat([readFileSync(absolutePath), Buffer.from("\n/* stale runtime probe */\n", "utf8")])
      : readFileSync(absolutePath);
    if (!actual.equals(emitted)) throw new Error(`Contracts emitted runtime is missing or stale: ${relativePath}`);
  }
}

function fingerprintPaths(probePath, graphProbePath) {
  return [...new Set([...buildAuthorityPaths, ...discoverReachableSources(probePath, graphProbePath)])].sort();
}

export function computeSurfaceProjectorSourceSetDigestV0(probePath, graphProbePath, options = {}) {
  const paths = fingerprintPaths(probePath, graphProbePath);
  if (!options.indexAlreadyVerified) assertIndexMatchesWorkingTree(paths, options.workingProbePath);
  const contractsRuntime = options.contractsRuntime ?? emitContractsRuntime();
  if (!options.runtimeAlreadyVerified) {
    assertContractsDistMatchesEmission(contractsRuntime, options.distProbePath, options.distMissingProbePath);
  }
  const hash = createHash("sha256");
  const artifacts = [
    ...paths.map((relativePath) => [relativePath, sourceBytes(relativePath, probePath, graphProbePath)]),
    ...[...contractsRuntime].filter(([relativePath]) => relativePath.startsWith("packages/writing-contracts/dist/")),
  ].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  for (const [relativePath, bytes] of artifacts) {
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
const options = {
  workingProbePath: valueAfter("--working-probe"),
  distProbePath: valueAfter("--dist-probe"),
  distMissingProbePath: valueAfter("--dist-missing-probe"),
};
const paths = fingerprintPaths(probePath, graphProbePath);
if (args.includes("--self-check")) {
  assertIndexMatchesWorkingTree(paths);
  const contractsRuntime = emitContractsRuntime();
  assertContractsDistMatchesEmission(contractsRuntime);
  const shared = { contractsRuntime, runtimeAlreadyVerified: true, indexAlreadyVerified: true };
  const mutationProbes = [
    contractsIndexPath,
    coreIndexPath,
    "packages/writing-contracts/src/milestone1-projection-perimeter.ts",
    "packages/writing-contracts/src/milestone1-surface-projection.ts",
    "packages/writing-core/tsconfig.json",
  ];
  const baseline = computeSurfaceProjectorSourceSetDigestV0(undefined, undefined, shared);
  const probeDigests = Object.fromEntries(mutationProbes.map((path) => [path, computeSurfaceProjectorSourceSetDigestV0(path, undefined, shared)]));
  const graphProbe = "packages/writing-contracts/src/milestone1-surface-projection.test.ts";
  const graphDigest = computeSurfaceProjectorSourceSetDigestV0(undefined, graphProbe, shared);
  const graphPaths = fingerprintPaths(undefined, graphProbe);
  let workingDivergenceRejected = false;
  try { assertIndexMatchesWorkingTree(paths, coreIndexPath); } catch { workingDivergenceRejected = true; }
  let distMutationRejected = false;
  try { assertContractsDistMatchesEmission(contractsRuntime, "packages/writing-contracts/dist/index.js"); } catch { distMutationRejected = true; }
  let distMissingRejected = false;
  try { assertContractsDistMatchesEmission(contractsRuntime, undefined, "packages/writing-contracts/dist/index.js"); } catch { distMissingRejected = true; }
  process.stdout.write(`${JSON.stringify({
    baseline,
    probeDigests,
    graphProbe,
    graphDigest,
    graphProbeDiscovered: graphPaths.includes(graphProbe),
    publicCoreEntrypointDiscovered: paths.includes(coreIndexPath),
    workingDivergenceRejected,
    distMutationRejected,
    distMissingRejected,
  })}\n`);
} else if (args.includes("--list")) {
  assertIndexMatchesWorkingTree(paths, options.workingProbePath);
  process.stdout.write(`${paths.join("\n")}\n`);
} else {
  const digest = computeSurfaceProjectorSourceSetDigestV0(probePath, graphProbePath, options);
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
