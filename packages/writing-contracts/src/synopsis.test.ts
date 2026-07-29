import { describe, expect, it } from "vitest";
import {
  SynopsisStateSchema,
  SynopsisCandidateSetSchema,
  SynopsisOpeningContractStateSchema,
  SynopsisSubmissionSchema,
  activeSynopsisVersion,
  openingContractTasksForChapter,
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

  it("requires three genuinely distinct synopsis presentations", () => {
    const candidate = {
      presentation: "scene" as const,
      text: "一段足够具体而且可直接上架的候选简介文本",
      coverage: {
        titleExplanation: "足够具体",
        crisis: "直接上架",
        cheatMechanism: "候选简介",
        hook: "文本",
      },
    };
    const result = SynopsisCandidateSetSchema.safeParse({
      schemaVersion: 2,
      candidates: [
        { id: "A", ...candidate },
        { id: "B", ...candidate },
        { id: "C", ...candidate },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("keeps a force-accepted miss overdue after Architect's N", () => {
    const contract = SynopsisOpeningContractStateSchema.parse({
      schemaVersion: 1,
      architectDraftIndex: 2,
      architectRevision: 3,
      publishedWithSynopsisVersion: 1,
      definition: {
        schemaVersion: 1,
        startChapter: 1,
        endChapter: 3,
        promises: [
          {
            id: "title",
            kind: "title-explanation",
            claim: "解释书名",
            architectureRefs: ["story_frame.theme"],
            proofCriteria: ["正文解释"],
            dueByChapter: 1,
            targetStatus: "introduced",
          },
          {
            id: "crisis",
            kind: "crisis",
            claim: "危机落地",
            architectureRefs: ["story_frame.stakes"],
            proofCriteria: ["危机造成损失"],
            dueByChapter: 2,
            targetStatus: "demonstrated",
          },
          {
            id: "cheat",
            kind: "cheat-mechanism",
            claim: "展示金手指",
            architectureRefs: ["codex_entries.cheat"],
            proofCriteria: ["能力生效"],
            dueByChapter: 2,
            targetStatus: "demonstrated",
          },
          {
            id: "hook",
            kind: "serial-hook",
            claim: "建立追读钩子",
            architectureRefs: ["pending_hooks.H001"],
            proofCriteria: ["留下未解问题"],
            dueByChapter: 3,
            targetStatus: "established",
          },
        ],
      },
      progress: [
        { promiseId: "title", status: "introduced" },
        { promiseId: "crisis", status: "pending" },
        { promiseId: "cheat", status: "pending" },
        { promiseId: "hook", status: "pending" },
      ],
      deviations: [{
        chapter: 3,
        promiseIds: ["hook"],
        reason: "forced-accept",
        createdAt: "2026-07-29T00:00:00.000Z",
      }],
    });

    const tasks = openingContractTasksForChapter(contract, 4);
    expect(tasks.map((task) => task.promiseId)).toEqual([
      "crisis",
      "cheat",
      "hook",
    ]);
    expect(tasks.every((task) => task.overdue)).toBe(true);
  });
});
