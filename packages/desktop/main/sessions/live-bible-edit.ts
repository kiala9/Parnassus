import type { Pipeline } from '@muses/writing-core'
import {
  projectArchitectBookRulesFromCodex,
  projectArchitectRolesFromCodex,
} from '@muses/writing-agents'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
  type BookBibleDraftContent,
  type DraftRevision,
  type WorkingSidecar,
} from './bookbible-draft-store'
import {
  assertSameFoundationVersion,
  isFoundationV2Content,
  parseFoundationContent,
  readWorkshopSection,
  editableWorkshopFieldsFor,
} from '../../shared/bookbible-draft-content.js'

export interface CommitLiveBibleEditInput {
  bookRoot: string
  pipeline: Pick<Pipeline, 'applyLiveBibleEdit'>
  edited: BookBibleDraftContent
  label: string
  baseRevision?: number
  clientSessionId?: string
  nextSaveSeq: () => number
}

/**
 * Server-owned monotonic saveSeq: strictly greater than the persisted floor.
 * Candidate may come from a process counter / Date.now(); never use this to
 * silently raise a renderer-supplied autosave seq (pass that through as-is).
 */
export function allocateServerOwnedSaveSeq(input: {
  readonly committedSeq?: number | undefined
  readonly existingSaveSeq?: number | undefined
  readonly candidate: number
}): number {
  const floor = Math.max(input.committedSeq ?? 0, input.existingSaveSeq ?? 0)
  return Math.max(input.candidate, floor + 1)
}

export function commitLiveBibleEdit(input: CommitLiveBibleEditInput): { revision: number } {
  const { draftIndex, draft } = requireFinalBibleDraft(input.bookRoot)
  // Floor must include the current working sidecar before we delete it.
  const existing = bookBibleDraftStore.readWorkingSidecar(input.bookRoot, draftIndex)
  const saveSeq = allocateServerOwnedSaveSeq({
    committedSeq: draft.committedSeq,
    existingSaveSeq: existing?.saveSeq,
    candidate: input.nextSaveSeq(),
  })
  bookBibleDraftStore.deleteWorkingSidecar(input.bookRoot, draftIndex)
  const baseRevision = input.baseRevision ?? draft.activeRevision ?? 1
  const sidecar = buildWorkingSidecar(
    draft,
    baseRevision,
    input.edited,
    input.clientSessionId,
    saveSeq,
  )
  bookBibleDraftStore.writeWorkingSidecar(input.bookRoot, draftIndex, sidecar)
  const revision = bookBibleDraftStore.commitSidecar(
    input.bookRoot,
    draftIndex,
    input.label.trim() || '实时编辑',
    'user-live-edit',
  )
  // Foundation version derived canonically from the edited draft content — a V2
  // live edit must not repopulate the legacy roles/bookRules/rawPendingHooks
  // mirror or re-seed hooks.
  input.pipeline.applyLiveBibleEdit(
    projectToRuntimeBible(input.edited),
    'user',
    isFoundationV2Content(input.edited) ? 2 : 1,
  )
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
  saveSeq: number,
  formatReport?: WorkingSidecar['formatReport'],
): WorkingSidecar {
  const baseContent = findDraftRevision(draft, baseRevision).content
  const editedContent = isFoundationV2Content(edited)
    ? parseFoundationContent(edited)
    : parseFoundationContent((({ rawResponse: _rawResponse, ...rest }) => rest)(edited))
  assertSameFoundationVersion(baseContent, editedContent)
  const dirtyFields = editableWorkshopFieldsFor(baseContent).filter(
    (field) => readWorkshopSection(baseContent, field) !== readWorkshopSection(editedContent, field),
  )
  return {
    schemaVersion: 2,
    baseRevision,
    content: editedContent,
    dirtyFields,
    updatedAt: new Date().toISOString(),
    clientSessionId: clientSessionId ?? 'manual-edit',
    saveSeq,
    // Only attach when provided and content-aligned by the caller.
    // Ungated autosave omits this so a prior report cannot outlive content edits.
    ...(formatReport ? { formatReport } : {}),
  }
}

function projectToRuntimeBible(content: BookBibleDraftContent): {
  storyFrame: string
  volumeMap: string
  roles: string
  bookRules: string
  pendingHooks: string
} {
  if (isFoundationV2Content(content)) {
    return {
      storyFrame: content.story_frame,
      volumeMap: content.volume_map,
      roles: projectArchitectRolesFromCodex(content.codex_entries),
      bookRules: projectArchitectBookRulesFromCodex(content.codex_entries),
      pendingHooks: content.pending_hooks,
    }
  }
  return {
    storyFrame: content.storyFrame,
    volumeMap: content.volumeMap,
    roles: content.roles,
    bookRules: content.bookRules,
    pendingHooks: content.pendingHooks,
  }
}

export function findDraftRevision(draft: BookBibleDraft, revision: number): DraftRevision {
  const found = draft.revisions?.find((candidate) => candidate.version === revision)
  if (!found) throw new Error(`Revision ${revision} not found`)
  return found
}
