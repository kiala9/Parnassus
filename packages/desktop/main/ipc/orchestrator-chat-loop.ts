import { parseChapterRange } from '@muses/writing-core'
import type { AgentRuntime, AgentRuntimeRequest, AgentMessage, AgentAttemptRollbackInfo } from '@muses/writing-core'
import type { Tool, ToolCall } from '@earendil-works/pi-ai'
import type { ToolCallChecklistItem } from '../../shared/session'
import { streamWithStallGuard, STREAM_STALL_TIMEOUT_MS } from './streaming-turn'

export type ConsentDecision =
  | { decision: 'approve'; editedArgs?: unknown }
  | { decision: 'decline' }

export interface ToolProposal {
  readonly toolCallId: string
  readonly name: string
  readonly args: unknown
}

export interface OrchestratorSegmentUpdate {
  readonly toolCallId: string
  readonly state: 'pending' | 'running' | 'done' | 'declined'
  readonly resultText?: string
  readonly items?: ToolCallChecklistItem[]
  /** Structured Oracle (or future) transcript artifact — durable, not reverse-parsed. */
  readonly artifact?: import('@muses/writing-contracts').OracleReportArtifact
  readonly runId?: string
}

export interface RunOrchestratorTurnArgs {
  readonly runtime: AgentRuntime
  readonly baseRequest: AgentRuntimeRequest
  readonly tools: Tool[]
  /**
   * `toolCallId` is the provider's own tool-call id, passed through verbatim as
   * INTERNAL context only — it is never added to any public tool schema. Author
   * Codex writes hash it into their durable transaction identity so the same
   * approved call retried after a fault resolves to the same transaction.
   *
   * `onProgress` is explicitly nullable rather than optional so `toolCallId` can
   * stay a required trailing parameter.
   */
  readonly dispatch: (
    agent: string,
    args: unknown,
    onProgress: ((items: ToolCallChecklistItem[]) => void) | undefined,
    toolCallId: string,
  ) => Promise<{ ok: boolean; result?: unknown; error?: string }>
  readonly isReadTool?: (name: string) => boolean
  readonly executeRead?: (name: string, args: unknown) => Promise<{ text: string }>
  readonly requestConsent: (p: ToolProposal) => Promise<ConsentDecision>
  /** Interactive tools checkpoint the turn instead of entering consent/dispatch. */
  readonly handleInteractiveTool?: (call: ToolCall) => Promise<boolean>
  readonly onSegment: (u: OrchestratorSegmentUpdate & { name: string; args: unknown }) => void
  readonly onTextDelta?: (d: string) => void
  readonly onThinkingDelta?: (d: string) => void
  /** Ship 5 layer-1: forwarded to each round's runtime stream callbacks. */
  readonly onAttemptRollback?: (info: AgentAttemptRollbackInfo) => void
  readonly maxRounds?: number
  /** Idle/stall timeout (ms) for each stream round; defaults to STREAM_STALL_TIMEOUT_MS. */
  readonly idleMs?: number
}

export interface OrchestratorTurnResult {
  readonly finalText: string
  readonly rounds: number
  readonly awaitingUser?: boolean
}

const AGENT_FOR_TOOL: Record<string, 'planner' | 'auditor' | 'oracle'> = {
  plan: 'planner',
  audit: 'auditor',
  oracle: 'oracle',
  scanMarket: 'oracle',
}

/** Chapters a `plan` call targets (empty for non-plan tools or unparseable ranges). */
function planChaptersOf(name: string, callArgs: unknown): number[] {
  if (name !== 'plan') return []
  const range = (callArgs as { chapterRange?: unknown } | null)?.chapterRange
  if (range === undefined || range === null) return []
  return parseChapterRange(String(range))
}

/** Stable signature for non-plan tools, used to dedupe identical re-proposals. */
function toolSignature(name: string, callArgs: unknown): string {
  try {
    return `${name}:${JSON.stringify(callArgs)}`
  } catch {
    return `${name}:?`
  }
}

/** Chapters a successful plan dispatch ACTUALLY staged (result.staged). On a
 *  partial failure `ok` is still true but only some chapters land here, so we
 *  dedupe on these — not the full requested range — to keep failed chapters
 *  re-tryable. (Codex plan-review catch.) */
function stagedChaptersOf(result: unknown): number[] {
  const s = (result as { staged?: unknown } | null)?.staged
  return Array.isArray(s) ? s.filter((x): x is number => typeof x === 'number') : []
}

