import { describe, expect, it } from "vitest";
import { loadPrompt } from "./loader.js";
import type { PromptRef } from "@muses/writing-contracts";

const baseRef = {
  language: "zh",
  domain: "webnovel",
  version: "0.0.1",
} as const;

describe("loadPrompt", () => {
  // Top-level agents that still ship a single prompt file at <agent>.md.
  // NOTE: `auditor` is no longer in this list — Subproject F split it into
  // five module prompts (audit-prose-surface / audit-memo-compliance /
  // audit-continuity / audit-structural / audit-fair-play), loaded via the explicit fileName
  // override below.
  it.each([
    // 0.0.2: Foundation V2 (four SECTION + codex_entries + Story Frame sentinel-v2)
    // 0.0.3: codec value contracts spelled out (hook id/status/coreHook, volume blank line, strict voice)
    ["architect", "0.0.3"],
    ["planner", "0.0.1"],
    ["writer", "0.0.1"],
    // 0.0.2: exclusive-state facts (位于) take chapter-end semantics
    // 0.0.3: subjects keep plural/group markers (遗老们 ≠ 遗老)
    ["extractor", "0.0.6"],
    ["reconciler", "0.0.5"],
    ["reviser", "0.0.1"],
    ["consolidator", "0.0.1"],
  ])("loads the %s prompt with valid frontmatter", (agent, version) => {
    const ref = { agent, ...baseRef, version } as PromptRef;
    const loaded = loadPrompt(ref);
    expect(loaded.frontmatter.agent).toBe(agent);
    expect(loaded.frontmatter.version).toBe(version);
    expect(loaded.frontmatter.language).toBe("zh");
    expect(loaded.systemPrompt.length).toBeGreaterThan(100);
  });

  it("accepts version=latest as wildcard", () => {
    const ref: PromptRef = { agent: "writer", language: "zh", domain: "webnovel", version: "latest" };
    const loaded = loadPrompt(ref);
    // The returned ref should be pinned to the actual file version
    expect(loaded.ref.version).toBe("0.0.1");
  });

  it("pins Architect V2 (0.0.3) to Hook GFM, volume-map sentinel, and codex_entries contracts", () => {
    const loaded = loadPrompt({
      agent: "architect",
      language: "zh",
      domain: "webnovel",
      version: "0.0.3",
    });

    expect(loaded.frontmatter.version).toBe("0.0.3");
    expect(loaded.systemPrompt).toContain("---VOLUME---");
    expect(loaded.systemPrompt).toContain("---KEY_RESULTS---");
    expect(loaded.systemPrompt).toContain("---PACING_PRINCIPLES---");
    expect(loaded.systemPrompt).toContain("---END_VOLUME_MAP---");
    expect(loaded.systemPrompt).toContain(
      "| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |",
    );
    expect(loaded.systemPrompt).toContain("5 卷");
    expect(loaded.systemPrompt).toContain("Key Results");
    expect(loaded.systemPrompt).toContain("节奏原则");
    expect(loaded.systemPrompt).toContain("pending_hooks ≥3");
    // V2 four-section + codex kinds
    expect(loaded.systemPrompt).toContain("=== SECTION: codex_entries ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: story_frame ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: volume_map ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: pending_hooks ===");
    expect(loaded.systemPrompt).toMatch(/character.*world_rule.*cheat.*glossary.*secret|五 kind|五类/);
    // V2 does not ship roles / book_rules as sections
    expect(loaded.systemPrompt).not.toContain("=== SECTION: roles ===");
    expect(loaded.systemPrompt).not.toContain("=== SECTION: book_rules ===");
    expect(loaded.systemPrompt).toContain("任何字面量 `---` 写成 `\\-\\-\\-`");
    expect(loaded.systemPrompt).toContain("禁止使用 `\"...\"` key");
  });

  /**
   * Regression: draft-10 (2026-07-26) streamed all four V2 sections and still
   * failed `tryComplete*Section` because the prompt never spelled out the codec
   * value contracts — the model guessed `hook-001` / `status: open` /
   * `coreHook: yes`, dropped the blank line between volumes, and invented
   * `voice.style`. Every rule below must stay stated verbatim-enough that the
   * model cannot guess a rejected variant.
   */
  it("states the hook / volume-map / codex value contracts the codecs enforce", () => {
    const loaded = loadPrompt({
      agent: "architect",
      language: "zh",
      domain: "webnovel",
      version: "latest",
    });
    const prompt = loaded.systemPrompt;

    // hook-codec ID_RE = /^H\d{3,}$/ and STATUS_SET / boolean cell
    expect(prompt).toContain("H001");
    expect(prompt).toContain("planted");
    expect(prompt).toContain("near_payoff");
    expect(prompt).toMatch(/不接受.*hook-001/);
    expect(prompt).toMatch(/coreHook[^\n]*true[^\n]*false/);

    // volume-map codec requires byte-exact canonical form (blank line per volume)
    expect(prompt).toMatch(/---END_VOLUME---[^\n]*空一行/);

    // CharacterVoiceSchema is .strict() — extra keys reject the whole array
    expect(prompt).toContain("sentenceLength");
    expect(prompt).toContain("formalityLevel");
    expect(prompt).toMatch(/`voice` 只允许/);
    expect(prompt).toMatch(/自造字段/);
  });

  it("loads architect-v1 via fileName override (version 0.0.1, five SECTION contract)", () => {
    const loaded = loadPrompt(
      {
        agent: "architect",
        language: "zh",
        domain: "webnovel",
        version: "0.0.1",
      },
      { fileName: "architect-v1" },
    );
    expect(loaded.frontmatter.agent).toBe("architect");
    expect(loaded.frontmatter.version).toBe("0.0.1");
    expect(loaded.sourcePath).toContain("architect-v1.md");
    // five-section legacy contract
    expect(loaded.systemPrompt).toContain("=== SECTION: story_frame ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: volume_map ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: roles ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: book_rules ===");
    expect(loaded.systemPrompt).toContain("=== SECTION: pending_hooks ===");
    expect(loaded.systemPrompt).toContain("---VOLUME---");
    expect(loaded.systemPrompt).toContain(
      "| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |",
    );
    // V1 does not define codex_entries section
    expect(loaded.systemPrompt).not.toContain("=== SECTION: codex_entries ===");
  });

  it("rejects mismatched version when allowLatest=false", () => {
    const ref: PromptRef = { agent: "writer", language: "zh", domain: "webnovel", version: "9.9.9" };
    expect(() => loadPrompt(ref, { allowLatest: false })).toThrow(
      /version mismatch/i,
    );
  });

  it("throws when the agent file is missing", () => {
    const ref: PromptRef = {
      // composer has no prompt file — it doesn't make LLM calls, so the
      // loader should refuse to find one for it.
      agent: "composer",
      language: "zh",
      domain: "webnovel",
      version: "0.0.1",
    };
    expect(() => loadPrompt(ref)).toThrow(/prompt not found/i);
  });

  // -------------------------------------------------------------------------
  // Subproject F: 5 auditor sub-module prompts, loaded via fileName override
  // because their agent name (`auditor-<module>`) does not match the on-disk
  // file basename (`audit-<module>`).
  // -------------------------------------------------------------------------
  it.each([
    // 0.2.0: module prompts became user-tail instructions; shared rules
    // moved to audit-framework.md (Audit Token Economy v1).
    // continuity 0.2.1: dimension-ownership clarification added after the
    // 2026-06-12 detection regression review.
    ["auditor-prose-surface", "audit-prose-surface", "0.2.1"],
    ["auditor-memo-compliance", "audit-memo-compliance", "0.2.0"],
    ["auditor-continuity", "audit-continuity", "0.2.1"],
    ["auditor-structural", "audit-structural", "0.2.0"],
    ["auditor-fair-play", "audit-fair-play", "0.2.0"],
  ])(
    "loads auditor sub-module %s from %s.md with fileName override",
    (agent, fileName, version) => {
      const ref: PromptRef = {
        agent: agent as PromptRef["agent"],
        language: "zh",
        domain: "webnovel",
        version,
      };
      const loaded = loadPrompt(ref, { fileName });
      expect(loaded.frontmatter.agent).toBe(agent);
      expect(loaded.frontmatter.version).toBe(version);
      expect(loaded.frontmatter.language).toBe("zh");
      expect(loaded.systemPrompt.length).toBeGreaterThan(200);
      // Each module prompt must self-identify its module name in the body so
      // the orchestrator can render module-specific user messages without
      // re-validating the prompt file.
      expect(loaded.sourcePath).toContain(`${fileName}.md`);
    },
  );

  it("loads the unified audit framework system prompt (agent=auditor, audit-framework.md)", () => {
    const loaded = loadPrompt(
      { agent: "auditor", language: "zh", domain: "webnovel", version: "0.1.1" },
      { fileName: "audit-framework" },
    );
    expect(loaded.frontmatter.agent).toBe("auditor");
    expect(loaded.systemPrompt).toContain("本次审查模块指令");
    expect(loaded.systemPrompt).toContain("必须是合法 JSON");
  });

  it("auditor-legacy.md frontmatter says agent=auditor (kept for reference, not loaded by orchestrator)", () => {
    // Loading the legacy prompt directly with the orchestrator-style ref
    // would resolve to auditor.md (which no longer exists). The legacy file
    // is reachable only via explicit fileName override and an agent ref of
    // "auditor".
    const ref: PromptRef = {
      agent: "auditor",
      language: "zh",
      domain: "webnovel",
      version: "0.0.1",
    };
    expect(() => loadPrompt(ref)).toThrow(/prompt not found/i);
    const legacy = loadPrompt(ref, { fileName: "auditor-legacy" });
    expect(legacy.frontmatter.agent).toBe("auditor");
    expect(legacy.frontmatter.version).toBe("0.0.1");
  });
});
