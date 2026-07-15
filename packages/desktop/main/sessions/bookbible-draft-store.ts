import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type {
  BookBibleFormatReport,
} from '@muses/writing-contracts'
import type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftEditableContent,
  BookBibleDraftIndex,
  BookBibleReviewResult,
  DraftRevision,
  DraftStatus,
  EditableField,
  MarkerIssueStates,
  MarkerResult,
  SectionStatus,
  WorkingSidecar,
} from '../../shared/ipc-contract.js'

export type {
  BookBibleDraft,
  BookBibleDraftContent,
  BookBibleDraftIndex,
  BookBibleReviewResult,
  DraftRevision,
  DraftStatus,
  EditableField,
  MarkerResult,
  MarkerIssueStates,
  SectionStatus,
  WorkingSidecar,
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

function computeCharDiffStats(
  base: BookBibleDraftContent,
  next: BookBibleDraftContent,
): { added: number; removed: number } {
  const baseLength = FIELDS.reduce((sum, field) => sum + base[field].length, 0)
  const nextLength = FIELDS.reduce((sum, field) => sum + next[field].length, 0)
  return {
    added: Math.max(0, nextLength - baseLength),
    removed: Math.max(0, baseLength - nextLength),
  }
}

const EMPTY_INDEX: BookBibleDraftIndex = {
  drafts: [],
  finalIndex: null,
  nextIndex: 1,
}

interface StatusSource {
  revisions: DraftRevision[] | undefined
  activeRevision: number | undefined
  finalRevision: number | undefined
  status: DraftStatus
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
        status: raw.status,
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

function deriveStatus(draft: StatusSource): DraftStatus {
  if (draft.finalRevision != null) return 'final'
  if (draft.status === 'final' || draft.status === 'superseded' || draft.status === 'generating') {
    return draft.status
  }
  const activeRevision = draft.activeRevision ?? 1
  const activeRev = draft.revisions?.find((revision) => revision.version === activeRevision)
  if (activeRev?.auditReport) return 'audited'
  // Preserve workshop manual-edit status across formatReport-only patches
  // (e.g. fail-closed format gate before re-review).
  if (draft.status === 'manual-edit') return 'manual-edit'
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
            ...(draft.activeRevision != null ? { activeRevision: draft.activeRevision } : {}),
            revisionCount: draft.revisions?.length ?? 0,
            ...(draft.finalRevision != null ? { finalRevision: draft.finalRevision } : {}),
            hasWorkingDraft: this.readWorkingSidecar(bookRoot, draft.index) != null,
            openMarkerCount: countOpenMarkers(draft),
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
    const updated: BookBibleDraft = this.withActiveRevisionPatch({ ...existing, ...patch, index }, patch)
    return this.write(bookRoot, updated)
  }

  appendRevision(bookRoot: string, index: number, revision: DraftRevision): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const updated: BookBibleDraft = {
      ...draft,
      revisions: [...(draft.revisions ?? []), revision],
      activeRevision: revision.version,
      architectOutput: {
        ...draft.architectOutput,
        ...revision.content,
      },
      auditReport: revision.auditReport ?? null,
      status: deriveStatus({
        revisions: [...(draft.revisions ?? []), revision],
        activeRevision: revision.version,
        finalRevision: draft.finalRevision,
        status: draft.status,
      }),
    }
    this.write(bookRoot, updated)
  }

  readWorkingSidecar(bookRoot: string, index: number): WorkingSidecar | null {
    const path = this.workingSidecarPathFor(bookRoot, index)
    if (!existsSync(path)) return null
    try {
      return JSON.parse(readFileSync(path, 'utf-8')) as WorkingSidecar
    } catch {
      return null
    }
  }

  writeWorkingSidecar(bookRoot: string, index: number, sidecar: WorkingSidecar): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    if (sidecar.baseRevision !== draft.activeRevision) {
      throw new Error('Stale write: baseRevision mismatch')
    }
    if (draft.committedSeq !== undefined && sidecar.saveSeq <= draft.committedSeq) {
      throw new Error('Stale write: saveSeq must exceed committedSeq')
    }
    const existing = this.readWorkingSidecar(bookRoot, index)
    if (existing && sidecar.saveSeq <= existing.saveSeq) {
      throw new Error('Stale write: saveSeq must increase')
    }

    const path = this.workingSidecarPathFor(bookRoot, index)
    const tmp = `${path}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(tmp, `${JSON.stringify(sidecar, null, 2)}\n`, 'utf-8')
    renameSync(tmp, path)
  }

  deleteWorkingSidecar(bookRoot: string, index: number): void {
    const path = this.workingSidecarPathFor(bookRoot, index)
    if (existsSync(path)) unlinkSync(path)
  }

  commitSidecar(bookRoot: string, index: number, label: string, source: 'manual' | 'ai-revise' | 'user-live-edit'): number {
    const sidecar = this.readWorkingSidecar(bookRoot, index)
    if (!sidecar) throw new Error('No working sidecar to commit')
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    const newVersion = Math.max(0, ...(draft.revisions ?? []).map((revision) => revision.version)) + 1
    const baseRevision = draft.revisions?.find((revision) => revision.version === sidecar.baseRevision)
    const diffStats = baseRevision
      ? computeCharDiffStats(baseRevision.content, sidecar.content)
      : undefined
    this.appendRevision(bookRoot, index, {
      version: newVersion,
      label,
      content: sidecar.content,
      createdAt: new Date().toISOString(),
      source,
      baseRevision: sidecar.baseRevision,
      ...(diffStats ? { diffStats } : {}),
      ...(sidecar.formatReport ? { formatReport: sidecar.formatReport } : {}),
    })
    this.update(bookRoot, index, { committedSeq: sidecar.saveSeq })
    this.deleteWorkingSidecar(bookRoot, index)
    return newVersion
  }

  markRevisionFinal(bookRoot: string, index: number, revision: number): void {
    const sidecar = this.readWorkingSidecar(bookRoot, index)
    if (sidecar) throw new Error('Cannot finalize while working sidecar exists')
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    if (!draft.revisions?.some((candidate) => candidate.version === revision)) {
      throw new Error(`Revision ${revision} not found`)
    }
    this.promoteFinalRevision(bookRoot, index, revision)
  }

  updateRevisionMarkerResult(
    bookRoot: string,
    index: number,
    revision: number,
    markerResult: MarkerResult,
  ): void {
    const issueIds = new Set(markerResult.issues.map((issue) => issue.id))
    const draft = this.read(bookRoot, index)
    const existingStates = draft?.revisionStates?.[revision]?.markerIssueStates ?? {}
    const markerIssueStates: MarkerIssueStates = {}
    for (const [issueId, state] of Object.entries(existingStates)) {
      if (issueIds.has(issueId)) markerIssueStates[issueId] = state
    }
    this.updateRevision(bookRoot, index, revision, (current) => ({ ...current, markerResult }))
    this.update(bookRoot, index, {
      revisionStates: {
        ...(this.read(bookRoot, index)?.revisionStates ?? {}),
        [revision]: { markerIssueStates },
      },
    })
  }

  updateRevisionAuditReport(
    bookRoot: string,
    index: number,
    revision: number,
    auditReport: BookBibleReviewResult,
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({ ...current, auditReport }))
  }

  updateRevisionFormatReport(
    bookRoot: string,
    index: number,
    revision: number,
    formatReport: BookBibleFormatReport,
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({ ...current, formatReport }))
  }

  /**
   * Patch an existing revision's content and/or formatReport (e.g. after a
   * persistence-boundary format repair). Syncs architectOutput when the
   * patched revision is active.
   */
  patchRevision(
    bookRoot: string,
    index: number,
    revision: number,
    patch: {
      readonly content?: BookBibleDraftEditableContent
      readonly formatReport?: BookBibleFormatReport
    },
  ): void {
    this.updateRevision(bookRoot, index, revision, (current) => ({
      ...current,
      ...(patch.content ? { content: patch.content } : {}),
      ...(patch.formatReport ? { formatReport: patch.formatReport } : {}),
    }))
  }

  /**
   * Mark `index` as the new final. If a prior final existed, demote it to
   * 'superseded'. Both writes update their JSON files + the tracker.
   */
  markFinal(bookRoot: string, index: number): void {
    const target = this.read(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not readable`)
    this.markRevisionFinal(bookRoot, index, target.activeRevision ?? 1)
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

    this.update(bookRoot, draftIndex, {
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

  private promoteFinalRevision(bookRoot: string, index: number, revision: number): void {
    const idx = this.list(bookRoot)
    if (!idx.drafts.some((d) => d.index === index)) {
      throw new Error(`BookBibleDraftStore: cannot markFinal - draft ${index} does not exist`)
    }

    if (idx.finalIndex !== null && idx.finalIndex !== index) {
      const prior = this.read(bookRoot, idx.finalIndex)
      if (prior) {
        const superseded = { ...prior }
        delete superseded.finalRevision
        this.atomicWriteJson(
          this.draftPathFor(bookRoot, idx.finalIndex),
          { ...superseded, status: 'superseded' as DraftStatus },
        )
      }
    }

    const target = this.read(bookRoot, index)
    if (!target) throw new Error(`BookBibleDraftStore: draft ${index} not readable`)
    this.atomicWriteJson(
      this.draftPathFor(bookRoot, index),
      { ...target, finalRevision: revision, status: 'final' as DraftStatus },
    )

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

  private progressPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.progress.json`)
  }

  private workingSidecarPathFor(bookRoot: string, index: number): string {
    return join(bookRoot, '.swarm', 'bookbible-drafts', `draft-${index}.working.json`)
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

  private updateRevision(
    bookRoot: string,
    index: number,
    revision: number,
    updateRevision: (current: DraftRevision) => DraftRevision,
  ): void {
    const draft = this.read(bookRoot, index)
    if (!draft) throw new Error(`BookBibleDraftStore: draft ${index} not found`)
    let found = false
    const revisions = (draft.revisions ?? []).map((current) => {
      if (current.version !== revision) return current
      found = true
      return updateRevision(current)
    })
    if (!found) throw new Error(`Revision ${revision} not found`)
    const activeRevision = draft.activeRevision ?? revision
    const activeRev = revisions.find((current) => current.version === activeRevision)
    this.write(bookRoot, {
      ...draft,
      revisions,
      ...(activeRev ? {
        architectOutput: {
          ...draft.architectOutput,
          ...activeRev.content,
        },
        auditReport: activeRev.auditReport ?? null,
        status: deriveStatus({
          revisions,
          activeRevision,
          finalRevision: draft.finalRevision,
          status: draft.status,
        }),
      } : {}),
    })
  }

  private withActiveRevisionPatch(
    draft: BookBibleDraft,
    patch: Partial<BookBibleDraft>,
  ): BookBibleDraft {
    const activeRevision = draft.activeRevision ?? 1
    const revisions = draft.revisions
    if (!revisions || revisions.length === 0) return draft
    if (patch.architectOutput == null && patch.auditReport === undefined) return draft

    const updatedRevisions = revisions.map((revision) => {
      if (revision.version !== activeRevision) return revision
      const nextRevision: DraftRevision = {
        ...revision,
        ...(patch.architectOutput ? { content: patch.architectOutput } : {}),
      }
      if (patch.auditReport !== undefined) {
        if (patch.auditReport) {
          nextRevision.auditReport = patch.auditReport
        } else {
          delete nextRevision.auditReport
        }
      }
      return nextRevision
    })

    return {
      ...draft,
      revisions: updatedRevisions,
      status: patch.status ?? deriveStatus({
        revisions: updatedRevisions,
        activeRevision,
        finalRevision: draft.finalRevision,
        status: draft.status,
      }),
    }
  }
}

// Module-level instance — mirrors existing SessionStore/UiStateStore pattern
export const bookBibleDraftStore = new BookBibleDraftStore()

function countOpenMarkers(draft: BookBibleDraft): number {
  const activeRevision = draft.activeRevision ?? 1
  const activeRev = draft.revisions?.find((revision) => revision.version === activeRevision)
  const issues = activeRev?.markerResult?.issues ?? []
  const states = draft.revisionStates?.[activeRevision]?.markerIssueStates ?? {}
  return issues.filter((issue) => states[issue.id] == null || states[issue.id] === 'open').length
}
