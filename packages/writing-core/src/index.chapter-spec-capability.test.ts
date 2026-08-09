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

describe("ChapterSpec public capability boundary", () => {
  it("does not expose an artifact issuer, verifier, report builder, or repository constructor", () => {
    for (const name of FORBIDDEN_ISSUANCE_EXPORTS) {
      expect(Object.prototype.hasOwnProperty.call(publicCore, name)).toBe(false);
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
