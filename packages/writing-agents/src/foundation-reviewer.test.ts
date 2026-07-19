import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentContext,
  EventBus,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  ToolCall,
  FieldCoverage,
  ToolTrace,
} from '@muses/writing-core'
import { BIBLE_FIELDS, MockAgentRuntime } from '@muses/writing-core'
import { serializeVolumeMapDocument } from '@muses/writing-formats'
import {
  FoundationReviewerAgent,
  foundationCoverageValidator,
  parseReviewResult,
  originalDimensions,
  derivativeDimensions,
} from './foundation-reviewer'

const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)

afterEach(() => {
  warnSpy.mockClear()
})

afterAll(() => {
  warnSpy.mockRestore()
})

describe('parseReviewResult', () => {
  const dims = originalDimensions('zh')

  it('parses 5-dimension Chinese review with overall', () => {
    const raw = `=== DIMENSION: 1 ===
分数：85
意见：核心冲突清晰，主角与反派目标天然对立。

=== DIMENSION: 2 ===
分数：72
意见：开篇 3 章信息量稍多，建议精简世界观说明。

=== DIMENSION: 3 ===
分数：90
意见：世界一致性很强。

=== DIMENSION: 4 ===
分数：65
意见：副角声音区分度可提升。

=== DIMENSION: 5 ===
分数：80
意见：节奏可行。

=== OVERALL ===
总分：78
通过：否
总评：核心冲突与世界一致性突出，但角色区分度与开篇节奏需打磨。`
    const result = parseReviewResult(raw, dims)
    expect(result.dimensions).toHaveLength(5)
    expect(result.dimensions[0]!.score).toBe(85)
    expect(result.dimensions[1]!.score).toBe(72)
    expect(result.dimensions[2]!.score).toBe(90)
    expect(result.dimensions[3]!.score).toBe(65)
    expect(result.dimensions[4]!.score).toBe(80)
    expect(result.totalScore).toBe(Math.round((85 + 72 + 90 + 65 + 80) / 5))
    expect(result.passed).toBe(false) // dim 4 (65) above floor but total 78 < 80
    expect(result.overallFeedback).toContain('核心冲突与世界一致性突出')
  })

  it('passed = false when any dim < DIMENSION_FLOOR (60) even if total >= 80', () => {
    const raw = `=== DIMENSION: 1 ===
分数：95
意见：A

=== DIMENSION: 2 ===
分数：95
意见：B

=== DIMENSION: 3 ===
分数：95
意见：C

=== DIMENSION: 4 ===
分数：55
意见：D

=== DIMENSION: 5 ===
分数：95
意见：E

=== OVERALL ===
总分：87
通过：否
总评：四维高分但角色区分度低于及格线。`
    const result = parseReviewResult(raw, dims)
    expect(result.totalScore).toBe(87)
    expect(result.passed).toBe(false)
  })

  it('passed = true when total >= 80 AND all dims >= 60', () => {
    const raw = `=== DIMENSION: 1 ===
分数：85
意见：A

=== DIMENSION: 2 ===
分数：82
意见：B

=== DIMENSION: 3 ===
分数：80
意见：C

=== DIMENSION: 4 ===
分数：80
意见：D

=== DIMENSION: 5 ===
分数：83
意见：E

=== OVERALL ===
总分：82
通过：是
总评：全维度过线，可以开写。`
    const result = parseReviewResult(raw, dims)
    expect(result.passed).toBe(true)
  })

  it('graceful parse failure: missing dim falls back to score 50 + "(parse failed)"', () => {
    const raw = `=== DIMENSION: 1 ===
分数：85
意见：good

=== OVERALL ===
总评：mostly skipped`
    const result = parseReviewResult(raw, dims)
    expect(result.dimensions[0]!.score).toBe(85)
    expect(result.dimensions[1]!.score).toBe(50)
    expect(result.dimensions[1]!.feedback).toBe('(parse failed)')
  })

  it('original vs derivative dimensions differ', () => {
    expect(originalDimensions('zh')).not.toEqual(derivativeDimensions('zh', 'fanfic'))
    expect(originalDimensions('en')).not.toEqual(derivativeDimensions('en', 'series'))
  })
})

