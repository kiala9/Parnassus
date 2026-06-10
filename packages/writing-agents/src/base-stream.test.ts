import { describe, it, expect } from 'vitest'
import type { AgentContext, AgentRuntime, AgentDelta, AgentStreamEvent } from '@muses/writing-core'
import type { Tool, ToolCall } from '@earendil-works/pi-ai'
import { WriterAgent } from './writer.js'

// Minimal fake runtime: stream() fires deltas then resolves like execute().
function fakeRuntime(content: string): { runtime: AgentRuntime; streamCalls: number; executeCalls: number } {
  const state = { streamCalls: 0, executeCalls: 0 }
  const result = { content, sessionId: 's', tokens: { prompt: 1, completion: 1 } }
  const runtime = {
    async execute() { state.executeCalls++; return result },
    async stream(_req, cb) {
      state.streamCalls++
      cb.onTextDelta?.('夜色')
      cb.onTextDelta?.('压下来')
      return result
    },
  } as unknown as AgentRuntime
  return { runtime, ...state, get streamCalls() { return state.streamCalls }, get executeCalls() { return state.executeCalls } } as never
}

const writerRaw = '=== CHAPTER_TITLE ===\n夜\n=== CHAPTER_CONTENT ===\n夜色压下来，街灯一盏盏亮起，照着空荡的长街，没有人说话。\n=== CHAPTER_END ===\n'

class ToolStreamingWriterAgent extends WriterAgent {
  protected override buildTools(): Tool[] {
    return [
      {
        name: 'replace_range',
        description: 'Replace a draft character range.',
        parameters: { type: 'object', properties: {} } as never,
      },
    ]
  }
}

function ctxWith(runtime: AgentRuntime, sink?: (d: AgentDelta) => void): AgentContext {
  return {
    runtime, bus: { emit() {} } as never, bookId: 'b', chapter: 1,
    stage: 'writing', route: { matched: true, provider: 'p', model: 'm', temperature: 0.7 } as never,
    ...(sink ? { onAgentDelta: sink } : {}),
  } as unknown as AgentContext
}

describe('BaseAgent streaming', () => {
  it('writer with sink → uses stream() and forwards text deltas', async () => {
    const fr = fakeRuntime(writerRaw)
    const deltas: AgentDelta[] = []
    const out = await new WriterAgent().invoke(
      { context: { ruleStack: {}, styleAnchors: [], contextPackage: { recentSummaries: [], relevantHooks: [], relevantCharacters: [], plan: { frontmatter: { chapter: 1 } } } } as never, memo: 'm', targetWords: 10 },
      ctxWith(fr.runtime, (d) => deltas.push(d)),
    )
    expect((fr as never as { streamCalls: number }).streamCalls).toBe(1)
    expect(deltas.filter((d) => d.kind === 'text').length).toBeGreaterThan(0)
    expect(out.chapterText).toContain('夜色压下来')   // parse identical to execute()
  })

  it('writer WITHOUT sink → uses execute()', async () => {
    const fr = fakeRuntime(writerRaw)
    await new WriterAgent().invoke(
      { context: { ruleStack: {}, styleAnchors: [], contextPackage: { recentSummaries: [], relevantHooks: [], relevantCharacters: [], plan: { frontmatter: { chapter: 1 } } } } as never, memo: 'm', targetWords: 10 },
      ctxWith(fr.runtime),
    )
    expect((fr as never as { executeCalls: number }).executeCalls).toBe(1)
    expect((fr as never as { streamCalls: number }).streamCalls).toBe(0)
  })

  it('forwards tool definitions and streams tool calls as structured events', async () => {
    const toolCall: ToolCall = {
      type: 'toolCall',
      id: 'call-1',
      name: 'replace_range',
      arguments: { charStart: 0, charEnd: 1, newText: '夜' },
    }
    let capturedTools: readonly Tool[] | undefined
    const result = { content: writerRaw, sessionId: 's', toolCalls: [toolCall] }
    const runtime = {
      async execute() { return result },
      async stream(req, cb) {
        capturedTools = req.tools
        cb.onToolCall?.(toolCall)
        return result
      },
    } as unknown as AgentRuntime
    const events: AgentStreamEvent[] = []
    const ctx = {
      ...ctxWith(runtime),
      onAgentDelta: (_d: AgentDelta) => {},
      onAgentEvent: (event: AgentStreamEvent) => events.push(event),
      toolHost: {
        attemptId: 'attempt-000002',
        draft: {
          chapter: 1,
          attemptId: 'attempt-000001',
          revision: 'sha256:before',
          text: '正文',
          path: '.swarm/drafts/0001/draft.md',
        },
        tools: [],
        async executeTool() {
          return { ok: true, content: 'ok' }
        },
        emit(event: AgentStreamEvent) {
          events.push(event)
        },
      },
    } as AgentContext

    await new ToolStreamingWriterAgent().invoke(
      {
        context: {
          ruleStack: {},
          styleAnchors: [],
          contextPackage: {
            recentSummaries: [],
            relevantHooks: [],
            relevantCharacters: [],
            plan: { frontmatter: { chapter: 1 } },
          },
        },
        memo: 'm',
        targetWords: 10,
      } as never,
      ctx,
    )

    expect(capturedTools?.map((tool) => tool.name)).toEqual(['replace_range'])
    expect(events).toContainEqual(expect.objectContaining({
      type: 'tool-call',
      agent: 'writer',
      stage: 'writing',
      attemptId: 'attempt-000002',
      call: toolCall,
    }))
  })
})
