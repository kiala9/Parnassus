import type { Pipeline } from '@muses/writing-core'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
  type BookBibleDraftContent,
  type DraftRevision,
  type WorkingSidecar,
} from './bookbible-draft-store'

type EditableField = keyof Pick<
  BookBibleDraftContent,
  'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
>

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

export interface CommitLiveBibleEditInput {
  bookRoot: string
  pipeline: Pick<Pipeline, 'applyLiveBibleEdit'>
  edited: BookBibleDraftContent
  label: string
  baseRevision?: number
  clientSessionId?: string
  nextSaveSeq: () => number
}

export function commitLiveBibleEdit(input: CommitLiveBibleEditInput): { revision: number } {
  const { draftIndex, draft } = requireFinalBibleDraft(input.bookRoot)
  bookBibleDraftStore.deleteWorkingSidecar(input.bookRoot, draftIndex)
  const baseRevision = input.baseRevision ?? draft.activeRevision ?? 1
  const sidecar = buildWorkingSidecar(
    draft,
    baseRevision,
    input.edited,
    input.clientSessionId,
    input.nextSaveSeq(),
  )
  bookBibleDraftStore.writeWorkingSidecar(input.bookRoot, draftIndex, sidecar)
  const revision = bookBibleDraftStore.commitSidecar(
    input.bookRoot,
    draftIndex,
    input.label.trim() || '实时编辑',
    'user-live-edit',
  )
  input.pipeline.applyLiveBibleEdit(input.edited)
  return { revision }
}

export function requireFinalBibleDraft(bookRoot: string): { draftIndex: number; draft: BookBibleDraft } {
  const draftIndex = bookBibleDraftStore.list(bookRoot).finalIndex
  if (draftIndex === null) {
    throw new Error('No finalized book bible to edit')
  }
  const draft = bookBibleDraftStore.read(bookRoot, draftIndex)
  if (!draft) {
    throw new Error(`Draft ${draftIndex} not found`)
  }
  return { draftIndex, draft }
}

export function buildWorkingSidecar(
  draft: BookBibleDraft,
  baseRevision: number,
  edited: BookBibleDraftContent,
  clientSessionId: string | undefined,
  saveSeq: number | undefined,
  formatReport?: WorkingSidecar['formatReport'],
): WorkingSidecar {
  const baseContent = findDraftRevision(draft, baseRevision).content
  const dirtyFields = EDITABLE_FIELDS.filter((field) => baseContent[field] !== edited[field])
  return {
    baseRevision,
    content: edited,
    dirtyFields,
    updatedAt: new Date().toISOString(),
    clientSessionId: clientSessionId ?? 'manual-edit',
    saveSeq: saveSeq ?? Date.now(),
    // Only attach when provided and content-aligned by the caller.
    // Ungated autosave omits this so a prior report cannot outlive content edits.
    ...(formatReport ? { formatReport } : {}),
  }
}

export function findDraftRevision(draft: BookBibleDraft, revision: number): DraftRevision {
  const found = draft.revisions?.find((candidate) => candidate.version === revision)
  if (!found) throw new Error(`Revision ${revision} not found`)
  return found
}
