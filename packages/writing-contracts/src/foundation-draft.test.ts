import { describe, expect, it } from "vitest";
import {
  FoundationDraftV1Schema,
  FoundationDraftV2Schema,
  isFoundationDraftV2,
  parseFoundationDraft,
} from "./foundation-draft.js";

describe("FoundationDraft union (P9·CONTRACT REOPEN)", () => {
  it("parses V1 five-string draft without schemaVersion", () => {
    const v1 = FoundationDraftV1Schema.parse({
      storyFrame: "a",
      volumeMap: "b",
      roles: "c",
      bookRules: "d",
      pendingHooks: "e",
    });
    expect(isFoundationDraftV2(v1)).toBe(false);
    expect(parseFoundationDraft(v1)).toEqual(v1);
  });

  it("parses legacy V2 without synopsis for persisted compatibility", () => {
    const v2 = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      story_frame: "sf",
      volume_map: "vm",
      codex_entries: [
        {
          id: "codex:character:shen",
          kind: "character",
          name: "沈砚",
          data: { role: "protagonist", behavioralConstraints: ["不与王长老正面冲突"] },
        },
      ],
      pending_hooks: "| hook_id | ... |",
    });
    expect(v2.schemaVersion).toBe(2);
    expect(v2.codex_entries[0]!.id).toBe("codex:character:shen");
    expect(isFoundationDraftV2(v2)).toBe(true);
  });

  it("keeps synopsis as a sibling of the four structural sections", () => {
    const v2 = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      synopsis: "书名、危机、金手指与钩子都在这段面向读者的简介里。",
      story_frame: "sf",
      volume_map: "vm",
      codex_entries: [],
      pending_hooks: "ph",
    });
    expect(v2.synopsis).toContain("面向读者");
  });

  it("rejects V2 with roles key (not in V2)", () => {
    const res = FoundationDraftV2Schema.safeParse({
      schemaVersion: 2,
      story_frame: "sf",
      volume_map: "vm",
      codex_entries: [],
      pending_hooks: "ph",
      roles: "nope",
    });
    expect(res.success).toBe(false);
  });

  it("rejects hook kind inside codex_entries", () => {
    const res = FoundationDraftV2Schema.safeParse({
      schemaVersion: 2,
      story_frame: "sf",
      volume_map: "vm",
      codex_entries: [
        {
          id: "codex:hook:h",
          kind: "hook",
          name: "h",
          data: { description: "x", type: "mystery", startChapter: 0 },
        },
      ],
      pending_hooks: "ph",
    });
    expect(res.success).toBe(false);
  });

  it("rejects codex_entries without explicit stable id", () => {
    const res = FoundationDraftV2Schema.safeParse({
      schemaVersion: 2,
      story_frame: "sf",
      volume_map: "vm",
      codex_entries: [
        {
          kind: "character",
          name: "无 id",
          data: { role: "protagonist" },
        },
      ],
      pending_hooks: "ph",
    });
    expect(res.success).toBe(false);
  });

  it("rejects empty-string id and unknown keys on entry", () => {
    expect(
      FoundationDraftV2Schema.safeParse({
        schemaVersion: 2,
        story_frame: "sf",
        volume_map: "vm",
        codex_entries: [
          {
            id: "",
            kind: "glossary",
            name: "g",
            data: { fields: {} },
          },
        ],
        pending_hooks: "ph",
      }).success,
    ).toBe(false);
    expect(
      FoundationDraftV2Schema.safeParse({
        schemaVersion: 2,
        story_frame: "sf",
        volume_map: "vm",
        codex_entries: [
          {
            id: "codex:glossary:g",
            kind: "glossary",
            name: "g",
            data: { fields: {} },
            extra: "nope",
          },
        ],
        pending_hooks: "ph",
      }).success,
    ).toBe(false);
  });
});
