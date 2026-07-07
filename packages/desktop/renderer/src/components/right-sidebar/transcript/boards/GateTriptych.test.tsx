// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { GateTriptych, triptychCells } from './GateTriptych'
import type { BoardsView } from './boards-view'

afterEach(cleanup)

const view = (over: Partial<BoardsView['review']> = {}): BoardsView =>
  ({
    runId: 'r1',
    review: { blocks: [], audits: [], ...over },
    prose: { attempts: [] },
  }) as unknown as BoardsView

const gateState = (over: Record<string, unknown> = {}) =>
  ({
    runId: 'r1',
    status: 'running',
    phase: 'awaiting_decisions',
    chapter: 21,
    reviseGate: null,
    continuityGate: null,
    storyConflictWarnings: [],
    storyConflictDecisions: [],
    ...over,
  }) as unknown as Parameters<typeof triptychCells>[1]

describe('triptychCells', () => {
  it('continuity cell counts pending items and blocks', () => {
    const cells = triptychCells(
      view(),
      gateState({ continuityGate: { runId: 'r1', chapter: 21, phase: 'x', pending: [{}, {}] } }),
      true,
    )
    const c = cells.find((x) => x.key === 'continuity')!
    expect(c.value).toBe('2')
    expect(c.tone).toBe('blocked')
    expect(c.enabled).toBe(true)
  })

  it('critic cell shows gate score and 待裁决 when a revise gate is pending', () => {
    const cells = triptychCells(
      view(),
      gateState({ reviseGate: { auditReport: { overallScore: 79 } } }),
      true,
    )
    const c = cells.find((x) => x.key === 'critic')!
    expect(c.value).toBe('79')
    expect(c.sub).toBe('待裁决')
    expect(c.enabled).toBe(true)
  })

  it('critic cell runs the wave while a live auditor pass is in flight', () => {
    const blocks = [{ stage: 'auditing', agent: 'auditor', anchorId: 'b1', t: 1, textLines: [], hasThinking: false, thinkingTokens: 0, running: true }]
    const c = triptychCells(view({ blocks }), gateState(), true).find((x) => x.key === 'critic')!
    expect(c.tone).toBe('live')
    expect(c.sub).toBe('进行中')
    expect(c.enabled).toBe(false)
  })

  it('conflict cell counts warnings as 待看', () => {
    const c = triptychCells(view(), gateState({ storyConflictWarnings: [{ id: 'w1' }] }), false)
      .find((x) => x.key === 'conflict')!
    expect(c.value).toBe('1')
    expect(c.tone).toBe('watch')
  })

  it('no gate store slice → all idle', () => {
    const cells = triptychCells(view(), null, false)
    expect(cells.every((c) => c.tone === 'idle' && !c.enabled)).toBe(true)
  })
})

describe('GateTriptych', () => {
  it('renders three cells; only actionable gates are clickable', () => {
    render(
      <GateTriptych
        view={view()}
        state={gateState({
          reviseGate: { auditReport: { overallScore: 79 } },
          storyConflictWarnings: [{ id: 'w1' }],
        })}
        live
      />,
    )
    expect(screen.getByRole('button', { name: /影评人 79 · 待裁决/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /穿帮 1 · 待看/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /连戏 0/ })).toBeDisabled()
  })

  it('renders nothing when there is no signal at all', () => {
    const { container } = render(<GateTriptych view={view()} state={null} live={false} />)
    expect(container.querySelector('.vdk-triptych')).toBeNull()
  })
})