describe("FoundationReviewerAgent — signal threading (P3-2-1.5)", () => {
  it("threads ctx.signal into the runtime request", async () => {
    let observedSignal: AbortSignal | undefined
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      observedSignal = req.signal
      return {
        content: [
          "=== DIMENSION: 1 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 2 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 3 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 4 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 5 ===",
          "分数：85",
          "意见：ok",
          "=== OVERALL ===",
          "总分：83",
          "通过：是",
          "总评：ok",
        ].join("\n"),
        sessionId: "s1",
      }
    })
    const runtime = new MockAgentRuntime().setDefault(responder)
    const agent = new FoundationReviewerAgent({ language: "zh" })
    const controller = new AbortController()
    const ctx = {
      runtime,
      bus: {} as EventBus,
      bookId: "bk1",
      chapter: 0,
      stage: "writing",
      route: {
        matched: true,
        provider: "test",
        model: "legacy-no-tools",
        temperature: 0,
        retries: { on: "never" },
      },
      signal: controller.signal,
    } as unknown as AgentContext
    await agent.invoke(
      {
        foundation: {
          storyFrame: "sf",
          volumeMap: "vm",
          roles: "r",
          bookRules: "br",
          pendingHooks: "h",
        },
        mode: "original",
      },
      ctx,
    )
    expect(responder).toHaveBeenCalled()
    expect(observedSignal).toBeDefined()
    expect(observedSignal?.aborted).toBe(false)
    controller.abort()
    expect(observedSignal?.aborted).toBe(true)
  })
})

