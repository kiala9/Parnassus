import type { AgentMessage, AgentRuntime } from '@muses/writing-core'
import type { ResolvedRoute } from '@muses/writing-contracts'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
  type EditableField,
} from '../sessions/bookbible-draft-store'
import type { IpcRequest, MarkerIssue, RendererEvents, WorkingSidecar } from '../../shared/ipc-contract'
import { runStreamingTurn } from './streaming-turn'

interface ActiveRevisionStream {
  readonly controller: AbortController
  readonly batchId?: string
}

interface RevisionCandidate {
  readonly draftIndex: number
  readonly baseRevision: number
  readonly issueId: string
  readonly section: EditableField
  readonly content: string
  readonly batchId?: string
}

export interface BookBibleRevisionStreamDeps {
  readonly bookRoot: string
  readonly runtime: AgentRuntime
  readonly parentSignal?: AbortSignal
  readonly resolveRoute: () => ResolvedRoute
  readonly broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
  readonly genId: () => string
  readonly nextSaveSeq: () => number
  readonly revisionCandidates: Map<string, RevisionCandidate>
  readonly activeStreams: Map<string, ActiveRevisionStream>
  readonly activeBatches: Map<string, AbortController>
}

export interface StartedBookBibleRevisionStream {
  readonly streamId: string
  readonly done: Promise<void>
}

export interface StartedBookBibleBatchRevision {
  readonly batchId: string
  readonly done: Promise<void>
}

export function startBookBibleRevisionStream(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  deps: BookBibleRevisionStreamDeps,
): StartedBookBibleRevisionStream {
  const streamId = deps.genId()
  const controller = new AbortController()
  linkParentAbort(controller, deps.parentSignal)
  deps.activeStreams.set(streamId, { controller })
  const done = runOneIssue(input, deps, { streamId, controller })
  return { streamId, done }
}

export function startBookBibleBatchRevision(
  input: IpcRequest['pipeline:start-bookbible-batch-revision'],
  deps: BookBibleRevisionStreamDeps,
): StartedBookBibleBatchRevision {
  const batchId = deps.genId()
  const controller = new AbortController()
  linkParentAbort(controller, deps.parentSignal)
  deps.activeBatches.set(batchId, controller)

  const done = (async (): Promise<void> => {
    try {
      for (const issueId of input.issueIds) {
        if (controller.signal.aborted) break
        const issue = resolveIssue(input.draftIndex, input.baseRevision, issueId, deps)
        const streamId = deps.genId()
        deps.activeStreams.set(streamId, { controller, batchId })
        await runOneIssue(
          {
            bookId: input.bookId,
            draftIndex: input.draftIndex,
            baseRevision: input.baseRevision,
            section: issue.section,
            issueId,
            prompt: '',
          },
          deps,
          { streamId, batchId, controller },
        )
      }
    } finally {
      deps.activeBatches.delete(batchId)
    }
  })()

  return { batchId, done }
}

function linkParentAbort(controller: AbortController, parentSignal: AbortSignal | undefined): void {
  if (!parentSignal) return
  if (parentSignal.aborted) {
    controller.abort()
    return
  }
  parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
}

export function stopBookBibleRevisionStream(
  input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
  deps: Pick<BookBibleRevisionStreamDeps, 'activeStreams' | 'activeBatches'>,
): void {
  if (input.streamId) deps.activeStreams.get(input.streamId)?.controller.abort()
  if (input.batchId) deps.activeBatches.get(input.batchId)?.abort()
}

export function acceptBookBibleRevision(
  input: IpcRequest['pipeline:accept-bookbible-revision'],
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'nextSaveSeq' | 'revisionCandidates'>,
): void {
  const candidate = deps.revisionCandidates.get(input.streamId)
  if (!candidate) throw new Error(`Revision candidate ${input.streamId} not found`)
  if (candidate.draftIndex !== input.draftIndex) {
    throw new Error('Revision candidate draftIndex mismatch')
  }

  const draft = bookBibleDraftStore.read(deps.bookRoot, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  const revision = findRevision(draft, candidate.baseRevision)
  const existing = bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, input.draftIndex)?.content
    ?? revision.content
  bookBibleDraftStore.writeWorkingSidecar(deps.bookRoot, input.draftIndex, {
    baseRevision: candidate.baseRevision,
    content: {
      ...existing,
      [candidate.section]: candidate.content,
    },
    dirtyFields: [candidate.section],
    updatedAt: new Date().toISOString(),
    clientSessionId: 'bookbible-reviser',
    saveSeq: deps.nextSaveSeq(),
  })
}

