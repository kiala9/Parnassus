import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { CodexChangeProposal } from '@muses/writing-contracts'
import type { CodexProposalReviewService } from '@muses/writing-core'
import { wireCodexProposalHandlers } from './codex-proposal-handlers.js'

type Handler = (_event: unknown, input: unknown) => unknown

class IpcMainMock {
  readonly handlers = new Map<string, Handler>()

  handle(channel: string, handler: Handler): void {
    this.handlers.set(channel, handler)
  }

  invoke(channel: string, input: unknown): unknown {
    const handler = this.handlers.get(channel)
    if (!handler) throw new Error(`missing handler ${channel}`)
    return handler({ sender: { send: vi.fn() } }, input)
  }
}

const proposal = (
  overrides: Partial<CodexChangeProposal> = {},
): CodexChangeProposal =>
  ({
    id: 'prop-1',
    bookId: 'book-1',
    status: 'pending',
    createdAt: '2026-07-20T00:00:00.000Z',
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
        evidence: { note: 'moved', refs: ['loc/0'] },
        sourceChapter: 3,
      },
    ],
    fieldDeltas: [],
    generatedBy: { agent: 'reconciler' },
    ...overrides,
  }) as CodexChangeProposal

describe('CodexProposalHandlers', () => {
  let ipcMain: IpcMainMock
  let broadcasts: Array<{ channel: string; payload: unknown }>
  let service: {
    list: ReturnType<typeof vi.fn>
    read: ReturnType<typeof vi.fn>
    accept: ReturnType<typeof vi.fn>
    reject: ReturnType<typeof vi.fn>
  }
  let currentBookId: string

  beforeEach(() => {
    ipcMain = new IpcMainMock()
    broadcasts = []
    currentBookId = 'book-1'
    service = {
      list: vi.fn(() => [proposal()]),
      read: vi.fn(() => ({
        proposal: proposal(),
        rows: [
          {
            intentIndex: 0,
            field: 'data.currentLocation',
            base: '旧京',
            current: '旧京',
            proposed: '皇城',
            evidence: 'moved',
            outcome: 'apply' as const,
          },
        ],
        conflicts: [],
      })),
      accept: vi.fn(() => ({
        outcome: 'applied' as const,
        proposal: proposal({ status: 'applied' }),
        changedIds: ['codex:character:lin'],
        rows: [],
        conflicts: [],
      })),
      reject: vi.fn(() => ({
        outcome: 'applied' as const,
        proposal: proposal({ status: 'rejected' }),
        changedIds: [],
        rows: [],
        conflicts: [],
      })),
    }

    wireCodexProposalHandlers({
      ipcMain: ipcMain as never,
      getCurrentBook: () => ({
        summary: { bookId: currentBookId, path: '/tmp/book' },
        codexStore: {} as never,
        codexProposalStore: {} as never,
      }),
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      createService: () => service as unknown as CodexProposalReviewService,
    })
  })

  it('registers five channels', () => {
    expect([...ipcMain.handlers.keys()].sort()).toEqual([
      'codex-proposal:accept',
      'codex-proposal:accept-edited',
      'codex-proposal:list',
      'codex-proposal:read',
      'codex-proposal:reject',
    ])
  })

  it('list / read happy path', () => {
    const listed = ipcMain.invoke('codex-proposal:list', {
      bookId: 'book-1',
      status: 'pending',
    })
    expect(service.list).toHaveBeenCalledWith('pending')
    expect(listed).toHaveLength(1)

    const detail = ipcMain.invoke('codex-proposal:read', {
      bookId: 'book-1',
      proposalId: 'prop-1',
    }) as { proposal: { id: string }; rows: unknown[] }
    expect(service.read).toHaveBeenCalledWith('prop-1')
    expect(detail?.proposal.id).toBe('prop-1')
    expect(detail?.rows).toHaveLength(1)
  })

  it('rejects cross-book and invalid payloads (zero events)', () => {
    expect(() =>
      ipcMain.invoke('codex-proposal:list', { bookId: 'other-book' }),
    ).toThrow(/bookId mismatch/)
    expect(() => ipcMain.invoke('codex-proposal:list', null)).toThrow(
      /must be an object/,
    )
    expect(() =>
      ipcMain.invoke('codex-proposal:accept', {
        bookId: 'book-1',
        proposalId: '',
      }),
    ).toThrow(/proposalId/)
    expect(() =>
      ipcMain.invoke('codex-proposal:reject', {
        bookId: 'book-1',
        proposalId: 'prop-1',
        reason: { malformed: true },
      }),
    ).toThrow(/reason must be a string/)
    expect(service.reject).not.toHaveBeenCalled()
    expect(broadcasts).toEqual([])
  })

  it('accept broadcasts proposal-updated + codex-changed when changedIds non-empty', () => {
    const result = ipcMain.invoke('codex-proposal:accept', {
      bookId: 'book-1',
      proposalId: 'prop-1',
    }) as { outcome: string; changedIds: string[] }
    expect(result.outcome).toBe('applied')
    expect(service.accept).toHaveBeenCalledWith('prop-1')
    expect(broadcasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: 'event:codex-proposal-updated',
          payload: expect.objectContaining({
            bookId: 'book-1',
            proposalId: 'prop-1',
            reason: 'accept',
            changedIds: ['codex:character:lin'],
          }),
        }),
        expect.objectContaining({
          channel: 'event:codex-changed',
          payload: expect.objectContaining({
            bookId: 'book-1',
            reason: 'proposal-accepted',
            changedIds: ['codex:character:lin'],
          }),
        }),
      ]),
    )
  })

  it('accept-edited maps wire edit DTO to core flat edits', () => {
    ipcMain.invoke('codex-proposal:accept-edited', {
      bookId: 'book-1',
      proposalId: 'prop-1',
      edits: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          edit: { kind: 'set', value: '皇城内城' },
        },
        {
          intentIndex: 0,
          field: 'data.currentState',
          edit: { kind: 'unset' },
        },
      ],
    })
    expect(service.accept).toHaveBeenCalledWith('prop-1', [
      {
        intentIndex: 0,
        field: 'data.currentLocation',
        kind: 'set',
        value: '皇城内城',
      },
      {
        intentIndex: 0,
        field: 'data.currentState',
        kind: 'unset',
      },
    ])
    expect(
      broadcasts.some((b) => b.channel === 'event:codex-proposal-updated'),
    ).toBe(true)
  })

  it('accept-edited rejects silent set without value', () => {
    expect(() =>
      ipcMain.invoke('codex-proposal:accept-edited', {
        bookId: 'book-1',
        proposalId: 'prop-1',
        edits: [
          {
            intentIndex: 0,
            field: 'data.currentLocation',
            edit: { kind: 'set' },
          },
        ],
      }),
    ).toThrow(/explicit value/)
    expect(broadcasts).toEqual([])
  })

  it('accept-edited rejects set with value === undefined', () => {
    expect(() =>
      ipcMain.invoke('codex-proposal:accept-edited', {
        bookId: 'book-1',
        proposalId: 'prop-1',
        edits: [
          {
            intentIndex: 0,
            field: 'data.currentLocation',
            edit: { kind: 'set', value: undefined },
          },
        ],
      }),
    ).toThrow(/must not be undefined/)
    expect(service.accept).not.toHaveBeenCalled()
    expect(broadcasts).toEqual([])
  })

  it('accept-edited rejects unset that carries own value property', () => {
    expect(() =>
      ipcMain.invoke('codex-proposal:accept-edited', {
        bookId: 'book-1',
        proposalId: 'prop-1',
        edits: [
          {
            intentIndex: 0,
            field: 'data.currentLocation',
            edit: { kind: 'unset', value: 'noise' },
          },
        ],
      }),
    ).toThrow(/must not include value/)
    expect(service.accept).not.toHaveBeenCalled()
    expect(broadcasts).toEqual([])
  })

  it('reject broadcasts proposal-updated without codex-changed when no mutations', () => {
    ipcMain.invoke('codex-proposal:reject', {
      bookId: 'book-1',
      proposalId: 'prop-1',
      reason: 'nope',
    })
    expect(service.reject).toHaveBeenCalledWith('prop-1', 'nope')
    expect(broadcasts).toEqual([
      expect.objectContaining({
        channel: 'event:codex-proposal-updated',
        payload: expect.objectContaining({
          reason: 'reject',
          changedIds: [],
        }),
      }),
    ])
    expect(
      broadcasts.some((b) => b.channel === 'event:codex-changed'),
    ).toBe(false)
  })

  it('conflict/noop still emit proposal-updated but not codex-changed without changedIds', () => {
    service.accept.mockReturnValueOnce({
      outcome: 'conflict',
      proposal: proposal({ status: 'conflict' }),
      changedIds: [],
      rows: [],
      conflicts: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          reason: 'divergent',
          base: 'a',
          current: 'b',
          proposed: 'c',
        },
      ],
    })
    const r = ipcMain.invoke('codex-proposal:accept', {
      bookId: 'book-1',
      proposalId: 'prop-1',
    }) as { outcome: string }
    expect(r.outcome).toBe('conflict')
    expect(
      broadcasts.some((b) => b.channel === 'event:codex-proposal-updated'),
    ).toBe(true)
    expect(
      broadcasts.some((b) => b.channel === 'event:codex-changed'),
    ).toBe(false)
  })

  it('service throw → zero events', () => {
    service.accept.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    expect(() =>
      ipcMain.invoke('codex-proposal:accept', {
        bookId: 'book-1',
        proposalId: 'prop-1',
      }),
    ).toThrow(/boom/)
    expect(broadcasts).toEqual([])
  })
})
