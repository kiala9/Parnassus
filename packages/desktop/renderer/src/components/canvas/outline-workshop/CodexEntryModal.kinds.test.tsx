// @vitest-environment jsdom
// CodexEntryModal.kinds.test.tsx
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { CodexEntry } from "@muses/writing-contracts";
import { CodexEntryModal } from "./CodexEntryModal.js";

function entry(kind: CodexEntry["kind"], data: unknown): CodexEntry {
  return {
    id: `codex:${kind}:x`, kind, name: "X", version: 1, aliases: [], tags: [],
    status: "active", links: [], source: "manual", legacyKeys: [],
    createdAt: "t", updatedAt: "t", data,
  } as CodexEntry;
}
beforeEach(() => {
  (globalThis as any).window.muses = { codex: {
    list: vi.fn().mockResolvedValue([]),
    upsert: vi.fn(),
    onChange: vi.fn().mockReturnValue(() => {}),
  } };
});
afterEach(() => {
  cleanup();
});

describe("CodexEntryModal per-kind forms", () => {
  it("world_rule renders a constraint block", () => {
    render(<CodexEntryModal bookId="b" entry={entry("world_rule", { ruleType: "power_ceiling", scope: "universal", constraints: ["不得越化境"] })} onClose={() => {}} />);
    expect(screen.getByDisplayValue("不得越化境")).toBeDefined();
  });
  it("cheat renders progress read-only with a runtime note", () => {
    render(<CodexEntryModal bookId="b" entry={entry("cheat", { cheatType: "bestowed", maxLevel: 7, abilities: ["窥息"], usageConstraints: [] })} onClose={() => {}} />);
    expect(screen.getAllByText(/RuntimeState|来自|read-only|只读/i).length).toBeGreaterThan(0);
  });
  it("glossary renders KV rows", () => {
    render(<CodexEntryModal bookId="b" entry={entry("glossary", { fields: { 暗影: "杀手网络" } })} onClose={() => {}} />);
    expect(screen.getByDisplayValue("杀手网络")).toBeDefined();
  });
});
