/**
 * P9 RECON-POLICY — main IPC for codex proposal review.
 * Uses BookManager-owned CodexStore + CodexProposalStore only (never self-load).
 */
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  CodexProposalReviewService,
  type CodexProposalStore,
  type CodexStore,
} from '@muses/writing-core'
import type {
  CodexProposalFieldEdit as WireFieldEdit,
  CodexProposalUpdatedEvent,
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract.js'
import type {
  CodexProposalFieldEdit as CoreFieldEdit,
} from '@muses/writing-core'

type Broadcast = <K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
) => void

type HandlerIpcMain = Pick<typeof ipcMain, 'handle'>

type CurrentBook = {
  summary: { bookId: string; path: string }
  codexStore: CodexStore
  codexProposalStore: CodexProposalStore
}

export interface CodexProposalHandlersDeps {
  getCurrentBook: () => CurrentBook | null
  ipcMain?: HandlerIpcMain
  broadcast?: Broadcast
  /** Injectable for tests. Default constructs service from current book stores. */
  createService?: (
    codexStore: CodexStore,
    proposalStore: CodexProposalStore,
  ) => CodexProposalReviewService
}

export class CodexProposalHandlers {
  constructor(
    private readonly deps: {
      getCurrentBook: () => CurrentBook | null
      broadcast: Broadcast
      createService: (
        codexStore: CodexStore,
        proposalStore: CodexProposalStore,
      ) => CodexProposalReviewService
    },
  ) {}

  list(
    input: IpcRequest['codex-proposal:list'],
  ): IpcResponse['codex-proposal:list'] {
    const book = this.requireCurrentBook(input.bookId)
    const service = this.service(book)
    return service.list(input.status)
  }

  read(
    input: IpcRequest['codex-proposal:read'],
  ): IpcResponse['codex-proposal:read'] {
    const book = this.requireCurrentBook(input.bookId)
    const service = this.service(book)
    const detail = service.read(assertNonEmpty(input.proposalId, 'proposalId'))
    if (!detail) return null
    return {
      proposal: detail.proposal,
      rows: [...detail.rows],
      conflicts: [...detail.conflicts],
    }
  }

  accept(
    input: IpcRequest['codex-proposal:accept'],
  ): IpcResponse['codex-proposal:accept'] {
    const book = this.requireCurrentBook(input.bookId)
    const service = this.service(book)
    const result = service.accept(
      assertNonEmpty(input.proposalId, 'proposalId'),
    )
    this.emitDecision(book.summary.bookId, result, 'accept')
    return toWireDecision(result)
  }

  acceptEdited(
    input: IpcRequest['codex-proposal:accept-edited'],
  ): IpcResponse['codex-proposal:accept-edited'] {
    const book = this.requireCurrentBook(input.bookId)
    const service = this.service(book)
    if (!Array.isArray(input.edits)) {
      throw Object.assign(new Error('edits must be an array'), {
        code: 'invalid_args',
      })
    }
    const coreEdits = input.edits.map((e, i) => mapWireEdit(e, i))
    const result = service.accept(
      assertNonEmpty(input.proposalId, 'proposalId'),
      coreEdits,
    )
    this.emitDecision(book.summary.bookId, result, 'accept-edited')
    return toWireDecision(result)
  }

  reject(
    input: IpcRequest['codex-proposal:reject'],
  ): IpcResponse['codex-proposal:reject'] {
    const book = this.requireCurrentBook(input.bookId)
    const service = this.service(book)
    if (input.reason !== undefined && typeof input.reason !== 'string') {
      throw Object.assign(new Error('reason must be a string when provided'), {
        code: 'invalid_args',
      })
    }
    const result = service.reject(
      assertNonEmpty(input.proposalId, 'proposalId'),
      input.reason,
    )
    this.emitDecision(book.summary.bookId, result, 'reject')
    return toWireDecision(result)
  }

  private service(book: CurrentBook): CodexProposalReviewService {
    return this.deps.createService(book.codexStore, book.codexProposalStore)
  }

  private requireCurrentBook(bookId: unknown): CurrentBook {
    if (typeof bookId !== 'string' || bookId.trim().length === 0) {
      throw Object.assign(new Error('bookId must be a non-empty string'), {
        code: 'invalid_args',
      })
    }
    const current = this.deps.getCurrentBook()
    if (!current) {
      throw Object.assign(new Error('no active book'), { code: 'no_book' })
    }
    if (current.summary.bookId !== bookId) {
      throw Object.assign(
        new Error(
          `bookId mismatch: request ${bookId} !== current ${current.summary.bookId}`,
        ),
        { code: 'book_mismatch' },
      )
    }
    return current
  }

  private emitDecision(
    bookId: string,
    result: {
      outcome: string
      proposal: { id: string }
      changedIds: readonly string[]
    },
    reason: CodexProposalUpdatedEvent['reason'],
  ): void {
    // Always notify proposal status change after a successful service return
    // (including noop/conflict that still advanced proposal metadata).
    this.deps.broadcast('event:codex-proposal-updated', {
      bookId,
      proposalId: result.proposal.id,
      proposal: result.proposal as CodexProposalUpdatedEvent['proposal'],
      reason,
      changedIds: [...result.changedIds],
    })
    if (result.changedIds.length > 0) {
      this.deps.broadcast('event:codex-changed', {
        bookId,
        changedIds: [...result.changedIds],
        reason: 'proposal-accepted',
      })
    }
  }
}

