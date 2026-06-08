// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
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
      <StoryConflictCards warnings={[]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders one card per warning', () => {
    render(
      <StoryConflictCards
        warnings={[warning({ id: 'a' }), warning({ id: 'b', subject: '苏清' })]}
        decisions={[]}
        onResolve={() => {}}
        onDismiss={() => {}}
      />,
    )
    expect(screen.getAllByRole('group', { name: /缺过渡桥段/ })).toHaveLength(2)
  })

  it('maps missing_transition to the 缺过渡桥段 kind label', () => {
    render(<StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText('缺过渡桥段')).toBeInTheDocument()
  })

  it('renders distinct labels for missing transitions and exclusive overlaps', () => {
    render(
      <StoryConflictCards
        warnings={[
          warning({ id: 'missing', kind: 'missing_transition' }),
          warning({ id: 'exclusive', kind: 'exclusive_state_overlap' }),
        ]}
        decisions={[]}
        onResolve={() => {}}
        onDismiss={() => {}}
      />,
    )

    expect(screen.getByRole('group', { name: /缺过渡桥段：林烬/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /设定冲突：林烬/ })).toBeInTheDocument()
  })

  it('shows the subject and predicateFamily', () => {
    render(<StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    const card = screen.getByRole('group', { name: /林烬/ })
    expect(card).toBeInTheDocument()
    expect(screen.getByText('possession', { exact: false })).toBeInTheDocument()
  })

  it('shows the old↔new chapters and objects', () => {
    render(<StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText(/第\s*1\s*章/)).toBeInTheDocument()
    expect(screen.getByText(/第\s*3\s*章/)).toBeInTheDocument()
    expect(screen.getByText('木剑')).toBeInTheDocument()
    expect(screen.getByText('黑钥匙')).toBeInTheDocument()
  })

  it('shows old vs new evidence quotes when present', () => {
    render(<StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText(/林烬握着木剑/)).toBeInTheDocument()
    expect(screen.getByText(/林烬掏出黑钥匙/)).toBeInTheDocument()
  })

  it('renders the 3 reconcile buttons (undecided) and calls the right callback', () => {
    const onResolve = vi.fn()
    const onDismiss = vi.fn()
    render(
      <StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={onResolve} onDismiss={onDismiss} />,
    )

    const accept = screen.getByRole('button', { name: '采纳本章' })
    const rewrite = screen.getByRole('button', { name: '改本章' })
    const defer = screen.getByRole('button', { name: '两说待定' })
    expect(accept).toBeEnabled()
    expect(rewrite).toBeEnabled()
    expect(defer).toBeEnabled()

    accept.click()
    expect(onResolve).toHaveBeenCalledWith('scw-1', 'accept-new')
    rewrite.click()
    expect(onResolve).toHaveBeenCalledWith('scw-1', 'rewrite-chapter')
    defer.click()
    expect(onDismiss).toHaveBeenCalledWith('scw-1')
  })

  it('disables all action buttons when the warning is in rewrittenConflicts', () => {
    render(
      <StoryConflictCards
        warnings={[warning()]}
        decisions={[]}
        rewrittenConflicts={new Set(['scw-1'])}
        onResolve={() => {}}
        onDismiss={() => {}}
      />,
    )
    expect(screen.getByText(/已加入改稿清单/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '采纳本章' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '改本章' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '两说待定' })).toBeDisabled()
  })

  it('shows the "已选 · 采纳本章" state with 撤回 + 改本章 (no 采纳本章/两说待定)', () => {
    const onRevoke = vi.fn()
    render(
      <StoryConflictCards
        warnings={[warning()]}
        decisions={[{ warningId: 'scw-1', action: 'accept-new' }]}
        onResolve={() => {}}
        onDismiss={() => {}}
        onRevoke={onRevoke}
      />,
    )
    expect(screen.getByText(/已选 · 采纳本章/)).toBeInTheDocument()
    // The selected card replaces 采纳本章/两说待定 with 撤回 (revoke) + 改本章 (change).
    expect(screen.queryByRole('button', { name: '采纳本章' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '两说待定' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '改本章' })).toBeInTheDocument()
    const revoke = screen.getByRole('button', { name: '撤回' })
    revoke.click()
    expect(onRevoke).toHaveBeenCalledWith('scw-1')
  })

  it('shows the missing-transition hint line', () => {
    render(<StoryConflictCards warnings={[warning()]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText(/跳跃大/)).toBeInTheDocument()
  })

  it('still renders cleanly when evidence/objects are absent', () => {
    const bare = warning({
      id: 'bare',
      oldObject: undefined,
      newObject: undefined,
      evidence: undefined,
    })
    render(<StoryConflictCards warnings={[bare]} decisions={[]} onResolve={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText('缺过渡桥段')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /林烬/ })).toBeInTheDocument()
  })
})
