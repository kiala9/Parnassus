// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { StoryConflictWarning } from '@muses/writing-contracts'
import { StoryConflictCards } from './StoryConflictCards'

afterEach(() => {
  cleanup()
})

function warning(over: Partial<StoryConflictWarning> = {}): StoryConflictWarning {
  return {
    id: 'scw-1',
    kind: 'missing_transition',
    severity: 'warn',
    subject: '林烬',
    predicateFamily: 'possession',
    oldFactIds: ['tf-old'],
    newFactIds: ['tf-new'],
    chapters: [1, 3],
    oldObject: '木剑',
    newObject: '黑钥匙',
    evidence: { old: '林烬握着木剑', new: '林烬掏出黑钥匙' },
    explanation: '同一 possession 状态缺过渡：旧=木剑(第1章) vs 新=黑钥匙(第3章)。',
    suggestedAction: '人工裁决',
    ...over,
  }
}

describe('StoryConflictCards', () => {
  it('renders nothing when there are no warnings', () => {
    const { container } = render(
      <StoryConflictCards warnings={[]} onResolve={() => {}} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders one card per warning', () => {
    render(
      <StoryConflictCards
        warnings={[warning({ id: 'a' }), warning({ id: 'b', subject: '苏清' })]}
        onResolve={() => {}}
      />,
    )
    expect(screen.getAllByRole('group', { name: /缺过渡桥段/ })).toHaveLength(2)
  })

  it('maps missing_transition to the 缺过渡桥段 kind label', () => {
    render(<StoryConflictCards warnings={[warning()]} onResolve={() => {}} />)
    expect(screen.getByText('缺过渡桥段')).toBeInTheDocument()
  })

  it('renders distinct labels for missing transitions and exclusive overlaps', () => {
    render(
      <StoryConflictCards
        warnings={[
          warning({ id: 'missing', kind: 'missing_transition' }),
          warning({ id: 'exclusive', kind: 'exclusive_state_overlap' }),
        ]}
        onResolve={() => {}}
      />,
    )

    expect(screen.getByRole('group', { name: /缺过渡桥段：林烬/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /设定冲突：林烬/ })).toBeInTheDocument()
  })

  it('shows the subject and predicateFamily', () => {
    render(<StoryConflictCards warnings={[warning()]} onResolve={() => {}} />)
    // The card group is labelled with the subject; the header shows both
    // subject and predicate family. (The subject string also legitimately
    // appears inside evidence quotes, so scope to the header element.)
    const card = screen.getByRole('group', { name: /林烬/ })
    expect(card).toBeInTheDocument()
    expect(screen.getByText('possession', { exact: false })).toBeInTheDocument()
  })

  it('shows the old↔new chapters and objects', () => {
    render(<StoryConflictCards warnings={[warning()]} onResolve={() => {}} />)
    // chapter badges
    expect(screen.getByText(/第\s*1\s*章/)).toBeInTheDocument()
    expect(screen.getByText(/第\s*3\s*章/)).toBeInTheDocument()
    // objects (old vs new)
    expect(screen.getByText('木剑')).toBeInTheDocument()
    expect(screen.getByText('黑钥匙')).toBeInTheDocument()
  })

  it('shows old vs new evidence quotes when present', () => {
    render(<StoryConflictCards warnings={[warning()]} onResolve={() => {}} />)
    expect(screen.getByText(/林烬握着木剑/)).toBeInTheDocument()
    expect(screen.getByText(/林烬掏出黑钥匙/)).toBeInTheDocument()
  })

  it('renders all five action buttons as deferred v0 controls', () => {
    render(<StoryConflictCards warnings={[warning()]} onResolve={() => {}} />)
    const buttons = [
      screen.getByRole('button', { name: /接受新事实/ }),
      screen.getByRole('button', { name: /标旧 superseded/ }),
      screen.getByRole('button', { name: /标新 candidate/ }),
      screen.getByRole('button', { name: /改本章/ }),
      screen.getByRole('button', { name: /忽略/ }),
    ]
    for (const button of buttons) {
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', expect.stringContaining('尚未接线'))
    }
  })

  it('does not call onResolve while v0 resolution writeback is deferred', () => {
    const onResolve = vi.fn()
    render(<StoryConflictCards warnings={[warning({ id: 'scw-42' })]} onResolve={onResolve} />)

    fireEvent.click(screen.getByRole('button', { name: /接受新事实/ }))
    fireEvent.click(screen.getByRole('button', { name: /标旧 superseded/ }))
    fireEvent.click(screen.getByRole('button', { name: /标新 candidate/ }))
    fireEvent.click(screen.getByRole('button', { name: /改本章/ }))
    fireEvent.click(screen.getByRole('button', { name: /忽略/ }))

    expect(onResolve).not.toHaveBeenCalled()
  })

  it('still renders cleanly when evidence/objects are absent', () => {
    const bare = warning({
      id: 'bare',
      oldObject: undefined,
      newObject: undefined,
      evidence: undefined,
    })
    render(<StoryConflictCards warnings={[bare]} onResolve={() => {}} />)
    // header + buttons survive
    expect(screen.getByText('缺过渡桥段')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /接受新事实/ })).toBeInTheDocument()
  })
})
