import type { Tool, ToolCall } from '@earendil-works/pi-ai'
import type {
  AgentMessage,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
  ToolCallDeltaEvent,
} from './agent-runtime.js'
import type {
  FieldCoverage,
  ReadRecord,
  ReadResultMeta,
  ToolTrace,
  ToolTraceError,
  ToolTraceRound,
  ValidationResult,
} from '../bible/bible-types.js'

export interface AgentToolLoopToolResult {
  readonly content: string
  readonly meta?: ReadResultMeta
  readonly ok?: boolean
  readonly data?: unknown
}

export interface AgentToolLoopConfig {
  readonly runtime: AgentRuntime
  readonly request: {
    readonly messages: readonly AgentMessage[]
    readonly route: AgentRuntimeRequest['route']
    readonly tools: readonly Tool[]
    readonly signal?: AbortSignal
    readonly agent: AgentRuntimeRequest['agent']
    readonly stage: AgentRuntimeRequest['stage']
    readonly bookId: string
    readonly chapter?: number
  }
  readonly executeTool: (call: ToolCall) => AgentToolLoopToolResult | Promise<AgentToolLoopToolResult>
  readonly renderToolResult?: (result: AgentToolLoopToolResult) => string
  readonly termination: 'text-when-idle' | 'finish-tool'
  readonly finishToolName?: string
  readonly maxRounds?: number
  readonly maxToolErrors?: number
  readonly wallClockMs?: number
  readonly textOnlyTolerance?: number
  readonly validateFinal?: (content: string, trace: ToolTrace) => ValidationResult
  readonly maxValidationNudges?: number
  readonly onFinalTextDelta?: (delta: string) => void
  readonly onThinkingDelta?: (delta: string) => void
  /** Optional: forward tool-call argument increments from each stream round. */
  readonly onToolCallDelta?: (event: ToolCallDeltaEvent) => void
}

export interface AgentToolLoopResult {
  readonly content: string
  readonly trace: ToolTrace
  readonly toolRounds: number
  readonly finishToolResult?: unknown
}

type MutableToolTrace = {
  rounds: ToolTraceRound[]
  reads: ReadRecord[]
  coverage: Partial<Record<ReadResultMeta['field'], FieldCoverage>>
  cumulativeCharsRead: number
  errors: ToolTraceError[]
  validations: ValidationResult[]
}

const DEFAULT_MAX_ROUNDS = 8
const DEFAULT_MAX_TOOL_ERRORS = 4
const DEFAULT_WALL_CLOCK_MS = 600_000
const DEFAULT_TEXT_ONLY_TOLERANCE = 2
const DEFAULT_MAX_VALIDATION_NUDGES = 2

