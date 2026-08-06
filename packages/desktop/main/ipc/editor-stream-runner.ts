import type { AgentMessage, AgentRuntime } from '@muses/writing-core'
import { runStreamingTurn } from './streaming-turn'
import type { IpcRequest, RendererEvents } from '../../shared/ipc-contract'

export interface EditorRoute {
  matched: boolean
  provider: string
  model: string
  temperature: number
  maxTokens?: number
}

export interface EditorStreamDeps {
  /** Assemble the system+user messages for this run (reuses ②'s engine). */
  assemble(
    input: IpcRequest['editor-prompt:run'],
  ): Promise<{ system: string; user: string }>
  /** Resolve the model route, honoring an optional 'providerId::modelSlug'. */
  resolveRoute(modelOverride?: string): EditorRoute | Promise<EditorRoute>
  runtime: AgentRuntime
  broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
  genStreamId(): string
  /** Shared single-flight registry (D8: one in-place rewrite at a time). */
  activeStreams: Map<string, AbortController>
  validateBinding?: () => void | Promise<void>
  validateOutput?: (output: string) => { ok: boolean; message?: string }
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return
  const err = new Error('aborted')
  err.name = 'AbortError'
  throw err
}

export interface StartEditorStreamResult {
  streamId: string
  /** Resolves when streaming + the final done broadcast have completed.
   * The IPC handler ignores this; tests await it. */
  done: Promise<void>
}

/**
 * Kick off an editor rewrite stream. Returns a streamId synchronously; the
 * actual streaming runs in the background and is surfaced to the renderer via
 * event:editor-stream (per delta) + event:editor-stream-done (terminal).
 *
 * D8: only ONE editor stream may be active at a time — a second start throws.
 */
export function startEditorStream(
  input: IpcRequest['editor-prompt:run'],
  deps: EditorStreamDeps,
): StartEditorStreamResult {
  if (deps.activeStreams.size > 0) {
    throw new Error('AlreadyStreaming: an editor rewrite is already in progress')
  }
  const streamId = deps.genStreamId()
  const ac = new AbortController()
  deps.activeStreams.set(streamId, ac)

  const done = (async (): Promise<void> => {
    try {
      await deps.validateBinding?.()
      const { system, user } = await deps.assemble(input)
      throwIfAborted(ac.signal)
      const route = await deps.resolveRoute(input.modelOverride)
      throwIfAborted(ac.signal)
      const messages: AgentMessage[] = [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]
      let streamed = ''
      let acceptingDeltas = true
      const turn = await (async () => {
        try {
          return await runStreamingTurn({
            runtime: deps.runtime,
            request: {
          // Reuse the chat agent/stage — the editor rewrite is a one-off
          // single-turn completion, not a pipeline stage. Distinct routing for
          // the editor would be the §11.2 "editor routing role" enhancement.
          agent: 'chat',
          stage: 'chat',
          bookId: input.bookId,
          messages,
          route,
          signal: ac.signal,
            },
            onTextDelta: (delta) => {
              if (!acceptingDeltas || ac.signal.aborted) return
              streamed += delta
              deps.broadcast('event:editor-stream', { streamId, delta })
            },
          })
        } finally {
          // runStreamingTurn resolves its abort race without waiting for a
          // provider that ignores AbortSignal. Freeze the accepted delta range
          // before broadcasting the terminal event so late callbacks cannot
          // mutate an already-reviewed partial result.
          acceptingDeltas = false
        }
      })()
      await deps.validateBinding?.()
      const output = streamed || (turn.ok ? turn.result.content : '')
      const guard = output ? deps.validateOutput?.(output) : undefined
      if (guard && !guard.ok) {
        deps.broadcast('event:editor-stream-done', {
          streamId,
          ok: false,
          error: guard.message ?? '输出未通过校验',
          errorKind: 'output-guard',
        })
        return
      }
      deps.broadcast('event:editor-stream-done', {
        streamId,
        ok: turn.ok || (turn.aborted && output.length > 0),
        ...(turn.ok || (turn.aborted && output.length > 0)
          ? {}
          : { error: turn.aborted ? 'aborted' : turn.error }),
        ...(!turn.ok && turn.aborted && output.length === 0 ? { errorKind: 'aborted' as const } : {}),
        ...(!turn.ok && !turn.aborted ? { errorKind: 'provider' as const } : {}),
      })
    } catch (err) {
      // assemble / resolveRoute failure: nothing streamed, report as done error.
      deps.broadcast('event:editor-stream-done', {
        streamId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        errorKind: err instanceof Error && (err.name === 'AbortError' || err.message === 'aborted')
          ? 'aborted'
          : err instanceof Error && err.message.startsWith('StaleBinding:')
            ? 'stale-binding'
            : 'provider',
      })
    } finally {
      deps.activeStreams.delete(streamId)
    }
  })()

  return { streamId, done }
}

/** Abort an in-flight editor stream by id (no-op if unknown/already done). */
export function stopEditorStream(
  streamId: string,
  activeStreams: Map<string, AbortController>,
): void {
  activeStreams.get(streamId)?.abort()
}
