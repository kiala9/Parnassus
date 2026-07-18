/**
 * OracleAgent — market / ranking intelligence.
 * Independent of chapter pipeline; invokes LLM with structured report contract.
 */
import {
  OracleReportSchema,
  type AgentName,
  type OracleInput,
  type OracleReport,
} from '@muses/writing-contracts'
import type { AgentContext } from '@muses/writing-core'
import { BaseAgent } from './base.js'

export type { OracleInput, OracleReport }
export type OracleOutput = OracleReport

function extractJsonFence(text: string): string | null {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  return m?.[1]?.trim() ?? null
}

function tryParseReport(raw: string, input: OracleInput, runMeta: OracleReport['runMeta']): OracleReport | null {
  const candidates = [extractJsonFence(raw), raw.trim()].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  )
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c) as unknown
      const base = typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>) : {}
      const withDefaults = {
        id: `oracle-${Date.now()}`,
        generatedAt: new Date().toISOString(),
        recommendations: ['继续验证榜单来源后再定题'],
        trends: ['待补充趋势一', '待补充趋势二', '待补充趋势三'],
        headline: 'Oracle 报告',
        ...base,
        agent: 'oracle' as const,
        input,
        runMeta,
      }
      return OracleReportSchema.parse(withDefaults)
    } catch {
      // try next
    }
  }
  return null
}

export class OracleAgent extends BaseAgent<OracleInput, OracleOutput> {
  override readonly name: AgentName = 'oracle'

  protected override get streamsText(): boolean {
    return true
  }

  /** Public for OracleRunner (desktop) without going through full BaseAgent invoke. */
  formatUserMessage(input: OracleInput): string {
    return this.buildUserMessage(input, {} as AgentContext)
  }

  protected override buildUserMessage(input: OracleInput, _ctx: AgentContext): string {
    const lines = [
      '# Oracle 市场扫榜请求',
      '',
      `## 查询`,
      input.query,
      '',
      `## 结构化字段`,
      `- platform: ${input.platform}`,
      `- genre: ${input.genre ?? 'unspecified'}`,
      `- board: ${input.board}`,
      `- timeWindow: ${input.timeWindow}`,
      `- intent: ${input.intent}`,
      `- bookId: ${input.bookId ?? 'none'}`,
      `- language: ${input.language}`,
      '',
      '请输出一份 OracleReport JSON（可用 ```json 围栏）。',
      '要求：headline ≤120 字；trends 3–7 条；每个 source 有 id；',
      '标题命中若有 rank 必须 sourceIds 引用有效 source。',
      '若未真实联网检索，runMeta.researchMode 用 offline，并在正文标明「知识库推断 · 未联网」。',
      'runMeta.agentCount / usedServerTools 必须反映实际响应，不要编造未使用的工具。',
    ]
    return lines.join('\n')
  }

  /**
   * Parse model text into OracleReport. Callers inject actual runMeta
   * (agentCount / usedServerTools / researchMode) from the transport layer.
   */
  parseReport(
    raw: string,
    input: OracleInput,
    runMeta: OracleReport['runMeta'],
  ): OracleReport {
    const parsed = tryParseReport(raw, input, runMeta)
    if (parsed) return parsed

    // Offline synthetic report from prose — never invent ranks without sources.
    return OracleReportSchema.parse({
      id: `oracle-${Date.now()}`,
      generatedAt: new Date().toISOString(),
      agent: 'oracle',
      input,
      headline: (raw.slice(0, 80).replace(/\s+/g, ' ') || 'Oracle 报告（未结构化）').slice(0, 120),
      trends: [
        '模型未返回可校验 JSON，以下为降级摘要',
        '请检查 xAI research rail 与 server tools',
        '可重试 /oracle 并确认联网权限',
      ],
      titles: [],
      opportunities: [],
      risks: ['输出未通过结构化校验'],
      recommendations: ['重试 Oracle 或切换 xAI API-key research 路径'],
      openers: [],
      sources: [],
      runMeta: {
        ...runMeta,
        researchMode: runMeta.researchMode === 'live' ? 'partial' : runMeta.researchMode,
      },
      narrative: raw,
    })
  }

  protected override parseResponse(
    raw: string,
    input: OracleInput,
    _ctx: AgentContext,
  ): OracleOutput {
    return this.parseReport(raw, input, {
      provider: 'unknown',
      model: 'unknown',
      authMode: 'unknown',
      researchMode: 'offline',
      usedServerTools: [],
    })
  }
}
