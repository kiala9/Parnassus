import { readFileSync } from "node:fs";

import type { ChapterSpecArtifactV2 } from "@muses/writing-contracts";
import { describe, expect, expectTypeOf, it } from "vitest";

import * as publicCore from "./index.js";
import type {
  ChapterSpecArtifactRepositoryV0,
  VerifiedChapterSpecArtifactV2,
} from "./index.js";

const FORBIDDEN_ISSUANCE_EXPORTS = [
  "materializeChapterSpecArtifactV0",
  "verifyChapterSpecArtifactV2",
  "InMemoryChapterSpecArtifactRepositoryV0",
  "buildUnboundMentionReportV0",
] as const;

const FORBIDDEN_PIPELINE_INTERNAL_EXPORTS = [
  "createPipelineChapterSpecRuntimeOwner",
  "pipelineChapterSpecBrand",
] as const;

describe("ChapterSpec public capability boundary", () => {
  it("does not expose an issuer binding through the barrel or a raw file URL", async () => {
    const rawModuleUrl = new URL("./context/chapter-spec-v0.ts", import.meta.url).href;
    const rawPipelineUrl = new URL("./pipeline/pipeline.ts", import.meta.url).href;
    const rawChapterSpecModule = await import(/* @vite-ignore */ rawModuleUrl) as Record<string, unknown>;
    const rawPipelineModule = await import(/* @vite-ignore */ rawPipelineUrl) as Record<string, unknown>;

    for (const name of FORBIDDEN_ISSUANCE_EXPORTS) {
      expect(Object.prototype.hasOwnProperty.call(publicCore, name)).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(rawChapterSpecModule, name)).toBe(false);
    }
    for (const name of FORBIDDEN_PIPELINE_INTERNAL_EXPORTS) {
      expect(Object.prototype.hasOwnProperty.call(publicCore, name)).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(rawPipelineModule, name)).toBe(false);
    }
  });

  it("keeps forbidden issuers out of the declaration barrel and publishes no subpath", () => {
    const barrel = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const packageJson = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { exports?: Record<string, unknown> };

    for (const name of FORBIDDEN_ISSUANCE_EXPORTS) {
      expect(barrel).not.toContain(name);
    }
    expect(Object.keys(packageJson.exports ?? {})).toEqual(["."]);
  });

  it("keeps structural artifacts distinct from the package-issued brand", () => {
    expectTypeOf<ChapterSpecArtifactV2>().not.toMatchTypeOf<VerifiedChapterSpecArtifactV2>();
    expectTypeOf<Parameters<ChapterSpecArtifactRepositoryV0["compareAndSwap"]>[2]>()
      .toEqualTypeOf<VerifiedChapterSpecArtifactV2>();
  });
});
