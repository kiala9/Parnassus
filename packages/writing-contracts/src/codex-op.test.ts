import { describe, expect, it } from "vitest";
import { CodexEntryInputSchema } from "./codex.js";
import { CodexOpSchema } from "./codex-mutation.js";
import { CodexEntryPatchSchema } from "./codex-patch.js";

describe("CodexOpSchema (REOPEN-2)", () => {
  it("parses create-only upsert with expectedVersion null", () => {
    const op = CodexOpSchema.parse({
      type: "upsert",
      expectedVersion: null,
      entry: { kind: "character", name: "林", data: { role: "protagonist" } },
    });
    expect(op.type).toBe("upsert");
    expect(op.expectedVersion).toBeNull();
  });

  it("rejects upsert without expectedVersion null", () => {
    expect(
      CodexOpSchema.safeParse({
        type: "upsert",
        entry: { kind: "character", name: "林", data: { role: "protagonist" } },
      }).success,
    ).toBe(false);
  });

  it("parses versioned patch with typed ops only", () => {
    const op = CodexOpSchema.parse({
      type: "patch",
      id: "codex:character:lin",
      expectedVersion: 1,
      patch: {
        kind: "character",
        ops: [
          { op: "set", field: "name", value: "林惊蛰" },
          { op: "set", field: "data.role", value: "protagonist" },
        ],
      },
    });
    expect(op.type).toBe("patch");
  });

  it("rejects patch with base/data bypass or bad role value", () => {
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        data: { role: "protagonist" },
      }).success,
    ).toBe(false);
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [{ op: "set", field: "data.role", value: 42 }],
      }).success,
    ).toBe(false);
  });

  it("set data.growthArc inherits the milestones contract", () => {
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [
          {
            op: "set",
            field: "data.growthArc",
            value: {
              initialFlaw: "f",
              currentStage: "s",
              milestoneChapters: [12],
              milestones: [
                { chapter: 12, promise: "首次违抗师命", status: "planned" },
              ],
            },
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [
          {
            op: "set",
            field: "data.growthArc",
            value: {
              initialFlaw: "f",
              currentStage: "s",
              milestones: [{ chapter: 12, promise: "p", status: "done" }],
            },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("parses archive with expectedVersion", () => {
    expect(
      CodexOpSchema.parse({
        type: "archive",
        id: "codex:character:x",
        expectedVersion: 2,
      }).type,
    ).toBe("archive");
  });

  it("rejects unknown op type", () => {
    expect(CodexOpSchema.safeParse({ type: "destroy", id: "x" }).success).toBe(false);
  });

  it("CodexEntryInputSchema omits server-generated fields while accepting them absent", () => {
    const parsed = CodexEntryInputSchema.parse({
      kind: "glossary",
      name: "g",
      data: { fields: { k: "v" } },
    });
    expect(parsed.kind).toBe("glossary");
    expect("version" in parsed).toBe(false);
  });
});
