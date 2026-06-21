import { OutlineDocumentSchema } from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";

import { BUILTIN_TEMPLATES, createEmptyOutlineDocument } from "./outline-defaults.js";

describe("BUILTIN_TEMPLATES", () => {
  it("defines the full chapter-default contract", () => {
    expect(BUILTIN_TEMPLATES["chapter-default"]).toEqual({
      id: "chapter-default",
      label: "章节（默认）",
      nodeType: "chapter",
      requiredBeats: ["premise", "conflict", "turn", "payoff"],
      optionalBeats: ["hook", "reveal"],
    });
  });

  it("defines the full volume-default contract", () => {
    expect(BUILTIN_TEMPLATES["volume-default"]).toEqual({
      id: "volume-default",
      label: "卷（默认）",
      nodeType: "volume",
      requiredBeats: ["premise", "escalation"],
      optionalBeats: ["climax", "payoff"],
    });
  });

  it("defines the full scene-default contract", () => {
    expect(BUILTIN_TEMPLATES["scene-default"]).toEqual({
      id: "scene-default",
      label: "场景（默认）",
      nodeType: "scene",
      requiredBeats: ["conflict"],
      optionalBeats: ["turn"],
    });
  });
});

describe("createEmptyOutlineDocument", () => {
  it("creates a valid document that passes schema validation", () => {
    const doc = createEmptyOutlineDocument("test-book", "Test Book");
    const result = OutlineDocumentSchema.safeParse(doc);
    expect(result.success).toBe(true);
  });

  it("has a book root node", () => {
    const doc = createEmptyOutlineDocument("test-book", "Test Book");
    const root = doc.nodes[doc.rootId];
    expect(root.type).toBe("book");
    expect(root.title).toBe("Test Book");
  });

  it("includes all built-in templates", () => {
    const doc = createEmptyOutlineDocument("test-book", "Test");
    expect(doc.synopsisTemplates).toEqual(BUILTIN_TEMPLATES);
  });

  it("does not share template instances with built-ins or later documents", () => {
    const doc = createEmptyOutlineDocument("test-book", "Test");
    doc.synopsisTemplates["chapter-default"].requiredBeats.push("custom");

    expect(BUILTIN_TEMPLATES["chapter-default"].requiredBeats).toEqual([
      "premise",
      "conflict",
      "turn",
      "payoff",
    ]);

    const nextDoc = createEmptyOutlineDocument("test-book", "Test");
    expect(nextDoc.synopsisTemplates["chapter-default"].requiredBeats).toEqual([
      "premise",
      "conflict",
      "turn",
      "payoff",
    ]);
  });
});
