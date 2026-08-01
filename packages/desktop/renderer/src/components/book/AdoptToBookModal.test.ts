import { describe, expect, it } from 'vitest'
import type {
  FoundationBriefV1,
  FoundationInterviewV1,
  Session,
} from '../../../../shared/session'
import { deriveBrief } from './AdoptToBookModal'

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    title: 'scratch',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt: '2026-07-30T00:00:00.000Z',
    updatedAt: '2026-07-30T00:00:00.000Z',
    messages: [],
    events: [],
    ...overrides,
  }
}

describe('AdoptToBookModal Foundation Brief handoff', () => {
  it('uses the complete confirmed FoundationBrief without the legacy 1500-character truncation', () => {
    const narrative = `${'长线机制。'.repeat(400)}END-MARKER`
    const brief: FoundationBriefV1 = {
      version: 1,
      createdAt: '2026-07-30T00:00:00.000Z',
      sourceSummary: '来源摘要',
      narrativeSummary: narrative,
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'custom',
        value: '神迹是一笔会向普通人追缴的债务',
        reason: '冲突能自然扩张',
      }],
      negativePreferences: ['太常规'],
      unresolved: ['emotional_promise'],
    }
    const foundationInterview = {
      confirmedBrief: brief,
    } as unknown as FoundationInterviewV1
    const derived = deriveBrief(session({ foundationInterview }))
    expect(derived.length).toBeGreaterThan(1500)
    expect(derived).toContain('END-MARKER')
    expect(derived).toContain('神迹是一笔会向普通人追缴的债务')
    expect(derived).toContain('太常规')
    expect(derived).toContain('emotional_promise')
  })

  it('keeps the legacy truncated chat fallback when no Brief exists', () => {
    const derived = deriveBrief(session({
      messages: [{
        id: 'user-1',
        role: 'user',
        content: 'x'.repeat(1800),
        createdAt: '2026-07-30T00:00:00.000Z',
      }],
    }))
    expect(derived.endsWith('...')).toBe(true)
    expect(derived.length).toBe(1503)
  })

  it('hands Fusion provenance to new-book and Bible drafting as explicit semantics', () => {
    const brief: FoundationBriefV1 = {
      version: 1,
      createdAt: '2026-07-30T00:00:00.000Z',
      sourceSummary: '来源摘要',
      narrativeSummary: '调查、破锚与夺名构成完整注销链。',
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'answered',
        value: '三轨注销：调查定位、破锚削弱、夺名终结',
        fusion: {
          generation: 2,
          sourceOptions: [{
            id: 'a',
            label: '执律审神',
            description: '调查神律并公开审判',
            consequence: '必须积累罪证',
          }, {
            id: 'c',
            label: '夺名删神',
            description: '夺走神名并改写记忆',
            consequence: '历史永久变化',
          }, {
            id: 'b',
            label: '断庙拔锚',
            description: '摧毁庙宇与血脉锚点',
            consequence: '冲突升级到城市格局',
          }],
          strategy: 'parallel',
          instruction: 'A 调查定位，C 负责终结，B 在中段破坏锚点',
        },
      }],
      negativePreferences: [],
      unresolved: [],
    }
    const foundationInterview = {
      confirmedBrief: brief,
    } as unknown as FoundationInterviewV1

    const derived = deriveBrief(session({ foundationInterview }))
    expect(derived).toContain('融合来源：A「执律审神」')
    expect(derived).toContain('→ B「夺名删神」')
    expect(derived).toContain('→ C「断庙拔锚」')
    expect(derived).toContain('融合关系：并行分工')
    expect(derived).toContain('融合说明：A 调查定位，C 负责终结，B 在中段破坏锚点')
    expect(derived).not.toContain('1+3')
  })

  it('hands supplemental questions and their complete decisions to Bible drafting', () => {
    const brief: FoundationBriefV1 = {
      version: 1,
      createdAt: '2026-08-02T00:00:00.000Z',
      sourceSummary: '来源摘要',
      narrativeSummary: '旧神权崩塌后，凡人开始接管裁决。',
      anchors: [],
      supplementalQuestions: [{
        id: 'supplemental-1',
        question: '神权崩塌后，凡人社会由谁接管裁决？',
        status: 'answered',
        value: '巡回公议庭：由各地凡人代表轮值审理神权遗案。长期代价：地方利益会持续侵蚀统一规则。',
        reason: '保留制度博弈，同时给后续卷留下地方冲突。',
      }],
      negativePreferences: [],
      unresolved: [],
    }
    const foundationInterview = {
      confirmedBrief: brief,
    } as unknown as FoundationInterviewV1

    const derived = deriveBrief(session({ foundationInterview }))
    expect(derived).toContain('## 补充追问')
    expect(derived).toContain('### 补充追问 09')
    expect(derived).toContain('问题：神权崩塌后，凡人社会由谁接管裁决？')
    expect(derived).toContain('选中决定：\n巡回公议庭：由各地凡人代表轮值审理神权遗案。长期代价：地方利益会持续侵蚀统一规则。')
    expect(derived).toContain('选择理由：保留制度博弈，同时给后续卷留下地方冲突。')
  })
})
