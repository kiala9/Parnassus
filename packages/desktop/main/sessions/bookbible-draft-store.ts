import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftIndex,
  DraftRevision,
  DraftStatus,
  EditableField,
  SectionStatus,
} from '../../shared/ipc-contract.js'

export type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftIndex,
  DraftRevision,
  DraftStatus,
  EditableField,
  SectionStatus,
} from '../../shared/ipc-contract.js'

export interface DraftProgressSection {
  status: SectionStatus
  content: string
  completedAt?: string
}

export interface DraftProgress {
  runId: string
  draftIndex: number
  startedAt: string
  updatedAt: string
  sections: Record<EditableField, DraftProgressSection>
  activeField: EditableField | null
  rawPartial: string
  trimmedPartial: string
  stalled?: boolean
}

function emptyProgressSections(): Record<EditableField, DraftProgressSection> {
  return {
    storyFrame: { status: 'empty', content: '' },
    volumeMap: { status: 'empty', content: '' },
    roles: { status: 'empty', content: '' },
    bookRules: { status: 'empty', content: '' },
    pendingHooks: { status: 'empty', content: '' },
  }
}

const FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

const EMPTY_INDEX: BookBibleDraftIndex = {
  drafts: [],
  finalIndex: null,
  nextIndex: 1,
}

export function normalizeBookBibleDraft(raw: BookBibleDraft): BookBibleDraft {
  if (Array.isArray(raw.revisions) && raw.revisions.length > 0) {
    const requestedVersion = raw.activeRevision ?? raw.revisions[0]!.version
    const activeRev = raw.revisions.find((revision) => revision.version === requestedVersion)
      ?? raw.revisions[raw.revisions.length - 1]!

    return {
      ...raw,
      activeRevision: activeRev.version,
      architectOutput: {
        ...raw.architectOutput,
        ...activeRev.content,
      },
      auditReport: activeRev.auditReport ?? null,
      status: deriveStatus({
        revisions: raw.revisions,
        activeRevision: activeRev.version,
        finalRevision: raw.finalRevision,
      }),
    }
  }

  const source = raw.status === 'manual-edit' ? 'manual' : 'architect'
  const revision: DraftRevision = {
    version: 1,
    label: '初稿',
    content: raw.architectOutput,
    createdAt: raw.createdAt,
    source,
    ...(raw.auditReport ? { auditReport: raw.auditReport } : {}),
  }

  return {
    ...raw,
    revisions: [revision],
    activeRevision: 1,
  }
}

function deriveStatus(draft: Pick<BookBibleDraft, 'revisions' | 'activeRevision' | 'finalRevision'>): DraftStatus {
  if (draft.finalRevision != null) return 'final'
  const activeRevision = draft.activeRevision ?? 1
  const activeRev = draft.revisions?.find((revision) => revision.version === activeRevision)
  if (activeRev?.auditReport) return 'audited'
  return 'pending'
}

export class BookBibleDraftStore {
  /** List all drafts under a book's .swarm/bookbible-drafts/index.json. */
  list(bookRoot: string): BookBibleDraftIndex {
    const indexPath = this.indexPathFor(bookRoot)
    if (!existsSync(indexPath)) return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
    try {
      const raw = readFileSync(indexPath, 'utf-8')
      const parsed = JSON.parse(raw) as BookBibleDraftIndex
      const drafts = Array.isArray(parsed.drafts) ? parsed.drafts : []
      // Defensive: ensure shape even if file hand-edited
      return {
        drafts: drafts.map((entry) => {
          const draft = this.read(bookRoot, entry.index)
          if (!draft) return entry
          return {
            ...entry,
            status: draft.status,
            ...(draft.auditReport ? {
              auditPassed: draft.auditReport.passed,
              auditTotalScore: draft.auditReport.totalScore,
            } : {}),
            activeRevision: draft.activeRevision,
            revisionCount: draft.revisions?.length ?? 0,
            finalRevision: draft.finalRevision,
          }
        }),
        finalIndex: typeof parsed.finalIndex === 'number' ? parsed.finalIndex : null,
        nextIndex: typeof parsed.nextIndex === 'number' && parsed.nextIndex > 0 ? parsed.nextIndex : 1,
      }
    } catch {
      return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
    }
  }

