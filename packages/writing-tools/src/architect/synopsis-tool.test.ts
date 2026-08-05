import { describe, expect, it } from "vitest";
import {
  SYNOPSIS_HARD_MAX_CHARS,
  SYNOPSIS_HARD_MIN_CHARS,
  SynopsisWorksetSchema,
  countSynopsisVisibleCharacters,
} from "@muses/writing-contracts";
import { runTool } from "../index.js";
import {
  createSubmitSynopsisCandidatesV3Tool,
  submitSynopsisCandidatesTool,
  submitSynopsisTool,
} from "./synopsis-tool.js";

const GOOD_TEXT =
  "理工科毕业生沈砚睁开眼，已成了北境宗门里三日后就要被灭口的外门弟子；案发地那场永不融化的大雪，也让《雪尽处》成了他唯一能追到真相的地方。宗门正在清洗所有见过旧案卷的人，若不能赶在巡查使抵达前找出凶手，和他一同藏匿证据的三个同门都会死。他唯一的依仗，是一本能在谎言旁浮出残缺墨迹的旧案簿，它能把互相矛盾的证词钉在同一页，却不能直接告诉他谁在撒谎。更麻烦的是，每让案簿显出一条线索，他就会失去一段与死者有关的记忆，查得越深，越可能忘掉自己为何复仇。当最后一页提前浮出沈砚的名字，他才发现追杀也许并非为了封口：在大雪融尽之前，他究竟能找到真凶，还是会先忘记自己是谁？";

const GOOD_COVERAGE = {
  titleExplanation:
    "案发地那场永不融化的大雪，也让《雪尽处》成了他唯一能追到真相的地方",
  crisis:
    "若不能赶在巡查使抵达前找出凶手，和他一同藏匿证据的三个同门都会死",
  cheatMechanism:
    "它能把互相矛盾的证词钉在同一页，却不能直接告诉他谁在撒谎",
  hook:
    "在大雪融尽之前，他究竟能找到真凶，还是会先忘记自己是谁",
};

const LEGACY_BOUNDARY_COVERAGE = {
  titleExplanation: "aaaaaa",
  crisis: "aaaaaa",
  cheatMechanism: "aaaaaa",
  hook: "aaaaaa",
};

function legacyBoundarySubmission(length: number) {
  return {
    text: "a".repeat(length),
    coverage: LEGACY_BOUNDARY_COVERAGE,
  };
}

function legacyBoundaryCandidateSet(length: number) {
  const base = "a".repeat(Math.max(0, length - 1));
  return {
    schemaVersion: 2 as const,
    candidates: [
      { id: "A" as const, presentation: "scene" as const, text: `${base}A`, coverage: LEGACY_BOUNDARY_COVERAGE },
      { id: "B" as const, presentation: "reaction" as const, text: `${base}B`, coverage: LEGACY_BOUNDARY_COVERAGE },
      { id: "C" as const, presentation: "progression" as const, text: `${base}C`, coverage: LEGACY_BOUNDARY_COVERAGE },
    ],
  };
}

