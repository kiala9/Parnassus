import { describe, it, expect, expectTypeOf } from 'vitest'
import type {
  CodexProposalDecisionResult,
  CodexProposalFieldEdit,
  CodexProposalFieldRow,
  CodexProposalReviewDetail,
  CodexProposalUpdatedEvent,
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from './ipc-contract.js'

describe('codex-proposal IPC contract', () => {
  it('declares list/read/accept/accept-edited/reject channels (no upsert)', () => {
    expectTypeOf<IpcRequest['codex-proposal:list']>().toEqualTypeOf<{
      bookId: string
      status?: 'pending' | 'applied' | 'rejected' | 'conflict' | 'superseded'
    }>()
    expectTypeOf<IpcRequest['codex-proposal:read']>().toEqualTypeOf<{
      bookId: string
      proposalId: string
    }>()
    expectTypeOf<IpcRequest['codex-proposal:accept']>().toEqualTypeOf<{
      bookId: string
      proposalId: string
    }>()
    expectTypeOf<IpcRequest['codex-proposal:reject']>().toEqualTypeOf<{
      bookId: string
      proposalId: string
      reason?: string
    }>()

    type AcceptEdited = IpcRequest['codex-proposal:accept-edited']
    expectTypeOf<AcceptEdited>().toMatchTypeOf<{
      bookId: string
      proposalId: string
      edits: CodexProposalFieldEdit[]
    }>()

    // Explicit set/unset — unset must not be guessed from undefined value.
    const setEdit: CodexProposalFieldEdit = {
      intentIndex: 0,
      field: 'data.currentLocation',
      edit: { kind: 'set', value: '皇城' },
    }
    const unsetEdit: CodexProposalFieldEdit = {
      intentIndex: 0,
      field: 'data.currentState',
      edit: { kind: 'unset' },
    }
    expect(setEdit.edit.kind).toBe('set')
    expect(unsetEdit.edit.kind).toBe('unset')

    expectTypeOf<IpcResponse['codex-proposal:list']>().toMatchTypeOf<
      Array<{ id: string; bookId: string; status: string }>
    >()
    expectTypeOf<IpcResponse['codex-proposal:read']>().toEqualTypeOf<
      CodexProposalReviewDetail | null
    >()
    expectTypeOf<IpcResponse['codex-proposal:accept']>().toEqualTypeOf<
      CodexProposalDecisionResult
    >()
    expectTypeOf<IpcResponse['codex-proposal:accept-edited']>().toEqualTypeOf<
      CodexProposalDecisionResult
    >()
    expectTypeOf<IpcResponse['codex-proposal:reject']>().toEqualTypeOf<
      CodexProposalDecisionResult
    >()

    // No renderer upsert channel on the contract.
    type UpsertKey = Extract<keyof IpcRequest, 'codex-proposal:upsert'>
    expectTypeOf<UpsertKey>().toEqualTypeOf<never>()
  })

  it('defines ReviewDetail / FieldRow / DecisionResult / updated event shapes', () => {
    const row: CodexProposalFieldRow = {
      intentIndex: 0,
      field: 'data.currentLocation',
      base: '山门',
      current: '山门',
      proposed: '皇城',
      evidence: 'e',
      outcome: 'apply',
    }
    const detail: CodexProposalReviewDetail = {
      proposal: {
        id: 'p1',
        bookId: 'book-1',
        intents: [
          {
            action: 'create',
            entry: { kind: 'glossary', name: 'g', data: { fields: {} } },
            expectedVersion: null,
            evidence: { note: 'n', refs: ['r'] },
            sourceChapter: 1,
          },
        ],
        status: 'pending',
        createdAt: '2026-07-19T00:00:00.000Z',
      },
      rows: [row],
      conflicts: [],
    }
    const decision: CodexProposalDecisionResult = {
      outcome: 'applied',
      proposal: detail.proposal,
      changedIds: ['codex:glossary:g'],
      rows: [row],
      conflicts: [],
    }
    const event: CodexProposalUpdatedEvent = {
      bookId: 'book-1',
      proposalId: 'p1',
      proposal: detail.proposal,
      reason: 'accept',
      changedIds: ['codex:glossary:g'],
    }

    expectTypeOf<RendererEvents['event:codex-proposal-updated']>().toEqualTypeOf<
      CodexProposalUpdatedEvent
    >()
    expect([detail.rows.length, decision.outcome, event.reason]).toEqual([1, 'applied', 'accept'])
  })
})
