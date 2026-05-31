// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { ProgressSection } from './ProgressSection'

afterEach(() => {
  cleanup()
})

const PHASES = ['p1', 'p2', 'p3', 'p4'] as const
const LABELS: Record<string, string> = { p1: '第一', p2: '第二', p3: '第三', p4: '第四' }

describe('ProgressSection', () => {
  it('renders section title and ratio counter', () => {
    render(
      <ProgressSection phases={PHASES} currentPhaseIndex={1} phaseLabels={LABELS} />,
    )
    expect(screen.getByText('进度')).toBeInTheDocument()
    expect(screen.getByText('2/4')).toBeInTheDocument()
  })

  it('renders all phase labels', () => {
    render(
      <ProgressSection phases={PHASES} currentPhaseIndex={1} phaseLabels={LABELS} />,
    )
    for (const label of Object.values(LABELS)) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('marks past phases as done', () => {
    const { container } = render(
      <ProgressSection phases={PHASES} currentPhaseIndex={2} phaseLabels={LABELS} />,
    )
    expect(container.querySelectorAll('.prs-phase-done').length).toBe(2)
  })

  it('marks the current phase and adds 进行中 pill', () => {
    const { container } = render(
      <ProgressSection phases={PHASES} currentPhaseIndex={1} phaseLabels={LABELS} />,
    )
    expect(container.querySelector('.prs-phase-current')).toBeInTheDocument()
    expect(screen.getByText('进行中')).toBeInTheDocument()
  })

  it('marks future phases as pending', () => {
    const { container } = render(
      <ProgressSection phases={PHASES} currentPhaseIndex={1} phaseLabels={LABELS} />,
    )
    expect(container.querySelectorAll('.prs-phase-pending').length).toBe(2)
  })

  it('collapses and expands on header click', () => {
    const { container } = render(
      <ProgressSection phases={PHASES} currentPhaseIndex={0} phaseLabels={LABELS} />,
    )
    const header = container.querySelector('.prs-header') as HTMLElement
    expect(container.querySelector('.prs-body')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.prs-collapsed')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.prs-collapsed')).not.toBeInTheDocument()
  })

  // P5-4 T4 — per-phase cost cell
  it('omits cost column entirely when costByPhase prop absent (back-compat)', () => {
    const { container } = render(
      <ProgressSection phases={PHASES} currentPhaseIndex={0} phaseLabels={LABELS} />,
    )
    expect(container.querySelector('.prs-phase-cost')).toBeNull()
  })

  it('renders cost for phases present in costByPhase ($0.0xxx 4-decimal)', () => {
    render(
      <ProgressSection
        phases={PHASES}
        currentPhaseIndex={1}
        phaseLabels={LABELS}
        costByPhase={{ p1: 0.0089, p2: 0.0212 }}
      />,
    )
    expect(screen.getByText('$0.0089')).toBeInTheDocument()
    expect(screen.getByText('$0.0212')).toBeInTheDocument()
  })

  it('renders em-dash for phases missing in costByPhase', () => {
    render(
      <ProgressSection
        phases={PHASES}
        currentPhaseIndex={0}
        phaseLabels={LABELS}
        costByPhase={{ p1: 0.001 }}
      />,
    )
    // p2, p3, p4 missing → em-dash. At least 3 dashes.
    const dashes = screen.getAllByText('—')
    expect(dashes.length).toBeGreaterThanOrEqual(3)
  })

  it('renders $0.0000 for explicit zero cost (not em-dash)', () => {
    render(
      <ProgressSection
        phases={PHASES}
        currentPhaseIndex={2}
        phaseLabels={LABELS}
        costByPhase={{ p3: 0 }}
      />,
    )
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('can render phase rows as jump buttons', () => {
    const onPhaseSelect = vi.fn()
    render(
      <ProgressSection
        phases={PHASES}
        currentPhaseIndex={1}
        phaseLabels={LABELS}
        onPhaseSelect={onPhaseSelect}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /跳转到 第二/ }))
    expect(onPhaseSelect).toHaveBeenCalledWith('p2')
  })
})