describe("submit_synopsis", () => {
  it("accepts one story-first webnovel blurb with verbatim coverage evidence", () => {
    const outcome = runTool(submitSynopsisTool, {
      text: GOOD_TEXT,
      coverage: GOOD_COVERAGE,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value).toEqual({
      text: GOOD_TEXT,
      coverage: GOOD_COVERAGE,
    });
  });

  it("rejects internal production metadata even when it is long enough", () => {
    const outcome = runTool(submitSynopsisTool, {
      text: `这份 Story Frame 的四要素覆盖如下：${GOOD_TEXT}`,
      coverage: GOOD_COVERAGE,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: "text",
        got: expect.stringContaining("内部创作或质检字段"),
      }),
    ]));
  });

  it("rejects coverage commentary that is not copied from the synopsis", () => {
    const outcome = runTool(submitSynopsisTool, {
      text: GOOD_TEXT,
      coverage: {
        ...GOOD_COVERAGE,
        cheatMechanism: "这里解释了旧案簿的能力、限制与失忆代价",
      },
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: "coverage.cheatMechanism",
        expected: expect.stringContaining("逐字"),
      }),
    ]));
  });

  it("allows overlapping evidence when one sentence genuinely covers several promises", () => {
    const repeated = GOOD_COVERAGE.hook;
    const outcome = runTool(submitSynopsisTool, {
      text: GOOD_TEXT,
      coverage: {
        titleExplanation: repeated,
        crisis: repeated,
        cheatMechanism: repeated,
        hook: repeated,
      },
    });

    expect(outcome.ok).toBe(true);
  });

  it("keeps deliberate short-line and paragraph rhythm", () => {
    const outcome = runTool(submitSynopsisTool, {
      text: GOOD_TEXT.replace("。宗门", "。\n宗门"),
      coverage: GOOD_COVERAGE,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.text).toContain("\n");
  });

  it("retains the V2 legacy hard gate through 520 visible-by-legacy characters", () => {
    for (const length of [321, 520]) {
      const outcome = runTool(submitSynopsisTool, legacyBoundarySubmission(length));
      expect(outcome.ok, `legacy length ${length}`).toBe(true);
    }
  });

  it("rejects V2 legacy synopsis text above 520 characters", () => {
    const outcome = runTool(submitSynopsisTool, legacyBoundarySubmission(521));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: "text",
        expected: expect.stringContaining("80-520"),
      }),
    ]));
  });

  it("retains the V2 legacy hard gate for the three-candidate tool", () => {
    for (const length of [321, 520]) {
      const outcome = runTool(submitSynopsisCandidatesTool, legacyBoundaryCandidateSet(length));
      expect(outcome.ok, `legacy candidate length ${length}`).toBe(true);
    }
    const tooLong = runTool(submitSynopsisCandidatesTool, legacyBoundaryCandidateSet(521));
    expect(tooLong.ok).toBe(false);
  });

  it("keeps the V3 visible-character helper boundaries at 80 and 320", () => {
    expect(SYNOPSIS_HARD_MIN_CHARS).toBe(80);
    expect(SYNOPSIS_HARD_MAX_CHARS).toBe(320);
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MIN_CHARS))).toBe(80);
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MAX_CHARS))).toBe(320);
  });

  it("accepts exactly three presentation-distinct candidates", () => {
    const outcome = runTool(submitSynopsisCandidatesTool, {
      schemaVersion: 2,
      candidates: [
        {
          id: "A",
          presentation: "scene",
          text: GOOD_TEXT,
          coverage: GOOD_COVERAGE,
        },
        {
          id: "B",
          presentation: "reaction",
          text: GOOD_TEXT.replace(
            "理工科毕业生沈砚睁开眼",
            "“最后一页为什么是我的名字？”\n\n理工科毕业生沈砚睁开眼",
          ),
          coverage: GOOD_COVERAGE,
        },
        {
          id: "C",
          presentation: "progression",
          text: GOOD_TEXT.replace(
            "理工科毕业生",
            "只剩三天自救时间的理工科毕业生",
          ),
          coverage: GOOD_COVERAGE,
        },
      ],
    });

    expect(outcome.ok).toBe(true);
  });
});

const V3_TEXT = [
  "《雪尽处》得名于那场永不融化的大雪，也是沈砚追查旧案唯一能抵达的地方。",
  "宗门正在灭口，三日内找不到真凶，他和藏匿证据的同门都会死。",
  "旧案簿能让矛盾证词浮出残墨，却不能直接指出谁在撒谎，每次使用还会夺走一段记忆。",
  "当最后一页提前显出沈砚的名字，他必须在忘记自己之前追到下一条线索。",
].join("");