export async function runOrchestratorTurn(
  args: RunOrchestratorTurnArgs,
): Promise<OrchestratorTurnResult> {
  const messages: AgentMessage[] = [...args.baseRequest.messages]
  const maxRounds = args.maxRounds ?? 8
  let finalText = ''
  let rounds = 0

  // Loop-guard state: chapters / tool-call signatures resolved (staged OR
  // declined) this turn, so duplicate re-proposals are short-circuited before
  // they re-prompt the user. Scoped to one turn — a fresh turn re-allows planning.
  const resolvedPlanChapters = new Set<number>()
  const resolvedSignatures = new Set<string>()

  for (; rounds < maxRounds; rounds++) {
    const result = await streamWithStallGuard(
      args.runtime,
      { ...args.baseRequest, messages, tools: args.tools },
      {
        ...(args.onTextDelta ? { onTextDelta: args.onTextDelta } : {}),
        ...(args.onThinkingDelta ? { onThinkingDelta: args.onThinkingDelta } : {}),
        ...(args.onAttemptRollback
          ? { onAttemptRollback: args.onAttemptRollback }
          : {}),
      },
      args.idleMs ?? STREAM_STALL_TIMEOUT_MS,
    )
    finalText = result.content
    const calls = result.toolCalls ?? []
    if (calls.length === 0) return { finalText, rounds: rounds + 1 }

    // record the assistant's tool-call turn in history
    messages.push({ role: 'assistant', content: result.content })

    for (const call of calls) {
      if (await args.handleInteractiveTool?.(call)) {
        return { finalText, rounds: rounds + 1, awaitingUser: true }
      }
      const isRead = args.isReadTool?.(call.name) === true && !!args.executeRead

      // Loop-guard (dispatchable tools only; reads are idempotent and never gated).
      if (!isRead) {
        const proposedChapters = planChaptersOf(call.name, call.arguments)
        const proposedSig = toolSignature(call.name, call.arguments)
        const isDuplicate =
          proposedChapters.length > 0
            ? proposedChapters.every((c) => resolvedPlanChapters.has(c))
            : resolvedSignatures.has(proposedSig)
        if (isDuplicate) {
          const note =
            proposedChapters.length > 0
              ? `第 ${proposedChapters[0]}-${proposedChapters[proposedChapters.length - 1]} 章本轮已处理`
              : '相同调用本轮已处理'
          messages.push({
            role: 'user',
            content: `[tool ${call.name} skipped: ${note}。请勿重复调用 ${call.name}；请直接用一两句话向作者总结已存档的细纲并结束本轮，不要再调用任何工具。]`,
          })
          continue
        }
      }

      args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'pending' })

      if (isRead) {
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'running' })
        const out = await args.executeRead!(call.name, call.arguments)
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'done', resultText: out.text })
        messages.push({ role: 'user', content: `[tool ${call.name} result]\n${out.text}` })
        continue
      }

      const decision = await args.requestConsent({ toolCallId: call.id, name: call.name, args: call.arguments })

      // Record resolution keyed on what actually ran / was declined (honor edits).
      const dispatchArgs = decision.decision === 'approve' ? (decision.editedArgs ?? call.arguments) : call.arguments
      const resolvedChapters = planChaptersOf(call.name, dispatchArgs)
      const resolvedSig = toolSignature(call.name, dispatchArgs)
      // Mark the FULL proposed range/signature resolved — used on DECLINE.
      const markFullResolved = () => {
        if (resolvedChapters.length > 0) resolvedChapters.forEach((c) => resolvedPlanChapters.add(c))
        else resolvedSignatures.add(resolvedSig)
      }

      if (decision.decision === 'decline') {
        args.onSegment({ toolCallId: call.id, name: call.name, args: call.arguments, state: 'declined' })
        markFullResolved()
        messages.push({ role: 'user', content: `[tool ${call.name} declined by user]` })
        continue
      }

      args.onSegment({ toolCallId: call.id, name: call.name, args: dispatchArgs, state: 'running' })
      const agent = AGENT_FOR_TOOL[call.name] ?? call.name
      const out = await args.dispatch(
        agent,
        dispatchArgs,
        (items) =>
          args.onSegment({ toolCallId: call.id, name: call.name, args: dispatchArgs, state: 'running', items }),
        call.id,
      )
      if (out.ok) {
        if (resolvedChapters.length > 0) {
          // plan: mark ONLY chapters actually staged, so a PARTIAL failure leaves
          // the failed chapters re-tryable. Fall back to the full range only if
          // `staged` is unparseable (defensive against re-looping).
          const staged = stagedChaptersOf(out.result)
          const toMark = staged.length > 0 ? staged : resolvedChapters
          toMark.forEach((c) => resolvedPlanChapters.add(c))
        } else {
          resolvedSignatures.add(resolvedSig)
        }
      } // failed dispatch stays fully re-tryable
      const resultText = out.ok ? safeJson(out.result) : `ERROR: ${out.error ?? 'dispatch failed'}`
      // Propagate durable Oracle artifact when present (never reverse-parse resultText).
      const artifact =
        out.ok
        && out.result
        && typeof out.result === 'object'
        && out.result !== null
        && 'artifact' in out.result
        && (out.result as { artifact?: { kind?: string } }).artifact?.kind === 'oracle-report'
          ? (out.result as { artifact: import('@muses/writing-contracts').OracleReportArtifact }).artifact
          : undefined
      args.onSegment({
        toolCallId: call.id,
        name: call.name,
        args: dispatchArgs,
        state: 'done',
        resultText,
        ...(artifact ? { artifact } : {}),
      })
      messages.push({ role: 'user', content: `[tool ${call.name} result]\n${resultText}` })
    }
  }
  return { finalText, rounds }
}

function safeJson(v: unknown): string {
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) } catch { return String(v) }
}
