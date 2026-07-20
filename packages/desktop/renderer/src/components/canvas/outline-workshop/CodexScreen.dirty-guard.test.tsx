// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
import type { CodexEntry } from '@muses/writing-contracts'
import { CodexScreen } from './CodexScreen.js'
import {
  clearWorkshopDirtyGuardForTesting,
  runWorkshopDirtyGuard,
} from './workshop-dirty-registry.js'

const mk = (id: string, name: string): CodexEntry =>
  ({
    id,
    kind: 'character',
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: [],
    data: { role: 'minor', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
  }) as unknown as CodexEntry

const entryA = mk('a', '林秋')
const entryB = mk('b', '楚昭')

beforeEach(() => {
  ;(globalThis as any).window.muses = {
    codex: {
      list: vi.fn().mockResolvedValue([entryA, entryB]),
      upsert: vi.fn().mockResolvedValue(entryA),
      delete: vi.fn().mockResolvedValue({ deleted: true }),
      onChange: vi.fn().mockReturnValue(() => {}),
    },
    codexProposal: {
      list: vi.fn().mockResolvedValue([
        {
          id: 'p1',
          bookId: 'b',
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
          rationale: '迁至皇城',
          status: 'pending',
          fieldDeltas: [
            { field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: 'e' },
          ],
          createdAt: '2026-07-19T00:00:00.000Z',
          generatedBy: { agent: 'reconciler' },
        },
      ]),
      read: vi.fn().mockResolvedValue({
        proposal: {
          id: 'p1',
          bookId: 'b',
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
          rationale: '迁至皇城',
          status: 'pending',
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
            evidence: 'e',
            outcome: 'apply',
          },
        ],
        conflicts: [],
      }),
      accept: vi.fn(),
      acceptEdited: vi.fn(),
      reject: vi.fn(),
      onChange: vi.fn().mockReturnValue(() => {}),
    },
  }
})

afterEach(() => {
  clearWorkshopDirtyGuardForTesting()
  cleanup()
  ;(globalThis as any).window.muses = undefined
})

function clickEntry(name: string) {
  const btn = screen.getByText(name).closest('button')
  expect(btn).not.toBeNull()
  fireEvent.click(btn!)
}

async function renderSelectedAndDirty(confirmStub: (m: string) => boolean, onClose = vi.fn()) {
  render(
    <CodexScreen bookId="b" bookTitle="矿城" onClose={onClose} confirmDiscard={confirmStub} />,
  )
  await screen.findByText('林秋')
  clickEntry('林秋')
  const nameInput = (await screen.findByLabelText('词条名称')) as HTMLInputElement
  fireEvent.change(nameInput, { target: { value: '林秋改' } })
  return { onClose }
}