function v3Workset() {
  return SynopsisWorksetSchema.parse({
    compilerVersion: "synopsis-workset@3.0.0",
    sourceRevisionRefs: ["book:1", "draft:7:revision:3"],
    worksetDigest: "sha256:0123456789abcdef",
    items: [
      {
        ref: "ref:title",
        kind: "book-title",
        source: "book-metadata",
        label: "书名",
        text: "雪尽处",
        visibility: "public",
        coverageBases: ["titleExplanation"],
        provenance: { sourceRevisionRef: "book:1", path: "book.title" },
      },
      {
        ref: "ref:crisis",
        kind: "opening-promise",
        source: "opening-contract",
        label: "危机",
        text: "三日内找不到真凶，同门都会死",
        visibility: "public",
        coverageBases: ["crisis"],
        provenance: {
          sourceRevisionRef: "draft:7:revision:3",
          path: "opening_contract.promises[crisis]",
        },
      },
      {
        ref: "ref:cheat",
        kind: "codex",
        source: "codex",
        label: "旧案簿",
        text: "显出残墨但会夺走记忆",
        visibility: "public",
        coverageBases: ["cheatMechanism"],
        provenance: {
          sourceRevisionRef: "draft:7:revision:3",
          path: "codex_entries[casebook]",
        },
      },
      {
        ref: "ref:hook",
        kind: "opening-promise",
        source: "opening-contract",
        label: "追读钩子",
        text: "最后一页显出沈砚的名字",
        visibility: "public",
        coverageBases: ["hook"],
        provenance: {
          sourceRevisionRef: "draft:7:revision:3",
          path: "opening_contract.promises[hook]",
        },
      },
      {
        ref: "ref:hidden",
        kind: "codex",
        source: "codex",
        label: "私有答案",
        text: "真凶身份",
        visibility: "private",
        coverageBases: ["hook"],
        provenance: {
          sourceRevisionRef: "draft:7:revision:3",
          path: "codex_entries[secret]",
        },
      },
      {
        ref: "ref:unsupported",
        kind: "story-frame",
        source: "story-frame",
        label: "气质",
        text: "冷峻",
        visibility: "public",
        coverageBases: [],
        provenance: {
          sourceRevisionRef: "draft:7:revision:3",
          path: "story_frame.cards[0]",
        },
      },
    ],
  });
}

function validV3Set() {
  const coverage = () => ({
    titleExplanation: {
      quote: "《雪尽处》得名于那场永不融化的大雪",
      itemRefs: ["ref:title"],
    },
    crisis: {
      quote: "三日内找不到真凶，他和藏匿证据的同门都会死",
      itemRefs: ["ref:crisis"],
    },
    cheatMechanism: {
      quote: "旧案簿能让矛盾证词浮出残墨，却不能直接指出谁在撒谎",
      itemRefs: ["ref:cheat"],
    },
    hook: {
      quote: "最后一页提前显出沈砚的名字",
      itemRefs: ["ref:hook"],
    },
  });
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: "synopsis-workset@3.0.0",
      sourceRevisionRefs: ["book:1", "draft:7:revision:3"],
      worksetDigest: "sha256:0123456789abcdef",
    },
    candidates: [
      {
        id: "A" as const,
        directionTitle: "祭炉迫近",
        text: V3_TEXT,
        focusOrder: ["ref:title", "ref:crisis"],
        coverage: coverage(),
      },
      {
        id: "B" as const,
        directionTitle: "证词反咬",
        text: V3_TEXT.replace("《雪尽处》得名于", "沈砚终于明白，《雪尽处》得名于"),
        focusOrder: ["ref:crisis", "ref:cheat"],
        coverage: coverage(),
      },
      {
        id: "C" as const,
        directionTitle: "名字先现",
        text: V3_TEXT.replace("宗门正在灭口", "最后一页写着他的名字，而宗门正在灭口"),
        focusOrder: ["ref:hook", "ref:title"],
        coverage: coverage(),
      },
    ],
  };
}

