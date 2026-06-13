// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { ProgressSection, type ProgressStation } from './ProgressSection'

afterEach(() => {
  cleanup()
})

// Route-prediction model (UI batch 2026-06-12): the panel shows the predicted
// station route, not the raw phase log. Each station owns several pipeline
// phases; transient awaiting_* phases light up their station instead of
// rendering their own rows.
const STATIONS: readonly ProgressStation[] = [
  { id: 'plan', label: '规划', phases: ['awaiting_plan', 'planning'], jump: 'planning' },
  {
    id: 'write',
    label: '写作',
    returnLabel: '修订',
    phases: ['awaiting_write', 'writing', 'awaiting_revise', 'revising'],
    jump: 'writing',
  },
  { id: 'audit', label: '审计', phases: ['auditing'], jump: 'auditing' },
  { id: 'verdict', label: '审计结果', phases: ['awaiting_decisions'] },
  { id: 'extract', label: '抽取', phases: ['extracting'], jump: 'extracting', postProcess: true },
  { id: 'done', label: '完成', phases: ['applying', 'completed'] },
]

describe('ProgressSection (station model)', () => {
  it('renders section title and station ratio counter', () => {
    render(<ProgressSection stations={STATIONS} currentPhase="writing" />)
    expect(screen.getByText('进度')).toBeInTheDocument()
    expect(screen.getByText('2/6')).toBeInTheDocument()
  })

  it('renders one row per station, labels from the route map', () => {
    render(<ProgressSection stations={STATIONS} currentPhase="planning" />)
    for (const label of ['规划', '写作', '审计', '审计结果', '抽取', '完成']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('marks stations before the current phase owner as done', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="auditing" />,
    )
    expect(container.querySelectorAll('.prs-phase-done').length).toBe(2)
  })

  it('transient awaiting_* phases light their owning station as current', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="awaiting_write" />,
    )
    const current = container.querySelector('.prs-phase-current')
    expect(current).toHaveTextContent('写作')
    expect(screen.getByText('进行中')).toBeInTheDocument()
  })

  it('unknown phase renders all stations pending at 0/len', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="failed" />,
    )
    expect(container.querySelectorAll('.prs-phase-pending').length).toBe(6)
    expect(screen.getByText('0/6')).toBeInTheDocument()
  })

  it('renders the 后处理 divider once, before the first postProcess station', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="planning" />,
    )
    const items = [...container.querySelectorAll('.prs-body > li')]
    const dividerIdx = items.findIndex((li) => li.classList.contains('prs-divider'))
    expect(dividerIdx).toBeGreaterThan(-1)
    expect(items[dividerIdx]).toHaveTextContent('后处理')
    expect(items[dividerIdx + 1]).toHaveTextContent('抽取')
    expect(container.querySelectorAll('.prs-divider').length).toBe(1)
  })

  it('collapses and expands on header click', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="planning" />,
    )
    const header = container.querySelector('.prs-header') as HTMLElement
    expect(container.querySelector('.prs-body')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.prs-collapsed')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.prs-collapsed')).not.toBeInTheDocument()
  })

  // ② cost column — now summed per station
  it('omits cost column entirely when costByPhase prop absent', () => {
    const { container } = render(
      <ProgressSection stations={STATIONS} currentPhase="planning" />,
    )
    expect(container.querySelector('.prs-phase-cost')).toBeNull()
  })

  it('sums cost across a station\'s phases ($ 4-decimal)', () => {
    render(
      <ProgressSection
        stations={STATIONS}
        currentPhase="auditing"
        costByPhase={{ writing: 0.01, revising: 0.0089 }}
      />,
    )
    expect(screen.getByText('$0.0189')).toBeInTheDocument()
  })

  it('renders em-dash for stations with no cost entries, $0.0000 for explicit zero', () => {
    render(
      <ProgressSection
        stations={STATIONS}
        currentPhase="auditing"
        costByPhase={{ planning: 0 }}
      />,
    )
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4)
  })

  it('stations with a jump target render as buttons calling onPhaseSelect', () => {
    const onPhaseSelect = vi.fn()
    render(
      <ProgressSection
        stations={STATIONS}
        currentPhase="writing"
        onPhaseSelect={onPhaseSelect}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /跳转到 审计/ }))
    expect(onPhaseSelect).toHaveBeenCalledWith('auditing')
  })

  it('stations without a jump target render as plain rows', () => {
    const onPhaseSelect = vi.fn()
    render(
      <ProgressSection
        stations={STATIONS}
        currentPhase="writing"
        onPhaseSelect={onPhaseSelect}
      />,
    )
    expect(
      screen.queryByRole('button', { name: /跳转到 审计结果/ }),
    ).not.toBeInTheDocument()
  })

  // ① 打回: the run re-enters an earlier station → in-place relabel + one-shot
  // return animation class; the relabel is sticky for the rest of the run.
  it('打回 relabels the re-entered station and marks it returned', () => {
    const { container, rerender } = render(
      <ProgressSection stations={STATIONS} currentPhase="awaiting_decisions" />,
    )
    rerender(<ProgressSection stations={STATIONS} currentPhase="revising" />)
    const current = container.querySelector('.prs-phase-current')
    expect(current).toHaveTextContent('修订')
    expect(current).toHaveClass('prs-station-returned')
    expect(screen.queryByText('写作')).not.toBeInTheDocument()
  })

  it('打回 relabel sticks after the run moves forward again', () => {
    const { container, rerender } = render(
      <ProgressSection stations={STATIONS} currentPhase="awaiting_decisions" />,
    )
    rerender(<ProgressSection stations={STATIONS} currentPhase="revising" />)
    rerender(<ProgressSection stations={STATIONS} currentPhase="auditing" />)
    expect(screen.getByText('修订')).toBeInTheDocument()
    expect(screen.queryByText('写作')).not.toBeInTheDocument()
    // the one-shot animation class is gone once the station is no longer current
    expect(container.querySelector('.prs-station-returned')).toBeNull()
  })

  it('data-known returned hint relabels on a fresh mount (no transition observed)', () => {
    const stations = STATIONS.map((s) =>
      s.id === 'write' ? { ...s, returned: true } : s,
    )
    render(<ProgressSection stations={stations} currentPhase="revising" />)
    expect(screen.getByText('修订')).toBeInTheDocument()
    expect(screen.queryByText('写作')).not.toBeInTheDocument()
  })

  it('forward progress never triggers the returned state', () => {
    const { container, rerender } = render(
      <ProgressSection stations={STATIONS} currentPhase="planning" />,
    )
    rerender(<ProgressSection stations={STATIONS} currentPhase="writing" />)
    expect(container.querySelector('.prs-station-returned')).toBeNull()
    expect(screen.getByText('写作')).toBeInTheDocument()
  })
})