describe('CodexScreen dirty guard', () => {
  it('prompts and keeps the current entry when a switch is declined', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    await renderSelectedAndDirty(confirmStub)
    clickEntry('楚昭')
    expect(confirmStub).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText('词条名称') as HTMLInputElement).value).toBe('林秋改')
  })

  it('switches entries when discard is accepted', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    await renderSelectedAndDirty(confirmStub)
    clickEntry('楚昭')
    expect(confirmStub).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect((screen.getByLabelText('词条名称') as HTMLInputElement).value).toBe('楚昭'),
    )
  })

  it('does not prompt when switching with no unsaved edits', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    render(<CodexScreen bookId="b" bookTitle="矿城" onClose={vi.fn()} confirmDiscard={confirmStub} />)
    await screen.findByText('林秋')
    clickEntry('林秋')
    clickEntry('楚昭')
    expect(confirmStub).not.toHaveBeenCalled()
  })

  it('blocks onClose while dirty when the prompt is declined', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    const { onClose } = await renderSelectedAndDirty(confirmStub)
    fireEvent.click(screen.getByLabelText('关闭秘典'))
    expect(confirmStub).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('registers a workshop dirty guard that blocks a book switch while dirty', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    await renderSelectedAndDirty(confirmStub)
    const proceed = await runWorkshopDirtyGuard()
    expect(confirmStub).toHaveBeenCalled()
    expect(proceed).toBe(false)
  })

  it('prompts when leaving a dirty proposal draft', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    const onClose = vi.fn()
    render(
      <CodexScreen bookId="b" bookTitle="矿城" onClose={onClose} confirmDiscard={confirmStub} />,
    )
    await screen.findByText('待审变更')
    fireEvent.click(screen.getByText('迁至皇城'))
    const input = await screen.findByLabelText('编辑 data.currentLocation')
    fireEvent.change(input, { target: { value: '北境' } })

    clickEntry('林秋')
    expect(confirmStub).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe('北境')

    fireEvent.click(screen.getByLabelText('关闭秘典'))
    expect(confirmStub).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps proposal dirty after acceptEdited conflict', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    const onClose = vi.fn()
    const acceptEdited = window.muses!.codexProposal.acceptEdited as ReturnType<typeof vi.fn>
    acceptEdited.mockResolvedValue({
      outcome: 'conflict',
      proposal: {
        id: 'p1',
        bookId: 'b',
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
        rationale: '迁至皇城',
        status: 'conflict',
        createdAt: '2026-07-19T00:00:00.000Z',
        generatedBy: { agent: 'reconciler' },
      },
      changedIds: [],
      rows: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          base: '山门',
          current: '边关',
          proposed: '皇城',
          evidence: 'e',
          outcome: 'conflict',
        },
      ],
      conflicts: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          reason: 'divergent',
          base: '山门',
          current: '边关',
          proposed: '皇城',
        },
      ],
    })

    render(
      <CodexScreen bookId="b" bookTitle="矿城" onClose={onClose} confirmDiscard={confirmStub} />,
    )
    await screen.findByText('待审变更')
    fireEvent.click(screen.getByText('迁至皇城'))
    const input = await screen.findByLabelText('编辑 data.currentLocation')
    fireEvent.change(input, { target: { value: '北境' } })
    fireEvent.click(screen.getByRole('button', { name: '编辑后采纳' }))

    await waitFor(() => expect(acceptEdited).toHaveBeenCalled())
    await screen.findByText(/冲突 1/)
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境',
    )

    fireEvent.click(screen.getByLabelText('关闭秘典'))
    expect(confirmStub).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('requestedProposalId selects via dirty guard and clears the request identity', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    const onClear = vi.fn()
    const read = window.muses!.codexProposal.read as ReturnType<typeof vi.fn>

    const { rerender } = render(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId={null}
        requestedProposalToken={null}
        onClearRequestedProposal={onClear}
      />,
    )
    await screen.findByText('待审变更')

    rerender(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId="p1"
        requestedProposalToken={7}
        onClearRequestedProposal={onClear}
      />,
    )

    await waitFor(() => expect(read).toHaveBeenCalledWith({ bookId: 'b', proposalId: 'p1' }))
    await screen.findByLabelText('编辑 data.currentLocation')
    await waitFor(() =>
      expect(onClear).toHaveBeenCalledWith({ proposalId: 'p1', token: 7 }),
    )
  })

  it('requestedProposalId with dirty draft prompts and does not select when declined', async () => {
    const confirmStub = vi.fn().mockReturnValue(false)
    const onClear = vi.fn()
    const read = window.muses!.codexProposal.read as ReturnType<typeof vi.fn>

    const { rerender } = render(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId={null}
        requestedProposalToken={null}
        onClearRequestedProposal={onClear}
      />,
    )
    await screen.findByText('待审变更')
    fireEvent.click(screen.getByText('迁至皇城'))
    const input = await screen.findByLabelText('编辑 data.currentLocation')
    fireEvent.change(input, { target: { value: '北境' } })
    const callsBefore = read.mock.calls.length

    rerender(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId="p-other"
        requestedProposalToken={3}
        onClearRequestedProposal={onClear}
      />,
    )

    await waitFor(() => expect(confirmStub).toHaveBeenCalled())
    expect(onClear).toHaveBeenCalledWith({ proposalId: 'p-other', token: 3 })
    expect(read.mock.calls.length).toBe(callsBefore)
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境',
    )
  })

  it('A/B out-of-order: completing A finally clears only A identity; B selection stays', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    const onClear = vi.fn()
    const read = window.muses!.codexProposal.read as ReturnType<typeof vi.fn>

    type Detail = Awaited<ReturnType<typeof window.muses.codexProposal.read>>
    let resolveA: (value: Detail) => void
    const readA = new Promise<Detail>((resolve) => {
      resolveA = resolve
    })

    const detailFor = (id: string): NonNullable<Detail> => ({
      proposal: {
        id,
        bookId: 'b',
        intents: [
          {
            action: 'update',
            id: 'codex:character:lin',
            kind: 'character',
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: 'character',
              ops: [{ op: 'set', field: 'data.currentLocation', value: id }],
            },
            evidence: {
              note: 'n',
              refs: ['r'],
              field: 'data.currentLocation',
              base: '山门',
              proposed: id,
            },
            sourceChapter: 7,
          },
        ],
        rationale: id === 'pA' ? '提案A' : '迁至皇城',
        status: 'pending',
        createdAt: '2026-07-19T00:00:00.000Z',
        generatedBy: { agent: 'reconciler' },
      },
      rows: [
        {
          intentIndex: 0,
          field: 'data.currentLocation',
          base: '山门',
          current: '山门',
          proposed: id,
          evidence: 'e',
          outcome: 'apply',
        },
      ],
      conflicts: [],
    })

    // Ensure pA is listable so select can proceed; p1 already in list.
    const list = window.muses!.codexProposal.list as ReturnType<typeof vi.fn>
    list.mockResolvedValue([
      {
        id: 'pA',
        bookId: 'b',
        intents: [],
        rationale: '提案A',
        status: 'pending',
        fieldDeltas: [],
        createdAt: '2026-07-19T00:00:00.000Z',
        generatedBy: { agent: 'reconciler' },
      },
      {
        id: 'p1',
        bookId: 'b',
        intents: [],
        rationale: '迁至皇城',
        status: 'pending',
        fieldDeltas: [{ field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: 'e' }],
        createdAt: '2026-07-19T00:00:00.000Z',
        generatedBy: { agent: 'reconciler' },
      },
    ])

    read.mockImplementation(({ proposalId }: { proposalId: string }) => {
      if (proposalId === 'pA') return readA
      return Promise.resolve(detailFor(proposalId))
    })

    const { rerender } = render(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId={null}
        requestedProposalToken={null}
        onClearRequestedProposal={onClear}
      />,
    )
    await screen.findByText('待审变更')

    rerender(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId="pA"
        requestedProposalToken={1}
        onClearRequestedProposal={onClear}
      />,
    )
    await waitFor(() => expect(read).toHaveBeenCalledWith({ bookId: 'b', proposalId: 'pA' }))

    rerender(
      <CodexScreen
        bookId="b"
        bookTitle="矿城"
        onClose={vi.fn()}
        confirmDiscard={confirmStub}
        requestedProposalId="p1"
        requestedProposalToken={2}
        onClearRequestedProposal={onClear}
      />,
    )
    await screen.findByLabelText('编辑 data.currentLocation')
    await waitFor(() =>
      expect(onClear).toHaveBeenCalledWith({ proposalId: 'p1', token: 2 }),
    )

    onClear.mockClear()
    await act(async () => {
      resolveA!(detailFor('pA'))
      await Promise.resolve()
    })
    await waitFor(() =>
      expect(onClear).toHaveBeenCalledWith({ proposalId: 'pA', token: 1 }),
    )
    // Still showing B (p1), not overwritten by stale A.
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      'p1',
    )
  })

  it('deferred create upsert does not select(null) / clobber proposal selection', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    const upsert = window.muses!.codex.upsert as ReturnType<typeof vi.fn>
    let resolveUpsert: (value: CodexEntry) => void
    const upsertPromise = new Promise<CodexEntry>((resolve) => {
      resolveUpsert = resolve
    })
    upsert.mockReturnValueOnce(upsertPromise)

    const created = mk('new-char', '新词条')

    render(
      <CodexScreen bookId="b" bookTitle="矿城" onClose={vi.fn()} confirmDiscard={confirmStub} />,
    )
    await screen.findByText('待审变更')

    fireEvent.click(screen.getByLabelText('新建角色'))

    // While upsert pending, select a proposal
    fireEvent.click(screen.getByText('迁至皇城'))
    await screen.findByLabelText('编辑 data.currentLocation')

    await act(async () => {
      resolveUpsert!(created)
      await Promise.resolve()
      await Promise.resolve()
    })

    // Proposal review should still be visible — create completion must not wipe it.
    expect(screen.getByLabelText('编辑 data.currentLocation')).toBeTruthy()
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '皇城',
    )
  })

  it('deferred create does not wipe dirty draft when the same selected proposal is edited', async () => {
    const confirmStub = vi.fn().mockReturnValue(true)
    const upsert = window.muses!.codex.upsert as ReturnType<typeof vi.fn>
    let resolveUpsert: (value: CodexEntry) => void
    const upsertPromise = new Promise<CodexEntry>((resolve) => {
      resolveUpsert = resolve
    })
    upsert.mockReturnValueOnce(upsertPromise)

    render(
      <CodexScreen bookId="b" bookTitle="矿城" onClose={vi.fn()} confirmDiscard={confirmStub} />,
    )
    await screen.findByText('待审变更')

    // Clean selection first — navGen bump only happens on edit, not on select.
    fireEvent.click(screen.getByText('迁至皇城'))
    const input = await screen.findByLabelText('编辑 data.currentLocation')
    expect((input as HTMLInputElement).value).toBe('皇城')

    fireEvent.click(screen.getByLabelText('新建角色'))

    // Same proposal, edit while create is in flight (no navigation change).
    fireEvent.change(input, { target: { value: '北境草稿' } })
    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境草稿',
    )

    await act(async () => {
      resolveUpsert!(mk('new-char', '新词条'))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect((screen.getByLabelText('编辑 data.currentLocation') as HTMLInputElement).value).toBe(
      '北境草稿',
    )
    // Leaving still prompts — draft remained dirty / selected.
    fireEvent.click(screen.getByLabelText('关闭秘典'))
    expect(confirmStub).toHaveBeenCalled()
  })
})
