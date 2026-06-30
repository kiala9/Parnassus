import { describe, it, expect } from 'vitest'
import { buildStations } from './build-stations'

describe('buildStations', () => {
  // momo-required strict full-array contract: locks every station's
  // id/label/returnLabel/phases/jump/postProcess against the encoding the
  // drawer carried at extraction time (PipelineRunDrawer.tsx:124-170). A
  // verbatim toEqual prevents silent semantic drift in the shared module.
  it('idle: returns the canonical 7-station map verbatim', () => {
    expect(buildStations({ phase: 'idle' })).toEqual([
      {
        id: 'plan',
        label: '规划',
        phases: ['awaiting_plan', 'planning', 'awaiting_plan_review'],
        jump: 'planning',
      },
      {
        id: 'write',
        label: '写作',
        returnLabel: '修订',
        phases: [
          'awaiting_compose',
          'composing',
          'awaiting_write',
          'writing',
          'awaiting_review',
          'awaiting_revise',
          'revising',
        ],
        jump: 'writing',
      },
      { id: 'audit', label: '审计', phases: ['awaiting_audit', 'auditing'], jump: 'auditing' },
      {
        id: 'verdict',
        label: '审计结果',
        phases: ['awaiting_decisions', 'awaiting_continuity_acceptance'],
      },
      {
        id: 'extract',
        label: '抽取',
        phases: ['awaiting_extract', 'extracting'],
        jump: 'extracting',
        postProcess: true,
      },
      {
        id: 'reconcile',
        label: '对账',
        phases: ['awaiting_reconcile', 'reconciling'],
        jump: 'reconciling',
        postProcess: true,
      },
      { id: 'done', label: '完成', phases: ['applying', 'completed'] },
    ])
  })

  it('idle: write station has no returned flag (default forward path)', () => {
    const write = buildStations({ phase: 'idle' }).find((s) => s.id === 'write')!
    expect(write.returned).toBeUndefined()
    expect(write.jump).toBe('writing')
  })

  // The four reviseTouched triggers prove dynamic returned/jump behavior:
  // any one of them relabels 写作→修订 and redirects the jump to 'revising'.
  const reviseCases: Array<[string, { phase: string; costByPhase?: Record<string, number> }]> = [
    ['phase awaiting_revise', { phase: 'awaiting_revise' }],
    ['phase revising', { phase: 'revising' }],
    ['costByPhase.awaiting_revise', { phase: 'writing', costByPhase: { awaiting_revise: 0.01 } }],
    ['costByPhase.revising', { phase: 'writing', costByPhase: { revising: 0.02 } }],
  ]

  it.each(reviseCases)('reviseTouched via %s → write returned + jump revising', (_label, state) => {
    const write = buildStations(state).find((s) => s.id === 'write')!
    expect(write.returned).toBe(true)
    expect(write.jump).toBe('revising')
  })
})
