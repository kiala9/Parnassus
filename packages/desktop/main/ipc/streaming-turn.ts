import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'

/** AgentRuntimeResult — the resolved return type of AgentRuntime.stream.
 * { content, sessionId, status?, stopReason?, tokens?, cost? } */
type StreamResult = Awaited<ReturnType<AgentRuntime['stream']>>

export interface RunStreamingTurnArgs {
  runtime: AgentRuntime
  /** Full request including any AbortSignal the caller wants honored. */
  request: AgentRuntimeRequest
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
  /** Ship 5 layer-1: forwarded to the runtime stream callbacks verbatim. */
  onAttemptRollback?: AgentRuntimeStreamCallbacks['onAttemptRollback']
  /** Idle/stall timeout (ms); defaults to STREAM_STALL_TIMEOUT_MS. */
  idleMs?: number
}

export type StreamTurnOutcome =
  | { ok: true; result: StreamResult; latencyMs: number }
  | { ok: false; aborted: boolean; error: string; latencyMs: number }

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/** A stream emits NO output (text / thinking / tool-call) for this long → it is
 *  treated as stalled and aborted. 180s mirrors the planner per-chapter timeout
 *  and is conservative for slow time-to-first-token providers (deepseek/gemini);
 *  manual stop is immediate (the race below), so the auto timeout can be generous. */
export const STREAM_STALL_TIMEOUT_MS = 180_000

/** Distinct from AbortError so a stalled turn finalizes as an error ("响应超时…"),
 *  not as a user-initiated "已中止". */
export class StreamStallError extends Error {
  constructor(idleMs: number) {
    super(`响应超时：${Math.round(idleMs / 1000)} 秒无输出，已中断`)
    this.name = 'StreamStallError'
  }
}

function makeAbortError(): Error {
  const e = new Error('Aborted')
  e.name = 'AbortError'
  return e
}

/**
 * Wrap runtime.stream with two robustness guarantees so a hung model can't weld
 * the UI at "思考中" forever ("停都停不掉"):
 *  1. An idle/stall timeout, reset on EVERY stream callback (text, thinking, AND
 *     tool calls — a tool-only stream emits no text/thinking, so onToolCall must
 *     reset too or it false-stalls). A steadily-streaming turn is never killed.
 *  2. A race of the stream against the composed abort signal, so the await
 *     settles the instant abort fires — manual stop OR idle timeout — even if the
 *     provider is slow to reject. The composed signal (caller ∪ idle) is passed
 *     into the stream so the provider also aborts its fetch (no real leak); the
 *     leaked promise's late rejection is swallowed.
 * Throws AbortError on caller abort, StreamStallError on idle timeout.
 */
export async function streamWithStallGuard(
  runtime: AgentRuntime,
  request: AgentRuntimeRequest,
  callbacks: AgentRuntimeStreamCallbacks,
  idleMs: number = STREAM_STALL_TIMEOUT_MS,
): Promise<StreamResult> {
  const idle = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => idle.abort(), idleMs)
  }
  const composed = request.signal
    ? AbortSignal.any([request.signal, idle.signal])
    : idle.signal
  const wrapped: AgentRuntimeStreamCallbacks = {
    onTextDelta: (d) => { arm(); callbacks.onTextDelta?.(d) },
    onThinkingDelta: (d) => { arm(); callbacks.onThinkingDelta?.(d) },
    onToolCall: (call) => { arm(); callbacks.onToolCall?.(call) },
    ...(callbacks.onToolCallDelta
      ? {
          onToolCallDelta: (event) => {
            arm()
            callbacks.onToolCallDelta?.(event)
          },
        }
      : {}),
    // Do not manufacture a rollback callback: pi-runner treats its presence as
    // proof that the caller can actually remove attempt-local thinking.
    ...(callbacks.onAttemptRollback
      ? {
          onAttemptRollback: (info) => {
            arm()
            callbacks.onAttemptRollback?.(info)
          },
        }
      : {}),
  }
  arm()
  const streamPromise = runtime.stream({ ...request, signal: composed }, wrapped)
  streamPromise.catch(() => {}) // swallow the leaked stream's late rejection
  const aborted = new Promise<never>((_, reject) => {
    const fire = (): void => {
      reject(request.signal?.aborted ? makeAbortError() : new StreamStallError(idleMs))
    }
    if (composed.aborted) fire()
    else composed.addEventListener('abort', fire, { once: true })
  })
  try {
    return await Promise.race([streamPromise, aborted])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Reusable streaming primitive shared by chat (runStreamingChatTurn) and the
 * editor rewrite loop (editor-prompt:run). Wraps runtime.stream with uniform
 * abort/error normalization + latency timing. Deliberately knows NOTHING about
 * sessions, persistence, or broadcasts — the caller owns those. Deltas are
 * forwarded live via the callbacks; the full text is also available on the
 * resolved result (result.content) for callers that don't accumulate deltas.
 */
export async function runStreamingTurn(
  args: RunStreamingTurnArgs,
): Promise<StreamTurnOutcome> {
  const startedAt = Date.now()
  try {
    const result = await streamWithStallGuard(
      args.runtime,
      args.request,
      {
        ...(args.onTextDelta ? { onTextDelta: args.onTextDelta } : {}),
        ...(args.onThinkingDelta ? { onThinkingDelta: args.onThinkingDelta } : {}),
        ...(args.onAttemptRollback
          ? { onAttemptRollback: args.onAttemptRollback }
          : {}),
      },
      args.idleMs ?? STREAM_STALL_TIMEOUT_MS,
    )
    return { ok: true, result, latencyMs: Date.now() - startedAt }
  } catch (err) {
    return {
      ok: false,
      aborted: isAbortError(err),
      error: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - startedAt,
    }
  }
}
