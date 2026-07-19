import { describe, expect, it } from "vitest";
import type { StoryFrameDocumentV2 } from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  parseStoryFrameDocumentV2,
  repairStoryFrameSection,
  escapeStoryFrameNarrative,
  unescapeStoryFrameNarrative,
} from "./story-frame-codec.js";
import { resolveBookBibleSemanticTarget } from "./semantic-map.js";

const full: StoryFrameDocumentV2 = {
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
    {
      id: "stage_layers",
      frontstage: "江湖",
      backstage: "朝堂",
    },
    {
      id: "ending_objective",
      finalImage: "雪落空庭",
      objective: "真相公开且主角活着",
    },
  ],
};

describe("story-frame sentinel-v2 codec (REOPEN-2)", () => {
  it("round-trips four typed cards", () => {
    const text = encodeStoryFrameDocumentV2(full);
    expect(text).toContain("---CARD---");
    expect(text).toContain("---FIELD theme---");
    expect(text).toContain("---END_STORY_FRAME---");
    expect(text).not.toContain("world_base");
    const parsed = parseStoryFrameDocumentV2(text);
    expect(parsed.document.schemaVersion).toBe(2);
    expect("incomplete" in parsed.document).toBe(false);
    if (!("incomplete" in parsed.document)) {
      expect(parsed.document.cards).toHaveLength(4);
      expect(parsed.document.cards[0]!.theme).toBe("成长");
      expect(parsed.document.cards[1]!.opponentEntryIds).toHaveLength(2);
    }
  });

  it("every sourceMap entry slices exact encoded field body (not FIELD sentinel)", () => {
    const withEscape: StoryFrameDocumentV2 = {
      ...full,
      cards: [
        {
          ...full.cards[0]!,
          theme: "line with ---CARD--- and 中文\nmultiline",
        },
        full.cards[1]!,
        full.cards[2]!,
        full.cards[3]!,
      ],
    };
    const text = encodeStoryFrameDocumentV2(withEscape);
    const parsed = parseStoryFrameDocumentV2(text);
    expect(parsed.sourceMap.contentHash).toBeTruthy();
    // contentHash addresses exact whole parsed source
    expect(parsed.sourceMap.entries.length).toBeGreaterThan(0);
    for (const entry of parsed.sourceMap.entries) {
      const sliced = text.slice(entry.range.from, entry.range.to);
      // must not be FIELD open marker residue
      expect(sliced.startsWith("---FIELD")).toBe(false);
      expect(sliced.includes("---FIELD")).toBe(false);
      // unescaped narrative matches card field when applicable
      if (entry.target.section === "story_frame" && entry.target.field === "theme") {
        expect(unescapeStoryFrameNarrative(sliced)).toBe("line with ---CARD--- and 中文\nmultiline");
      }
    }
  });

  it("escapes and unescapes reserved sentinel narrative", () => {
    const raw = "line with ---CARD--- inside";
    const esc = escapeStoryFrameNarrative(raw);
    expect(esc).not.toContain("---CARD---");
    expect(unescapeStoryFrameNarrative(esc)).toBe(raw);
  });

  it("rejects preamble and trailing text", () => {
    const good = encodeStoryFrameDocumentV2(full);
    expect(() => parseStoryFrameDocumentV2(`preamble\n${good}`)).toThrow(/preamble|trailing/i);
    expect(() => parseStoryFrameDocumentV2(`${good}\ntrailing`)).toThrow(/preamble|trailing/i);
  });

  it("negative matrix: missing doc end / dup field / out of order / opponent<2 / blank", () => {
    const noEnd = encodeStoryFrameDocumentV2(full).replace("---END_STORY_FRAME---\n", "");
    // Truncation at DOC_END → parse returns incomplete partial (not throw-away)
    const truncated = parseStoryFrameDocumentV2(noEnd);
    expect("incomplete" in truncated.document && truncated.document.incomplete).toBe(true);
    const repairNoEnd = repairStoryFrameSection(noEnd);
    expect(repairNoEnd.status).toBe("needs_input");

    const good = encodeStoryFrameDocumentV2(full);
    const dupField = good.replace(
      "---FIELD tone---\n冷峻\n---END_FIELD---",
      "---FIELD theme---\nextra\n---END_FIELD---\n---FIELD tone---\n冷峻\n---END_FIELD---",
    );
    expect(() => parseStoryFrameDocumentV2(dupField)).toThrow(/order|duplicate|field/i);

    const badOpp: StoryFrameDocumentV2 = {
      ...full,
      cards: [
        full.cards[0]!,
        {
          ...full.cards[1]!,
          opponentEntryIds: ["only-one"],
        },
        full.cards[2]!,
        full.cards[3]!,
      ],
    };
    // encode then parse will fail schema min(2)
    const oppText = encodeStoryFrameDocumentV2(badOpp);
    expect(() => parseStoryFrameDocumentV2(oppText)).toThrow();
  });

  it("incomplete half-card returns needs_input with partialDocument, never blank success", () => {
    // One incomplete card (missing remaining fields) + doc end → needs_input partial
    const raw = [
      "---CARD---",
      "id: theme_tone",
      "---FIELD theme---",
      "hi",
      "---END_FIELD---",
      "---END_CARD---",
      "",
      "---END_STORY_FRAME---",
      "",
    ].join("\n");
    const result = repairStoryFrameSection(raw);
    expect(result.status).toBe("needs_input");
    const partial = result.partialDocument ?? ("document" in result ? result.document : undefined);
    expect(partial).toBeDefined();
    expect(result.status).not.toBe("valid");
    expect(result.status).not.toBe("repaired");
  });

  it("CRLF/BOM/code-fence normalization appear as repair operations", () => {
    const body = encodeStoryFrameDocumentV2(full);
    const fenced = `\uFEFF\`\`\`markdown\r\n${body.replace(/\n/g, "\r\n")}\`\`\``;
    const result = repairStoryFrameSection(fenced);
    expect(result.status === "valid" || result.status === "repaired").toBe(true);
    if (result.status === "repaired") {
      expect(result.operations.some((o) => o.kind === "remove_bom")).toBe(true);
      expect(result.operations.some((o) => o.kind === "normalize_newlines")).toBe(true);
    }
  });

  it("source map resolves storyFrame semantic target from real range (not injected map)", () => {
    const text = encodeStoryFrameDocumentV2(full);
    const parsed = parseStoryFrameDocumentV2(text);
    const entry = parsed.sourceMap.entries.find(
      (e) => e.target.section === "story_frame" && e.target.field === "theme",
    );
    expect(entry).toBeDefined();
    // Prove slice equals body without feeding a fake map back in
    expect(text.slice(entry!.range.from, entry!.range.to)).toBe(escapeStoryFrameNarrative("成长"));
    const result = resolveBookBibleSemanticTarget({
      section: "storyFrame",
      sectionText: text,
      // force re-parse by omitting knownMap
      anchor: {
        charStart: entry!.range.from,
        charEnd: entry!.range.to,
      } as never,
    });
    expect(result.available).toBe(true);
    expect(result.target).toMatchObject({
      section: "story_frame",
      cardId: "theme_tone",
      field: "theme",
    });
  });

  it("negative: unsupported section still rejected", () => {
    const result = resolveBookBibleSemanticTarget({
      section: "nope" as never,
      sectionText: "x",
      anchor: { charStart: 0, charEnd: 1 } as never,
    });
    expect(result.available).toBe(false);
    expect(result.reason).toBe("section_unsupported");
  });
});