describe("FoundationReviewerAgent — structured excerpt truncation", () => {
  it("preserves all sentinel volume objectives, key results, irreversible events, and pacing principles", async () => {
    let observedUserMessage = ""
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      observedUserMessage = req.messages.find((message) => message.role === "user")?.content ?? ""
      return {
        content: [
          "=== DIMENSION: 1 ===", "分数：85", "意见：ok",
          "=== DIMENSION: 2 ===", "分数：80", "意见：ok",
          "=== DIMENSION: 3 ===", "分数：80", "意见：ok",
          "=== DIMENSION: 4 ===", "分数：85", "意见：ok",
          "=== DIMENSION: 5 ===", "分数：85", "意见：ok",
          "=== OVERALL ===", "总分：83", "通过：是", "总评：ok",
        ].join("\n"),
        sessionId: "s-sentinel",
      }
    })
    const fill = (label: string, length: number) => `${label}：${"铺".repeat(length)}`
    const volumeMap = serializeVolumeMapDocument({
      volumes: Array.from({ length: 5 }, (_, index) => ({
        id: `V${String(index + 1).padStart(3, "0")}`,
        title: `第${index + 1}卷`,
        theme: fill(`主题${index + 1}`, 100),
        emotionalArc: fill(`情绪${index + 1}`, 100),
        objective: fill(`目标${index + 1}`, 100),
        keyResults: [1, 2, 3].map((item) => fill(`KR${index + 1}-${item}`, 80)),
        bridgePromise: fill(`桥接${index + 1}`, 100),
        irreversibleEvent: fill(`不可逆${index + 1}`, 100),
      })),
      pacingPrinciples: [1, 2, 3, 4, 5, 6].map((item) => fill(`节奏${item}`, 40)),
    })
    expect(volumeMap.length).toBeGreaterThan(3000)

    await new FoundationReviewerAgent({ language: "zh" }).invoke(
      {
        foundation: {
          storyFrame: "世界设定",
          volumeMap,
          roles: "角色",
          bookRules: "规则",
          pendingHooks: "伏笔",
        },
        mode: "original",
      },
      {
        runtime: new MockAgentRuntime().setDefault(responder),
        bus: {} as EventBus,
        bookId: "bk1",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "legacy-no-tools",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    for (const volume of [1, 2, 3, 4, 5]) {
      expect(observedUserMessage).toContain(`id: V${String(volume).padStart(3, "0")}`)
      expect(observedUserMessage).toContain(`目标${volume}：`)
      expect(observedUserMessage).toContain(`KR${volume}-3：`)
      expect(observedUserMessage).toContain(`不可逆${volume}：`)
    }
    for (const principle of [1, 2, 3, 4, 5, 6]) {
      expect(observedUserMessage).toContain(`节奏${principle}：`)
    }
    expect(observedUserMessage).toContain("---PACING_PRINCIPLES---")
    expect(observedUserMessage).toContain("[...此处省略约")
  })

  it("preserves every volume header, OKR, irreversible event, and pacing rules when volumeMap is over budget", async () => {
    let observedUserMessage = ""
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      observedUserMessage = req.messages.find((message) => message.role === "user")?.content ?? ""
      return {
        content: [
          "=== DIMENSION: 1 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 2 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 3 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 4 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 5 ===",
          "分数：85",
          "意见：ok",
          "=== OVERALL ===",
          "总分：83",
          "通过：是",
          "总评：ok",
        ].join("\n"),
        sessionId: "s1",
      }
    })
    const runtime = new MockAgentRuntime().setDefault(responder)
    const agent = new FoundationReviewerAgent({ language: "zh" })
    const longDetail = (volume: number) =>
      Array.from({ length: 12 }, (_, i) => `第${volume}卷内部推进细节${i + 1}：`.padEnd(48, "铺")).join("\n")
    const volumeMap = [
      ...Array.from({ length: 5 }, (_, i) => {
        const volume = i + 1
        return [
          `## 第${volume}卷 标题${volume}`,
          `Objective: 第${volume}卷核心目标必须保留`,
          `Key Results: KR${volume}-1 / KR${volume}-2 / KR${volume}-3`,
          longDetail(volume),
          `卷尾不可逆事件：第${volume}卷不可逆转折必须保留`,
        ].join("\n")
      }),
      "## 节奏规则",
      "每卷开端必须给出强钩子，中段升级冲突，结尾产生不可逆变化。",
    ].join("\n\n")
    expect(volumeMap.length).toBeGreaterThan(3000)

    await agent.invoke(
      {
        foundation: {
          storyFrame: "世界设定",
          volumeMap,
          roles: "角色",
          bookRules: "规则",
          pendingHooks: "伏笔",
        },
        mode: "original",
      },
      {
        runtime,
        bus: {} as EventBus,
        bookId: "bk1",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "legacy-no-tools",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    for (const volume of [1, 2, 3, 4, 5]) {
      expect(observedUserMessage).toContain(`## 第${volume}卷 标题${volume}`)
      expect(observedUserMessage).toContain(`Objective: 第${volume}卷核心目标必须保留`)
      expect(observedUserMessage).toContain(`Key Results: KR${volume}-1`)
      expect(observedUserMessage).toContain(`卷尾不可逆事件：第${volume}卷不可逆转折必须保留`)
    }
    expect(observedUserMessage).toContain("## 节奏规则")
    expect(observedUserMessage).toContain("每卷开端必须给出强钩子")
    expect(observedUserMessage).toContain("[...此处省略约")
  })

  it("preserves every role header and book rule key when those fields are over budget", async () => {
    let observedUserMessage = ""
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      observedUserMessage = req.messages.find((message) => message.role === "user")?.content ?? ""
      return {
        content: [
          "=== DIMENSION: 1 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 2 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 3 ===",
          "分数：80",
          "意见：ok",
          "=== DIMENSION: 4 ===",
          "分数：85",
          "意见：ok",
          "=== DIMENSION: 5 ===",
          "分数：85",
          "意见：ok",
          "=== OVERALL ===",
          "总分：83",
          "通过：是",
          "总评：ok",
        ].join("\n"),
        sessionId: "s1",
      }
    })
    const runtime = new MockAgentRuntime().setDefault(responder)
    const agent = new FoundationReviewerAgent({ language: "zh" })
    const roles = Array.from({ length: 6 }, (_, i) => {
      const role = i + 1
      return [
        `### 角色${role}`,
        `tier: 第${role}梯队`,
        `动机：${"复杂动机".repeat(45)}`,
        `人物弧线：${"成长转折".repeat(45)}`,
      ].join("\n")
    }).join("\n\n")
    const bookRules = Array.from(
      { length: 8 },
      (_, i) => `规则${i + 1}: ${"这条规则的具体约束不能整体吞掉。".repeat(20)}`,
    ).join("\n")
    expect(roles.length).toBeGreaterThan(1500)
    expect(bookRules.length).toBeGreaterThan(1500)

    await agent.invoke(
      {
        foundation: {
          storyFrame: "世界设定",
          volumeMap: "卷纲",
          roles,
          bookRules,
          pendingHooks: "伏笔",
        },
        mode: "original",
      },
      {
        runtime,
        bus: {} as EventBus,
        bookId: "bk1",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "legacy-no-tools",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    for (const role of [1, 2, 3, 4, 5, 6]) {
      expect(observedUserMessage).toContain(`### 角色${role}`)
      expect(observedUserMessage).toContain(`tier: 第${role}梯队`)
    }
    for (const rule of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(observedUserMessage).toContain(`规则${rule}:`)
    }
    expect(observedUserMessage).toContain("[...此处省略约")
  })
})

