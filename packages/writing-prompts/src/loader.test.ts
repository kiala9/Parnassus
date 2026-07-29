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
    // 0.1.0: output protocol replaced by four submit_* tool calls
    ["architect", "0.1.0"],
    ["synopsis", "0.1.0"],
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

  it("pins Architect V2 (0.1.0) to the four-tool protocol and its content contract", () => {
    const loaded = loadPrompt({
      agent: "architect",
      language: "zh",
      domain: "webnovel",
      version: "0.1.0",
    });

    expect(loaded.frontmatter.version).toBe("0.1.0");
    // The four tools, in the order the loop enforces.
    for (const tool of [
      "submit_story_frame",
      "submit_volume_map",
      "submit_codex_entries",
      "submit_pending_hooks",
    ]) {
      expect(loaded.systemPrompt).toContain(tool);
    }
    expect(loaded.systemPrompt).toMatch(/顺序固定/);
    expect(loaded.systemPrompt).toMatch(/ok: false[\s\S]*同一个工具/);
    // Creative requirements carried over from 0.0.3 — the tool schema cannot
    // express these, so losing them here loses them entirely.
    expect(loaded.systemPrompt).toContain("Key Results");
    expect(loaded.systemPrompt).toContain("节奏原则");
    expect(loaded.systemPrompt).toMatch(/七层/);
    expect(loaded.systemPrompt).toMatch(/去重铁律/);
    expect(loaded.systemPrompt).toMatch(/character.*world_rule.*cheat.*glossary.*secret|五 kind|五类/);
    expect(loaded.systemPrompt).toContain("authorApproved");
    expect(loaded.systemPrompt).toMatch(/独立 Synopsis Agent/);
    expect(loaded.systemPrompt).toMatch(/禁止生成、改写或夹带.*简介/);
    expect(loaded.systemPrompt).not.toContain("submit_synopsis");
    expect(loaded.systemPrompt).not.toContain("synopsis.coverage");
  });

  it("pins the standalone synopsis prompt to story-first copy and four substantive elements", () => {
    const loaded = loadPrompt({
      agent: "synopsis",
      language: "zh",
      domain: "webnovel",
      version: "0.1.0",
    });

    expect(loaded.frontmatter.agent).toBe("synopsis");
    expect(loaded.systemPrompt).toContain("submit_synopsis");
    expect(loaded.systemPrompt).toMatch(/一段故事，不是一份设定说明/);
    expect(loaded.systemPrompt).toMatch(/四要素是正文硬内容，不是 coverage 标签/);
    expect(loaded.systemPrompt).toMatch(/解释书名[\s\S]*渲染危机[\s\S]*解释金手指[\s\S]*总结钩子/);
    expect(loaded.systemPrompt).toMatch(/逐字复制[\s\S]*不得概括/);
    expect(loaded.systemPrompt).toMatch(/同人作品[\s\S]*原作锚点[\s\S]*关键偏移/);
  });

  /**
   * Regression (7d, boss measurement 2026-07-26): the 0.1.0 rewrite dropped the
   * "length is a writing target" weight along with the layout rules, and output
   * shrank 40-60% against the text path (story_frame 2.5k -> 1.4k chars, codex
   * 26 -> 17 entries, hooks at the 3-entry floor). Depth targets are the only
   * thing standing between "structurally valid" and "too thin to write from".
   */
  it("states the per-field depth targets, not just the structure", () => {
    const prompt = loadPrompt({
      agent: "architect",
      language: "zh",
      domain: "webnovel",
      version: "latest",
    }).systemPrompt;

    expect(prompt).toMatch(/深度目标/);
    // The sentence that stops the model treating a tool parameter as a summary box.
    expect(prompt).toMatch(/不要因为是参数就压缩成提要/);
    expect(prompt).toMatch(/60 字/);
    expect(prompt).toMatch(/22-28/);
    expect(prompt).toMatch(/8-12/);
  });

  /**
   * Regression: 0.0.3 spelled out codec layout (hook id shape, blank line
   * between volumes, GFM header, strict voice keys) because the model kept
   * guessing rejected variants. Under the tool protocol the schema owns those
   * details. The high-level SECTION names remain for the explicit no-tools
   * fallback, but codec internals must stay out of normal tool arguments.
   */
  it("keeps codec layout rules out while retaining the text fallback envelope", () => {
    const prompt = loadPrompt({
      agent: "architect",
      language: "zh",
      domain: "webnovel",
      version: "latest",
    }).systemPrompt;

    for (const layout of [
      "---VOLUME---",
      "---KEY_RESULTS---",
      "---PACING_PRINCIPLES---",
      "---END_VOLUME_MAP---",
      "---END_VOLUME---",
      "---CARD---",
      "---END_FIELD---",
      "| hook_id | description | type | status |",
    ]) {
      expect(prompt).not.toContain(layout);
    }
    expect(prompt).toContain("=== SECTION: story_frame ===");
    expect(prompt).not.toContain("=== SYNOPSIS ===");
    expect(prompt).not.toContain("\"coverage\"");
    // Semantic value choices the schema cannot make for the model must stay.
    expect(prompt).toContain("planted");
    expect(prompt).toMatch(/startChapter[\s\S]*0/);
    expect(prompt).toMatch(/coreHook/);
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
