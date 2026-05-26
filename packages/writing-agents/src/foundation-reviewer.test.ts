import { describe, expect, it, vi } from 'vitest'
import type {
  AgentContext,
  EventBus,
  InstrumentedLLMClient,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from '@muses/writing-core'
import { MockAgentRuntime } from '@muses/writing-core'
import {
  FoundationReviewerAgent,
  parseReviewResult,
  originalDimensions,
  derivativeDimensions,
} from './foundation-reviewer'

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
  it("forwards ctx.signal to subagent.spawn", async () => {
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
      subagent: { spawn: vi.fn() },
      runtime,
      llm: {} as InstrumentedLLMClient,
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
    expect(observedSignal).toBe(controller.signal)
  })
})