describe("FoundationReviewerAgent — progressive disclosure via read tools", () => {
  it("reads all 5 sections via tools and scores without silent truncation", async () => {
    const fieldsRead: string[] = []
    const requests: AgentRuntimeRequest[] = []
    const longDetail = (volume: number) =>
      Array.from({ length: 12 }, (_, i) => `第${volume}卷推进${i + 1}：${"铺".repeat(48)}`).join("\n")
    const volumeMap = [
      ...Array.from({ length: 5 }, (_, i) => {
        const volume = i + 1
        return [
          `## 第${volume}卷 标题${volume}`,
          `Objective: 第${volume}卷核心目标`,
          `Key Results: KR${volume}-1 / KR${volume}-2`,
          longDetail(volume),
          `卷尾不可逆事件：第${volume}卷不可逆事件`,
        ].join("\n")
      }),
      "## 节奏规则",
      "每卷结尾必须产生不可逆变化。",
    ].join("\n\n")
    expect(volumeMap.length).toBeGreaterThan(3000)
    let round = 0
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      requests.push(req)
      if (round < BIBLE_FIELDS.length) {
        const field = BIBLE_FIELDS[round]!
        fieldsRead.push(field)
        round += 1
        return {
          content: "",
          sessionId: "s1",
          toolCalls: [readSectionCall(`call-${round}`, field)],
        }
      }
      return {
        content: [
          "=== DIMENSION: 1 ===",
          "分数：85",
          "意见：核心冲突清晰。",
          "=== DIMENSION: 2 ===",
          "分数：84",
          "意见：开篇节奏足够。",
          "=== DIMENSION: 3 ===",
          "分数：86",
          "意见：世界一致性良好。",
          "=== DIMENSION: 4 ===",
          "分数：83",
          "意见：角色可区分。",
          "=== DIMENSION: 5 ===",
          "分数：88",
          "意见：已看到第5卷不可逆事件，不存在后半缺失。",
          "=== OVERALL ===",
          "总分：85",
          "通过：是",
          "总评：五卷结构完整。",
        ].join("\n"),
        sessionId: "s1",
      }
    })
    const runtime = new MockAgentRuntime().setDefault(responder)
    const agent = new FoundationReviewerAgent({ language: "zh" })

    const result = await agent.invoke(
      {
        foundation: {
          storyFrame: "世界设定完整。",
          volumeMap,
          roles: "### 林述\n主角。",
          bookRules: "推理规则: 线索公平。",
          pendingHooks: "- 匿名短信",
        },
        mode: "original",
      },
      {
        runtime,
        bus: {} as EventBus,
        bookId: "bk1",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "m",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    expect(result.passed).toBe(true)
    expect(fieldsRead).toEqual([...BIBLE_FIELDS])
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(["read_section"])
    expect(requests.at(-1)?.messages.map((message) => message.content).join("\n")).toContain(
      "卷尾不可逆事件：第5卷不可逆事件",
    )
    expect(requests.at(-1)?.messages.map((message) => message.content).join("\n")).toContain(
      "[tool read_section result]",
    )
  })

  it("nudges the reviewer if it tries to score without reading all fields", async () => {
    const fieldsRead: string[] = []
    const requests: AgentRuntimeRequest[] = []
    let round = 0
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      requests.push(req)
      round += 1
      if (round === 1) {
        return {
          content: reviewText(70, "看起来不错，但这是摘要判断。"),
          sessionId: "s1",
        }
      }
      if (round <= BIBLE_FIELDS.length + 1) {
        const field = BIBLE_FIELDS[round - 2]!
        fieldsRead.push(field)
        return {
          content: "",
          sessionId: "s1",
          toolCalls: [readSectionCall(`coverage-${round}`, field)],
        }
      }
      return {
        content: reviewText(85, "已读取全部 section 后评分。"),
        sessionId: "s1",
      }
    })
    const runtime = new MockAgentRuntime().setDefault(responder)
    const agent = new FoundationReviewerAgent({ language: "zh" })

    const result = await agent.invoke(
      {
        foundation: {
          storyFrame: "世界设定完整。",
          volumeMap: "## 第1卷 开端\nObjective: 建立悬念",
          roles: "### 林述\n主角。",
          bookRules: "推理规则: 线索公平。",
          pendingHooks: "- 匿名短信",
        },
        mode: "original",
      },
      {
        runtime,
        bus: {} as EventBus,
        bookId: "bk1",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "m",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    expect(round).toBeGreaterThan(1)
    expect(fieldsRead).toEqual([...BIBLE_FIELDS])
    expect(requests[1]?.messages.at(-1)?.content).toContain("你还没有读取以下 section")
    expect(result.passed).toBe(true)
    expect(result.dimensions).toHaveLength(5)
  })
})

