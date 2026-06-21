import { describe, it, expect } from "vitest";
import type { CodexEntry } from "@muses/writing-contracts";
import {
  renderCodexForWriter,
  renderCodexVoiceForAuditor,
  renderCodexConstraintsForPlanner,
  renderCodexRolesForPlanner,
} from "./codex-render.js";

function ch(id: string, data: unknown): CodexEntry {
  return {
    id,
    kind: "character",
    name: id,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data,
  } as CodexEntry;
}

function wr(id: string, constraints: string[]): CodexEntry {
  return {
    id,
    kind: "world_rule",
    name: id,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: { ruleType: "general", scope: "universal", constraints },
  } as CodexEntry;
}

describe("codex render helpers", () => {
  it("renderCodexForWriter emits motivation + voice rule lines", () => {
    const lines = renderCodexForWriter([
      ch("codex:character:lin", {
        role: "protagonist",
        motivation: { surface: "A", hidden: "B" },
        voice: { forbiddenWords: ["卧槽"] },
      }),
    ]);
    expect(lines.join("\n")).toContain("lin");
    expect(lines.join("\n")).toContain("卧槽");
  });

  it("renderCodexVoiceForAuditor lists forbidden words per character", () => {
    const out = renderCodexVoiceForAuditor([
      ch("codex:character:lin", {
        role: "protagonist",
        voice: { forbiddenWords: ["卧槽"] },
      }),
    ]);
    expect(out).toContain("卧槽");
  });

  it("renderCodexConstraintsForPlanner joins world-rule constraints", () => {
    expect(renderCodexConstraintsForPlanner([wr("codex:world_rule:r1", ["不得越化境"])])).toContain("不得越化境");
  });

  it("renderCodexRolesForPlanner maps characters to name/content", () => {
    const roles = renderCodexRolesForPlanner([
      ch("codex:character:lin", { role: "protagonist", contrastDetail: "外冷内热" }),
    ]);
    expect(roles[0].name).toBe("codex:character:lin");
    expect(roles[0].content).toContain("外冷内热");
  });
});
