// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CodexProposalReviewDetail } from '../../../../../shared/ipc-contract.js'
import {
  CodexProposalReviewPanel,
  editValueTypeHint,
  isProposalRowEditable,
  parseEditedValue,
} from './CodexProposalReviewPanel.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const updateDetail: CodexProposalReviewDetail = {
  proposal: {
    id: 'p1',
    bookId: 'book-1',
    intents: [
      {
        action: 'update',
        id: 'codex:character:lin',
        kind: 'character',
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: 'character',
          ops: [{ op: 'set', field: 'data.currentLocation', value: '皇城' }],
        },
        evidence: {
          note: 'n',
          refs: ['r'],
          field: 'data.currentLocation',
          base: '山门',
          proposed: '皇城',
        },
        sourceChapter: 7,
      },
    ],
    rationale: '林秋进入皇城',
    status: 'pending',
    fieldDeltas: [
      { field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: '章末' },
    ],
    createdAt: '2026-07-19T00:00:00.000Z',
    generatedBy: { agent: 'reconciler' },
  },
  rows: [
    {
      intentIndex: 0,
      field: 'data.currentLocation',
      base: '山门',
      current: '山门',
      proposed: '皇城',
      evidence: '章末现身',
      outcome: 'apply',
    },
  ],
  conflicts: [],
}

const createDetail: CodexProposalReviewDetail = {
  proposal: {
    id: 'c1',
    bookId: 'book-1',
    intents: [
      {
        action: 'create',
        entry: {
          kind: 'glossary',
          name: '朱印',
          data: { fields: { k: 'v' } },
        },
        expectedVersion: null,
        evidence: { note: 'create', refs: ['r'] },
        sourceChapter: 1,
      },
    ],
    status: 'pending',
    createdAt: '2026-07-19T00:00:00.000Z',
    generatedBy: { agent: 'reconciler' },
  },
  rows: [
    {
      intentIndex: 0,
      field: '$create',
      base: null,
      current: null,
      proposed: { kind: 'glossary', name: '朱印' },
      evidence: 'create',
      outcome: 'apply',
    },
  ],
  conflicts: [],
}

const archiveDetail: CodexProposalReviewDetail = {
  proposal: {
    id: 'a1',
    bookId: 'book-1',
    intents: [
      {
        action: 'archive',
        id: 'codex:character:lin',
        kind: 'character',
        expectedVersion: 2,
        baseVersion: 2,
        evidence: { note: 'gone', refs: ['r'] },
        sourceChapter: 9,
      },
    ],
    status: 'pending',
    createdAt: '2026-07-19T00:00:00.000Z',
    generatedBy: { agent: 'reconciler' },
  },
  rows: [
    {
      intentIndex: 0,
      field: 'status',
      base: 'active',
      current: 'active',
      proposed: 'archived',
      evidence: 'gone',
      outcome: 'apply',
    },
  ],
  conflicts: [],
}

afterEach(() => {
  cleanup()
})

describe('isProposalRowEditable', () => {
  it('allows only update ops that match a real field', () => {
    expect(isProposalRowEditable(updateDetail.proposal, updateDetail.rows[0]!)).toBe(true)
    expect(isProposalRowEditable(createDetail.proposal, createDetail.rows[0]!)).toBe(false)
    expect(isProposalRowEditable(archiveDetail.proposal, archiveDetail.rows[0]!)).toBe(false)
  })
})

