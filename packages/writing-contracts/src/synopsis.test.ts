import { describe, expect, it } from "vitest";
import {
  SynopsisStateSchema,
  SynopsisSubmissionSchema,
  activeSynopsisVersion,
} from "./synopsis.js";

describe("synopsis contracts", () => {
  it("accepts one prose body plus four validation evidence fields", () => {
    const submission = SynopsisSubmissionSchema.parse({
      text: "一段自然简介",
      coverage: {
        titleExplanation: "书名来自主角必须破解的命题",
        crisis: "危机迫使主角立即行动",
        cheatMechanism: "金手指提供能力但不能替主角选择",
        hook: "结尾留下尚未揭晓的核心问题",
      },
    });
    expect(submission.text).toBe("一段自然简介");
  });

  it("models an empty pre-Bible state with activeVersion 0", () => {
    const state = SynopsisStateSchema.parse({
      schemaVersion: 1,
      phase: "pre-bible",
      activeVersion: 0,
      versions: [],
      pendingProposals: [],
    });
    expect(activeSynopsisVersion(state)).toBeUndefined();
  });

  it("rejects an active version that is absent from the linear chain", () => {
    const result = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 2,
      versions: [{
        version: 1,
        text: "第一版",
        source: "author",
        createdAt: "2026-07-29T00:00:00.000Z",
      }],
      pendingProposals: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects branching or gapped version arrays instead of treating them as a linear history", () => {
    const olderActive = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 1,
      versions: [
        {
          version: 1,
          text: "第一版",
          source: "author",
          createdAt: "2026-07-29T00:00:00.000Z",
        },
        {
          version: 2,
          text: "第二版",
          source: "author",
          createdAt: "2026-07-29T01:00:00.000Z",
          baseVersion: 1,
        },
      ],
      pendingProposals: [],
    });
    const gapped = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 3,
      versions: [
        {
          version: 1,
          text: "第一版",
          source: "author",
          createdAt: "2026-07-29T00:00:00.000Z",
        },
        {
          version: 3,
          text: "跳号版本",
          source: "author",
          createdAt: "2026-07-29T01:00:00.000Z",
          baseVersion: 1,
        },
      ],
      pendingProposals: [],
    });

    expect(olderActive.success).toBe(false);
    expect(gapped.success).toBe(false);
  });
});
