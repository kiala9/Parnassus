import { afterEach, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPrompt, loadPromptFragment } from "./loader.js";
import type { PromptRef } from "@muses/writing-contracts";

const baseRef = {
  language: "zh",
  domain: "webnovel",
  version: "0.0.1",
} as const;

const WRITER_PROSE_QUALITY_BYTES = [
  "## 去 AI 味铁律",
  "",
  "- **叙述者不替读者下结论**——读者能从行为推断的意图，叙述者不得直接说出",
  "- **正文严禁出现分析报告式语言**：\"核心动机\"\"信息边界\"\"信息落差\"\"核心风险\"\"利益最大化\"\"当前处境\"等推理框架术语只用于内部思考，不进正文",
  "- **转折/惊讶标记词**（仿佛 / 忽然 / 竟 / 猛地 / 不禁 / 宛如）全章总数 ≤ 每 3000 字 1 次",
  "- **同一意象禁止连续渲染超过两轮**",
  "",
  "## 硬性禁令",
  "",
  "- 全文严禁出现\"不是……而是……\"\"不是 A，是 B\"句式",
  "- 全文严禁用\"没有……只有……\"制造冷硬口号式反差",
  "- 全文严禁出现破折号\"——\"",
  "- 正文中禁止出现 hook_id / 账本式数据",
].join("\n");

