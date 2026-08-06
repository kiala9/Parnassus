import type { ToolCall } from '@earendil-works/pi-ai'
import { runReviserToolLoop } from '@muses/writing-agents'
import type { AuditIssue, ResolvedRoute } from '@muses/writing-contracts'
import {
  createDraftEditScratch,
  DRAFT_EDIT_TOOLS,
  draftRevision,
  executeDraftToolCall,
  executeSemanticBookBibleToolCall,
  SEMANTIC_BOOK_BIBLE_TOOLS,
  type AgentRuntime,
  type AgentToolHost,
  type DraftAppliedEdit,
  type DraftEditScratch,
  type EventBus,
  type SemanticBookBibleSection,
} from '@muses/writing-core'
import {
  parseArchitectCodexEntries,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
} from '../sessions/bookbible-draft-store'
import { allocateServerOwnedSaveSeq } from '../sessions/live-bible-edit'
import type {
  BookBibleRevisionPhase,
  IpcRequest,
  IpcResponse,
  MarkerIssue,
  RendererEvents,
  WorkingSidecar,
  WorkshopSectionId,
} from '../../shared/ipc-contract'
import {
  isFoundationV2Content,
  parseEditableFoundationContent,
  readWorkshopSection,
  replaceArchitectCodexEntries,
  replaceWorkshopTextSection,
} from '../../shared/bookbible-draft-content.js'
import { projectSectionRevisionChanges } from '../../shared/section-revision-diff'
import { reanchorSemanticMarkerIssue } from '../../shared/semantic-marker-live-reanchor'
import { isActionableMarkerIssue } from '../../shared/actionable-marker-issues'
import { requireWorkshopBookBible, serializeAcceptBookBibleFormatFailure } from './bookbible-format-gate.js'

type SessionStatus = BookBibleRevisionPhase | 'applied'

interface RebaseDescriptor {
  readonly call: ToolCall
  readonly edit: DraftAppliedEdit
}

export interface BookBibleRevisionSession {
  readonly sessionId: string
  readonly bookRoot: string
  readonly draftIndex: number
  readonly baseRevision: number
  readonly markerRunId: string
  readonly issueId: string
  readonly section: WorkshopSectionId
  readonly baselineRevision: string
  readonly originalText: string
  readonly scratch: DraftEditScratch
  readonly descriptors: RebaseDescriptor[]
  readonly controller: AbortController
  status: SessionStatus
  reason?: string
}

export interface BookBibleRevisionStreamDeps {
  readonly bookRoot: string
  readonly runtime: AgentRuntime
  readonly bus: EventBus
  readonly parentSignal?: AbortSignal
  readonly resolveRoute: () => ResolvedRoute
  readonly broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
  readonly genId: () => string
  readonly nextSaveSeq: () => number
  readonly revisionSessions: Map<string, BookBibleRevisionSession>
  readonly activeBatches: Map<string, AbortController>
}

export interface StartedBookBibleRevisionStream {
  readonly sessionId: string
  readonly baselineRevision: string
  readonly issueId: string
  /** Snapshot phase for IPC (running for new; may be reviewing on reuse). */
  readonly status: BookBibleRevisionPhase
  readonly candidate: string
  readonly changes: ReturnType<typeof projectSectionRevisionChanges>
  readonly lastOpIndex: number
  readonly reason?: string
  readonly done: Promise<void>
}

/** Build a renderer-recoverable snapshot of an in-memory revision session. */
export function snapshotBookBibleRevisionSession(
  session: BookBibleRevisionSession,
): Pick<
  StartedBookBibleRevisionStream,
  | 'sessionId'
  | 'baselineRevision'
  | 'issueId'
  | 'status'
  | 'candidate'
  | 'changes'
  | 'lastOpIndex'
  | 'reason'
> {
  const status: BookBibleRevisionPhase =
    session.status === 'applied' ? 'reviewing' : session.status
  return {
    sessionId: session.sessionId,
    baselineRevision: session.baselineRevision,
    issueId: session.issueId,
    status,
    candidate: session.scratch.text,
    changes: projectSectionRevisionChanges(session.originalText, session.scratch.text),
    lastOpIndex: session.descriptors.length - 1,
    ...(session.reason ? { reason: session.reason } : {}),
  }
}

export interface StartedBookBibleBatchRevision {
  readonly batchId: string
  readonly done: Promise<void>
}

export function hasActiveBookBibleRevisionSessionForDraft(
  input: Pick<IpcRequest['pipeline:start-bookbible-revision-stream'], 'draftIndex'>,
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'revisionSessions'>,
): boolean {
  for (const session of deps.revisionSessions.values()) {
    if (
      session.bookRoot === deps.bookRoot
      && session.draftIndex === input.draftIndex
      && (session.status === 'running' || session.status === 'reviewing')
    ) {
      return true
    }
  }
  return false
}