export function wireCodexProposalHandlers(
  deps: CodexProposalHandlersDeps,
): CodexProposalHandlers {
  const resolved = {
    getCurrentBook: deps.getCurrentBook,
    broadcast:
      deps.broadcast
      ?? ((channel, payload) => {
        // no-op default for tests that omit broadcast
        void channel
        void payload
      }),
    createService:
      deps.createService
      ?? ((codexStore, proposalStore) =>
        new CodexProposalReviewService(codexStore, proposalStore)),
  }
  const handlers = new CodexProposalHandlers(resolved)
  const main = deps.ipcMain ?? ipcMain

  main.handle(
    'codex-proposal:list',
    (_e: IpcMainInvokeEvent, input: IpcRequest['codex-proposal:list']) =>
      handlers.list(assertObject(input)),
  )
  main.handle(
    'codex-proposal:read',
    (_e: IpcMainInvokeEvent, input: IpcRequest['codex-proposal:read']) =>
      handlers.read(assertObject(input)),
  )
  main.handle(
    'codex-proposal:accept',
    (_e: IpcMainInvokeEvent, input: IpcRequest['codex-proposal:accept']) =>
      handlers.accept(assertObject(input)),
  )
  main.handle(
    'codex-proposal:accept-edited',
    (
      _e: IpcMainInvokeEvent,
      input: IpcRequest['codex-proposal:accept-edited'],
    ) => handlers.acceptEdited(assertObject(input)),
  )
  main.handle(
    'codex-proposal:reject',
    (_e: IpcMainInvokeEvent, input: IpcRequest['codex-proposal:reject']) =>
      handlers.reject(assertObject(input)),
  )

  return handlers
}

// ── mapping / guards ───────────────────────────────────────────────────

function mapWireEdit(wire: WireFieldEdit, index: number): CoreFieldEdit {
  if (
    !wire
    || typeof wire !== 'object'
    || typeof wire.intentIndex !== 'number'
    || !Number.isInteger(wire.intentIndex)
    || wire.intentIndex < 0
  ) {
    throw Object.assign(
      new Error(`edits[${index}].intentIndex must be a non-negative integer`),
      { code: 'invalid_edit' },
    )
  }
  if (typeof wire.field !== 'string' || wire.field.trim().length === 0) {
    throw Object.assign(
      new Error(`edits[${index}].field must be a non-empty string`),
      { code: 'invalid_edit' },
    )
  }
  const edit = wire.edit
  if (!edit || typeof edit !== 'object' || !('kind' in edit)) {
    throw Object.assign(
      new Error(`edits[${index}].edit must be {kind:set|unset}`),
      { code: 'invalid_edit' },
    )
  }
  if (edit.kind === 'unset') {
    // Unset must not carry a value key (even undefined) — fail closed.
    if (Object.prototype.hasOwnProperty.call(edit, 'value')) {
      throw Object.assign(
        new Error(
          `edits[${index}].edit.unset must not include value (got own property)`,
        ),
        { code: 'invalid_edit' },
      )
    }
    return {
      intentIndex: wire.intentIndex,
      field: wire.field,
      kind: 'unset',
    }
  }
  if (edit.kind === 'set') {
    if (!Object.prototype.hasOwnProperty.call(edit, 'value')) {
      throw Object.assign(
        new Error(`edits[${index}].edit.set requires explicit value`),
        { code: 'invalid_edit' },
      )
    }
    // Explicit value: undefined is invalid (do not silent-unset).
    if (edit.value === undefined) {
      throw Object.assign(
        new Error(
          `edits[${index}].edit.set value must not be undefined (use unset)`,
        ),
        { code: 'invalid_edit' },
      )
    }
    return {
      intentIndex: wire.intentIndex,
      field: wire.field,
      kind: 'set',
      value: edit.value,
    }
  }
  throw Object.assign(
    new Error(`edits[${index}].edit.kind must be set|unset`),
    { code: 'invalid_edit' },
  )
}

function toWireDecision(
  result: {
    outcome: 'applied' | 'noop' | 'conflict'
    proposal: IpcResponse['codex-proposal:accept']['proposal']
    changedIds: readonly string[]
    rows: readonly IpcResponse['codex-proposal:accept']['rows'][number][]
    conflicts: readonly IpcResponse['codex-proposal:accept']['conflicts'][number][]
  },
): IpcResponse['codex-proposal:accept'] {
  return {
    outcome: result.outcome,
    proposal: result.proposal,
    changedIds: [...result.changedIds],
    rows: result.rows.map((r) => ({ ...r })),
    conflicts: result.conflicts.map((c) => ({ ...c })),
  }
}

function assertObject<T extends object>(input: unknown): T {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('IPC payload must be an object'), {
      code: 'invalid_args',
    })
  }
  return input as T
}

function assertNonEmpty(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw Object.assign(new Error(`${label} must be a non-empty string`), {
      code: 'invalid_args',
    })
  }
  return value
}
