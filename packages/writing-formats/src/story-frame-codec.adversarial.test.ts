import { describe, expect, it } from "vitest";
import type {
  StoryFrameDocumentV2,
  StoryFramePartialDocument,
} from "@muses/writing-contracts";
import { stableContentHash } from "./common.js";
import {
  encodeStoryFrameDocumentV2,
  escapeStoryFrameNarrative,
  parseStoryFrameDocumentV2,
  repairStoryFrameSection,
  unescapeStoryFrameNarrative,
} from "./story-frame-codec.js";
import { resolveBookBibleSemanticTarget } from "./semantic-map.js";

const document: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: "theme_tone",
      theme: "成长 ---CARD---\n第二行",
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
    {
      id: "ending_objective",
      finalImage: "雪落空庭",
      objective: "真相公开且主角活着",
    },
  ],
};

function partialFrom(result: ReturnType<typeof repairStoryFrameSection>): StoryFramePartialDocument {
  expect(result.status).toBe("needs_input");
  const partial = result.partialDocument;
  expect(partial).toBeDefined();
  return partial as StoryFramePartialDocument;
}

describe("Story Frame codec adversarial truncation", () => {
  it("maps every field to its exact encoded body and hashes the exact source", () => {
    const text = encodeStoryFrameDocumentV2(document);
    const parsed = parseStoryFrameDocumentV2(text);
    expect(parsed.sourceMap.contentHash).toBe(stableContentHash(text));
    expect(parsed.sourceMap.entries).toHaveLength(12);

    for (const entry of parsed.sourceMap.entries) {
      expect(entry.target.section).toBe("story_frame");
      if (entry.target.section !== "story_frame") continue;
      const card = document.cards.find((candidate) => candidate.id === entry.target.cardId);
      expect(card).toBeDefined();
      const rawValue = (card as unknown as Record<string, unknown>)[entry.target.field];
      const expected = Array.isArray(rawValue) ? rawValue.join("\n") : String(rawValue);
      const encodedSlice = text.slice(entry.range.from, entry.range.to);
      expect(encodedSlice).toBe(escapeStoryFrameNarrative(expected));
      expect(unescapeStoryFrameNarrative(encodedSlice)).toBe(expected);
    }
  });

  it("maps normalized CRLF/BOM/fence fields back to raw source offsets", () => {
    const canonical = encodeStoryFrameDocumentV2(document);
    const raw = `\uFEFF\`\`\`markdown\r\n${canonical.replace(/\n/g, "\r\n")}\`\`\``;
    const rawTheme = escapeStoryFrameNarrative(document.cards[0].theme).replace(/\n/g, "\r\n");
    const themeFrom = raw.indexOf(rawTheme);
    const themeTo = themeFrom + rawTheme.length;
    const repaired = repairStoryFrameSection(raw);

    expect(repaired.status).toBe("repaired");
    expect(repaired.sourceMap.contentHash).toBe(stableContentHash(raw));
    const theme = repaired.sourceMap.entries.find(
      (entry) => entry.target.section === "story_frame" && entry.target.field === "theme",
    );
    expect(theme?.range).toMatchObject({ from: themeFrom, to: themeTo });
    expect(raw.slice(theme!.range.from, theme!.range.to)).toBe(rawTheme);
    expect(
      resolveBookBibleSemanticTarget({
        section: "storyFrame",
        sectionText: raw,
        anchor: { charStart: themeFrom, charEnd: themeTo } as never,
      }),
    ).toMatchObject({
      available: true,
      target: { section: "story_frame", cardId: "theme_tone", field: "theme" },
    });
  });

  it("retains all four available cards when only the document terminator is missing", () => {
    const truncated = encodeStoryFrameDocumentV2(document).replace(
      "---END_STORY_FRAME---\n",
      "",
    );
    const partial = partialFrom(repairStoryFrameSection(truncated));
    expect(partial.cards).toHaveLength(4);
    expect(partial.cards.map((card) => card.id)).toEqual([
      "theme_tone",
      "conflict_stakes",
      "stage_layers",
      "ending_objective",
    ]);
  });

  it("never marks a field-complete final card complete without END_CARD", () => {
    const truncated = encodeStoryFrameDocumentV2(document).replace(
      "---END_CARD---\n---END_STORY_FRAME---",
      "---END_STORY_FRAME---",
    );
    const result = repairStoryFrameSection(truncated);

    expect(result.status).toBe("needs_input");
    const partial = result.partialDocument as StoryFramePartialDocument;
    expect(partial.cards).toHaveLength(4);
    expect(partial.cards[3]).toMatchObject({
      id: "ending_objective",
      finalImage: "雪落空庭",
      objective: "真相公开且主角活着",
    });
  });

  it("retains only observed fields for a field/card truncation and never invents blanks", () => {
    const truncated = [
      "---CARD---",
      "id: theme_tone",
      "---FIELD theme---",
      "成长",
      "---END_FIELD---",
      "---FIELD tone---",
      "冷",
    ].join("\n");
    const partial = partialFrom(repairStoryFrameSection(truncated));
    expect(partial.cards).toEqual([
      { id: "theme_tone", theme: "成长", tone: "冷" },
    ]);
    expect(partial.cards[0]).not.toHaveProperty("emotionalPromise");
    expect(partial.cards[0]).not.toHaveProperty("protagonistDirection");
  });

  it("rejects duplicate and out-of-order cards instead of accepting a partial success", () => {
    const text = encodeStoryFrameDocumentV2(document);
    const firstCardEnd = text.indexOf("---END_CARD---") + "---END_CARD---\n".length;
    const firstCard = text.slice(0, firstCardEnd);
    expect(() =>
      parseStoryFrameDocumentV2(`${firstCard}${firstCard}---END_STORY_FRAME---\n`),
    ).toThrow(/order|duplicate/i);

    const outOfOrder = text.replace("id: theme_tone", "id: conflict_stakes");
    expect(() => parseStoryFrameDocumentV2(outOfOrder)).toThrow(/order/i);
  });

  it("retains completed cards + sourceMap when truncated at next card id line", () => {
    const full = encodeStoryFrameDocumentV2(document);
    // Cut after first complete card, mid next card id line
    const firstEnd = full.indexOf("---END_CARD---") + "---END_CARD---\n".length;
    const truncated = full.slice(0, firstEnd) + "---CARD---\nid: confli";
    const result = repairStoryFrameSection(truncated);
    expect(result.status).toBe("needs_input");
    const partial = result.partialDocument as StoryFramePartialDocument;
    expect(partial.cards.map((c) => c.id)).toEqual(["theme_tone"]);
    expect(result.sourceMap.entries.length).toBeGreaterThan(0);
    // every sourceMap entry range must slice to non-empty content in the truncated source
    for (const entry of result.sourceMap.entries) {
      const slice = truncated.slice(entry.range.from, entry.range.to);
      expect(slice.length).toBeGreaterThan(0);
    }
  });

  it("treats every partial next-card/document sentinel as a valid streaming prefix", () => {
    const full = encodeStoryFrameDocumentV2(document);
    const firstEnd = full.indexOf("---END_CARD---") + "---END_CARD---\n".length;
    const firstCard = full.slice(0, firstEnd);
    const cardSentinel = "---CARD---";
    for (let length = 1; length < cardSentinel.length; length++) {
      const result = repairStoryFrameSection(
        firstCard + cardSentinel.slice(0, length),
      );
      expect(result.status, `CARD prefix length ${length}`).toBe("needs_input");
      expect(
        (result.partialDocument as StoryFramePartialDocument).cards.map((card) => card.id),
      ).toEqual(["theme_tone"]);
      expect(result.sourceMap.entries.length).toBeGreaterThan(0);
    }

    const docSentinel = "---END_STORY_FRAME---";
    const docStart = full.lastIndexOf(docSentinel);
    const completedCards = full.slice(0, docStart);
    for (let length = 1; length < docSentinel.length; length++) {
      const result = repairStoryFrameSection(
        completedCards + docSentinel.slice(0, length),
      );
      expect(result.status, `DOC prefix length ${length}`).toBe("needs_input");
      expect(
        (result.partialDocument as StoryFramePartialDocument).cards.map((card) => card.id),
      ).toEqual([
        "theme_tone",
        "conflict_stakes",
        "stage_layers",
        "ending_objective",
      ]);
      expect(result.sourceMap.entries).toHaveLength(12);
    }
  });

  it("classifies every canonical pre-terminator chunk split as needs_input", () => {
    const full = encodeStoryFrameDocumentV2(document);
    const completeBoundary = full.lastIndexOf("---END_STORY_FRAME---")
      + "---END_STORY_FRAME---".length;

    for (let split = 0; split < completeBoundary; split++) {
      const result = repairStoryFrameSection(full.slice(0, split));
      expect(result.status, `canonical split ${split}`).toBe("needs_input");
    }
  });

});