export function findActiveBookBibleRevisionSession(
  input: Pick<IpcRequest['pipeline:start-bookbible-revision-stream'], 'draftIndex' | 'section'>
    & Partial<Pick<IpcRequest['pipeline:start-bookbible-revision-stream'], 'baseRevision'>>,
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'revisionSessions'>,
): BookBibleRevisionSession | null {
  for (const session of deps.revisionSessions.values()) {
    if (
      session.bookRoot === deps.bookRoot &&
      session.draftIndex === input.draftIndex &&
      session.section === input.section &&
      (input.baseRevision === undefined || session.baseRevision === input.baseRevision) &&
      (session.status === 'running' || session.status === 'reviewing')
    ) {
      return session
    }
  }
  return null
}

export function startBookBibleRevisionStream(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  deps: BookBibleRevisionStreamDeps,
): StartedBookBibleRevisionStream {
  if (!isRevisableSection(input.section)) {
    throw new Error('Codex draft AI revise is not supported; edit this section manually')
  }
  const draft = readDraft(input.draftIndex, deps)
  const activeRevision = draft.activeRevision ?? 1
  if (input.baseRevision !== activeRevision) {
    throw new Error(
      `Revision conflict: inactive revision is read-only (requested ${input.baseRevision}, active ${activeRevision})`,
    )
  }
  const revision = findRevision(draft, input.baseRevision)
  discardIncompatibleActiveSessions(input, deps)
  const existing = findActiveBookBibleRevisionSession(input, deps)
  if (existing) {
    if (isBookBibleRevisionSessionCurrent(existing, revision)) {
      return {
        ...snapshotBookBibleRevisionSession(existing),
        done: Promise.resolve(),
      }
    }
    deps.revisionSessions.delete(existing.sessionId)
    if (existing.status === 'running') existing.controller.abort()
  }

  discardTerminalSessionsForSection(
    deps.bookRoot,
    input.draftIndex,
    input.section,
    deps.revisionSessions,
  )
  const issue = resolveIssueFromRevision(revision, input.issueId)
  if (issue.section !== input.section) {
    throw new Error(`Marker issue ${issue.id} belongs to ${issue.section}, not ${input.section}`)
  }
  if (!isRevisableSection(issue.section)) {
    throw new Error('Codex draft AI revise is not supported; edit this section manually')
  }
  const sectionText = readWorkshopSection(
    readCurrentContent(input.draftIndex, revision.content, deps),
    issue.section,
  )
  const markerSourceText = readWorkshopSection(revision.content, issue.section)
  const semanticSection = resolveSemanticRevisionSection(issue, revision.content)
  // Live re-anchor modern structured issues against current sidecar text before
  // authorizing tools. Exact-hash gate in resolveLiveSemanticSession stays fail-closed
  // on the reanchored issue.
  const liveIssueResult = semanticSection !== null
    ? reanchorSemanticMarkerIssue({
      issue,
      sectionText,
      markerSourceText,
    })
    : null
  const authorizedIssue = liveIssueResult?.status === 'unavailable'
    ? issue
    : (liveIssueResult?.issue ?? issue)
  const sessionId = deps.genId()
  const controller = new AbortController()
  linkParentAbort(controller, deps.parentSignal)
  const scratch = createDraftEditScratch({ attemptId: sessionId, text: sectionText })
  const session: BookBibleRevisionSession = {
    sessionId,
    bookRoot: deps.bookRoot,
    draftIndex: input.draftIndex,
    baseRevision: input.baseRevision,
    markerRunId: revision.markerResult?.runId ?? '',
    issueId: authorizedIssue.id,
    section: input.section,
    baselineRevision: scratch.revision,
    originalText: sectionText,
    scratch,
    descriptors: [],
    controller,
    status: 'running',
  }
  deps.revisionSessions.set(sessionId, session)
  // Let the invoke response carrying sessionId/baselineRevision leave main
  // before a very fast/local runtime can emit its first operation. Otherwise
  // the renderer correctly rejects that unknown-session event and the newly
  // returned session can remain stuck in running with no replay source.
  const done = new Promise<void>((resolve) => {
    setImmediate(() => {
      if (liveIssueResult?.status === 'unavailable') {
        finishSession(session, deps, 'conflict', liveIssueResult.reason)
        resolve()
        return
      }
      void runNativeRevision(
        input,
        authorizedIssue,
        session,
        deps,
        semanticSection,
      ).then(resolve)
    })
  })
  return {
    ...snapshotBookBibleRevisionSession(session),
    done,
  }
}

/** D2R deliberately fails closed until a user-reviewable native batch host exists. */
export function startBookBibleBatchRevision(
  _input: IpcRequest['pipeline:start-bookbible-batch-revision'],
  _deps: BookBibleRevisionStreamDeps,
): StartedBookBibleBatchRevision {
  throw new Error('批量修改将在原生 Reviser 批处理适配后恢复')
}

