import { describe, expect, it } from "vitest";
import { runTool } from "../index.js";
import {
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