async function runOneIssue(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  deps: BookBibleRevisionStreamDeps,
  context: {
    readonly streamId: string
    readonly batchId?: string
    readonly controller: AbortController
  },
): Promise<void> {
  let section: EditableField = input.section
  let issueId = input.issueId
  try {
    const draft = readDraft(input.draftIndex, deps)
    const revision = findRevision(draft, input.baseRevision)
    const issue = resolveIssueFromRevision(revision, input.issueId)
    section = issue.section
    issueId = issue.id
    const currentContent = currentEditableContent(input.draftIndex, revision.content, deps)
    const sectionText = currentContent[issue.section]
    const prompt = buildRevisionPrompt(sectionText, issue, input.prompt)
    const route = deps.resolveRoute()
    let accumulated = ''
    const turn = await runStreamingTurn({
      runtime: deps.runtime,
      request: {
        agent: 'reviser',
        stage: 'revising',
        bookId: input.bookId,
        messages: buildMessages(prompt),
        route,
        signal: context.controller.signal,
      },
      onTextDelta: (delta) => {
        const charIndex = accumulated.length
        accumulated += delta
        deps.broadcast('event:bookbible-revision-delta', {
          streamId: context.streamId,
          ...(context.batchId ? { batchId: context.batchId } : {}),
          issueId,
          section,
          delta,
          charIndex,
        })
      },
    })

    if (!turn.ok) {
      deps.broadcast('event:bookbible-revision-done', {
        streamId: context.streamId,
        ...(context.batchId ? { batchId: context.batchId } : {}),
        issueId,
        section,
        status: turn.aborted ? 'aborted' : 'error',
      })
      return
    }

    const revisedSection = turn.result.content.length > 0 ? turn.result.content : accumulated
    deps.revisionCandidates.set(context.streamId, {
      draftIndex: input.draftIndex,
      baseRevision: input.baseRevision,
      issueId,
      section,
      content: revisedSection,
      ...(context.batchId ? { batchId: context.batchId } : {}),
    })
    deps.broadcast('event:bookbible-revision-done', {
      streamId: context.streamId,
      ...(context.batchId ? { batchId: context.batchId } : {}),
      issueId,
      section,
      status: 'complete',
    })
  } catch {
    deps.broadcast('event:bookbible-revision-done', {
      streamId: context.streamId,
      ...(context.batchId ? { batchId: context.batchId } : {}),
      issueId,
      section,
      status: context.controller.signal.aborted ? 'aborted' : 'error',
    })
  } finally {
    deps.activeStreams.delete(context.streamId)
  }
}

function buildMessages(prompt: string): AgentMessage[] {
  return [
    {
      role: 'system',
      content: 'You revise BookBible section text. Return only the revised text.',
    },
    { role: 'user', content: prompt },
  ]
}

function buildRevisionPrompt(sectionText: string, issue: MarkerIssue, userPrompt: string): string {
  return [
    `Fix this issue in following text: ${sectionText}`,
    `Issue: ${issue.description}`,
    `User instruction: ${userPrompt}`,
  ].join('\n')
}

function readDraft(draftIndex: number, deps: BookBibleRevisionStreamDeps): BookBibleDraft {
  const draft = bookBibleDraftStore.read(deps.bookRoot, draftIndex)
  if (!draft) throw new Error(`Draft ${draftIndex} not found`)
  return draft
}

function findRevision(
  draft: BookBibleDraft,
  version: number,
): NonNullable<BookBibleDraft['revisions']>[number] {
  const revision = draft.revisions?.find((candidate) => candidate.version === version)
  if (!revision) throw new Error(`Revision ${version} not found`)
  return revision
}

function resolveIssue(
  draftIndex: number,
  baseRevision: number,
  issueId: string,
  deps: BookBibleRevisionStreamDeps,
): MarkerIssue {
  return resolveIssueFromRevision(
    findRevision(readDraft(draftIndex, deps), baseRevision),
    issueId,
  )
}

function resolveIssueFromRevision(
  revision: NonNullable<BookBibleDraft['revisions']>[number],
  issueId: string,
): MarkerIssue {
  const issue = revision.markerResult?.issues.find((candidate) => candidate.id === issueId)
  if (!issue) throw new Error(`Marker issue ${issueId} not found`)
  return issue
}

function currentEditableContent(
  draftIndex: number,
  revisionContent: WorkingSidecar['content'],
  deps: BookBibleRevisionStreamDeps,
): WorkingSidecar['content'] {
  const content = {
    ...revisionContent,
    ...(bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, draftIndex)?.content ?? {}),
  }
  for (const candidate of deps.revisionCandidates.values()) {
    if (candidate.draftIndex !== draftIndex) continue
    content[candidate.section] = candidate.content
  }
  return content
}