export function stopBookBibleRevisionStream(
  input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'revisionSessions' | 'activeBatches'>,
): void {
  if (input.sessionId) {
    const session = deps.revisionSessions.get(input.sessionId)
    if (session && session.bookRoot !== deps.bookRoot) {
      throw new Error('Revision session book mismatch')
    }
    if (session) {
      deps.revisionSessions.delete(input.sessionId)
      if (!session.controller.signal.aborted) session.controller.abort()
    }
  }
  if (input.batchId) deps.activeBatches.get(input.batchId)?.abort()
}

export async function acceptBookBibleRevision(
  input: IpcRequest['pipeline:accept-bookbible-revision'],
  deps: Pick<
    BookBibleRevisionStreamDeps,
    'bookRoot' | 'nextSaveSeq' | 'revisionSessions' | 'broadcast'
  >,
): Promise<{ content: string; rebased: boolean; saveSeq: number }> {
  const session = deps.revisionSessions.get(input.sessionId)
  if (!session) throw new Error(`Revision session ${input.sessionId} not found`)
  if (session.bookRoot !== deps.bookRoot) {
    throw new Error('Revision session book mismatch')
  }
  if (session.draftIndex !== input.draftIndex) {
    throw new Error('Revision session draftIndex mismatch')
  }
  if (session.status !== 'reviewing') {
    throw new Error(`Revision session ${input.sessionId} is not reviewable`)
  }

  const draft = bookBibleDraftStore.read(deps.bookRoot, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  if (draft.status === 'final' || draft.status === 'superseded') {
    markConflict(session, deps, '设定稿已经锁定；这次改写不能再采用')
    deps.revisionSessions.delete(session.sessionId)
    throw new Error('Revision conflict: BookBible draft is locked')
  }
  const activeRevision = draft.activeRevision ?? 1
  if (session.baseRevision !== activeRevision) {
    markConflict(session, deps, '正文版本已前进；当前改写基线已失效')
    deps.revisionSessions.delete(session.sessionId)
    throw new Error('Revision conflict: active revision changed')
  }
  const revision = findRevision(draft, session.baseRevision)
  const previousSidecar = bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, input.draftIndex)
  const currentContent = previousSidecar?.content ?? revision.content
  const currentText = readWorkshopSection(currentContent, session.section)
  const currentRevision = draftRevision(currentText)
  let acceptedText = session.scratch.text
  let rebased = false

  if (currentRevision !== session.baselineRevision) {
    acceptedText = await rebaseDescriptorsOntoCurrent(
      session,
      revision,
      currentText,
      deps,
    )
    rebased = true
  }

  const proposedContent = applyAcceptedSectionText(
    currentContent,
    session.section,
    acceptedText,
  )
  // Persistence boundary: format-gate fail-closed before sidecar mutation.
  // Content-aligned carrier: successful gate formatReport rides on the sidecar
  // next to canonical content; commitSidecar copies it onto the new revision.
  // Never stamp baseRevision (content would not match).
  // Failure: BookBibleFormatGateError carries formatReport; no base/sidecar write.
  const gate = requireWorkshopBookBible(proposedContent)

  const saveSeq = allocateServerOwnedSaveSeq({
    committedSeq: draft.committedSeq,
    existingSaveSeq: previousSidecar?.saveSeq,
    candidate: deps.nextSaveSeq(),
  })
  const acceptedIssueIds = Array.from(new Set([
    ...(previousSidecar?.acceptedIssueIds ?? []),
    session.issueId,
  ]))
  const nextSidecar: WorkingSidecar = {
    baseRevision: session.baseRevision,
    content: gate.content,
    dirtyFields: Array.from(new Set([
      ...(previousSidecar?.dirtyFields ?? []),
      session.section,
    ])),
    updatedAt: new Date().toISOString(),
    clientSessionId: 'bookbible-native-reviser',
    saveSeq,
    formatReport: gate.formatReport,
    acceptedIssueIds,
  }

  bookBibleDraftStore.writeWorkingSidecar(deps.bookRoot, input.draftIndex, nextSidecar)
  try {
    markIssueAccepted(deps.bookRoot, draft, session)
  } catch (error) {
    restoreSidecar(deps.bookRoot, input.draftIndex, previousSidecar)
    throw error
  }

  session.status = 'applied'
  deps.revisionSessions.delete(session.sessionId)
  return {
    content: readWorkshopSection(gate.content, session.section),
    rebased,
    saveSeq,
  }
}

/**
 * IPC accept boundary used by `pipeline:accept-bookbible-revision`.
 * Only BookBibleFormatGateError becomes `{ ok:false }`; other errors rethrow.
 */
export async function acceptBookBibleRevisionForIpc(
  input: IpcRequest['pipeline:accept-bookbible-revision'],
  deps: Pick<
    BookBibleRevisionStreamDeps,
    'bookRoot' | 'nextSaveSeq' | 'revisionSessions' | 'broadcast'
  >,
): Promise<IpcResponse['pipeline:accept-bookbible-revision']> {
  try {
    const accepted = await acceptBookBibleRevision(input, deps)
    return {
      ok: true,
      content: accepted.content,
      rebased: accepted.rebased,
      saveSeq: accepted.saveSeq,
    }
  } catch (error) {
    const typed = serializeAcceptBookBibleFormatFailure(error)
    if (typed) return typed
    throw error
  }
}