export async function runToolLoop(
  config: AgentToolLoopConfig,
): Promise<AgentToolLoopResult> {
  if (config.termination === 'finish-tool' && !config.finishToolName) {
    throw new Error('runToolLoop: finishToolName is required for finish-tool termination')
  }

  const bounds = {
    maxRounds: config.maxRounds ?? DEFAULT_MAX_ROUNDS,
    maxToolErrors: config.maxToolErrors ?? DEFAULT_MAX_TOOL_ERRORS,
    wallClockMs: config.wallClockMs ?? DEFAULT_WALL_CLOCK_MS,
    textOnlyTolerance: config.textOnlyTolerance ?? DEFAULT_TEXT_ONLY_TOLERANCE,
    maxValidationNudges: config.maxValidationNudges ?? DEFAULT_MAX_VALIDATION_NUDGES,
  }

  const wallClock = new AbortController()
  const timer = setTimeout(() => wallClock.abort(), bounds.wallClockMs)
  const signal = combineAbortSignals(config.request.signal, wallClock.signal)
  const messages: AgentMessage[] = [...config.request.messages]
  const trace: MutableToolTrace = {
    rounds: [],
    reads: [],
    coverage: {},
    cumulativeCharsRead: 0,
    errors: [],
    validations: [],
  }

  let emptyOrTextOnlyTurns = 0
  let toolErrors = 0
  let validationNudges = 0

  try {
    for (let roundIndex = 1; roundIndex <= bounds.maxRounds; roundIndex++) {
      if (signal.aborted) {
        throw abortError()
      }

      const textDeltas: string[] = []
      let result: AgentRuntimeResult
      try {
        const callbacks: AgentRuntimeStreamCallbacks = {
          onTextDelta: (delta) => {
            textDeltas.push(delta)
          },
        }
        if (config.onThinkingDelta) {
          callbacks.onThinkingDelta = config.onThinkingDelta
        }
        if (config.onToolCallDelta) {
          callbacks.onToolCallDelta = config.onToolCallDelta
        }
        result = await config.runtime.stream(
          buildRuntimeRequest(config, messages, signal),
          callbacks,
        )
      } catch (error) {
        if (wallClock.signal.aborted && isAbortLikeError(error)) {
          throw new Error(`runToolLoop: wallClockMs exceeded (${bounds.wallClockMs}ms)`)
        }
        throw error
      }

      const raw = result.content.length > 0 ? result.content : textDeltas.join('')
      const calls = result.toolCalls ?? []
      if (isLengthResult(result)) {
        trace.rounds.push(roundTrace(roundIndex, raw, calls, [], result.stopReason ?? result.status))
        if (raw.length > 0) {
          messages.push({ role: 'assistant', content: raw })
        }
        messages.push({
          role: 'user',
          content: '你的上一次输出被截断了，请继续。',
        })
        continue
      }

      if (calls.length > 0) {
        emptyOrTextOnlyTurns = 0
        const toolResults: ToolTraceRound['toolResults'] = []
        const assistantContent = raw.length > 0
          ? `${raw}\n\n${describeToolCalls(calls)}`
          : describeToolCalls(calls)
        messages.push({ role: 'assistant', content: assistantContent })

        let finishToolResult: unknown
        let sawFinishTool = false
        for (const call of calls) {
          if (config.termination === 'finish-tool' && call.name === config.finishToolName) {
            sawFinishTool = true
            finishToolResult = call.arguments
            toolResults.push({ name: call.name, ok: true })
            continue
          }

          const toolResult = await executeToolSafely(config, call)
          const ok = toolResult.ok !== false && !toolResult.content.startsWith('ERROR')
          toolResults.push({
            name: call.name,
            ok,
            ...(toolResult.meta ? { meta: toolResult.meta } : {}),
          })
          messages.push({
            role: 'user',
            content: `[tool ${call.name} result]\n${renderToolResult(config, toolResult)}`,
          })

          if (!ok) {
            toolErrors += 1
            trace.errors.push({
              round: roundIndex,
              toolName: call.name,
              error: toolResult.content,
            })
            if (toolErrors > bounds.maxToolErrors) {
              throw new Error(`runToolLoop: max tool errors exceeded (${bounds.maxToolErrors})`)
            }
            continue
          }
          if (toolResult.meta) {
            recordRead(trace, toolResult.meta)
          }
        }

        trace.rounds.push(roundTrace(roundIndex, raw, calls, toolResults, result.stopReason ?? result.status))

        if (sawFinishTool) {
          const validation = validateCandidate(config, raw, trace)
          if (validation.status === 'pass') {
            return {
              content: raw,
              trace,
              toolRounds: countToolRounds(trace),
              finishToolResult,
            }
          }
          if (validation.status === 'fail') {
            throw new Error(`runToolLoop validation failed: ${validation.reason}`)
          }
          validationNudges += 1
          if (validationNudges > bounds.maxValidationNudges) {
            throw new Error(`runToolLoop: validation nudges exceeded (${bounds.maxValidationNudges})`)
          }
          messages.push({ role: 'user', content: validation.message })
        }
        continue
      }

      if (raw.trim().length > 0) {
        if (config.termination === 'finish-tool') {
          emptyOrTextOnlyTurns += 1
          if (emptyOrTextOnlyTurns > bounds.textOnlyTolerance) {
            throw new Error(`runToolLoop: textOnlyTolerance exceeded (${bounds.textOnlyTolerance})`)
          }
          messages.push({ role: 'assistant', content: raw })
          messages.push({
            role: 'user',
            content: `必须调用 ${config.finishToolName} 工具结束；不要只输出文字。`,
          })
          trace.rounds.push(roundTrace(roundIndex, raw, calls, [], result.stopReason ?? result.status))
          continue
        }

        const validation = validateCandidate(config, raw, trace)
        trace.rounds.push(roundTrace(roundIndex, raw, calls, [], result.stopReason ?? result.status))
        if (validation.status === 'pass') {
          config.onFinalTextDelta?.(raw)
          return {
            content: raw,
            trace,
            toolRounds: countToolRounds(trace),
          }
        }
        if (validation.status === 'fail') {
          throw new Error(`runToolLoop validation failed: ${validation.reason}`)
        }
        validationNudges += 1
        if (validationNudges > bounds.maxValidationNudges) {
          throw new Error(`runToolLoop: validation nudges exceeded (${bounds.maxValidationNudges})`)
        }
        messages.push({ role: 'assistant', content: raw })
        messages.push({ role: 'user', content: validation.message })
        continue
      }

      emptyOrTextOnlyTurns += 1
      trace.rounds.push(roundTrace(roundIndex, raw, calls, [], result.stopReason ?? result.status))
      if (emptyOrTextOnlyTurns > bounds.textOnlyTolerance) {
        throw new Error(`runToolLoop: textOnlyTolerance exceeded (${bounds.textOnlyTolerance})`)
      }
      messages.push({
        role: 'user',
        content: '你刚才没有输出内容，也没有调用工具。请继续完成任务。',
      })
    }
    throw new Error(`runToolLoop: maxRounds exceeded (${bounds.maxRounds})`)
  } finally {
    clearTimeout(timer)
  }
}

