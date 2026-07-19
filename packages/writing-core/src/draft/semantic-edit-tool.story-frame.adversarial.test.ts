import { describe, expect, it } from "vitest";
import type { ToolCall } from "@earendil-works/pi-ai";
import type { StoryFrameDocumentV2 } from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  parseStoryFrameDocumentV2,
  stableContentHash,
} from "@muses/writing-formats";
import { createDraftEditScratch } from "./edit-tool.js";
import {
  applySemanticBookBibleTool,
  executeSemanticBookBibleToolCall,
} from "./semantic-edit-tool.js";

const document: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: "theme_tone",
      theme: "成长",
      tone: "冷峻",
      emotionalPromise: "破局",
      protagonistDirection: "从逃到直面",
    },
    {
      id: "conflict_stakes",
      coreConflict: "灭门案",
      stakes: "身家",
      protagonistEntryId: "codex:character:shen",
      opponentEntryIds: ["codex:character:wang", "codex:character:li"],
    },
    { id: "stage_layers", frontstage: "江湖", backstage: "朝堂" },
    { id: "ending_objective", finalImage: "雪落空庭", objective: "真相公开" },
  ],
};

function call(target: Record<string, unknown>, value: string): ToolCall {
  const text = encodeStoryFrameDocumentV2(document);
  return {
    type: "toolCall",
    id: "story-write",
    name: "write_field",
    arguments: {
      baselineRevision: createDraftEditScratch({ attemptId: "probe", text }).revision,
      contentHash: stableContentHash(text),
      target,
      value,
      issueIds: ["story-1"],
      summary: "update Story Frame field",
    },
  } as ToolCall;
}

describe("semantic Story Frame edits", () => {
  it("writes a card field and round-trips through the sentinel-v2 codec", () => {
    const text = encodeStoryFrameDocumentV2(document);
    const scratch = createDraftEditScratch({ attemptId: "story", text });
    const toolCall = call(
      { section: "story_frame", cardId: "theme_tone", field: "theme" },
      "代际和解",
    );

    applySemanticBookBibleTool(scratch, "storyFrame", toolCall);
    const parsed = parseStoryFrameDocumentV2(scratch.text);
    expect("incomplete" in parsed.document).toBe(false);
    if (!("incomplete" in parsed.document)) {
      expect(parsed.document.cards[0].theme).toBe("代际和解");
      expect(encodeStoryFrameDocumentV2(parsed.document)).toBe(scratch.text);
    }
  });

  it("authorizes the exact card/field pair and rejects a neighboring field", async () => {
    const text = encodeStoryFrameDocumentV2(document);
    const exact = createDraftEditScratch({ attemptId: "story-auth", text });
    const exactCall = call(
      { section: "story_frame", cardId: "ending_objective", field: "objective" },
      "真相公开并完成公开审判",
    );
    const ok = await executeSemanticBookBibleToolCall(
      exact,
      "storyFrame",
      exactCall,
      {
        issueId: "story-1",
        authorizedTarget: {
          section: "story_frame",
          cardId: "ending_objective",
          field: "objective",
        },
      },
    );
    expect(ok.ok).toBe(true);

    const wrong = createDraftEditScratch({ attemptId: "story-wrong", text });
    const rejected = await executeSemanticBookBibleToolCall(
      wrong,
      "storyFrame",
      exactCall,
      {
        issueId: "story-1",
        authorizedTarget: {
          section: "story_frame",
          cardId: "ending_objective",
          field: "finalImage",
        },
      },
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.error?.code).toBe("unauthorized_target");
    expect(wrong.text).toBe(text);
  });
});
