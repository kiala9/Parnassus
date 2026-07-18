/**
 * Oracle IPC — parse slash, consent preview, standalone run, session-backed
 * consent toolCall path (durable pending segment), multi-run cancel.
 */
import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import {
  isOracleSlash,
  parseOracleSlash,
  type ParseOracleSlashOptions,
} from '@muses/writing-agents'
import type { OracleInput } from '@muses/writing-contracts'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import type { OauthStore } from '../oauth/oauth-store'
import type { SessionStore } from '../sessions/session-store'
import type { BookManager } from '../book/book-manager'
import type { ChatSegment, Session, SessionRef } from '../../shared/session'
import {
  waitForToolCallConsent,
  clearToolCallGate,
} from '../sessions/tool-call-gates'
import {
  buildOracleConsentPreview,
  resolveOracleRoute,
} from '../oracle/oracle-runner'
import {
  abortAllOracleRuns,
  abortOracleRun,
  buildDefaultOracleRunnerDeps,
  configureSharedOracleRunner,
  getSharedOracleRunner,
  registerOracleRun,
  unregisterOracleRun,
} from '../oracle/oracle-service'

export interface OracleHandlersDeps {
  readonly oauthStore?: OauthStore
  readonly getActiveBook?: () => { id: string; title?: string; genre?: string } | null
  readonly getRoutingOracle?: () => { provider?: string; model?: string } | undefined
  readonly sessionStore?: SessionStore
  readonly bookManager?: BookManager
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

function sessionToRef(session: Session): SessionRef {
  return {
    id: session.id,
    title: session.title,
    scope: session.scope,
    bookId: session.bookId,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
  }
}

function broadcastChatStreamingDone(input: {
  readonly sessionId: string
  readonly messageId: string
  readonly ok: boolean
  readonly error?: string
}): void {
  broadcast('event:chat-streaming-done', {
    sessionId: input.sessionId,
    messageId: input.messageId,
    ok: input.ok,
    ...(input.error !== undefined ? { error: input.error } : {}),
  })
}

function readSessionEither(
  store: SessionStore,
  bookManager: BookManager | undefined,
  id: string,
): Session | null {
  const scratch = store.read({ id, scope: 'scratch' })
  if (scratch) return scratch
  const current = bookManager?.getCurrent()
  if (!current) return null
  return store.read({ id, scope: 'book', bookRoot: current.summary.path })
}

function locFor(session: Session, bookManager: BookManager | undefined):
  | { id: string; scope: 'scratch' }
  | { id: string; scope: 'book'; bookRoot: string } {
  if (session.scope === 'scratch') return { id: session.id, scope: 'scratch' }
  const current = bookManager?.getCurrent()
  if (!current) throw new Error('Book scope requires active book')
  return { id: session.id, scope: 'book', bookRoot: current.summary.path }
}

/** Re-read via the captured session location — never re-query current book (#101066). */
function broadcastSessionUpdated(
  store: SessionStore,
  loc:
    | { id: string; scope: 'scratch' }
    | { id: string; scope: 'book'; bookRoot: string },
): void {
  const session =
    loc.scope === 'scratch'
      ? store.read({ id: loc.id, scope: 'scratch' })
      : store.read({ id: loc.id, scope: 'book', bookRoot: loc.bookRoot })
  if (!session) {
    throw new Error(`Session not found after mutation: ${loc.id}`)
  }
  broadcast('event:session-updated', { id: loc.id, ref: sessionToRef(session) })
}

function locFields(
  loc:
    | { id: string; scope: 'scratch' }
    | { id: string; scope: 'book'; bookRoot: string },
): { id: string; scope: 'scratch' } | { id: string; scope: 'book'; bookRoot: string } {
  return loc.scope === 'scratch'
    ? { id: loc.id, scope: 'scratch' }
    : { id: loc.id, scope: 'book', bookRoot: loc.bookRoot }
}

export function wireOracleHandlers(deps: OracleHandlersDeps = {}): void {
  const runnerDeps = buildDefaultOracleRunnerDeps(deps.oauthStore)
  if (deps.getRoutingOracle) {
    configureSharedOracleRunner({
      ...runnerDeps,
      getRoutingOracle: deps.getRoutingOracle,
    })
  } else {
    configureSharedOracleRunner(runnerDeps)
  }

  ipcMain.handle(
    'oracle:parse-slash',
    (_e, input: { line: string } | string) => {
      const line = typeof input === 'string' ? input : input.line
      if (!isOracleSlash(line)) {
        return { ok: false as const, error: 'not an oracle slash' }
      }
      const book = deps.getActiveBook?.() ?? null
      const opts: ParseOracleSlashOptions = {
        hasActiveBook: Boolean(book),
        ...(book?.id ? { bookId: book.id } : {}),
        ...(book?.title ? { bookTitle: book.title } : {}),
        ...(book?.genre ? { bookGenre: book.genre } : {}),
      }
      try {
        const parsed = parseOracleSlash(line, opts)
        return { ok: true as const, input: parsed }
      } catch (e) {
        return {
          ok: false as const,
          error: e instanceof Error ? e.message : String(e),
        }
      }
    },
  )

  ipcMain.handle('oracle:consent-preview', (_e, input: OracleInput) => {
    return buildOracleConsentPreview(input)
  })

  ipcMain.handle('oracle:resolve-route', () => {
    const route = resolveOracleRoute(runnerDeps)
    if (!route) return { ok: false as const, error: 'no_route' }
    return {
      ok: true as const,
      kind: route.kind,
      providerId: route.profile.id,
      modelSlug: route.modelSlug,
      rail: route.rail,
      ...(route.oauthAccountRef ? { oauthAccountRef: route.oauthAccountRef } : {}),
    }
  })

  // #99269: no standalone oracle:run IPC — research only after session pending consent.

  /**
   * Session-backed consent + durable pending toolCall on disk (C2/C3).
   */
  ipcMain.handle(
    'oracle:run-in-session',
    async (
      _e: IpcMainInvokeEvent,
      payload: IpcRequest['oracle:run-in-session'],
    ): Promise<IpcResponse['oracle:run-in-session']> => {
      const store = deps.sessionStore
      if (!store) {
        return { ok: false, error: 'sessionStore not wired', code: 'runtime' }
      }
      const session = readSessionEither(store, deps.bookManager, payload.sessionId)
      if (!session) {
        return { ok: false, error: `Session not found: ${payload.sessionId}`, code: 'runtime' }
      }
      const loc = locFor(session, deps.bookManager)
      const preview = buildOracleConsentPreview(payload.input)
      const toolCallId = `oracle-${randomUUID()}`
      const summary = `Oracle：${payload.input.query.slice(0, 48)}`
      const toolArgs = {
        input: payload.input,
        consentPreview: preview,
      }

      const { assistantMsgId } = store.beginPendingAssistant({
        ...locFields(loc),
        userText: payload.userText,
      })

      const pendingSeg: Extract<ChatSegment, { kind: 'toolCall' }> = {
        kind: 'toolCall',
        toolCallId,
        agent: 'oracle',
        summary,
        args: toolArgs,
        state: 'pending',
      }

      // Durable pending on session JSON (survives reopen mid-consent).
      store.patchPendingAssistantSegments({
        ...locFields(loc),
        assistantMsgId,
        segments: [pendingSeg],
      })

      // Gate BEFORE broadcast so synchronous approve cannot race-miss (#98379 C).
      // MUST await — never read .decision on the Promise object (#98735).
      const decisionPromise = waitForToolCallConsent(toolCallId)

      broadcast('event:tool-call-proposal', {
        sessionId: payload.sessionId,
        messageId: assistantMsgId,
        toolCallId,
        agent: 'oracle',
        summary,
        args: toolArgs,
      })
      broadcastSessionUpdated(store, loc)

      const decision = await decisionPromise
      if (decision.decision === 'decline') {
        const declined: ChatSegment[] = [
          {
            kind: 'toolCall',
            toolCallId,
            agent: 'oracle',
            summary,
            args: toolArgs,
            state: 'declined',
          },
        ]
        store.finalizePendingAssistant({
          ...locFields(loc),
          assistantMsgId,
          segments: declined,
          outcome: { kind: 'ok' },
        })
        broadcast('event:tool-call-state', {
          sessionId: payload.sessionId,
          messageId: assistantMsgId,
          toolCallId,
          state: 'declined',
        })
        broadcastSessionUpdated(store, loc)
        broadcastChatStreamingDone({
          sessionId: payload.sessionId,
          messageId: assistantMsgId,
          ok: false,
          error: 'user declined',
        })
        clearToolCallGate(toolCallId)
        return {
          ok: false,
          error: 'user declined',
          code: 'consent_declined',
          consent: 'decline',
        }
      }

      // Publish runId with running segment BEFORE await (#98946 A) so cancel is reachable.
      const runId = `oracle-run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const controller = new AbortController()
      registerOracleRun(runId, controller)
      // Cleanup must cover every post-registration throw (patch/broadcast/run) (#102312).
      try {
        const runningItems = [
          { label: '检索', state: 'doing' as const, detail: '榜单与资讯' },
          { label: '对标', state: 'pending' as const, detail: '标题命中' },
          { label: '综合', state: 'pending' as const, detail: '趋势与建议' },
        ]
        const runningSeg: Extract<ChatSegment, { kind: 'toolCall' }> = {
          kind: 'toolCall',
          toolCallId,
          agent: 'oracle',
          summary,
          args: toolArgs,
          state: 'running',
          items: runningItems,
          runId,
        }
        store.patchPendingAssistantSegments({
          ...locFields(loc),
          assistantMsgId,
          segments: [runningSeg],
        })
        broadcast('event:tool-call-state', {
          sessionId: payload.sessionId,
          messageId: assistantMsgId,
          toolCallId,
          state: 'running',
          items: runningItems,
          runId,
        })

        const result = await getSharedOracleRunner().run({
          input: payload.input,
          consentAccepted: true,
          signal: controller.signal,
        })

        if (!result.ok) {
          const failed: ChatSegment[] = [
            {
              kind: 'toolCall',
              toolCallId,
              agent: 'oracle',
              summary,
              args: toolArgs,
              state: 'done',
              resultText: `ERROR: ${result.error}`,
            },
          ]
          store.finalizePendingAssistant({
            ...locFields(loc),
            assistantMsgId,
            segments: failed,
            outcome: { kind: 'error', message: result.error },
          })
          broadcast('event:tool-call-state', {
            sessionId: payload.sessionId,
            messageId: assistantMsgId,
            toolCallId,
            state: 'done',
            resultText: `ERROR: ${result.error}`,
          })
          broadcastSessionUpdated(store, loc)
          broadcastChatStreamingDone({
            sessionId: payload.sessionId,
            messageId: assistantMsgId,
            ok: false,
            error: result.error,
          })
          return { ok: false, error: result.error, code: result.code }
        }

        const doneSeg: Extract<ChatSegment, { kind: 'toolCall' }> = {
          kind: 'toolCall',
          toolCallId,
          agent: 'oracle',
          summary,
          args: toolArgs,
          state: 'done',
          resultText: result.report.headline,
          artifact: result.artifact,
          items: [
            { label: '检索', state: 'done' },
            { label: '对标', state: 'done' },
            { label: '综合', state: 'done' },
          ],
        }
        store.finalizePendingAssistant({
          ...locFields(loc),
          assistantMsgId,
          segments: [doneSeg],
          outcome: { kind: 'ok' },
        })
        broadcast('event:tool-call-state', {
          sessionId: payload.sessionId,
          messageId: assistantMsgId,
          toolCallId,
          state: 'done',
          resultText: result.report.headline,
          artifact: result.artifact,
          items: doneSeg.items,
        })
        broadcastSessionUpdated(store, loc)
        broadcastChatStreamingDone({
          sessionId: payload.sessionId,
          messageId: assistantMsgId,
          ok: true,
        })
        return {
          ok: true,
          artifact: result.artifact,
          reportHeadline: result.report.headline,
          toolCallId,
          messageId: assistantMsgId,
          runId,
        }
      } finally {
        clearToolCallGate(toolCallId)
        unregisterOracleRun(runId)
      }
    },
  )

  /**
   * Identity-addressed cancel: runId aborts only that run (A must not abort B).
   * Without runId, returns error (no silent cancel-all from UI).
   */
  ipcMain.handle(
    'oracle:cancel',
    (
      _e,
      payload?: { runId?: string },
    ):
      | { ok: true; aborted: number; runId?: string }
      | { ok: false; error: string } => {
      const runId = payload?.runId
      if (runId) {
        const hit = abortOracleRun(runId)
        if (!hit) return { ok: false, error: `unknown_or_finished_runId: ${runId}` }
        return { ok: true, aborted: 1, runId }
      }
      // Explicit bulk only when client omits id and opts in via empty object with force?
      // Contract: identity-required for safety.
      return { ok: false, error: 'runId required for identity-addressed cancel' }
    },
  )
}

export function __resetOracleHandlersForTests(): void {
  // multi-run map lives in oracle-service
}