  read(bookRoot: string, index: number): BookBibleDraft | null {
    const path = this.draftPathFor(bookRoot, index)
    if (!existsSync(path)) return null
    try {
      const raw = readFileSync(path, 'utf-8')
      const draft = normalizeBookBibleDraft(JSON.parse(raw) as BookBibleDraft)
      const progress = this.readProgress(bookRoot, index)
      if (progress && draft.status === 'generating') {
        const sectionProgress = {} as Record<EditableField, SectionStatus>
        for (const field of FIELDS) {
          sectionProgress[field] = progress.sections[field].status
        }
        const output = { ...draft.architectOutput }
        for (const field of FIELDS) {
          const sec = progress.sections[field]
          if (sec.content) {
            output[field] = sec.content
          }
        }
        return {
          ...draft,
          architectOutput: output,
          sectionProgress,
          ...(progress.stalled === true ? { stalled: true } : {}),
        }
      }
      return draft
    } catch {
      return null
    }
  }

  /**
   * Create a new draft. Caller MUST set `index` to `list().nextIndex` first;
   * this method writes the draft + updates index atomically (rename).
   */
  write(bookRoot: string, draft: BookBibleDraft): BookBibleDraft {
    const draftPath = this.draftPathFor(bookRoot, draft.index)
    this.atomicWriteJson(draftPath, draft)

    const idx = this.list(bookRoot)
    const summary = {
      index: draft.index,
      status: draft.status,
      createdAt: draft.createdAt,
      ...(draft.auditReport ? {
        auditPassed: draft.auditReport.passed,
        auditTotalScore: draft.auditReport.totalScore,
      } : {}),
    }
    // Remove existing entry for this index (in case of overwrite) + append.
    const filtered = idx.drafts.filter((d) => d.index !== draft.index)
    filtered.push(summary)
    filtered.sort((a, b) => a.index - b.index)
    const nextIndex = Math.max(idx.nextIndex, draft.index + 1)
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex,
    } satisfies BookBibleDraftIndex)
    return draft
  }

  update(
    bookRoot: string,
    index: number,
    patch: Partial<BookBibleDraft>,
  ): BookBibleDraft {
    const existing = this.read(bookRoot, index)
    if (!existing) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const updated: BookBibleDraft = { ...existing, ...patch, index }
    return this.write(bookRoot, updated)
  }

  /**
   * Mark `index` as the new final. If a prior final existed, demote it to
   * 'superseded'. Both writes update their JSON files + the tracker.
   */
  markFinal(bookRoot: string, index: number): void {
    const idx = this.list(bookRoot)
    if (!idx.drafts.some((d) => d.index === index)) {
      throw new Error(`BookBibleDraftStore: cannot markFinal — draft ${index} does not exist`)
    }

    // Demote prior final → 'superseded'
    if (idx.finalIndex !== null && idx.finalIndex !== index) {
      const prior = this.read(bookRoot, idx.finalIndex)
      if (prior) {
        this.atomicWriteJson(
          this.draftPathFor(bookRoot, idx.finalIndex),
          { ...prior, status: 'superseded' as DraftStatus },
        )
      }
    }

    // Promote new final
    const target = this.read(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not readable`)
    this.atomicWriteJson(
      this.draftPathFor(bookRoot, index),
      { ...target, status: 'final' as DraftStatus },
    )

    // Update tracker
    const updatedDrafts = idx.drafts.map((d) => ({
      ...d,
      status:
        d.index === index
          ? ('final' as DraftStatus)
          : d.index === idx.finalIndex && idx.finalIndex !== index
            ? ('superseded' as DraftStatus)
            : d.status,
    }))
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: updatedDrafts,
      finalIndex: index,
      nextIndex: idx.nextIndex,
    } satisfies BookBibleDraftIndex)
  }

  /**
   * Delete a pending-status draft. Used by the bootstrap cycle rollback path
   * when cancel fires between Architect-write and Reviewer-call.
   * Strict status guard prevents accidental loss of audited / manual-edit /
   * final drafts.
   */
  deletePending(bookRoot: string, index: number): void {
    const draft = this.read(bookRoot, index)
    if (!draft) {
      throw new Error(`BookBibleDraftStore.deletePending: draft ${index} not found`)
    }
    if (draft.status !== 'pending') {
      throw new Error(
        `BookBibleDraftStore.deletePending: refuse to delete non-pending draft ${index} (status=${draft.status})`,
      )
    }

    // Remove the draft file (unlink, ignore if already gone).
    const draftPath = this.draftPathFor(bookRoot, index)
    if (existsSync(draftPath)) {
      // node:fs unlinkSync — import alongside existing imports
      unlinkSync(draftPath)
    }

    // Update the index: drop the entry. Rewind nextIndex only if `index === nextIndex - 1`
    // (the just-written latest); otherwise leave nextIndex alone to preserve monotonic invariant.
    const idx = this.list(bookRoot)
    const filtered = idx.drafts.filter((d) => d.index !== index)
    const newNextIndex = (index === idx.nextIndex - 1)
      ? index  // rewind: deleted entry was the latest
      : idx.nextIndex
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex: newNextIndex,
    } satisfies BookBibleDraftIndex)
  }

  // ─── Sidecar (streaming progress) ────────────────────────────────────

  createProgress(bookRoot: string, draftIndex: number, runId: string): DraftProgress {
    const now = new Date().toISOString()
    const progress: DraftProgress = {
      runId,
      draftIndex,
      startedAt: now,
      updatedAt: now,
      sections: emptyProgressSections(),
      activeField: null,
      rawPartial: '',
      trimmedPartial: '',
    }
    this.atomicWriteJson(this.progressPathFor(bookRoot, draftIndex), progress)
    return progress
  }

  readProgress(bookRoot: string, draftIndex: number): DraftProgress | null {
    const path = this.progressPathFor(bookRoot, draftIndex)
    if (!existsSync(path)) return null
    try {
      return JSON.parse(readFileSync(path, 'utf-8')) as DraftProgress
    } catch {
      return null
    }
  }

  updateProgress(bookRoot: string, draftIndex: number, patch: Partial<DraftProgress>): void {
    const existing = this.readProgress(bookRoot, draftIndex)
    if (!existing) return
    const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() }
    const path = this.progressPathFor(bookRoot, draftIndex)
    const tmp = `${path}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(tmp, `${JSON.stringify(updated, null, 2)}\n`, 'utf-8')
    renameSync(tmp, path)
  }

  foldProgress(bookRoot: string, draftIndex: number): void {
    const progress = this.readProgress(bookRoot, draftIndex)
    if (!progress) return
    const draft = this.read(bookRoot, draftIndex)
    if (!draft) return

    const incomplete = FIELDS.filter((field) => progress.sections[field].status !== 'complete')
    if (incomplete.length > 0) {
      throw new Error(
        `foldProgress: refusing to fold - sections not complete: ${incomplete.join(', ')}`,
      )
    }

    this.write(bookRoot, {
      ...draft,
      architectOutput: {
        ...draft.architectOutput,
        storyFrame: progress.sections.storyFrame.content,
        volumeMap: progress.sections.volumeMap.content,
        roles: progress.sections.roles.content,
        bookRules: progress.sections.bookRules.content,
        pendingHooks: progress.sections.pendingHooks.content,
      },
      status: 'pending',
    })

    this.deleteProgress(bookRoot, draftIndex)
  }

  reconcileOnStartup(bookRoot: string): number[] {
    const dir = join(bookRoot, '.swarm', 'bookbible-drafts')
    if (!existsSync(dir)) return []
    const stalled: number[] = []
    for (const file of readdirSync(dir)) {
      const match = file.match(/^draft-(\d+)\.progress\.json$/)
      if (!match) continue
      const index = parseInt(match[1]!, 10)
      stalled.push(index)
      this.updateProgress(bookRoot, index, { stalled: true })
    }
    return stalled.sort((a, b) => a - b)
  }

  deleteProgress(bookRoot: string, draftIndex: number): void {
    const path = this.progressPathFor(bookRoot, draftIndex)
    if (existsSync(path)) unlinkSync(path)
  }

  deleteGenerating(bookRoot: string, index: number): void {
    const draft = this.read(bookRoot, index)
    if (!draft) {
      throw new Error(`BookBibleDraftStore.deleteGenerating: draft ${index} not found`)
    }
    if (draft.status !== 'generating') {
      throw new Error(
        `BookBibleDraftStore.deleteGenerating: refuse to delete non-generating draft ${index} (status=${draft.status})`,
      )
    }

    this.deleteProgress(bookRoot, index)
    const draftPath = this.draftPathFor(bookRoot, index)
    if (existsSync(draftPath)) unlinkSync(draftPath)

    const idx = this.list(bookRoot)
    const filtered = idx.drafts.filter((d) => d.index !== index)
    const newNextIndex = (index === idx.nextIndex - 1) ? index : idx.nextIndex
    this.atomicWriteJson(this.indexPathFor(bookRoot), {
      drafts: filtered,
      finalIndex: idx.finalIndex,
      nextIndex: newNextIndex,
    } satisfies BookBibleDraftIndex)
  }

  // ─── Internals ────────────────────────────────────────────────────────

  private progressPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.progress.json`)
  }

  private draftPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.json`)
  }

  private indexPathFor(bookRoot: string): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', 'index.json')
  }

  private atomicWriteJson(path: string, data: unknown): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
    renameSync(tmp, path)
  }
}

// Module-level instance — mirrors existing SessionStore/UiStateStore pattern
export const bookBibleDraftStore = new BookBibleDraftStore()
