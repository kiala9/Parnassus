// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttemptNode, ReviewAuditCard } from './boards-view'
import { ProseFilmHead } from './ProseFilmHead'

afterEach(cleanup)

function attempt(overrides: Partial<AttemptNode> & { attemptId: string }): AttemptNode {
  return {
    seq: 1,
    agent: 'writer',
    stage: 'writing',
    status: 'committed',
    label: '稿1',
    issueIds: [],
    ...overrides,
  } as AttemptNode
}

function audit(againstAttemptId: string, overallScore: number, passed: boolean): ReviewAuditCard {
  return {
    seq: 1,
    againstAttemptId,
    stale: false,
    report: { overallScore, passed } as ReviewAuditCard['report'],
  }
}

const ATTEMPTS: AttemptNode[] = [
  attempt({ attemptId: 'a1', label: '稿1', status: 'committed' }), // scored + kicked
  attempt({ attemptId: 'a2', label: '稿2', status: 'failed' }),
  attempt({ attemptId: 'a3', label: '稿3', status: 'aborted' }),
  attempt({ attemptId: 'a4', label: '稿4', status: 'committed' }), // scored + passed
  attempt({ attemptId: 'a5', label: '稿5', status: 'committed' }), // unscored
  attempt({ attemptId: 'a6', label: '稿6', status: 'working' }),
]
const AUDITS: ReviewAuditCard[] = [
  audit('a1', 81, false),
  audit('a4', 94, true),
]

function renderHead(over: Partial<Parameters<typeof ProseFilmHead>[0]> = {}) {
  const onSelectAttempt = vi.fn()
  const onStep = vi.fn()
  const utils = render(
    <ProseFilmHead
      attempts={ATTEMPTS}
      selectedAttemptId="a4"
      viewportAttemptId="a4"
      effectiveIdx={3}
      onSelectAttempt={onSelectAttempt}
      onStep={onStep}
      audits={AUDITS}
      {...over}
    />,
  )
  return { ...utils, onSelectAttempt, onStep }
}

describe('ProseFilmHead — frames', () => {
  it('derives frame states: status classes + kicked from the latest audit verdict', () => {
    const { container } = renderHead()
    const frames = container.querySelectorAll('.pfh-frame')
    expect(frames).toHaveLength(6)
    expect(frames[0]).toHaveClass('is-kicked') // scored 81 + passed=false
    expect(frames[1]).toHaveClass('is-failed')
    expect(frames[2]).toHaveClass('is-aborted')
    expect(frames[3]).toHaveClass('is-committed')
    expect(frames[3]).not.toHaveClass('is-kicked') // passed → not kicked
    expect(frames[5]).toHaveClass('is-working')
  })

  it('unscored frames show — and never a fabricated score; passed frame gets the ✓', () => {
    const { container } = renderHead()
    const frames = container.querySelectorAll('.pfh-frame')
    expect(frames[4]!.querySelector('.pfh-score')!.textContent).toBe('—')
    expect(frames[0]!.querySelector('.pfh-score')!.textContent).toBe('81')
    expect(frames[3]!.querySelector('.pfh-pass')).toBeInTheDocument()
    expect(frames[0]!.querySelector('.pfh-pass')).not.toBeInTheDocument()
  })

  it('marks selected and viewport independently (failed draft selected, viewport on parent)', () => {
    const { container } = renderHead({
      selectedAttemptId: 'a2',
      viewportAttemptId: 'a1',
      effectiveIdx: 1,
    })
    const frames = container.querySelectorAll('.pfh-frame')
    expect(frames[1]).toHaveClass('is-selected')
    expect(frames[1]).not.toHaveClass('is-viewport')
    expect(frames[0]).toHaveClass('is-viewport')
    expect(frames[0]).not.toHaveClass('is-selected')
  })

  it('clicking a frame selects its attempt', () => {
    const { container, onSelectAttempt } = renderHead()
    fireEvent.click(container.querySelectorAll('.pfh-frame')[1]!)
    expect(onSelectAttempt).toHaveBeenCalledWith('a2')
  })
})

describe('ProseFilmHead — reel + transport', () => {
  it('reel shows the selected attempt score in gold; unscored selection falls back to 稿N', () => {
    const { container, rerender } = renderHead()
    expect(container.querySelector('.pfh-reel .pfh-reel-num')!.textContent).toBe('94')
    rerender(
      <ProseFilmHead
        attempts={ATTEMPTS}
        selectedAttemptId="a5"
        viewportAttemptId="a5"
        effectiveIdx={4}
        onSelectAttempt={vi.fn()}
        onStep={vi.fn()}
        audits={AUDITS}
      />,
    )
    const reel = container.querySelector('.pfh-reelwrap')!
    expect(reel).toHaveClass('is-unscored')
    expect(container.querySelector('.pfh-reel .pfh-reel-num')!.textContent).toBe('5')
  })

  it('transport LED reads 稿 N / M and the buttons step', () => {
    const { onStep } = renderHead()
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText('6')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '上一稿' }))
    expect(onStep).toHaveBeenCalledWith(-1)
    fireEvent.click(screen.getByRole('button', { name: '下一稿' }))
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('transport buttons disable at the edges — and both on a single draft', () => {
    const { rerender } = renderHead({ selectedAttemptId: 'a1', effectiveIdx: 0 })
    expect(screen.getByRole('button', { name: '上一稿' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下一稿' })).not.toBeDisabled()
    rerender(
      <ProseFilmHead
        attempts={[ATTEMPTS[0]!]}
        selectedAttemptId="a1"
        viewportAttemptId="a1"
        effectiveIdx={0}
        onSelectAttempt={vi.fn()}
        onStep={vi.fn()}
        audits={[]}
      />,
    )
    expect(screen.getByRole('button', { name: '上一稿' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下一稿' })).toBeDisabled()
  })
})