async function runNativeRevision(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  issue: MarkerIssue,
  session: BookBibleRevisionSession,
  deps: BookBibleRevisionStreamDeps,
  semanticSection: SemanticBookBibleSection | null,
): Promise<void> {
  // Structured sections fail closed without a live-validated semantic target.
  if (semanticSection !== null) {
    const live = resolveLiveSemanticSession(issue, semanticSection, session.originalText)
    if (!live.ok) {
      finishSession(session, deps, 'conflict', live.reason)
      return
    }
  }

  const toolHost: AgentToolHost = {
    attemptId: session.sessionId,
    draft: {
      chapter: 0,
      attemptId: session.sessionId,
      revision: session.baselineRevision,
      text: session.originalText,
      path: `bookbible://${session.draftIndex}/${session.section}`,
    },
    tools: semanticSection !== null ? SEMANTIC_BOOK_BIBLE_TOOLS : DRAFT_EDIT_TOOLS,
    executeTool: async (call) => {
      if (session.controller.signal.aborted || session.status !== 'running') {
        return abortedToolResult()
      }
      if (semanticSection !== null) {
        if (!issue.semanticTarget) {
          markConflict(session, deps, '位置不可用：缺少语义目标')
          return {
            ok: false,
            content: JSON.stringify({
              ok: false,
              code: 'semantic_target_unavailable',
              message: 'missing authorized semanticTarget',
            }),
            error: {
              code: 'semantic_target_unavailable',
              message: 'missing authorized semanticTarget',
              retryable: false,
            },
          }
        }
        const result = await executeSemanticBookBibleToolCall(
          session.scratch,
          semanticSection,
          injectSemanticDefaults(call, issue, session.scratch),
          {
            issueId: issue.id,
            authorizedTarget: issue.semanticTarget,
          },
        )
        if (session.status !== 'running') return result
        if (!result.ok) {
          const code = result.error?.code
          // unauthorized_target stays non-terminal: tool returns ok:false with
          // no mutate, session keeps running so the loop can retry the exact
          // authorized target. Hard conflicts still terminate the session.
          if (
            code === 'stale_content'
            || code === 'target_deleted'
            || code === 'invalid_semantic_target'
            || code === 'semantic_target_unavailable'
            || code === 'list_structure_locked'
          ) {
            markConflict(
              session,
              deps,
              result.error?.message ?? `semantic conflict: ${code}`,
            )
            return result
          }
        }
        if (session.status !== 'running') return result
        const data = result.data as { kind?: unknown; edit?: DraftAppliedEdit } | undefined
        if (result.ok && data?.kind === 'edit-applied' && data.edit) {
          session.descriptors.push({ call: sanitizeRebaseCall(call), edit: data.edit })
          deps.broadcast('event:bookbible-revision-operation', {
            sessionId: session.sessionId,
            issueId: session.issueId,
            section: session.section,
            opIndex: session.descriptors.length - 1,
            operation: data.edit,
            changes: projectSectionRevisionChanges(session.originalText, session.scratch.text),
          })
        }
        return result
      }

      const result = await executeDraftToolCall(session.scratch, call)
      if (session.controller.signal.aborted || session.status !== 'running') return result
      const data = result.data as { kind?: unknown; edit?: DraftAppliedEdit } | undefined
      if (result.ok && data?.kind === 'edit-applied' && data.edit) {
        session.descriptors.push({ call: sanitizeRebaseCall(call), edit: data.edit })
        deps.broadcast('event:bookbible-revision-operation', {
          sessionId: session.sessionId,
          issueId: session.issueId,
          section: session.section,
          opIndex: session.descriptors.length - 1,
          operation: data.edit,
          changes: projectSectionRevisionChanges(session.originalText, session.scratch.text),
        })
      }
      return result
    },
  }

  try {
    const userInstruction = semanticSection !== null
      ? [
          input.prompt?.trim() ?? '',
          '本 section 仅允许语义工具 write_field / insert_list_item / delete_list_item / finish_revision。',
          '每轮助手消息只允许一次 mutation 工具调用。',
          '两段 CAS：每次成功 mutation 后，下一次调用必须同时使用返回的 revision 作为 baselineRevision，以及返回的 contentHash 作为 contentHash；任一过期都会 conflict。',
          `currentContentHash=${stableContentHash(session.originalText)}`,
          `currentBaselineRevision=${session.scratch.revision}`,
          issue.semanticTarget
            ? `issue.semanticTarget=${JSON.stringify(issue.semanticTarget)}`
            : '',
          issue.semanticSourceHash
            ? `issue.semanticSourceHash=${issue.semanticSourceHash}`
            : '',
          '列表结构 mutation（insert_list_item / delete_list_item）本 session 只允许一次。禁止创建/删除整条 Hook 或整卷。',
        ].filter(Boolean).join('\n')
      : (input.prompt?.trim() || undefined)

    const outcome = await runReviserToolLoop(
      {
        mode: 'targeted',
        issues: [toAuditIssue(issue)],
        chapterNumber: 0,
        chapterTitle: '',
        documentLabel: `设定稿 · ${sectionLabel(session.section)}`,
        ...(userInstruction ? { userInstruction } : {}),
      },
      {
        runtime: deps.runtime,
        bus: deps.bus,
        bookId: input.bookId,
        chapter: 0,
        stage: 'revising',
        route: deps.resolveRoute(),
        signal: session.controller.signal,
        toolHost,
      },
    )

    // Conflict already broadcast — never overwrite as failed/aborted.
    if (session.status === 'conflict') return

    if (session.controller.signal.aborted) {
      finishSession(session, deps, 'aborted', '改写已取消')
      return
    }
    if (outcome.status === 'failed') {
      finishSession(session, deps, 'failed', outcome.reason)
      return
    }

    const changed = session.scratch.revision !== session.baselineRevision
    const targetFixed = outcome.finish.fixedIssueIds.includes(session.issueId)
    const summary = outcome.finish.summary.trim()

    // Declining is a real terminal state, not a failure and not a success.
    // It covers both shapes the model produces: an explicit "nothing to fix"
    // (loop reports `declined`), and a claimed fix that never touched the
    // draft. Neither may reach `reviewing`, or the toolbar offers an empty
    // rewrite for acceptance.
    const mutations = outcome.mutations

    // Declining is a real terminal state, not a failure and not a success.
    // It covers both shapes the model produces: an explicit "nothing to fix"
    // (loop reports `declined`), and a claimed fix that never moved the text.
    // `targetFixed` alone can never buy a way into `reviewing`.
    if (outcome.status === 'declined' || !changed) {
      const reason = summary.length > 0 ? summary : '模型判断无需修改，但未说明原因'
      recordReviserTerminal(session, deps, input.bookId, {
        status: 'no_change',
        summary: reason,
        mutations,
        netChanged: false,
        fallbackAction: targetFixed
          ? 'model claimed the issue was fixed without moving the text — draft left untouched'
          : 'model declined to edit — draft left untouched',
      })
      finishSession(session, deps, 'no_change', reason)
      return
    }
    if (targetFixed) {
      recordReviserTerminal(session, deps, input.bookId, {
        status: 'reviewing',
        summary,
        mutations,
        netChanged: true,
        fallbackAction: 'awaiting author accept/reject',
      })
      finishSession(session, deps, 'reviewing', summary || undefined)
      return
    }
    recordReviserTerminal(session, deps, input.bookId, {
      status: 'failed',
      summary,
      mutations,
      netChanged: true,
      fallbackAction: 'edits applied but the target issue was never claimed — scratch discarded',
    })
    finishSession(session, deps, 'failed', 'invalid_finish')
  } catch (error) {
    if (session.status === 'conflict') return
    if (session.controller.signal.aborted || isAbortLike(error)) {
      finishSession(session, deps, 'aborted', '改写已取消')
      return
    }
    finishSession(session, deps, 'failed', error instanceof Error ? error.message : String(error))
  }
}

