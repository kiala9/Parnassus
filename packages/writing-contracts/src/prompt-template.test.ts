import { describe, expect, it } from "vitest";

import {
  PromptBindingStoreShapeSchema,
  PromptRevisionSchema,
  PromptTemplateSidecarSchema,
  PromptVariableSchema,
} from "./prompt-template.js";

describe("PromptTemplate contracts", () => {
  it("round-trips sidecar meta and revisions", () => {
    const parsed = PromptTemplateSidecarSchema.parse({
      schemaVersion: 1,
      meta: {
        "writer/main": {
          revision: 2,
          variables: [{ name: "选区", required: true }],
          updatedAt: "2026-06-19T00:00:00.000Z",
        },
      },
      revisions: {
        "writer/main": [
          {
            revision: 1,
            body: "old",
            changedAt: "2026-06-18T00:00:00.000Z",
            trigger: "auto",
          },
          {
            revision: 2,
            body: "new",
            label: "manual edit",
            changedAt: "2026-06-19T00:00:00.000Z",
            trigger: "manual",
          },
        ],
      },
    });

    expect(parsed.meta["writer/main"]?.revision).toBe(2);
    expect(parsed.revisions["writer/main"]?.[1]?.label).toBe("manual edit");
    expect(PromptTemplateSidecarSchema.parse({ schemaVersion: 1, meta: {}, revisions: {} })).toEqual({
      schemaVersion: 1,
      meta: {},
      revisions: {},
    });
  });

  it("validates revision triggers", () => {
    expect(PromptRevisionSchema.parse({
      revision: 1,
      body: "body",
      changedAt: "2026-06-19T00:00:00.000Z",
      trigger: "manual",
    }).trigger).toBe("manual");
    expect(PromptRevisionSchema.parse({
      revision: 2,
      body: "body",
      changedAt: "2026-06-19T00:00:00.000Z",
      trigger: "auto",
    }).trigger).toBe("auto");
    expect(PromptRevisionSchema.safeParse({
      revision: 3,
      body: "body",
      changedAt: "2026-06-19T00:00:00.000Z",
      trigger: "system",
    }).success).toBe(false);
  });

  it("round-trips prompt bindings and defaults enabledPromptIds", () => {
    const parsed = PromptBindingStoreShapeSchema.parse({
      schemaVersion: 1,
      bindings: {
        entry1: {
          bookId: "book-1",
          updatedAt: "2026-06-19T00:00:00.000Z",
        },
      },
    });

    expect(parsed.bindings.entry1?.enabledPromptIds).toEqual([]);
  });

  it("defaults prompt variable required to false", () => {
    expect(PromptVariableSchema.parse({ name: "前文" }).required).toBe(false);
  });
});