describe('foundationCoverageValidator — coverage completeness', () => {
  // RED PINS (deepreviewer-tori review 2026-06-15, PD Phase 1).
  // The validator currently gates ONLY on `coverage.charsRead === 0`
  // (foundation-reviewer.ts ~518) and ignores `complete` / `totalChars`. So a
  // 30,000-char volumeMap read for one 4000-char page (complete=false, 13%)
  // PASSES validation — relocating the inkos silent-truncation disaster from
  // "slice at 8000 chars" to "model reads page 1 and stops". These tests pin
  // the contract; they turn GREEN once the validator requires coverage.complete
  // for required fields. NOTE: gate on `complete`, not charsRead/totalChars —
  // charsRead is corruptible by overlapping re-reads (can exceed totalChars),
  // while `complete` (cursorEnd >= section.length) is range-accurate.

  function coverageOf(charsRead: number, totalChars: number, complete: boolean): FieldCoverage {
    return {
      charsRead,
      totalChars,
      pagesRead: 1,
      totalPages: complete ? 1 : 2,
      complete,
    }
  }

  function traceWith(
    cov: Partial<Record<(typeof BIBLE_FIELDS)[number], FieldCoverage>>,
  ): ToolTrace {
    return {
      rounds: [],
      reads: [],
      coverage: cov,
      cumulativeCharsRead: Object.values(cov).reduce(
        (sum, c) => sum + (c?.charsRead ?? 0),
        0,
      ),
      errors: [],
      validations: [],
    }
  }

  it('RED: does not pass when a required section was only partially read (page 1 of a 30k section)', () => {
    const trace = traceWith({
      storyFrame: coverageOf(200, 200, true),
      volumeMap: coverageOf(4000, 30_000, false), // only page 1 of a large section
      roles: coverageOf(120, 120, true),
      bookRules: coverageOf(80, 80, true),
      pendingHooks: coverageOf(60, 60, true),
    })

    const result = foundationCoverageValidator(
      '=== DIMENSION: 1 ===\n分数：85\n意见：基于已读内容评分。',
      trace,
    )

    // Must NOT accept a 5-dimension score built on a partially-read required
    // section — that is the exact silent-truncation failure mode this feature
    // is supposed to eliminate.
    expect(result.status).not.toBe('pass')
  })

  it('passes only when every required section was read to completion', () => {
    const trace = traceWith({
      storyFrame: coverageOf(200, 200, true),
      volumeMap: coverageOf(30_000, 30_000, true),
      roles: coverageOf(120, 120, true),
      bookRules: coverageOf(80, 80, true),
      pendingHooks: coverageOf(60, 60, true),
    })

    const result = foundationCoverageValidator('review', trace)

    expect(result.status).toBe('pass')
  })

  it('nudges (does not pass) when a required section was never read at all', () => {
    const trace = traceWith({
      storyFrame: coverageOf(200, 200, true),
      // volumeMap omitted entirely — never read
      roles: coverageOf(120, 120, true),
      bookRules: coverageOf(80, 80, true),
      pendingHooks: coverageOf(60, 60, true),
    })

    const result = foundationCoverageValidator('review', trace)

    expect(result.status).toBe('nudge')
  })
})