function buildRuntimeRequest(
  config: AgentToolLoopConfig,
  messages: readonly AgentMessage[],
  signal: AbortSignal,
): AgentRuntimeRequest {
  return {
    agent: config.request.agent,
    stage: config.request.stage,
    bookId: config.request.bookId,
    ...(config.request.chapter !== undefined ? { chapter: config.request.chapter } : {}),
    messages: [...messages],
    route: config.request.route,
    tools: [...config.request.tools],
    signal,
  }
}

async function executeToolSafely(
  config: AgentToolLoopConfig,
  call: ToolCall,
): Promise<AgentToolLoopToolResult> {
  try {
    return await config.executeTool(call)
  } catch (error) {
    return {
      ok: false,
      content: `ERROR: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

function renderToolResult(
  config: AgentToolLoopConfig,
  result: AgentToolLoopToolResult,
): string {
  return config.renderToolResult ? config.renderToolResult(result) : result.content
}

function validateCandidate(
  config: AgentToolLoopConfig,
  content: string,
  trace: MutableToolTrace,
): ValidationResult {
  const validation = config.validateFinal?.(content, trace) ?? { status: 'pass' }
  trace.validations.push(validation)
  return validation
}

function roundTrace(
  index: number,
  content: string,
  calls: readonly ToolCall[],
  toolResults: ToolTraceRound['toolResults'],
  finishReason?: unknown,
): ToolTraceRound {
  return {
    index,
    assistantContentLength: content.length,
    toolCalls: calls.map((call) => ({
      name: call.name,
      id: call.id,
      args: call.arguments,
    })),
    toolResults,
    ...(finishReason ? { finishReason: String(finishReason) } : {}),
  }
}

function recordRead(trace: MutableToolTrace, meta: ReadResultMeta): void {
  const read: ReadRecord = { ...meta }
  trace.reads.push(read)
  trace.cumulativeCharsRead += meta.returnedChars
  const previous = trace.coverage[meta.field]
  const pagesRead = (previous?.pagesRead ?? 0) + 1
  const coverage = mergeReadCoverage(trace.reads, meta.field, meta.originalChars)
  const next: FieldCoverage = {
    charsRead: coverage.charsRead,
    totalChars: meta.originalChars,
    pagesRead,
    totalPages: Math.max(previous?.totalPages ?? 0, coverage.complete ? pagesRead : pagesRead + 1),
    complete: coverage.complete,
  }
  trace.coverage[meta.field] = next
}

function mergeReadCoverage(
  reads: readonly ReadRecord[],
  field: ReadResultMeta['field'],
  totalChars: number,
): { readonly charsRead: number; readonly complete: boolean } {
  if (totalChars <= 0) {
    return { charsRead: 0, complete: true }
  }

  const ranges: Array<{ readonly start: number; readonly end: number }> = []
  for (const read of reads) {
    if (read.field !== field) {
      continue
    }
    const start = clampCursor(read.cursorStart, totalChars)
    const end = clampCursor(read.cursorEnd, totalChars)
    if (end > start) {
      ranges.push({ start, end })
    }
  }

  ranges.sort((a, b) => a.start - b.start || a.end - b.end)

  const merged: Array<{ readonly start: number; readonly end: number }> = []
  for (const range of ranges) {
    const previous = merged.at(-1)
    if (!previous || range.start > previous.end) {
      merged.push(range)
      continue
    }
    if (range.end > previous.end) {
      merged[merged.length - 1] = { start: previous.start, end: range.end }
    }
  }

  const charsRead = merged.reduce((sum, range) => sum + range.end - range.start, 0)
  let contiguousEnd = 0
  for (const range of merged) {
    if (range.start > contiguousEnd) {
      break
    }
    contiguousEnd = Math.max(contiguousEnd, range.end)
    if (contiguousEnd >= totalChars) {
      break
    }
  }

  return { charsRead, complete: contiguousEnd >= totalChars }
}

function clampCursor(value: number, totalChars: number): number {
  return Math.max(0, Math.min(totalChars, value))
}

function countToolRounds(trace: MutableToolTrace): number {
  return trace.rounds.filter((round) => round.toolCalls.length > 0).length
}

function isLengthResult(result: AgentRuntimeResult): boolean {
  return stringContainsLength(result.stopReason) || stringContainsLength(result.status)
}

function stringContainsLength(value: unknown): boolean {
  return typeof value === 'string' && value.toLowerCase().includes('length')
}

export function describeToolCalls(calls: readonly ToolCall[]): string {
  return calls
    .map((call) => {
      let args: string
      try {
        args = JSON.stringify(call.arguments)
      } catch {
        args = String(call.arguments)
      }
      return `[tool call ${call.name} (${call.id})]\n${args}`
    })
    .join('\n\n')
}

function combineAbortSignals(
  callerSignal: AbortSignal | undefined,
  wallClockSignal: AbortSignal,
): AbortSignal {
  const combined = new AbortController()
  const abort = () => combined.abort()
  if (callerSignal?.aborted || wallClockSignal.aborted) {
    combined.abort()
    return combined.signal
  }
  callerSignal?.addEventListener('abort', abort, { once: true })
  wallClockSignal.addEventListener('abort', abort, { once: true })
  return combined.signal
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

function isAbortLikeError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message))
}