describe('CodexProposalReviewPanel', () => {
  it('renders base/current/proposed/evidence and decision actions', () => {
    const onAccept = vi.fn()
    const onAcceptEdited = vi.fn()
    const onReject = vi.fn()
    render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={onAccept}
        onAcceptEdited={onAcceptEdited}
        onReject={onReject}
      />,
    )

    expect(screen.getByText('base').closest('div')).toHaveTextContent('山门')
    expect(screen.getByText('current').closest('div')).toHaveTextContent('山门')
    expect(screen.getByDisplayValue('皇城')).toBeInTheDocument()
    expect(screen.getByText('章末现身')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '采纳' }))
    expect(onAccept).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    expect(onReject).toHaveBeenCalledTimes(1)

    expect(screen.getByRole('button', { name: '编辑后采纳' })).toBeDisabled()
  })

  it('keeps create $create and archive status proposed read-only', () => {
    const { rerender } = render(
      <CodexProposalReviewPanel
        detail={createDetail}
        onAccept={() => {}}
        onAcceptEdited={() => {}}
        onReject={() => {}}
      />,
    )
    expect(screen.queryByLabelText('编辑 $create')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /取消设置/ })).not.toBeInTheDocument()
    expect(screen.getByText(/朱印/)).toBeInTheDocument()

    rerender(
      <CodexProposalReviewPanel
        detail={archiveDetail}
        onAccept={() => {}}
        onAcceptEdited={() => {}}
        onReject={() => {}}
      />,
    )
    expect(screen.queryByLabelText('编辑 status')).not.toBeInTheDocument()
    expect(screen.getByText('archived')).toBeInTheDocument()
  })

  it('enables accept-edited with set DTO when proposed draft differs', () => {
    const onAcceptEdited = vi.fn()
    render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
      />,
    )

    fireEvent.change(screen.getByLabelText('编辑 data.currentLocation'), {
      target: { value: '北境' },
    })
    const edited = screen.getByRole('button', { name: '编辑后采纳' })
    expect(edited).not.toBeDisabled()
    fireEvent.click(edited)
    expect(onAcceptEdited).toHaveBeenCalledWith([
      {
        intentIndex: 0,
        field: 'data.currentLocation',
        edit: { kind: 'set', value: '北境' },
      },
    ])
  })

  it('emits explicit unset DTO via 取消设置 (never undefined)', () => {
    const onAcceptEdited = vi.fn()
    const onDirtyChange = vi.fn()
    render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '取消设置 data.currentLocation' }))
    expect(screen.getByText('（已取消设置）')).toBeInTheDocument()
    expect(onDirtyChange).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: '编辑后采纳' }))
    expect(onAcceptEdited).toHaveBeenCalledWith([
      {
        intentIndex: 0,
        field: 'data.currentLocation',
        edit: { kind: 'unset' },
      },
    ])
    const edit = onAcceptEdited.mock.calls[0]![0][0].edit
    expect(edit).toEqual({ kind: 'unset' })
    expect(edit).not.toHaveProperty('value')
  })

  it('reports dirty on draft edits and clears on unmount', () => {
    const onDirtyChange = vi.fn()
    const { unmount } = render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={() => {}}
        onReject={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    )
    expect(onDirtyChange).toHaveBeenCalledWith(false)
    fireEvent.change(screen.getByLabelText('编辑 data.currentLocation'), {
      target: { value: '北境' },
    })
    expect(onDirtyChange).toHaveBeenCalledWith(true)
    unmount()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('preserves draft dirty+retry after same-proposal conflict metadata refresh', () => {
    const onAcceptEdited = vi.fn()
    const onDirtyChange = vi.fn()
    const { rerender } = render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    )
    fireEvent.change(screen.getByLabelText('编辑 data.currentLocation'), {
      target: { value: '北境' },
    })
    expect(onDirtyChange).toHaveBeenCalledWith(true)
    // Hook conflict path keeps prev.rows (proposed still 皇城) + updates conflicts.
    rerender(
      <CodexProposalReviewPanel
        detail={{
          ...updateDetail,
          conflicts: [
            {
              intentIndex: 0,
              field: 'data.currentLocation',
              reason: 'divergent',
              base: '山门',
              current: '边关',
              proposed: '北境',
            },
          ],
          proposal: { ...updateDetail.proposal, status: 'conflict' },
        }}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    )
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境',
    )
    expect(screen.getByText(/冲突 1/)).toBeInTheDocument()
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    const retry = screen.getByRole('button', { name: '编辑后采纳' })
    expect(retry).not.toBeDisabled()
    fireEvent.click(retry)
    expect(onAcceptEdited).toHaveBeenCalledWith([
      {
        intentIndex: 0,
        field: 'data.currentLocation',
        edit: { kind: 'set', value: '北境' },
      },
    ])
  })

  it('merges unsetKeys for newly appeared unset rows on same-proposal refresh', () => {
    const onAcceptEdited = vi.fn()
    const updateIntent = updateDetail.proposal.intents[0]
    if (!updateIntent || updateIntent.action !== 'update') {
      throw new Error('expected update intent fixture')
    }
    const baseProposal: CodexProposalReviewDetail['proposal'] = {
      ...updateDetail.proposal,
      intents: [
        {
          action: 'update',
          id: updateIntent.id,
          kind: 'character',
          expectedVersion: updateIntent.expectedVersion,
          baseVersion: updateIntent.baseVersion,
          evidence: updateIntent.evidence,
          sourceChapter: updateIntent.sourceChapter,
          patch: {
            kind: 'character',
            ops: [
              { op: 'set', field: 'data.currentLocation', value: '皇城' },
              { op: 'unset', field: 'data.contrastDetail' },
            ],
          },
        },
      ],
    }
    const { rerender } = render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
      />,
    )
    fireEvent.change(screen.getByLabelText('编辑 data.currentLocation'), {
      target: { value: '北境' },
    })
    rerender(
      <CodexProposalReviewPanel
        detail={{
          proposal: baseProposal,
          rows: [
            ...updateDetail.rows,
            {
              intentIndex: 0,
              field: 'data.contrastDetail',
              base: '旧反差',
              current: '旧反差',
              proposed: undefined,
              evidence: 'e',
              outcome: 'apply',
            },
          ],
          conflicts: [],
        }}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
      />,
    )
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境',
    )
    expect(screen.getByText('（已取消设置）')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '恢复设置 data.contrastDetail' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '编辑后采纳' }))
    // originally-unset contrastDetail is not an edit; only the location draft ships.
    expect(onAcceptEdited).toHaveBeenCalledWith([
      {
        intentIndex: 0,
        field: 'data.currentLocation',
        edit: { kind: 'set', value: '北境' },
      },
    ])
  })

  it('keeps string field wire values as strings (no JSON.parse)', () => {
    const onAcceptEdited = vi.fn()
    render(
      <CodexProposalReviewPanel
        detail={updateDetail}
        onAccept={() => {}}
        onAcceptEdited={onAcceptEdited}
        onReject={() => {}}
      />,
    )
    for (const raw of ['123', 'true', 'null']) {
      fireEvent.change(screen.getByLabelText('编辑 data.currentLocation'), {
        target: { value: raw },
      })
      fireEvent.click(screen.getByRole('button', { name: '编辑后采纳' }))
      expect(onAcceptEdited).toHaveBeenLastCalledWith([
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          edit: { kind: 'set', value: raw },
        },
      ])
    }
    expect(parseEditedValue('123', 'string')).toBe('123')
    expect(parseEditedValue('true', 'string')).toBe('true')
    expect(parseEditedValue('null', 'string')).toBe('null')
    expect(parseEditedValue('123', 'json')).toBe(123)
    expect(editValueTypeHint(updateDetail.rows[0]!, updateDetail.proposal)).toBe('string')
  })

  it('disables decision actions when proposal is in a terminal status', () => {
    render(
      <CodexProposalReviewPanel
        detail={{
          ...updateDetail,
          proposal: { ...updateDetail.proposal, status: 'applied' },
        }}
        onAccept={() => {}}
        onAcceptEdited={() => {}}
        onReject={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '采纳' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '编辑后采纳' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '拒绝' })).toBeDisabled()
    expect(screen.queryByLabelText('编辑 data.currentLocation')).not.toBeInTheDocument()
  })

  it('declares focus-visible styles for proposed inputs (no bare outline:none)', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'CodexProposalReviewPanel.css'),
      'utf8',
    )
    expect(css).toMatch(/\.codex-proposal-proposed-input:focus-visible/)
    expect(css).toMatch(/outline:\s*2px\s+solid\s+var\(--brand\)/)
    expect(css).not.toMatch(
      /\.codex-proposal-proposed-input:focus\s*\{[^}]*outline:\s*none/,
    )
  })
})
