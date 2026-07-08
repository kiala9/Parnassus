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
  attempt({ attemptId: 'a1', label: '稿1', status: 'committed' }), // scored 81 + kicked
  attempt({ attemptId: 'a2', label: '稿2', status: 'failed' }),
  attempt({ attemptId: 'a3', label: '稿3', status: 'aborted' }),
  attempt({ attemptId: 'a4', label: '稿4', status: 'committed' }), // scored 94 + passed → best
  attempt({ attemptId: 'a5', label: '稿5', status: 'committed' }), // unscored
  attempt({ attemptId: 'a6', label: '稿6', status: 'working' }),
]
const AUDITS: ReviewAuditCard[] = [audit('a1', 81, false), audit('a4', 94, true)]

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

describe('ProseFilmHead — focus track (E「焦点选段」)', () => {
  it('renders the selected draft as the single digit cell, the rest as status blocks', () => {
    const { container } = renderHead()
    // a4 is selected+viewport → one digit cell; the other five are blocks.
    const cells = container.querySelectorAll('.pfh-cell')
    expect(cells).toHaveLength(1)
    expect(cells[0]).toHaveClass('is-current')
    expect(container.querySelectorAll('.pfh-block')).toHaveLength(5)
  })

  it('maps the six draft states onto the context blocks (form + hue, two channels)', () => {
    const { container } = renderHead()
    const block = (label: string) => screen.getByRole('button', { name: label })
    expect(block('稿1')).toHaveClass('is-kicked') // committed 81 + passed=false
    expect(block('稿2')).toHaveClass('is-dead') // failed
    expect(block('稿3')).toHaveClass('is-dead') // aborted
    expect(block('稿5')).not.toHaveClass('is-pass') // committed, unaudited → bare
    expect(block('稿5').className).toBe('pfh-block') // no state modifier
    expect(block('稿6')).toHaveClass('is-working')
  })

  it('marks the best (highest passed score) draft with a geometric SVG star', () => {
    // Select a kicked draft so the best (a4) stays a context block, not the digit.
    const { container } = renderHead({ selectedAttemptId: 'a1', viewportAttemptId: 'a1', effectiveIdx: 0 })
    const best = screen.getByRole('button', { name: '稿4' })
    expect(best).toHaveClass('is-best')
    expect(best).toHaveClass('is-pass')
    expect(best.querySelector('svg.pfh-star')).toBeInTheDocument()
    // exactly one star on the whole track
    expect(container.querySelectorAll('.pfh-star')).toHaveLength(1)
  })

  it('shows no star when no draft has passed audit', () => {
    const { container } = renderHead({ audits: [] })
    expect(container.querySelectorAll('.pfh-star')).toHaveLength(0)
  })

  it('splits current and viewport into two digit cells (failed draft selected, viewport on parent)', () => {
    const { container } = renderHead({
      selectedAttemptId: 'a2',
      viewportAttemptId: 'a1',
      effectiveIdx: 1,
    })
    const cells = container.querySelectorAll('.pfh-cell')
    expect(cells).toHaveLength(2)
    const current = screen.getByRole('button', { name: '稿2' })
    const viewport = screen.getByRole('button', { name: '稿1' })
    expect(current).toHaveClass('is-current')
    expect(current).toHaveClass('is-bad') // failed selection turns red
    expect(current).not.toHaveClass('is-viewport')
    expect(viewport).toHaveClass('is-viewport')
    expect(viewport).not.toHaveClass('is-current')
  })

  it('clicking any cell selects its attempt', () => {
    const { onSelectAttempt } = renderHead()
    fireEvent.click(screen.getByRole('button', { name: '稿2' }))
    expect(onSelectAttempt).toHaveBeenCalledWith('a2')
  })
})

describe('ProseFilmHead — readout + step', () => {
  it('readout shows the selected draft label, score, ✓ and note', () => {
    const { container } = renderHead()
    const readout = container.querySelector('.pfh-readout')!
    expect(readout.querySelector('.pfh-r-no')!.textContent).toBe('稿4')
    expect(readout.querySelector('.pfh-r-sc')!.textContent).toBe('94')
    expect(readout.querySelector('.pfh-r-pass')).toBeInTheDocument()
    expect(readout.querySelector('.pfh-r-note')!.textContent).toBe('当前')
  })

  it('readout never fabricates a score for an unscored selection', () => {
    const { container } = renderHead({ selectedAttemptId: 'a5', viewportAttemptId: 'a5', effectiveIdx: 4 })
    const sc = container.querySelector('.pfh-readout .pfh-r-sc')!
    expect(sc.textContent).toBe('—')
    expect(sc).toHaveClass('is-na')
    expect(container.querySelector('.pfh-readout .pfh-r-pass')).not.toBeInTheDocument()
  })

  it('step buttons move the selection and disable at the edges', () => {
    const { onStep } = renderHead()
    fireEvent.click(screen.getByRole('button', { name: '上一稿' }))
    expect(onStep).toHaveBeenCalledWith(-1)
    fireEvent.click(screen.getByRole('button', { name: '下一稿' }))
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('disables 上一稿 at the first draft and both on a single draft', () => {
    const { rerender } = renderHead({ selectedAttemptId: 'a1', viewportAttemptId: 'a1', effectiveIdx: 0 })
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
