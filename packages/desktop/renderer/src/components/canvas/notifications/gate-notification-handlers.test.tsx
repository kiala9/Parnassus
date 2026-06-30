import { describe, it, expect, vi } from 'vitest'
import {
  reviseGateHandler,
  continuityGateHandler,
  storyConflictHandler,
} from './gate-notification-handlers'

describe('gate-notification-handlers', () => {
  it('revise-gate describe carries tone alert + 章号 + block count', () => {
    const c = reviseGateHandler.describe({ runId: 'r1', chapter: 3, blockCount: 2 })
    expect(c.tone).toBe('alert')
    expect(c.title).toContain('第3章')
    expect(c.description).toContain('2 硬伤')
  })

  it('revise-gate primary action calls requestOpenRunReview(runId, "revise") with opens:surface', () => {
    const spy = vi.fn()
    const actions = reviseGateHandler.actions(
      {
        id: 'revise-gate-r1',
        kind: 'revise-gate',
        createdAt: '',
        data: { runId: 'r1', chapter: 3, blockCount: 2 },
      },
      { requestOpenRunReview: spy }
    )
    const open = actions.find((a) => a.id === 'open')!
    expect(open.opens).toBe('surface')
    expect(open.label).toBe('查看审计') // spec §2.1 label lock
    open.onClick({} as any)
    expect(spy).toHaveBeenCalledWith('r1', 'revise')
  })

  it('continuity-gate describe carries tone warn + 章号 + pending count', () => {
    const c = continuityGateHandler.describe({ runId: 'r1', chapter: 4, pendingCount: 3 })
    expect(c.tone).toBe('warn')
    expect(c.title).toContain('第4章')
    expect(c.description).toContain('3 项等待')
  })

  it('continuity-gate primary action calls requestOpenRunReview(runId, "continuity") with opens:surface', () => {
    const spy = vi.fn()
    const actions = continuityGateHandler.actions(
      {
        id: 'continuity-gate-r1',
        kind: 'continuity-gate',
        createdAt: '',
        data: { runId: 'r1', chapter: 4, pendingCount: 3 },
      },
      { requestOpenRunReview: spy }
    )
    const open = actions.find((a) => a.id === 'open')!
    expect(open.opens).toBe('surface')
    expect(open.label).toBe('查看冲突') // spec §2.1 label lock
    open.onClick({} as any)
    expect(spy).toHaveBeenCalledWith('r1', 'continuity')
  })

  it('story-conflict describe carries tone info + 章号 + warning count', () => {
    const c = storyConflictHandler.describe({ runId: 'r1', chapter: 5, warningCount: 1 })
    expect(c.tone).toBe('info')
    expect(c.title).toContain('第5章')
    expect(c.description).toContain('1 个警告')
  })

  it('story-conflict primary action calls requestOpenRunReview(runId, "story-conflict") with opens:surface', () => {
    const spy = vi.fn()
    const actions = storyConflictHandler.actions(
      {
        id: 'story-conflict-r1',
        kind: 'story-conflict',
        createdAt: '',
        data: { runId: 'r1', chapter: 5, warningCount: 1 },
      },
      { requestOpenRunReview: spy }
    )
    const open = actions.find((a) => a.id === 'open')!
    expect(open.opens).toBe('surface')
    expect(open.label).toBe('去审稿') // spec §2.1 label lock
    open.onClick({} as any)
    expect(spy).toHaveBeenCalledWith('r1', 'story-conflict')
  })
})