describe("context-bound submit_synopsis_candidates V3", () => {
  it("accepts a valid V3 set and stamps the exact final binding", () => {
    const set = validV3Set();
    set.candidates[0].text = set.candidates[0].text.replace(
      "宗门正在灭口，三日内",
      "宗门正在灭口，\r\n三日内",
    );
    set.candidates[0].coverage.crisis.quote =
      "宗门正在灭口，\n三日内找不到真凶，他和藏匿证据的同门都会死";
    const outcome = runTool(
      createSubmitSynopsisCandidatesV3Tool(v3Workset()),
      set,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.worksetBinding).toEqual({
      compilerVersion: "synopsis-workset@3.0.0",
      sourceRevisionRefs: ["book:1", "draft:7:revision:3"],
      worksetDigest: "sha256:0123456789abcdef",
    });
  });

  it("rejects stale digest and fabricated refs", () => {
    const set = validV3Set();
    set.worksetBinding.worksetDigest = "sha256:stale";
    set.candidates[0].coverage.crisis.itemRefs = ["ref:crisis", "ref:fabricated"];
    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "worksetBinding.worksetDigest" }),
      expect.objectContaining({ path: "candidates[0].coverage.crisis.itemRefs[1]" }),
    ]));
  });

  it("rejects coverage quotes that are not exact final-text substrings", () => {
    const set = validV3Set();
    set.candidates[0].coverage.hook.quote = "这是来源分析，不是候选正文原句";
    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].coverage.hook.quote" }),
    ]));
  });

  it("rejects whitespace-normalized evidence when the exact line break is absent", () => {
    const set = validV3Set();
    set.candidates[0].text = set.candidates[0].text.replace(
      "宗门正在灭口，三日内",
      "宗门正在灭口，\n三日内",
    );
    set.candidates[0].coverage.crisis.quote =
      "宗门正在灭口，三日内找不到真凶，他和藏匿证据的同门都会死";

    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].coverage.crisis.quote" }),
    ]));
  });

  it("rejects deterministic AI-flavor patterns before a V3 candidate reaches review", () => {
    const cases = [
      {
        text: V3_TEXT.replace(
          "旧案簿能让矛盾证词浮出残墨",
          "这不是弑神宣言，而是把神拖回可质询的程序——旧案簿能让矛盾证词浮出残墨",
        ),
        labels: ["不是……而是", "破折号"],
      },
      {
        text: V3_TEXT.replace(
          "宗门正在灭口",
          "这里没有答案，只有一条冷硬反馈：宗门正在灭口",
        ),
        labels: ["没有……只有"],
      },
      {
        text: V3_TEXT.replace(
          "宗门正在灭口",
          "当前处境的核心风险是宗门正在灭口",
        ),
        labels: ["分析报告式术语"],
      },
    ];

    for (const testCase of cases) {
      const set = validV3Set();
      set.candidates[0].text = testCase.text;
      const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);

      expect(outcome.ok).toBe(false);
      if (outcome.ok) continue;
      const styleError = outcome.errors.find((error) => error.path === "candidates[0].text");
      expect(styleError?.got).toEqual(expect.stringContaining(testCase.labels[0]!));
      for (const label of testCase.labels) {
        expect(styleError?.got).toContain(label);
      }
      expect(styleError?.fix).toContain("不要只替换连接词");
    }
  });

  it("rejects hidden refs and refs unsupported for their claimed basis", () => {
    const set = validV3Set();
    set.candidates[0].coverage.hook.itemRefs = ["ref:hook", "ref:hidden"];
    set.candidates[1].coverage.crisis.itemRefs = ["ref:crisis", "ref:unsupported"];
    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].coverage.hook.itemRefs[1]" }),
      expect.objectContaining({ path: "candidates[1].coverage.crisis.itemRefs[1]" }),
    ]));
  });

  it("rejects a hidden focus ref even when it is also listed in coverage", () => {
    const set = validV3Set();
    set.candidates[0].coverage.hook.itemRefs = ["ref:hook", "ref:hidden"];
    set.candidates[0].focusOrder = ["ref:hidden", "ref:title"];
    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].focusOrder[0]" }),
    ]));
  });

  it("rejects duplicate prose/focus metadata before contextual acceptance", () => {
    const set = validV3Set();
    set.candidates[1].text = set.candidates[0].text;
    set.candidates[1].focusOrder = [...set.candidates[0].focusOrder];
    const outcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), set);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates.1.text" }),
      expect.objectContaining({ path: "candidates.1.focusOrder" }),
    ]));
  });

  it("requires model-authored dynamic direction titles for new V3 submissions", () => {
    const missing = validV3Set();
    Reflect.deleteProperty(missing.candidates[0], "directionTitle");
    const missingOutcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), missing);
    expect(missingOutcome.ok).toBe(false);
    if (missingOutcome.ok) return;
    expect(missingOutcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].directionTitle" }),
    ]));

    const fixed = validV3Set();
    fixed.candidates[0].directionTitle = "事件切入";
    const fixedOutcome = runTool(createSubmitSynopsisCandidatesV3Tool(v3Workset()), fixed);
    expect(fixedOutcome.ok).toBe(false);
    if (fixedOutcome.ok) return;
    expect(fixedOutcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "candidates[0].directionTitle" }),
    ]));
  });
});
