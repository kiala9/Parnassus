import { describe, it, expect } from "vitest";
import type { CodexEntry } from "@muses/writing-contracts";
import {
  renderCodexForWriter,
  renderCodexVoiceForAuditor,
  renderCodexBookRules,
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

  describe("renderCodexBookRules ordering", () => {
    function rule(id: string, raw: string): CodexEntry {
      return {
        id, kind: "world_rule", name: id, version: 1, aliases: [], tags: [],
        status: "active", links: [], source: "migrated", legacyKeys: [],
        createdAt: "t", updatedAt: "t",
        data: { ruleType: "general", scope: "universal", constraints: [], raw },
      } as CodexEntry;
    }

    // CodexStore hydrates from an unsorted readdirSync and list() returns map
    // insertion order, so input order is not stable across reloads.
    it("is independent of input order", () => {
      const entries = [
        rule("codex:world_rule:rule-writeback:b", "B"),
        rule("codex:world_rule:book-rules", "BASE"),
        rule("codex:world_rule:rule-writeback:a", "A"),
      ];
      const forward = renderCodexBookRules(entries);
      expect(renderCodexBookRules([...entries].reverse())).toBe(forward);
    });

    // A comparator returning 0 for every non-world_rule pair is not transitive,
    // so world rules separated by a character could keep their input order.
    it("orders world rules in renderCodexForWriter even when interleaved with characters", () => {
      const character = ch("codex:character:lin", {
        role: "protagonist",
        voice: { forbiddenWords: ["卧槽"] },
      });
      const wrA = wr("codex:world_rule:rule-writeback:a", ["A_RULE"]);
      const wrB = wr("codex:world_rule:rule-writeback:b", ["B_RULE"]);

      const forward = renderCodexForWriter([wrB, character, wrA]).join("\n");
      const reversed = renderCodexForWriter([wrA, character, wrB]).join("\n");

      expect(forward.indexOf("A_RULE")).toBeLessThan(forward.indexOf("B_RULE"));
      expect(reversed.indexOf("A_RULE")).toBeLessThan(reversed.indexOf("B_RULE"));
      expect(forward).toBe(reversed);
    });

    it("puts the aggregate book-rules entry first, then the rest by id", () => {
      const out = renderCodexBookRules([
        rule("codex:world_rule:rule-writeback:b", "B"),
        rule("codex:world_rule:rule-writeback:a", "A"),
        rule("codex:world_rule:book-rules", "BASE"),
      ]);
      expect(out).toBe("BASE\nA\nB");
    });
  });
});
