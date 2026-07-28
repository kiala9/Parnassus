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
export interface OracleReportParseResult {
  readonly report: OracleReport
  readonly structured: boolean
}

export const ORACLE_STRUCTURED_VALIDATION_FAILURE =
  'model output failed OracleReport structured validation'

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
      '请输出 OracleReport 的模型字段 JSON（可用 ```json 围栏）。',
      '要求：headline ≤120 字；trends 3–7 条；每个 source 有 id；',
      '标题命中若有 rank 必须 sourceIds 引用有效 source。',
      'id / generatedAt / agent / input / runMeta 由运行时注入，不要输出。',
      '若未真实联网检索，在 narrative 标明「知识库推断 · 未联网」。',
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
    return this.parseReportResult(raw, input, runMeta).report
  }

  /**
   * Parse with an explicit quality signal so callers cannot accidentally
   * relabel a prose fallback as a successful live report.
   */
  parseReportResult(
    raw: string,
    input: OracleInput,
    runMeta: OracleReport['runMeta'],
  ): OracleReportParseResult {
    const parsed = tryParseReport(raw, input, runMeta)
    if (parsed) return { report: parsed, structured: true }

    const existingReason = runMeta.degradeReason?.trim()
    const degradeReason = existingReason
      ? `${existingReason}; ${ORACLE_STRUCTURED_VALIDATION_FAILURE}`
      : ORACLE_STRUCTURED_VALIDATION_FAILURE

    // Synthetic recovery artifact from prose — never present it as a finished report.
    const report = OracleReportSchema.parse({
      id: `oracle-${Date.now()}`,
      generatedAt: new Date().toISOString(),
      agent: 'oracle',
      input,
      headline: 'Oracle 报告整理失败',
      trends: [
        '模型输出未通过 OracleReport 结构化校验',
        '实际检索工具与来源已保留，不能视为完整报告',
        '确认 xAI OAuth 与 x_search 权限后可重新运行',
      ],
      titles: [],
      opportunities: [],
      risks: ['输出未通过结构化校验'],
      recommendations: ['确认 xAI OAuth 有效后重试 Oracle'],
      openers: [],
      sources: [],
      runMeta: {
        ...runMeta,
        researchMode: runMeta.researchMode === 'live' ? 'partial' : runMeta.researchMode,
        degraded: true,
        degradeReason,
      },
      narrative: raw,
    })
    return { report, structured: false }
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