/**
 * Every reviser terminal leaves a row, not just the interesting ones.
 *
 * The 2026-07-27 investigation stalled because two rewrite runs finished with
 * nothing on disk: no edit, no revision bump, no event — and therefore no way
 * to tell afterwards whether the model had edited and failed, or declined and
 * said why. `mutations` and `netChanged` are the two facts that distinguish
 * those cases, so they belong in the record even on the happy path.
 */
function recordReviserTerminal(
  session: BookBibleRevisionSession,
  deps: Pick<BookBibleRevisionStreamDeps, 'bus'>,
  bookId: string,
  terminal: {
    readonly status: Exclude<BookBibleRevisionPhase, 'running'>
    readonly summary: string
    readonly mutations: number
    readonly netChanged: boolean
    readonly fallbackAction: string
  },
): void {
  deps.bus.emit({
    type: 'degradation',
    // Derived, not drawn from deps.genId: that generator allocates session ids,
    // and consuming one here would shift every subsequent session's identity.
    eventId: `deg-reviser-${session.sessionId}-${terminal.status}`,
    timestamp: new Date().toISOString(),
    bookId,
    source: 'reviser.terminal',
    reason:
      `${session.issueId}: ${terminal.status} `
      + `mutations=${terminal.mutations} netChanged=${terminal.netChanged}`
      + (terminal.summary ? ` — ${terminal.summary}` : ''),
    attemptedAction: `reviser rewrite of ${session.section} issue ${session.issueId}`,
    fallbackAction: terminal.fallbackAction,
  })
}

function finishSession(
  session: BookBibleRevisionSession,
  deps: Pick<BookBibleRevisionStreamDeps, 'broadcast' | 'revisionSessions'>,
  status: Exclude<BookBibleRevisionPhase, 'running'>,
  reason?: string,
): void {
  if (session.status !== 'running' && status !== 'conflict') return
  session.status = status
  if (reason) session.reason = reason
  deps.broadcast('event:bookbible-revision-done', {
    sessionId: session.sessionId,
    issueId: session.issueId,
    section: session.section,
    baselineRevision: session.baselineRevision,
    status,
    ...(reason ? { reason } : {}),
  })
  if (status === 'conflict' && !session.controller.signal.aborted) {
    session.controller.abort()
  }
}

