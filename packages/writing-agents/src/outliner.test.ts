import { describe, expect, it } from "vitest";
import { DraftProposalSchema } from "@muses/writing-contracts";
import type { DraftProposal } from "@muses/writing-contracts";

import { OutlinerAgent } from "./outliner.js";

type ParserHarness = {
  parseDraftProposal(raw: string): DraftProposal;
};

const agent = new OutlinerAgent();
const parser = agent as unknown as ParserHarness;

function wrapResponse(json: unknown): string {
  return `
分析完成，以下是建议的大纲结构：

\`\`\`json
${JSON.stringify(json, null, 2)}
\`\`\`

以上方案基于您提供的前提和风格要求。
`;
}

describe("OutlinerAgent.parseDraftProposal", () => {
  it("extracts valid DraftProposal from LLM JSON block", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "v1", tempId: "temp:vol1", kind: "create", patch: { type: "volume", title: "第一卷" }, reason: "基于前提的卷结构", destructive: false, dependsOn: [] },
        { agentItemId: "v2", tempId: "temp:vol2", kind: "create", patch: { type: "volume", title: "第二卷" }, reason: "剧情发展", destructive: false, dependsOn: [] },
      ],
      rationale: "根据前提拆分为两卷",
    });

    const parsed = parser.parseDraftProposal(raw);
    const validated = DraftProposalSchema.safeParse(parsed);

    expect(validated.success).toBe(true);
    if (!validated.success) {
      throw new Error(validated.error.message);
    }
    expect(validated.data.items).toHaveLength(2);
    expect(validated.data.items[0]?.tempId).toBe("temp:vol1");
    expect(validated.data.rationale).toBe("根据前提拆分为两卷");
  });

  it("throws on missing JSON block", () => {
    const raw = "这是一段没有JSON的回复。";
    expect(() => parser.parseDraftProposal(raw)).toThrow();
  });

  it("throws on invalid DraftProposal shape", () => {
    const raw = wrapResponse({ notItems: [] });
    expect(() => parser.parseDraftProposal(raw)).toThrow();
  });

  it("handles single-chapter mode with update item", () => {
    const raw = wrapResponse({
      items: [{
        agentItemId: "ch1-update",
        kind: "update",
        targetNodeId: "node-123",
        patch: {
          synopsis: {
            beats: [
              { kind: "premise", text: "主角发现线索" },
              { kind: "conflict", text: "敌人出现" },
              { kind: "turn", text: "意外转折" },
            ],
          },
        },
        reason: "为第三章生成 beats",
        destructive: false,
        dependsOn: [],
      }],
    });

    const parsed = parser.parseDraftProposal(raw);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.kind).toBe("update");
    expect(parsed.items[0]?.targetNodeId).toBe("node-123");
  });

  it("rejects duplicate agentItemId", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "dup", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "dup", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("duplicate agentItemId");
  });

  it("rejects duplicate tempId", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", tempId: "temp:x", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", tempId: "temp:x", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("duplicate tempId");
  });

  it("rejects unknown dependsOn ref", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: ["nonexistent"] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("unknown dependsOn");
  });

  it("rejects self-dependency", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: ["a1"] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("self-dependency");
  });

  it("handles restructure mode with mixed items", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "r1", kind: "move", targetNodeId: "ch-5", patch: { newParentId: "vol-2", position: 0 }, reason: "移到第二卷", destructive: false, dependsOn: [] },
        { agentItemId: "r2", kind: "delete", targetNodeId: "ch-3", patch: {}, reason: "合并入第二章", destructive: true, dependsOn: [] },
        { agentItemId: "r3", kind: "update", targetNodeId: "ch-2", patch: { title: "第二章（合并）" }, reason: "合并后更新标题", destructive: false, dependsOn: ["r2"] },
      ],
    });

    const parsed = parser.parseDraftProposal(raw);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[1]?.destructive).toBe(true);
    expect(parsed.items[2]?.dependsOn).toEqual(["r2"]);
  });
});