function extractSharedFragment(prompt: string): string {
  const startMarker = "## 去 AI 味铁律";
  const endMarker = "- 正文中禁止出现 hook_id / 账本式数据";
  const start = prompt.indexOf(startMarker);
  const end = prompt.indexOf(endMarker, start);
  if (start < 0 || end < 0) {
    throw new Error("assembled prompt is missing the shared fragment");
  }
  return prompt.slice(start, end + endMarker.length);
}

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function temporaryPromptRoot(
  fragmentName: string,
  fragmentContent?: string,
  options: {
    readonly parentEol?: "\n" | "\r\n";
    readonly placeholder?: string;
  } = {},
): string {
  const root = mkdtempSync(path.join(tmpdir(), "muses-prompt-fragment-"));
  temporaryRoots.push(root);
  const languageRoot = path.join(root, "zh");
  mkdirSync(path.join(languageRoot, "fragments"), { recursive: true });
  writeFileSync(
    path.join(languageRoot, "writer.md"),
    [
      "---",
      "agent: writer",
      "version: 0.0.1",
      "language: zh",
      "domain: webnovel",
      "---",
      "",
      "PREFIX",
      options.placeholder ?? `{{fragment:${fragmentName}}}`,
      "SUFFIX",
    ].join(options.parentEol ?? "\n"),
    "utf-8",
  );
  if (fragmentContent !== undefined) {
    writeFileSync(
      path.join(languageRoot, "fragments", `${fragmentName}.md`),
      fragmentContent,
      "utf-8",
    );
  }
  return root;
}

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
    ["synopsis", "0.3.3"],
    ["planner", "0.0.1"],
    ["writer", "0.1.1"],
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
    expect(loaded.ref.version).toBe("0.1.1");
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

  it("pins the standalone synopsis prompt to Workset-bound V3 and four substantive elements", () => {
    const loaded = loadPrompt({
      agent: "synopsis",
      language: "zh",
      domain: "webnovel",
      version: "0.3.3",
    });

    expect(loaded.frontmatter.agent).toBe("synopsis");
    expect(loaded.systemPrompt).toContain("submit_synopsis");
    expect(loaded.systemPrompt).toContain("schemaVersion: 3");
    expect(loaded.systemPrompt).toContain("directionTitle");
    expect(loaded.systemPrompt).toContain("权威意图基准");
    expect(loaded.systemPrompt).toContain("最相符的三个润色方向");
    expect(loaded.systemPrompt).toMatch(/四项[\s\S]*正文硬内容/);
    expect(loaded.systemPrompt).toMatch(/解释书名[\s\S]*渲染危机[\s\S]*解释能力[\s\S]*形成钩子/);
    expect(loaded.systemPrompt).toMatch(/140–240[\s\S]*80–320/);
    expect(loaded.systemPrompt).toMatch(/具体事实 → 角色选择 → 选择的代价 → 尚未解决的问题/);
    expect(loaded.systemPrompt).toMatch(/静默起草[\s\S]*共享 Writer[\s\S]*Synopsis 自检[\s\S]*重写[\s\S]*重新构建/);
    expect(loaded.systemPrompt).toContain("禁止新增 `emotionalAngle`");
    expect(loaded.systemPrompt.split("## 简介专用短文去 AI 补丁（仅 Synopsis）")).toHaveLength(2);
    expect(loaded.systemPrompt).not.toMatch(/`scene`|`progression`|`reaction`|`interface`|`compact`/);
  });

  it("keeps the V2 synopsis prompt readable through the explicit legacy filename", () => {
    const loaded = loadPrompt(
      {
        agent: "synopsis",
        language: "zh",
        domain: "webnovel",
        version: "0.2.1",
      },
      { fileName: "synopsis-v2" },
    );
    expect(loaded.systemPrompt).toContain("schemaVersion: 2");
    expect(loaded.systemPrompt).toContain("presentation");
    expect(loaded.systemPrompt).toContain("scene");
  });

  it("expands a fragment exactly and returns stable bytes", () => {
    const fragment = loadPromptFragment("zh", "shared-prose-quality");
    const writerLoaded = loadPrompt({
      agent: "writer",
      language: "zh",
      domain: "webnovel",
      version: "0.1.1",
    });
    const synopsisLoaded = loadPrompt({
      agent: "synopsis",
      language: "zh",
      domain: "webnovel",
      version: "0.3.3",
    });
    const writer = writerLoaded.systemPrompt;
    const synopsis = synopsisLoaded.systemPrompt;
    const writerFragment = extractSharedFragment(writer);
    const synopsisFragment = extractSharedFragment(synopsis);

    expect(fragment).toBe(WRITER_PROSE_QUALITY_BYTES);
    expect(loadPromptFragment("zh", "shared-prose-quality")).toBe(fragment);
    for (const sourcePath of [writerLoaded.sourcePath, synopsisLoaded.sourcePath]) {
      const source = readFileSync(sourcePath, "utf-8");
      expect(source).toContain("{{fragment:shared-prose-quality}}");
      expect(source).not.toContain("叙述者不替读者下结论");
    }
    expect(writerFragment.replace(/\r\n?|\n/g, "\n")).toBe(fragment);
    expect(synopsisFragment.replace(/\r\n?|\n/g, "\n")).toBe(fragment);
    expect(writer.indexOf("写完后自检 hook 账")).toBeLessThan(
      writer.indexOf(writerFragment),
    );
    expect(writer.indexOf(writerFragment)).toBeLessThan(
      writer.indexOf("## 输出格式"),
    );
  });

  it.each([
    ["LF parent / LF fragment", "\n", "FIRST\n\nSECOND\n"],
    ["LF parent / CRLF fragment", "\n", "FIRST\r\n\r\nSECOND\r\n"],
    ["LF parent / CR fragment", "\n", "FIRST\r\rSECOND\r"],
    ["CRLF parent / LF fragment", "\r\n", "FIRST\n\nSECOND\n"],
    ["CRLF parent / CRLF fragment", "\r\n", "FIRST\r\n\r\nSECOND\r\n"],
  ] as const)(
    "preserves parent EOL while canonicalizing %s",
    (_label, parentEol, fragmentContent) => {
      const promptsRoot = temporaryPromptRoot("shared", fragmentContent, {
        parentEol,
      });
      const loaded = loadPrompt(
        { agent: "writer", language: "zh", domain: "webnovel", version: "0.0.1" },
        { promptsRoot },
      );
      writeFileSync(
        path.join(promptsRoot, "zh", "synopsis.md"),
        [
          "---",
          "agent: synopsis",
          "version: 0.3.0",
          "language: zh",
          "domain: webnovel",
          "---",
          "",
          "PREFIX",
          "{{fragment:shared}}",
          "SUFFIX",
        ].join(parentEol),
        "utf-8",
      );
      const synopsis = loadPrompt(
        { agent: "synopsis", language: "zh", domain: "webnovel", version: "0.3.0" },
        { promptsRoot },
      );
      expect(loaded.systemPrompt).toBe(
        ["PREFIX", "FIRST", "", "SECOND", "SUFFIX"].join(parentEol),
      );
      expect(synopsis.systemPrompt).toBe(loaded.systemPrompt);
      expect(loadPromptFragment("zh", "shared", { promptsRoot })).toBe(
        "FIRST\n\nSECOND",
      );
    },
  );

  it("rejects a missing fragment", () => {
    const promptsRoot = temporaryPromptRoot("missing");
    expect(() =>
      loadPrompt(
        { agent: "writer", language: "zh", domain: "webnovel", version: "0.0.1" },
        { promptsRoot },
      )
    ).toThrow(/fragment not found/i);
  });

  it("rejects recursive fragment expansion", () => {
    const promptsRoot = temporaryPromptRoot("loop", "{{fragment:loop}}");
    expect(() =>
      loadPrompt(
        { agent: "writer", language: "zh", domain: "webnovel", version: "0.0.1" },
        { promptsRoot },
      )
    ).toThrow(/fragment recursion/i);
  });

  it.each([
    "{{ fragment:shared}}",
    "{{Fragment:shared}}",
    "{{ fragment : shared }}",
    "{{fragment:shared",
    "{{fragment}}",
    "{{\nfragment:shared}}",
  ])("rejects malformed fragment-like placeholder %j", (placeholder) => {
    const promptsRoot = temporaryPromptRoot("shared", "SHARED", {
      placeholder,
    });
    expect(() =>
      loadPrompt(
        { agent: "writer", language: "zh", domain: "webnovel", version: "0.0.1" },
        { promptsRoot },
      )
    ).toThrow(/invalid fragment placeholder/i);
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
