import { describe, it, expect } from 'vitest'
import type {
  IpcRequest,
  IpcResponse,
  CodexHistoryRef,
  CodexIntegrityReport,
  CodexChangedEvent,
} from './ipc-contract.js'

describe('codex IPC contract types', () => {
  it('request/response/DTO shapes are wired (compile-time fixture)', () => {
    const req: IpcRequest['codex:upsert'] = {
      bookId: 'b',
      entry: { kind: 'glossary', name: 'g', data: { fields: { k: 'v' } } },
      expectedVersion: null,
    }
    const ref: CodexHistoryRef = { id: 'x', version: 1, updatedAt: 't', path: 'p' }
    const report: CodexIntegrityReport = { internalDangling: [] }
    const ev: CodexChangedEvent = { bookId: 'b', changedIds: ['codex:glossary:x'], reason: 'seed' }
    const del: IpcResponse['codex:delete'] = { deleted: true, report }
    expect([
      req.bookId,
      ref.id,
      report.internalDangling.length,
      ev.reason,
      del.deleted,
    ]).toBeTruthy()
  })
})
