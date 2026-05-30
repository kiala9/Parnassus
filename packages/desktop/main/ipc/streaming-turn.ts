import type {
  AgentRuntime,
  AgentRuntimeRequest,
} from '@muses/writing-core'

/** ChatTurnResult, without needing the named import (it's the resolved
 * return type of AgentRuntime.stream). { text, tokens?, cost?, stopReason?, raw? } */
type StreamResult = Awaited<ReturnType<AgentRuntime['stream']>>

export interface RunStreamingTurnArgs {
  runtime: AgentRuntime
  /** Full request including any AbortSignal the caller wants honored. */
  request: AgentRuntimeRequest
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
}

export type StreamTurnOutcome =
  | { ok: true; result: StreamResult; latencyMs: number }
  | { ok: false; aborted: boolean; error: string; latencyMs: number }

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/**
 * Reusable streaming primitive shared by chat (runStreamingChatTurn) and the
 * editor rewrite loop (editor-prompt:run). Wraps runtime.stream with uniform
 * abort/error normalization + latency timing. Deliberately knows NOTHING about
 * sessions, persistence, or broadcasts — the caller owns those. Deltas are
 * forwarded live via the callbacks; the full text is also available on the
 * resolved result (result.text) for callers that don't accumulate deltas.
 */
export async function runStreamingTurn(
  args: RunStreamingTurnArgs,
): Promise<StreamTurnOutcome> {
  const startedAt = Date.now()
  try {
    const result = await args.runtime.stream(args.request, {
      ...(args.onTextDelta ? { onTextDelta: args.onTextDelta } : {}),
      ...(args.onThinkingDelta ? { onThinkingDelta: args.onThinkingDelta } : {}),
    })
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
