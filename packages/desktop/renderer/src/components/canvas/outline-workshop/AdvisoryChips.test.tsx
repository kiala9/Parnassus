// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { AdvisoryChips } from './AdvisoryChips.js'
import type { AdvisoryChip } from './derive-node-state.js'

function makeChip(id: AdvisoryChip['id'], done = false): AdvisoryChip {
  return { id, label: id, done }
}

afterEach(() => {
  cleanup()
})

describe('AdvisoryChips — isClickable predicate', () => {
  it('renders every chip as button when isClickable is omitted (Batch 1 contract)', () => {
    const { container } = render(
      <AdvisoryChips
        chips={[makeChip('reference'), makeChip('setting')]}
        onChipClick={vi.fn()}
      />,
    )
    expect(container.querySelectorAll('button.ow-advisory-chip').length).toBe(2)
    expect(container.querySelectorAll('span.ow-advisory-chip').length).toBe(0)
  })

  it('falls back to static spans for chips where isClickable returns false', () => {
    const { container } = render(
      <AdvisoryChips
        chips={[makeChip('reference'), makeChip('setting'), makeChip('outline')]}
        onChipClick={vi.fn()}
        isClickable={(c) => c.id === 'reference'}
      />,
    )
    expect(container.querySelectorAll('button.ow-advisory-chip').length).toBe(1)
    // setting + outline are static spans.
    expect(container.querySelectorAll('span.ow-advisory-chip.is-static').length).toBe(2)
  })

  it('a static chip does NOT fire onChipClick when clicked (it is a span)', () => {
    const onChipClick = vi.fn()
    const { container } = render(
      <AdvisoryChips
        chips={[makeChip('setting')]}
        onChipClick={onChipClick}
        isClickable={() => false}
      />,
    )
    const span = container.querySelector('span.ow-advisory-chip')
    expect(span).not.toBeNull()
    fireEvent.click(span!)
    // Clicks bubble but the span has no handler.
    expect(onChipClick).not.toHaveBeenCalled()
  })

  it('a clickable chip still fires onChipClick on click', () => {
    const onChipClick = vi.fn()
    const { container } = render(
      <AdvisoryChips
        chips={[makeChip('premise')]}
        onChipClick={onChipClick}
        isClickable={() => true}
      />,
    )
    const btn = container.querySelector('button.ow-advisory-chip')
    fireEvent.click(btn!)
    expect(onChipClick).toHaveBeenCalledTimes(1)
  })

  it('still falls back to all-static when onChipClick itself is undefined', () => {
    const { container } = render(
      <AdvisoryChips
        chips={[makeChip('reference')]}
        isClickable={() => true}
      />,
    )
    expect(container.querySelector('button.ow-advisory-chip')).toBeNull()
    expect(container.querySelector('span.ow-advisory-chip.is-static')).not.toBeNull()
  })
})
