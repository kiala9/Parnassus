/**
 * Generate docs/events.schema.json from MusesEventSchema.
 *
 * Run with: `bun run scripts/build-events-schema.ts`
 *
 * This script is the source of truth for the Studio Consumer Contract.
 * The output is checked into the repo at `docs/events.schema.json` and
 * downstream consumers (fanfande_studio, future IPC bridges) MUST
 * validate against it. The schema is versioned via the `$id` field —
 * any breaking change bumps the version segment in `$id` and the
 * `version` field, never the file path (so consumers can pin).
 */

import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { MusesEventSchema } from "../src/index.js";

const SCHEMA_VERSION = "0.2.0";

const here = path.dirname(fileURLToPath(import.meta.url));
// scripts/ is at packages/writing-contracts/scripts/ — repo root is 3 up
const repoRoot = path.resolve(here, "..", "..", "..");
const outDir = path.join(repoRoot, "docs");
const outFile = path.join(outDir, "events.schema.json");

mkdirSync(outDir, { recursive: true });

const generated = z.toJSONSchema(MusesEventSchema, {
  target: "draft-2020-12",
});

const wrapped = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: `https://muses.dev/schemas/events-v${SCHEMA_VERSION}.json`,
  title: "Muses EventBus output contract (Studio Consumer Contract)",
  description:
    "Frozen at the end of Phase 1 (P1). Every event flowing through the @muses/writing-core EventBus matches one of the members of this discriminated union. Downstream consumers (oh-my-openagent adapter, fanfande_studio IPC, custom UIs) MUST validate against this schema before consuming events. Breaking changes bump the version in $id and the `version` field below; minor additive changes only need to keep older consumers' subsets valid. v0.2.0: added `style.drift` event variant (P2 §6 — Style Fingerprint Baseline). Old consumers can safely ignore unknown event types.",
  version: SCHEMA_VERSION,
  ...generated,
};

writeFileSync(outFile, JSON.stringify(wrapped, null, 2) + "\n", "utf-8");
console.log(`wrote ${path.relative(repoRoot, outFile)}`);
console.log(`  $id: ${wrapped.$id}`);
console.log(`  version: ${wrapped.version}`);