function markConflict(
  session: BookBibleRevisionSession,
  deps: Pick<BookBibleRevisionStreamDeps, 'broadcast' | 'revisionSessions'>,
  reason: string,
): void {
  session.status = 'reviewing'
  finishSession(session, deps, 'conflict', reason)
}

function sanitizeRebaseCall(call: ToolCall): ToolCall {
  const args = asRecord(call.arguments)
  const { charStart: _charStart, charEnd: _charEnd, ...stableArgs } = args
  return { ...call, arguments: stableArgs }
}

/**
 * Replay validated descriptors onto drifted section text.
 * Semantic sections use the semantic executor (not range tools) with live
 * re-anchored authorization + current CAS hashes. Range sections keep
 * executeDraftToolCall. Fail closed on any non-unique / unauthorized step.
 */
async function rebaseDescriptorsOntoCurrent(
  session: BookBibleRevisionSession,
  revision: NonNullable<BookBibleDraft['revisions']>[number],
  currentText: string,
  deps: Pick<BookBibleRevisionStreamDeps, 'broadcast' | 'revisionSessions'>,
): Promise<string> {
  const rebasedScratch = createDraftEditScratch({
    attemptId: `${session.sessionId}:rebase`,
    text: currentText,
  })
  const issue = resolveIssueFromRevision(revision, session.issueId)
  const semanticSection = resolveSemanticRevisionSection(issue, revision.content)

  if (semanticSection !== null) {
    const liveIssueResult = reanchorSemanticMarkerIssue({
      issue,
      sectionText: currentText,
      markerSourceText: readWorkshopSection(revision.content, session.section),
    })
    if (liveIssueResult.status === 'unavailable') {
      markConflict(session, deps, liveIssueResult.reason)
      throw new Error('Revision conflict: current section could not be safely rebased')
    }
    const authorizedIssue = liveIssueResult.issue
    const live = resolveLiveSemanticSession(
      authorizedIssue,
      semanticSection,
      currentText,
    )
    if (!live.ok || !authorizedIssue.semanticTarget) {
      markConflict(session, deps, live.ok ? '位置不可用：缺少语义目标' : live.reason)
      throw new Error('Revision conflict: current section could not be safely rebased')
    }

    for (const descriptor of session.descriptors) {
      const call = prepareSemanticRebaseCall(
        descriptor.call,
        rebasedScratch,
        authorizedIssue,
      )
      if (!call) {
        markConflict(session, deps, '正文列表结构已变化；无法唯一重新定位插入位置')
        throw new Error('Revision conflict: current section could not be safely rebased')
      }
      const result = await executeSemanticBookBibleToolCall(
        rebasedScratch,
        semanticSection,
        call,
        {
          issueId: authorizedIssue.id,
          authorizedTarget: authorizedIssue.semanticTarget,
        },
      )
      if (!result.ok) {
        markConflict(session, deps, '正文已变化；无法唯一重新定位原修改')
        throw new Error('Revision conflict: current section could not be safely rebased')
      }
    }
  } else {
    for (const descriptor of session.descriptors) {
      const result = await executeDraftToolCall(rebasedScratch, descriptor.call)
      if (!result.ok) {
        markConflict(session, deps, '正文已变化；无法唯一重新定位原修改')
        throw new Error('Revision conflict: current section could not be safely rebased')
      }
    }
  }

  return rebasedScratch.text
}

/** Refresh CAS fields and remint targets that remain uniquely identifiable. */
function prepareSemanticRebaseCall(
  call: ToolCall,
  scratch: DraftEditScratch,
  authorizedIssue: MarkerIssue,
): ToolCall | null {
  // An insertion descriptor only records an absolute index. Once the baseline
  // has drifted there is no stable item identity on either side of that gap, so
  // replaying it could silently insert beside the wrong KR/principle.
  if (call.name === 'insert_list_item') return null

  const args = asRecord(call.arguments)
  const nextArgs: Record<string, unknown> = {
    ...args,
    baselineRevision: scratch.revision,
    contentHash: stableContentHash(scratch.text),
  }
  // Field/list-item owners may have index drift — prefer the live semantic
  // target resolved from the marker's evidence instead of the stale payload.
  if (
    (call.name === 'write_field' || call.name === 'delete_list_item') &&
    authorizedIssue.semanticTarget
  ) {
    nextArgs.target = authorizedIssue.semanticTarget
  }
  return { ...call, arguments: nextArgs }
}