function readSectionCall(id: string, field: string): ToolCall {
  return {
    id,
    name: "read_section",
    arguments: { field },
  } as ToolCall
}

/** Minimal V2 ArchitectOutput for projection / reviewer wiring tests. */
function v2FoundationFromCodex() {
  const codexEntries = [
    {
      id: "codex:character:shen",
      kind: "character" as const,
      name: "沈砚",
      description: "长人物描述".repeat(500),
      data: {
        role: "protagonist" as const,
        contrastDetail: "外冷内执",
        motivation: { surface: "求安稳", hidden: "查清灭门" },
        weaknesses: ["护短"],
        blindSpots: ["不信权贵"],
        quirkAllowlist: ["咬唇"],
        signatureTics: ["轻叩"],
        voice: { sentenceLength: "short" as const },
        growthArc: {
          initialFlaw: "逃避",
          currentStage: "denial",
          milestoneChapters: [] as number[],
        },
        behavioralConstraints: ["不滥杀无辜", "不跪权贵"],
        knownInfo: [] as string[],
        unknownInfo: [] as string[],
      },
    },
    {
      id: "codex:character:wang",
      kind: "character" as const,
      name: "王长老",
      data: {
        role: "antagonist" as const,
        contrastDetail: "慈面蛇心",
        motivation: { surface: "护宗", hidden: "灭口" },
        weaknesses: ["执念"],
        blindSpots: ["轻视凡人"],
        quirkAllowlist: ["抚须"],
        signatureTics: ["冷笑"],
        voice: { sentenceLength: "long" as const },
        growthArc: {
          initialFlaw: "伪善",
          currentStage: "denial",
          milestoneChapters: [] as number[],
        },
        behavioralConstraints: ["当众不破功"],
        knownInfo: [] as string[],
        unknownInfo: [] as string[],
      },
    },
    {
      id: "codex:world_rule:tiandao",
      kind: "world_rule" as const,
      name: "天道因果",
      data: {
        ruleType: "general" as const,
        scope: "universal" as const,
        constraints: ["杀人必留因果债", "灵根不可移植"],
      },
    },
    {
      id: "codex:cheat:panel",
      kind: "cheat" as const,
      name: "残缺面板",
      data: {
        cheatType: "system" as const,
        maxLevel: 9,
        abilities: ["鉴物"],
        usageConstraints: ["每日三次"],
      },
    },
    {
      id: "codex:glossary:lingshi",
      kind: "glossary" as const,
      name: "灵石",
      data: {
        fields: { 定义: "通用货币", 品级: "下品/中品/上品" },
      },
    },
    {
      id: "codex:secret:fire",
      kind: "secret" as const,
      name: "灭门真凶",
      data: {
        text: "真凶是王长老",
        secretKind: "culprit" as const,
        status: "hidden" as const,
        authorApproved: false,
        clues: [] as string[],
      },
    },
  ]
  const storyFrameDocument = {
    schemaVersion: 2 as const,
    cards: [
      {
        id: "theme_tone" as const,
        theme: "成长",
        tone: "冷峻",
        emotionalPromise: "破局",
        protagonistDirection: "直面",
      },
      {
        id: "conflict_stakes" as const,
        coreConflict: "灭门",
        stakes: "身家",
        protagonistEntryId: "codex:character:shen",
        opponentEntryIds: ["codex:character:wang", "codex:character:li"],
      },
      {
        id: "stage_layers" as const,
        frontstage: "江湖",
        backstage: "朝堂",
      },
      {
        id: "ending_objective" as const,
        finalImage: "雪",
        objective: "真相",
      },
    ],
  }
  return {
    foundationVersion: 2 as const,
    storyFrame: "sf-v2",
    volumeMap: "vm-v2",
    pendingHooks: "hooks-v2",
    codexEntries,
    storyFrameDocument,
    draft: {
      schemaVersion: 2 as const,
      story_frame: "sf-v2",
      volume_map: "vm-v2",
      codex_entries: codexEntries,
      pending_hooks: "hooks-v2",
    },
    rawResponse: "raw-v2",
  }
}

