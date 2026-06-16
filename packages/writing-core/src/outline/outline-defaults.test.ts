import { OutlineDocumentSchema } from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";

import { BUILTIN_TEMPLATES, createEmptyOutlineDocument } from "./outline-defaults.js";

describe("BUILTIN_TEMPLATES", () => {
  it("has chapter-default with conflict as required beat", () => {
    const tmpl = BUILTIN_TEMPLATES["chapter-default"];
    expect(tmpl).toBeDefined();
    expect(tmpl.requiredBeats).toContain("conflict");
    expect(tmpl.requiredBeats).toContain("premise");
    expect(tmpl.requiredBeats).toContain("turn");
    expect(tmpl.requiredBeats).toContain("payoff");
  });

  it("has volume-default with premise and escalation", () => {
    const tmpl = BUILTIN_TEMPLATES["volume-default"];
    expect(tmpl).toBeDefined();
    expect(tmpl.requiredBeats).toContain("premise");
    expect(tmpl.requiredBeats).toContain("escalation");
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

  it("includes built-in templates", () => {
    const doc = createEmptyOutlineDocument("test-book", "Test");
    expect(doc.synopsisTemplates["chapter-default"]).toBeDefined();
  });
});