function markIssueAccepted(
  bookRoot: string,
  draft: BookBibleDraft,
  session: BookBibleRevisionSession,
): void {
  const revisionStates = draft.revisionStates ?? {}
  const revisionState = revisionStates[session.baseRevision]
  bookBibleDraftStore.update(bookRoot, session.draftIndex, {
    revisionStates: {
      ...revisionStates,
      [session.baseRevision]: {
        markerIssueStates: {
          ...(revisionState?.markerIssueStates ?? {}),
          [session.issueId]: 'accepted',
        },
      },
    },
  })
}

function restoreSidecar(
  bookRoot: string,
  draftIndex: number,
  previous: WorkingSidecar | null,
): void {
  bookBibleDraftStore.deleteWorkingSidecar(bookRoot, draftIndex)
  if (previous) bookBibleDraftStore.writeWorkingSidecar(bookRoot, draftIndex, previous)
}

function abortedToolResult(): {
  readonly ok: false
  readonly content: string
  readonly error: { readonly code: string; readonly message: string; readonly retryable: false }
} {
  return {
    ok: false,
    content: JSON.stringify({ ok: false, code: 'aborted', message: 'revision aborted' }),
    error: { code: 'aborted', message: 'revision aborted', retryable: false },
  }
}

function toAuditIssue(issue: MarkerIssue): AuditIssue {
  return {
    id: issue.id,
    severity: issue.severity,
    dimension: issue.dimension,
    description: issue.description,
    ...(issue.suggestion ? { suggestion: issue.suggestion } : {}),
    ...(issue.evidence ? { evidence: issue.evidence } : {}),
    anchor: issue.anchor,
  }
}

/**
 * Live-validate a structured semantic session before exposing tools.
 * Fail closed for provenance-free / unavailable issues — never re-map
 * legacy anchors against a shifted sidecar (matches renderer behavior).
 */
function resolveLiveSemanticSession(
  issue: MarkerIssue,
  section: SemanticBookBibleSection,
  sectionText: string,
): { ok: true } | { ok: false; reason: string } {
  const liveHash = stableContentHash(sectionText)

  if (issue.semanticTargetAvailable === false) {
    return { ok: false, reason: '位置不可用：无唯一语义映射' }
  }

  // Require modern provenance: target + source hash. No silent re-resolve.
  if (!issue.semanticTarget || issue.semanticTargetAvailable !== true) {
    return { ok: false, reason: '位置不可用：缺少语义目标（legacy issue 不可自动 remap）' }
  }
  if (!issue.semanticSourceHash) {
    return { ok: false, reason: '位置不可用：缺少 semanticSourceHash 溯源' }
  }
  if (issue.semanticSourceHash !== liveHash) {
    return {
      ok: false,
      reason: 'conflict: semanticSourceHash 与当前 section 不一致（内容已变/列表重排）',
    }
  }
  if (!semanticTargetExistsInSection(section, sectionText, issue.semanticTarget)) {
    return { ok: false, reason: 'conflict: 语义目标已删除或不存在' }
  }
  return { ok: true }
}

function semanticTargetExistsInSection(
  section: SemanticBookBibleSection,
  sectionText: string,
  target: NonNullable<MarkerIssue['semanticTarget']>,
): boolean {
  try {
    if (section === 'storyFrame') {
      if (target.section !== 'story_frame') return false
      return parseStoryFrameDocumentV2(sectionText).sourceMap.entries.some((entry) => (
        entry.target.section === 'story_frame'
        && entry.target.cardId === target.cardId
        && entry.target.field === target.field
      ))
    }
    if (section === 'pendingHooks') {
      if (target.section !== 'pending_hooks') return false
      const doc = parseHookDocument(sectionText).document
      const hook = doc.find((row) => row.id === target.recordId)
      if (!hook) return false
      return Object.prototype.hasOwnProperty.call(hook, target.field)
    }
    if (section === 'codexEntries') {
      if (target.section !== 'codex_entries' || target.kind !== 'character') return false
      const { sourceMap } = parseArchitectCodexEntries(sectionText)
      return sourceMap.entries.some((entry) => (
        entry.target.section === 'codex_entries'
        && entry.target.kind === 'character'
        && entry.target.entryId === target.entryId
        && entry.target.field === target.field
      ))
    }
    if (target.section !== 'volume_map') return false
    const doc = parseVolumeMapDocument(sectionText).document
    if ('list' in target && target.list === 'pacingPrinciples') {
      return target.index >= 0 && target.index < doc.pacingPrinciples.length
    }
    if ('volumeId' in target) {
      const volume = doc.volumes.find((row) => row.id === target.volumeId)
      if (!volume) return false
      if ('list' in target && target.list === 'keyResults') {
        return target.index >= 0 && target.index < volume.keyResults.length
      }
      if ('field' in target) {
        return Object.prototype.hasOwnProperty.call(volume, target.field)
      }
    }
    return false
  } catch {
    return false
  }
}