describe("FoundationReviewerAgent — V2 codex projections", () => {
  it("non-tool path: projects character/world_rule/constraints into user message (no empty roles/bookRules)", async () => {
    let observedUserMessage = ""
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      observedUserMessage = req.messages.find((m) => m.role === "user")?.content ?? ""
      return { content: reviewText(85, "ok"), sessionId: "s-v2-nontool" }
    })
    const foundation = v2FoundationFromCodex()

    await new FoundationReviewerAgent({ language: "zh" }).invoke(
      { foundation, mode: "original" },
      {
        runtime: new MockAgentRuntime().setDefault(responder),
        bus: {} as EventBus,
        bookId: "bk-v2",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "legacy-no-tools",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    // character projection — seven layers visible
    expect(observedUserMessage).toContain("沈砚")
    expect(observedUserMessage).toContain("王长老")
    expect(observedUserMessage).toContain("### 沈砚")
    expect(observedUserMessage).toContain("### 王长老")
    expect(observedUserMessage).toContain("behavioralConstraints")
    expect(observedUserMessage).toContain("不滥杀无辜")
    expect(observedUserMessage).toContain("contrastDetail")
    expect(observedUserMessage).toContain("voice:")
    expect(observedUserMessage).toContain("sentenceLength=short")
    expect(observedUserMessage).toContain("weaknesses:")
    expect(observedUserMessage).toContain("护短")
    expect(observedUserMessage).toContain("growthArc:")
    expect(observedUserMessage).toContain("initialFlaw=逃避")
    // non-character kinds projected into book rules / context
    expect(observedUserMessage).toContain("天道因果")
    expect(observedUserMessage).toContain("杀人必留因果债")
    expect(observedUserMessage).toContain("残缺面板")
    expect(observedUserMessage).toContain("鉴物")
    expect(observedUserMessage).toContain("灵石")
    expect(observedUserMessage).toContain("通用货币")
    expect(observedUserMessage).toContain("灭门真凶")
    expect(observedUserMessage).toContain("authorApproved=false")
    // must not ship empty stand-ins
    expect(observedUserMessage).not.toMatch(/## 角色\n\s*\n/)
    expect(observedUserMessage).not.toMatch(/## 规则\n\s*\n/)
    expect(observedUserMessage).not.toContain("(no characters in codex_entries)")
    // V2 has no raw roles/bookRules fields on foundation — projection only
    expect("roles" in foundation).toBe(false)
    expect("bookRules" in foundation).toBe(false)
  })

  it("read-tool path: read_section(roles/bookRules) returns codex projections", async () => {
    const toolResults: string[] = []
    const requests: AgentRuntimeRequest[] = []
    let round = 0
    const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      requests.push(req)
      // Capture any tool result messages from prior rounds
      for (const msg of req.messages) {
        if (
          typeof msg.content === "string" &&
          msg.content.includes("[tool read_section result]")
        ) {
          toolResults.push(msg.content)
        }
      }
      if (round < BIBLE_FIELDS.length) {
        const field = BIBLE_FIELDS[round]!
        round += 1
        return {
          content: "",
          sessionId: "s-v2-tools",
          toolCalls: [readSectionCall(`v2-${round}`, field)],
        }
      }
      return { content: reviewText(85, "投影可读"), sessionId: "s-v2-tools" }
    })
    const foundation = v2FoundationFromCodex()

    const result = await new FoundationReviewerAgent({ language: "zh" }).invoke(
      { foundation, mode: "original" },
      {
        runtime: new MockAgentRuntime().setDefault(responder),
        bus: {} as EventBus,
        bookId: "bk-v2",
        chapter: 0,
        stage: "writing",
        route: {
          matched: true,
          provider: "test",
          model: "gpt-test-with-tools",
          temperature: 0,
          retries: { on: "never" },
        },
      } as unknown as AgentContext,
    )

    expect(result.passed).toBe(true)
    expect(requests[0]?.tools?.map((t) => t.name)).toEqual(["read_section"])
    const joined = toolResults.join("\n")
    // roles projection via read_section — seven layers
    expect(joined).toContain("沈砚")
    expect(joined).toContain("behavioralConstraints")
    expect(joined).toContain("不滥杀无辜")
    expect(joined).toContain("voice:")
    expect(joined).toContain("sentenceLength=short")
    expect(joined).toContain("weaknesses:")
    expect(joined).toContain("growthArc:")
    expect(joined).toContain("initialFlaw=逃避")
    // bookRules projection — all non-character kinds
    expect(joined).toContain("天道因果")
    expect(joined).toContain("杀人必留因果债")
    expect(joined).toContain("残缺面板")
    expect(joined).toContain("灵石")
    expect(joined).toContain("灭门真凶")
    expect(joined).toContain("authorApproved=false")
    expect(joined).not.toContain("(no characters in codex_entries)")
    expect(joined).not.toContain("(no world_rule entries)")
  })
})

function reviewText(score: number, feedback: string): string {
  return [
    "=== DIMENSION: 1 ===",
    `分数：${score}`,
    `意见：${feedback}`,
    "=== DIMENSION: 2 ===",
    `分数：${score}`,
    `意见：${feedback}`,
    "=== DIMENSION: 3 ===",
    `分数：${score}`,
    `意见：${feedback}`,
    "=== DIMENSION: 4 ===",
    `分数：${score}`,
    `意见：${feedback}`,
    "=== DIMENSION: 5 ===",
    `分数：${score}`,
    `意见：${feedback}`,
    "=== OVERALL ===",
    `总分：${score}`,
    `通过：${score >= 80 ? "是" : "否"}`,
    `总评：${feedback}`,
  ].join("\n")
}
