import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  CodexStore,
  checkCodexInternalIntegrity,
} from '@muses/writing-core'
import {
  CodexEntryInputSchema,
  CodexEntryPatchSchema,
  type CodexEntry,
  type CodexEntryInput,
} from '@muses/writing-contracts'
import type {
  CodexHistoryRef,
  CodexIntegrityReport,
  CodexChangeReason,
} from '../../shared/ipc-contract.js'

export interface CodexHandlersDeps {
  /**
   * Returns the single CodexStore instance held by BookManager for the
   * current book (the same instance injected into the Pipeline). null when
   * no book is open or bookId does not match the current book. CodexHandlers
   * MUST NOT self-load a separate store — a second instance would diverge
   * from the Pipeline's in-memory index (renderer edits invisible to the
   * Composer/Writer).
   */
  getCodexStore: (bookId: string) => CodexStore | null
}

export class CodexHandlers {
  constructor(private readonly deps: CodexHandlersDeps) {}

  /** Resolve the BookManager-owned store for the current book. */
  private store(bookId: string): CodexStore {
    const s = this.deps.getCodexStore(bookId)
    if (!s) throw new Error(`codex: no active book store for ${bookId}`)
    return s
  }

  /**
   * Emit after durable success.
   * Empty/blank changedIds is always a no-op (no event).
   */
  private emit(
    e: IpcMainInvokeEvent,
    bookId: string,
    reason: CodexChangeReason,
    changedIds: string[],
  ): void {
    const deduped = [...new Set(changedIds)].filter(Boolean)
    if (deduped.length === 0) return
    e.sender.send('event:codex-changed', {
      bookId,
      changedIds: deduped,
      reason,
    })
  }

  list(bookId: string): CodexEntry[] {
    return this.store(bookId).list()
  }

  read(bookId: string, id: string): CodexEntry | null {
    return this.store(bookId).get(id)
  }

  /**
   * OCC upsert: expectedVersion null = create; number = full-field replace update
   * of an existing entry the caller actually read.
   * Omitted optional envelope fields are unset; kind mismatch is fail-closed.
   * Entry is CodexEntryInputSchema.parse'd at the boundary (reject sneaky keys / missing data).
   * Create always stamps source=manual (cannot spoof architect/reconciler via IPC).
   */
  upsert(
    e: IpcMainInvokeEvent,
    bookId: string,
    entry: CodexEntryInput,
    expectedVersion: number | null,
  ): CodexEntry {
    const store = this.store(bookId)
    const parsed = CodexEntryInputSchema.safeParse(entry)
    if (!parsed.success) {
      throw Object.assign(new Error(`schema: ${parsed.error.message}`), { code: 'schema' })
    }
    const draft = parsed.data
    // Manual IPC boundary: never accept client source/sourceChapter (anti-spoof).
    const { source: _source, sourceChapter: _sourceChapter, ...clean } = draft
    const draftNoProv = clean as typeof draft
    if (expectedVersion === null) {
      // Force manual — explicit store source param wins over draft.source spoof.
      const saved = store.create({ ...draftNoProv, source: 'manual' }, 'manual')
      this.emit(e, bookId, 'upsert', [saved.id])
      return saved
    }
    const id = draftNoProv.id
    if (!id) {
      throw new Error('codex:upsert update requires entry.id')
    }
    const cur = store.get(id)
    if (!cur) {
      throw Object.assign(new Error(`missing id: ${id}`), { code: 'missing_id' })
    }
    if (draftNoProv.kind !== cur.kind) {
      throw Object.assign(
        new Error(`kind_mismatch: entry ${draftNoProv.kind} vs existing ${cur.kind}`),
        { code: 'kind_mismatch' },
      )
    }
    if (cur.version !== expectedVersion) {
      throw Object.assign(
        new Error(`version_mismatch: ${id} expected ${expectedVersion} actual ${cur.version}`),
        { code: 'version_mismatch' },
      )
    }

    type PatchOp =
      | { op: 'set'; field: string; value: unknown }
      | { op: 'unset'; field: string }
    const rawOps: PatchOp[] = []
    /** Structural equality (order-insensitive records) — avoids false bumps on key order. */
    const same = (a: unknown, b: unknown): boolean => {
      if (Object.is(a, b)) return true
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
      if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false
        return a.every((v, i) => same(v, b[i]))
      }
      if (Array.isArray(a) !== Array.isArray(b)) return false
      const ak = Object.keys(a as object).sort()
      const bk = Object.keys(b as object).sort()
      if (ak.length !== bk.length) return false
      return ak.every(
        (k, i) =>
          k === bk[i]
          && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
      )
    }

    if (draftNoProv.name !== cur.name) {
      rawOps.push({ op: 'set', field: 'name', value: draftNoProv.name })
    }

    const aliases = draftNoProv.aliases ?? []
    if (!same(aliases, cur.aliases)) rawOps.push({ op: 'set', field: 'aliases', value: aliases })
    const tags = draftNoProv.tags ?? []
    if (!same(tags, cur.tags)) rawOps.push({ op: 'set', field: 'tags', value: tags })
    const links = draftNoProv.links ?? []
    if (!same(links, cur.links)) rawOps.push({ op: 'set', field: 'links', value: links })
    const legacyKeys = draftNoProv.legacyKeys ?? []
    if (!same(legacyKeys, cur.legacyKeys)) {
      rawOps.push({ op: 'set', field: 'legacyKeys', value: legacyKeys })
    }

