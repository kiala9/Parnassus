import { describe, it, expect, vi } from 'vitest'
import { MockAgentRuntime } from '@muses/writing-core'
import type { AgentRuntimeRequest } from '@muses/writing-core'
import { runOrchestratorTurn } from './orchestrator-chat-loop'

describe('runOrchestratorTurn', () => {
  it('pauses on a tool call, dispatches on approve, feeds result, resumes to final text', async () => {
    // runtime: 1st call → emits a `plan` toolCall; 2nd call → plain text
    let call = 0
    const runtime = new MockAgentRuntime().setDefault((_req: AgentRuntimeRequest) => {
      call += 1
      if (call === 1) {
        return { content: '', sessionId: 's', toolCalls: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '51-55', brief: 'x' } }] }
      }
      return { content: '细纲到位，要继续吗？', sessionId: 's' }
    })
    const events: unknown[] = []
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'plan 51-55' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch: async (agent, args) => ({ ok: true, result: { body: `OUTLINE ${agent}` } }),
      requestConsent: async (proposal) => { events.push(proposal); return { decision: 'approve' } },
      onSegment: (seg) => events.push(seg),
    })

    expect(call).toBe(2)                              // looped: toolUse turn + resume turn
    expect(result.finalText).toBe('细纲到位，要继续吗？')
    // a proposal was surfaced + a done segment recorded
    expect(events.some((e: any) => e?.toolCallId === 'c1')).toBe(true)
  })

  it('declined tool call still resumes the turn without dispatching', async () => {
    let call = 0
    const dispatch = vi.fn(async () => ({ ok: true, result: {} }))
    const runtime = new MockAgentRuntime().setDefault(() => {
      call += 1
      if (call === 1) return { content: '', sessionId: 's', toolCalls: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: { chapterRange: '5', brief: 'x' } }] }
      return { content: '好的，那我们接着聊。', sessionId: 's' }
    })
    const result = await runOrchestratorTurn({
      runtime,
      baseRequest: { agent: 'chat', stage: 'chat', bookId: 'b1', messages: [{ role: 'user', content: 'hi' }], route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 } },
      tools: [{ name: 'plan', description: 'd', parameters: {} as never }],
      dispatch,
      requestConsent: async () => ({ decision: 'decline' }),
      onSegment: () => {},
    })
    expect(dispatch).not.toHaveBeenCalled()
    expect(result.finalText).toBe('好的，那我们接着聊。')
  })

  it('auto-runs read tools without consent, keeps consent for write tools', async () => {
    let consentCalls = 0
    const reads: string[] = []
    // a runtime that emits one read tool call then finishes
    const runtime = { stream: async (req: { messages: unknown[] }) => {
      const n = (req.messages.filter((m) => (m as { role: string }).role === 'user').length)
      return n <= 1
        ? { content: '', toolCalls: [{ id: 't1', name: 'getProjectContext', arguments: {} }] }
        : { content: 'done', toolCalls: [] }
    } } as never
    const result = await runOrchestratorTurn({
      runtime, baseRequest: { messages: [{ role: 'user', content: 'hi' }] } as never, tools: [],
      dispatch: async () => ({ ok: true, result: {} }),
      requestConsent: async () => { consentCalls++; return { decision: 'approve' } },
      onSegment: () => {},
      isReadTool: (n) => n === 'getProjectContext',
      executeRead: async (n) => { reads.push(n); return { text: 'CTX' } },
    })
    expect(reads).toEqual(['getProjectContext'])
    expect(consentCalls).toBe(0) // read tool never asked consent
    expect(result.finalText).toBe('done')
  })
})
