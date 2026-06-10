import { describe, expect, it } from "vitest";
import { DRAFT_EDIT_TOOLS } from "./edit-tool-defs.js";

describe("DRAFT_EDIT_TOOLS", () => {
  it("exposes the four draft tools with object parameter schemas", () => {
    expect(DRAFT_EDIT_TOOLS.map((t) => t.name)).toEqual([
      "replace_range",
      "insert",
      "delete",
      "finish_revision",
    ]);
    for (const tool of DRAFT_EDIT_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect((tool.parameters as { type?: string }).type).toBe("object");
    }
  });

  it("requires locate-by-text fields, never absolute offsets", () => {
    const byName = new Map(DRAFT_EDIT_TOOLS.map((t) => [t.name, t.parameters as {
      required?: string[];
      properties?: Record<string, unknown>;
    }]));
    expect(byName.get("replace_range")?.required).toEqual([
      "baselineRevision", "oldText", "newText", "summary",
    ]);
    expect(byName.get("insert")?.required).toEqual([
      "baselineRevision", "anchorText", "text", "summary",
    ]);
    expect(byName.get("delete")?.required).toEqual([
      "baselineRevision", "oldText", "summary",
    ]);
    expect(byName.get("finish_revision")?.required).toEqual(["summary"]);
    // offsets are optional hints only
    for (const tool of ["replace_range", "insert", "delete"] as const) {
      expect(byName.get(tool)?.required).not.toContain("charStart");
      expect(byName.get(tool)?.required).not.toContain("charEnd");
    }
    expect(byName.get("replace_range")?.properties).toHaveProperty("issueIds");
    expect(byName.get("finish_revision")?.properties).toHaveProperty("fixedIssueIds");
  });
});
