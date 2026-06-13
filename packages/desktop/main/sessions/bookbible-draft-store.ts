import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type { BookBibleReviewResult } from '@muses/writing-agents'

export interface BookBibleDraftContent {
  storyFrame: string
  volumeMap: string
  roles: string
  bookRules: string
  pendingHooks: string
  rawResponse?: string
}

export type DraftStatus =
  | 'generating'     // streaming in progress, sidecar exists
  | 'pending'        // generated, audit not yet attached
  | 'audited'        // has auditReport
  | 'manual-edit'    // human-edited, derived from another draft, awaiting re-audit
  | 'final'          // selected as the bookBible
  | 'superseded'     // was final, then user swapped to another draft

export interface BookBibleDraft {
  index: number
  architectOutput: BookBibleDraftContent
  auditReport: BookBibleReviewResult | null
  status: DraftStatus
  createdAt: string  // ISO
  parentIndex?: number  // set iff status was 'manual-edit' at creation
}

export interface BookBibleDraftIndex {
  drafts: Array<{
    index: number
    status: DraftStatus
    createdAt: string
    auditPassed?: boolean
    auditTotalScore?: number
  }>
  finalIndex: number | null
  nextIndex: number
}

const EMPTY_INDEX: BookBibleDraftIndex = {
  drafts: [],
  finalIndex: null,
  nextIndex: 1,
}

export class BookBibleDraftStore {
  /** List all drafts under a book's .swarm/bookbible-drafts/index.json. */
  list(bookRoot: string): BookBibleDraftIndex {
    const indexPath = this.indexPathFor(bookRoot)
    if (!existsSync(indexPath)) return { ...EMPTY_INDEX, drafts: [...EMPTY_INDEX.drafts] }
    try {
      const raw = readFileSync(indexPath, 'utf-8')
      const parsed = JSON.parse(raw) as BookBibleDraftIndex
      // Defensive: ensure shape even if file hand-edited
      return {
        drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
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
      return JSON.parse(raw) as BookBibleDraft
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

  // ─── Internals ────────────────────────────────────────────────────────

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