    // Full-replace: omitted status normalizes to active (create semantics).
    const nextStatus = draftNoProv.status ?? 'active'
    if (nextStatus !== cur.status) {
      rawOps.push({ op: 'set', field: 'status', value: nextStatus })
    }

    // Optional envelope: present → set; omitted → unset when currently set.
    const optionalUnsettable = [
      'description',
      'notes',
      'revealChapter',
      'visibilityRange',
    ] as const
    for (const field of optionalUnsettable) {
      const nextVal = draftNoProv[field]
      const prevVal = cur[field]
      if (nextVal !== undefined) {
        if (!same(nextVal, prevVal)) rawOps.push({ op: 'set', field, value: nextVal })
      } else if (prevVal !== undefined) {
        rawOps.push({ op: 'unset', field })
      }
    }

    // data is required on CodexEntryInput — always present after parse.
    {
      const nextData = draftNoProv.data as Record<string, unknown>
      const prevData = cur.data as Record<string, unknown>
      for (const [k, v] of Object.entries(nextData)) {
        if (v === undefined) continue
        if (!same(prevData[k], v)) rawOps.push({ op: 'set', field: `data.${k}`, value: v })
      }
      const DATA_UNSETTABLE: Record<string, readonly string[]> = {
        character: [
          'contrastDetail',
          'motivation',
          'weaknesses',
          'blindSpots',
          'quirkAllowlist',
          'signatureTics',
          'voice',
          'growthArc',
          'legacyRoleContent',
          'currentLocation',
          'currentState',
        ],
        hook: [
          'expectedPayoff',
          'payoffTiming',
          'promoted',
          'coreHook',
          'dependsOn',
          'lastAdvancedChapter',
          'notes',
          'hookStatus',
        ],
        secret: ['revealChapter', 'revealSchedule'],
        world_rule: ['forbiddenAbilities', 'raw'],
        cheat: ['sideEffects', 'currentLevel', 'progress'],
        glossary: [],
      }
      const unsettable = DATA_UNSETTABLE[cur.kind] ?? []
      for (const k of unsettable) {
        const omitted = !(k in nextData) || nextData[k] === undefined
        if (omitted && prevData[k] !== undefined) {
          rawOps.push({ op: 'unset', field: `data.${k}` })
        }
      }
    }

    if (rawOps.length === 0) {
      return cur // structural no-op — no event
    }
    const patchParse = CodexEntryPatchSchema.safeParse({ kind: cur.kind, ops: rawOps })
    if (!patchParse.success) {
      throw Object.assign(new Error(`schema: ${patchParse.error.message}`), { code: 'schema' })
    }
    const res = store.applyMutationBatch(
      [
        {
          action: 'update',
          id,
          kind: cur.kind,
          expectedVersion,
          baseVersion: expectedVersion,
          patch: patchParse.data,
          evidence: { note: 'codex:upsert IPC update' },
          sourceChapter: 0,
        },
      ],
      'manual',
    )
    if (!res.ok) {
      throw Object.assign(new Error(`${res.error.code}: ${res.error.message}`), {
        code: res.error.code,
      })
    }
    if (res.changedIds.length === 0) return cur
    const saved = store.get(id)!
    this.emit(e, bookId, 'upsert', res.changedIds)
    return saved
  }

  /**
   * OCC delete — expectedVersion required (the version the caller actually read).
   */
  delete(
    e: IpcMainInvokeEvent,
    bookId: string,
    id: string,
    expectedVersion: number,
  ): { deleted: boolean; report: CodexIntegrityReport } {
    const { deleted, internalDangling } = this.store(bookId).delete(id, expectedVersion)
    if (deleted) this.emit(e, bookId, 'archive', [id])
    return { deleted, report: { internalDangling } }
  }

  history(bookId: string, id: string): CodexHistoryRef[] {
    return this.store(bookId).history(id)
  }

  integrity(bookId: string): CodexIntegrityReport {
    return { internalDangling: checkCodexInternalIntegrity(this.store(bookId)) }
  }
}

export function wireCodexHandlers(deps: CodexHandlersDeps): CodexHandlers {
  const h = new CodexHandlers(deps)
  ipcMain.handle('codex:list', (_e, i: { bookId: string }) => h.list(i.bookId))
  ipcMain.handle('codex:read', (_e, i: { bookId: string; id: string }) => h.read(i.bookId, i.id))
  ipcMain.handle(
    'codex:upsert',
    (e, i: { bookId: string; entry: CodexEntryInput; expectedVersion: number | null }) =>
      h.upsert(e, i.bookId, i.entry, i.expectedVersion),
  )
  ipcMain.handle(
    'codex:delete',
    (e, i: { bookId: string; id: string; expectedVersion: number }) =>
      h.delete(e, i.bookId, i.id, i.expectedVersion),
  )
  ipcMain.handle('codex:history', (_e, i: { bookId: string; id: string }) => h.history(i.bookId, i.id))
  ipcMain.handle('codex:integrity', (_e, i: { bookId: string }) => h.integrity(i.bookId))
  return h
}