function injectSemanticDefaults(
  call: ToolCall,
  issue: MarkerIssue,
  _scratch: DraftEditScratch,
): ToolCall {
  if (
    call.name !== 'write_field'
    && call.name !== 'insert_list_item'
    && call.name !== 'delete_list_item'
  ) {
    return call
  }
  const args = asRecord(call.arguments)
  // Do NOT default contentHash — optimistic concurrency requires the model
  // (or caller) to echo the expected hash; missing/mismatch fails closed.
  return {
    ...call,
    arguments: {
      ...args,
      ...(args.target == null && issue.semanticTarget
        ? { target: issue.semanticTarget }
        : {}),
    },
  }
}

function isRevisableSection(section: WorkshopSectionId): boolean {
  // V2 codexEntries is semantic-revisable with full provenance.
  // V1 roles/bookRules remain range-tool revisable.
  return (
    section === 'storyFrame'
    || section === 'volumeMap'
    || section === 'pendingHooks'
    || section === 'roles'
    || section === 'bookRules'
    || section === 'codexEntries'
  )
}

/** Persist accepted scratch text into draft content (codexEntries is array-shaped). */
function applyAcceptedSectionText(
  currentContent: NonNullable<BookBibleDraft['revisions']>[number]['content'],
  section: WorkshopSectionId,
  acceptedText: string,
): ReturnType<typeof parseEditableFoundationContent> {
  if (section === 'codexEntries') {
    const { document } = parseArchitectCodexEntries(acceptedText)
    return replaceArchitectCodexEntries(
      parseEditableFoundationContent(currentContent),
      document,
    )
  }
  return replaceWorkshopTextSection(
    parseEditableFoundationContent(currentContent),
    section as Exclude<WorkshopSectionId, 'codexEntries'>,
    acceptedText,
  )
}

function resolveSemanticRevisionSection(
  issue: MarkerIssue,
  content: NonNullable<BookBibleDraft['revisions']>[number]['content'],
): SemanticBookBibleSection | null {
  if (issue.section === 'pendingHooks' || issue.section === 'volumeMap') {
    return issue.section
  }
  if (issue.section === 'storyFrame') {
    return isFoundationV2Content(parseEditableFoundationContent(content))
      ? 'storyFrame'
      : null
  }
  if (issue.section === 'codexEntries') {
    return isFoundationV2Content(parseEditableFoundationContent(content))
      ? 'codexEntries'
      : null
  }
  return null
}

function sectionLabel(section: WorkshopSectionId): string {
  switch (section) {
    case 'synopsis':
      return '作品简介'
    case 'storyFrame':
      return '世界设定'
    case 'volumeMap':
      return '卷纲'
    case 'roles':
      return '角色'
    case 'bookRules':
      return '规则'
    case 'pendingHooks':
      return '伏笔'
    case 'codexEntries':
      return '秘典词条'
  }
}

export function isBookBibleRevisionSessionCurrent(
  session: BookBibleRevisionSession,
  revision: NonNullable<BookBibleDraft['revisions']>[number],
): boolean {
  const markerResult = revision.markerResult
  return markerResult !== undefined
    && session.markerRunId === markerResult.runId
    && markerResult.issues.some((issue) =>
      issue.id === session.issueId && issue.section === session.section)
}

function discardIncompatibleActiveSessions(
  input: Pick<
    IpcRequest['pipeline:start-bookbible-revision-stream'],
    'draftIndex' | 'section' | 'baseRevision'
  >,
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'revisionSessions'>,
): void {
  for (const [sessionId, session] of deps.revisionSessions) {
    if (
      session.bookRoot !== deps.bookRoot ||
      session.draftIndex !== input.draftIndex ||
      session.section !== input.section ||
      session.baseRevision === input.baseRevision
    ) {
      continue
    }
    deps.revisionSessions.delete(sessionId)
    if (session.status === 'running') session.controller.abort()
  }
}

function discardTerminalSessionsForSection(
  bookRoot: string,
  draftIndex: number,
  section: WorkshopSectionId,
  sessions: Map<string, BookBibleRevisionSession>,
): void {
  for (const [sessionId, session] of sessions) {
    if (
      session.bookRoot === bookRoot &&
      session.draftIndex === draftIndex &&
      session.section === section &&
      session.status !== 'running' &&
      session.status !== 'reviewing'
    ) {
      sessions.delete(sessionId)
    }
  }
}

function linkParentAbort(controller: AbortController, parentSignal: AbortSignal | undefined): void {
  if (!parentSignal) return
  if (parentSignal.aborted) {
    controller.abort()
    return
  }
  parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
}

function readDraft(draftIndex: number, deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot'>): BookBibleDraft {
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

function resolveIssueFromRevision(
  revision: NonNullable<BookBibleDraft['revisions']>[number],
  issueId: string,
): MarkerIssue {
  const issue = revision.markerResult?.issues.find((candidate) => candidate.id === issueId)
  if (!issue || !isActionableMarkerIssue(issue)) {
    throw new Error(`Marker issue ${issueId} not found`)
  }
  return issue
}

function readCurrentContent(
  draftIndex: number,
  revisionContent: WorkingSidecar['content'],
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot'>,
): WorkingSidecar['content'] {
  return bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, draftIndex)?.content
    ?? revisionContent
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function isAbortLike(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}
